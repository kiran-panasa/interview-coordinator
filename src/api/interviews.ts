import { db, auth } from "../firebase";
import {
  collection, doc, getDoc, getDocs, addDoc, updateDoc, deleteDoc, deleteField,
  query, where, orderBy, onSnapshot, writeBatch, setDoc, runTransaction, limit, getCountFromServer,
} from "firebase/firestore";
import { parseInterviewStart } from "../utils/dates";
import { todayIsoIST } from "../utils/feedbackDeadline";
import { findBlockedDateFor } from "./blockedDates";
import { reportFirestoreListenerError } from "../utils/firestoreSubscribe";
import { getTemplates } from "./templates";
import { getCandidates } from "./candidates";
import { getPrograms } from "./programs";
import { getInterviewIntegrity } from "./interviewIntegrity";
import { withIntegrityDomain, attachDescriptors } from "../utils/templateEngine";
import { getActiveScoringRule, computeScoringFields } from "./scoringRules";
import type { Interview, InterviewStatus, InterviewHistoryEntry, Candidate, Program } from "../types";

interface FeedbackQuestion {
  id: string;
  label: string;
  type: "rating" | "text" | "select";
  options?: string[];
}

export const DEFAULT_FEEDBACK_QUESTIONS: FeedbackQuestion[] = [
  { id: "technical",       label: "Technical Skills",           type: "rating" },
  { id: "communication",   label: "Communication Skills",       type: "rating" },
  { id: "problem_solving", label: "Problem Solving Ability",    type: "rating" },
  { id: "attitude",        label: "Attitude & Professionalism", type: "rating" },
  { id: "strengths",       label: "Key Strengths",              type: "text"   },
  { id: "improvements",    label: "Areas for Improvement",      type: "text"   },
  {
    id: "recommendation", label: "Overall Recommendation", type: "select",
    options: ["Strongly Recommend", "Recommend", "Neutral", "Not Recommend"],
  },
];

export async function getAllInterviews(): Promise<Interview[]> {
  const snap = await getDocs(query(collection(db, "interviews"), orderBy("scheduledDate", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview));
}

export interface InterviewDashboardStats {
  total: number;
  thisWeek: number;
  pending: number;
  completed: number;
}

// Four cheap server-side counts instead of getAllInterviews' full read of
// every interview ever scheduled — the Admin Dashboard only ever needed
// these numbers, not the underlying documents, so there's no reason for
// every single login to re-download the org's entire interview history.
// weekStart/weekEnd are "YYYY-MM-DD", same bounds Dashboard.jsx's own
// isThisWeek() computes.
export async function getInterviewDashboardStats(weekStart: string, weekEnd: string): Promise<InterviewDashboardStats> {
  const col = collection(db, "interviews");
  const [totalSnap, weekSnap, pendingSnap, completedSnap] = await Promise.all([
    getCountFromServer(query(col)),
    getCountFromServer(query(col, where("scheduledDate", ">=", weekStart), where("scheduledDate", "<=", weekEnd))),
    getCountFromServer(query(col, where("status", "==", "pending_acceptance"))),
    getCountFromServer(query(col, where("status", "==", "completed"))),
  ]);
  return {
    total: totalSnap.data().count,
    thisWeek: weekSnap.data().count,
    pending: pendingSnap.data().count,
    completed: completedSnap.data().count,
  };
}

// The Admin Dashboard's "Upcoming Interviews" list only ever shows the next
// 8 — this reads a bounded page from today onward instead of the full
// collection, same cancelled/declined filtering and date+time sort just
// done client-side on the (much smaller) result instead of the whole table.
export async function getUpcomingInterviews(fromDate: string, maxDocs: number = 40): Promise<Interview[]> {
  const snap = await getDocs(query(
    collection(db, "interviews"),
    where("scheduledDate", ">=", fromDate),
    orderBy("scheduledDate", "asc"),
    limit(maxDocs)
  ));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview));
}

export async function getInterviewerInterviews(interviewerEmail: string): Promise<Interview[]> {
  const snap = await getDocs(query(
    collection(db, "interviews"),
    where("interviewerEmail", "==", interviewerEmail),
  ));
  const docs = snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview));
  return docs.sort((a, b) => (b.scheduledDate || "").localeCompare(a.scheduledDate || ""));
}

// This vendor's own interviews (keyed off the denormalized vendorId, see
// withVendorId/backfillVendorIdOnce above) — the Vendor Dashboard's data
// source for Interview Stats, enforced server-side by firestore.rules too,
// not just this query's own scoping.
export async function getInterviewsForVendor(vendorId: string): Promise<Interview[]> {
  const snap = await getDocs(query(collection(db, "interviews"), where("vendorId", "==", vendorId)));
  const docs = snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview));
  return docs.sort((a, b) => (b.scheduledDate || "").localeCompare(a.scheduledDate || ""));
}

// The "No Vendor" pseudo-dashboard's own data source (Admin -> Vendor
// Dashboards) — there's no real vendorId to query by for an interviewer
// with none set, and "field is missing" isn't a queryable Firestore
// condition, so this chunks by the actual interviewerIds instead (same
// 30-per-`in`-clause pattern as getInterviewsForTemplates), bounded by how
// many vendor-less interviewers there are, not by the whole collection.
export async function getInterviewsForInterviewers(interviewerIds: string[]): Promise<Interview[]> {
  const ids = [...new Set(interviewerIds)].filter(Boolean);
  if (ids.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
  const results = await Promise.all(chunks.map(chunk =>
    getDocs(query(collection(db, "interviews"), where("interviewerId", "in", chunk)))
  ));
  const docs = results.flatMap(snap => snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview)));
  return docs.sort((a, b) => (b.scheduledDate || "").localeCompare(a.scheduledDate || ""));
}

export async function getInterview(id: string): Promise<Interview | null> {
  const snap = await getDoc(doc(db, "interviews", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } as Interview : null;
}

// Every interview a candidate has for ONE template, with no date
// restriction — used to compute an accurate "2nd Attempt"/"3rd Attempt"
// label on the admin Interviews page, whose own `interviews` list is
// date-range-scoped and so can miss an earlier attempt outside the
// currently selected window. Two plain equality filters, no composite
// index needed.
export async function getInterviewsForCandidateTemplate(
  candidateId: string,
  templateId: string
): Promise<Interview[]> {
  const snap = await getDocs(query(
    collection(db, "interviews"),
    where("candidateId", "==", candidateId),
    where("templateId", "==", templateId)
  ));
  return snap.docs.map(d => ({ ...(d.data() as Interview), id: d.id }));
}

// Every interview a candidate has ever had, across ALL templates — used by
// the admin Candidates page's per-candidate History timeline. One plain
// equality filter, no composite index needed.
export async function getInterviewsForCandidate(candidateId: string): Promise<Interview[]> {
  const snap = await getDocs(query(collection(db, "interviews"), where("candidateId", "==", candidateId)));
  return snap.docs.map(d => ({ ...(d.data() as Interview), id: d.id }));
}

// Every interview across ANY of the given templates, in one bulk sweep —
// used by CandidatesPage.jsx to compute every candidate's latest-attempt
// status per template (the Status column/filter) without needing one
// Firestore read per CANDIDATE, which stops scaling well past a few
// hundred. Chunked at 30 (Firestore's "in" cap); scales with how many
// templates exist (bounded, slow-growing — tens, not thousands), not with
// candidate count, so it stays cheap even across the whole candidate base.
export async function getInterviewsForTemplates(templateIds: string[]): Promise<Interview[]> {
  const ids = [...new Set(templateIds)].filter(Boolean);
  if (ids.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
  const results = await Promise.all(chunks.map(chunk =>
    getDocs(query(collection(db, "interviews"), where("templateId", "in", chunk)))
  ));
  return results.flatMap(snap => snap.docs.map(d => ({ ...(d.data() as Interview), id: d.id })));
}

// Denormalizes the candidate's own external UserID (Candidate.uid, e.g.
// "STU-2024-001") onto the interview at creation time — same pattern as
// candidateName/candidateEmail already being snapshotted by callers, done
// centrally here so every creation path (direct scheduling, CSV/Sheet
// import) gets it consistently instead of relying on each call site to
// remember. A caller-supplied candidateUid (e.g. an import that already
// resolved the candidate) is left as-is, no extra read.
async function withCandidateUid<T extends { candidateId?: string; candidateUid?: string }>(
  data: T
): Promise<T> {
  if (data.candidateUid || !data.candidateId) return data;
  const candidateSnap = await getDoc(doc(db, "candidates", data.candidateId));
  const uid = candidateSnap.exists() ? (candidateSnap.data() as Candidate).uid : undefined;
  return uid ? { ...data, candidateUid: uid } : data;
}

// Denormalizes the template's own Program assignment (Template.program ->
// Program.id/name) onto the interview at creation time, same reasoning as
// withCandidateUid above — a direct-Firestore reader can then filter on an
// exact programName instead of guessing from the template's own display
// name, which isn't required to match its Program (see the "Frontend
// Development" / "Programming with Problem Solving (DSA)" case: both
// belong to the Academy program without being named "Academy ..."). A
// caller-supplied programId/programName is left as-is, no extra reads.
async function withProgramInfo<T extends {
  templateId?: string; programId?: string; programName?: string;
}>(data: T): Promise<T> {
  if (data.programId || data.programName || !data.templateId) return data;
  const templates = await getTemplates();
  const template = templates.find(t => t.id === data.templateId);
  if (!template?.program) return data;
  const programs = await getPrograms();
  const program = programs.find((p: Program) => p.id === template.program);
  return program ? { ...data, programId: program.id, programName: program.name } : { ...data, programId: template.program };
}

// Denormalizes the interviewer's CURRENT vendor membership (User.vendorId)
// onto the interview at write time — this is what lets a Vendor Dashboard's
// Firestore security rules check resource.data.vendorId directly against
// the caller's own vendorContactFor, without a second cross-document get()
// in the rule itself. Recomputed whenever interviewerId is set/changed, so
// reassigning an interview to a different interviewer keeps it in sync;
// intentionally NOT kept live-updated if an interviewer's own vendorId
// changes later — same "snapshot at the relevant moment" tradeoff
// candidateUid/programInfo above already make. See backfillVendorIdOnce for
// interviews created before this existed.
async function withVendorId<T extends { interviewerId?: string; vendorId?: string | null }>(
  data: T
): Promise<T> {
  if (!data.interviewerId) return data;
  const userSnap = await getDoc(doc(db, "users", data.interviewerId));
  const vendorId = userSnap.exists() ? (userSnap.data() as { vendorId?: string | null }).vendorId : null;
  return { ...data, vendorId: vendorId || null };
}

export async function createInterview(
  data: Omit<Interview, "id" | "status" | "createdAt"> & { status?: InterviewStatus }
): Promise<string> {
  const { status, ...rest } = data;
  // Enforced here too (not just in the UI) since this is the function every
  // scheduling path funnels through — direct admin scheduling and the
  // candidate-confirm-booking flow.
  const start = parseInterviewStart(rest.scheduledDate, rest.scheduledTime);
  if (start && start < new Date()) {
    throw new Error("Cannot schedule an interview in the past — please pick a future date and time.");
  }
  if (rest.scheduledDate) {
    const blocked = await findBlockedDateFor(rest.scheduledDate);
    if (blocked) {
      throw new Error(`This date is blocked${blocked.reason ? `: ${blocked.reason}` : ""}. Please choose another date.`);
    }
  }
  const ref = await addDoc(collection(db, "interviews"), {
    ...(await withVendorId(await withProgramInfo(await withCandidateUid(rest)))),
    status: status || "pending_acceptance",
    createdAt: new Date().toISOString(),
    // Set at creation too, so a brand-new interview is picked up by
    // "changed since lastSyncTime" syncs (Edge, Academy) without waiting
    // for its first edit.
    updatedAt: new Date().toISOString(),
  });
  pushToEdgeIfApplicable(ref.id);
  return ref.id;
}

export async function updateInterview(
  id: string,
  data: Partial<Omit<Interview, "id">>
): Promise<void> {
  // Mirrors createInterview's blocked-date guard — previously only enforced
  // when scheduling a brand-new interview, so an edit could freely move an
  // existing interview onto an admin-blocked date.
  if (data.scheduledDate) {
    const blocked = await findBlockedDateFor(data.scheduledDate);
    if (blocked) {
      throw new Error(`This date is blocked${blocked.reason ? `: ${blocked.reason}` : ""}. Please choose another date.`);
    }
  }
  // Only re-resolves vendorId when interviewerId is actually part of this
  // update (e.g. Reassign Interviewer) — skipped on every other edit so a
  // routine field change doesn't cost an extra read.
  const withVendor = data.interviewerId ? await withVendorId(data) : data;
  await updateDoc(doc(db, "interviews", id), {
    ...withVendor, updatedAt: new Date().toISOString(),
  });
  if (EDGE_RELEVANT_FIELDS.some(f => f in data)) pushToEdgeIfApplicable(id);
}

export async function deleteInterview(id: string): Promise<void> {
  await deleteDoc(doc(db, "interviews", id));
}

// Cancelled = no interview conducted = no scoring. Clears every
// feedback/scoring/attendance/recording field along with flipping status,
// so a cancelled interview can never carry stale ratings, a verdict, an AI
// report, or a completion timestamp into admin views, exports, or payment
// reconciliation — regardless of what it held before being cancelled.
export async function markInterviewCancelled(
  id: string,
  opts?: { reason?: string; cancelledBy?: "interviewer" | "admin" | "candidate" }
): Promise<void> {
  await updateDoc(doc(db, "interviews", id), {
    status: "cancelled",
    eventId: null,
    meetLink: "",
    feedback: deleteField(),
    feedbackDraft: deleteField(),
    aiReport: deleteField(),
    aiReportPending: false,
    aiReportPendingSince: deleteField(),
    meetingRecordingUrl: deleteField(),
    transcriptUrl: deleteField(),
    candidateJoined: deleteField(),
    attendanceMarkedAt: deleteField(),
    partialCompletionReason: deleteField(),
    cancelReason: opts?.reason || deleteField(),
    cancelledBy: opts?.cancelledBy || deleteField(),
    updatedAt: new Date().toISOString(),
  });
  pushToEdgeIfApplicable(id);
}

// Points the OLD, now-cancelled interview at whichever NEW interview the
// candidate just booked after a reschedule — only the forward link ("the
// new link"), never a reciprocal one on the new record, since the old
// interview never actually happened and the new one has nothing to
// reference back to. Best-effort and silent on no-match/failure: this is
// a traceability nicety for admin/candidate to follow "cancelled ->
// rescheduled to", not something a real booking should ever fail over.
export async function linkRescheduledInterview(
  candidateId: string,
  templateId: string,
  newInterviewId: string
): Promise<void> {
  if (!candidateId || !templateId) return;
  try {
    const snap = await getDocs(query(
      collection(db, "interviews"),
      where("candidateId", "==", candidateId),
      where("templateId", "==", templateId),
      where("status", "==", "cancelled"),
      where("rescheduleApproved", "==", true)
    ));
    // Most recently approved match that isn't already linked to something
    // — covers a candidate with more than one past reschedule for the
    // same template without re-pointing an earlier, already-resolved one.
    const match = snap.docs
      .map(d => ({ ...(d.data() as Interview), id: d.id }))
      .filter(iv => !iv.rescheduledTo)
      .sort((a, b) => (b.rescheduleApprovedAt || "").localeCompare(a.rescheduleApprovedAt || ""))[0];
    if (match) {
      await updateDoc(doc(db, "interviews", match.id), { rescheduledTo: newInterviewId });
    }
  } catch {
    // Best-effort — never block or fail the actual booking over this.
  }
}

export async function markCandidateAttendance(
  interviewId: string,
  joined: boolean
): Promise<void> {
  const update: Record<string, unknown> = {
    candidateJoined: joined,
    attendanceMarkedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (!joined) {
    update.status      = "no_show";
    update.nextNudgeAt = null;
    // Also reachable AFTER an interviewer already confirmed "Candidate
    // Joined" and started filling in the evaluation, then realized the
    // candidate never actually showed (see the interviewer-facing "undo" in
    // InterviewDetail.jsx) — a no-show shouldn't carry forward any
    // evaluation data, whether it's just an autosaved draft or an already-
    // submitted one. No-op in the normal (pre-evaluation) no-show path,
    // since neither field exists yet at that point.
    update.feedback      = deleteField();
    update.feedbackDraft = deleteField();
  }
  await updateDoc(doc(db, "interviews", interviewId), update);
  if (!joined) pushToEdgeIfApplicable(interviewId);
}

// Admin's direct "Mark No-show" (InterviewsPage.jsx) — same end state as
// markCandidateAttendance(id, false) above (no-show interview, no
// evaluation data), for the case where an admin marks it rather than the
// interviewer going through their own attendance gate. Previously a plain
// status update with no clearing, which meant whatever the interviewer had
// already entered/autosaved stayed attached to a no_show record.
export async function markInterviewNoShow(interviewId: string): Promise<void> {
  await updateDoc(doc(db, "interviews", interviewId), {
    status:             "no_show",
    candidateJoined:    false,
    attendanceMarkedAt: new Date().toISOString(),
    nextNudgeAt:        null,
    feedback:           deleteField(),
    feedbackDraft:      deleteField(),
    updatedAt:          new Date().toISOString(),
  });
  pushToEdgeIfApplicable(interviewId);
}

// A third outcome alongside no-show and partially-completed — the candidate
// DID join (unlike no-show), but left before there was enough to call it a
// real evaluation (unlike partially_completed). Feedback is optional here,
// unlike partially_completed's always-carries-one: `extraFields.feedback`,
// when the interviewer used the feedback form's own "Save as Candidate
// Drop-Off" button, carries however much they'd filled in before the
// candidate left; omitted entirely (the plain "nothing to evaluate"
// drop-off, reached without ever opening the form) clears any existing
// feedback/draft same as before. `reason` is the interviewer's own account
// of what happened (mandatory at the call site, enforced in the UI, not
// here), shown on admin views the same way partialCompletionReason already is.
export async function markInterviewDroppedOff(
  interviewId: string,
  reason: string,
  extraFields: Record<string, unknown> = {}
): Promise<void> {
  await updateDoc(doc(db, "interviews", interviewId), {
    status:             "dropped_off",
    dropOffReason:      reason,
    candidateJoined:    true,
    attendanceMarkedAt: new Date().toISOString(),
    nextNudgeAt:        null,
    feedback:           deleteField(),
    feedbackDraft:      deleteField(),
    updatedAt:          new Date().toISOString(),
    ...extraFields,
  });
  pushToEdgeIfApplicable(interviewId);
}

// Admin-only recovery for the "candidate was marked no-show but then
// actually joined late" edge case. Resets status back to "scheduled" and
// clears the attendance fields so the interviewer's own "Did the candidate
// join?" gate reappears exactly as if it had never been answered — the
// interviewer then confirms attendance and proceeds through the normal
// feedback flow themselves, with no separate interviewer-facing undo UI
// needed. See handleReopenNoShow in InterviewsPage.jsx.
export async function reopenNoShowInterview(interviewId: string): Promise<void> {
  await updateDoc(doc(db, "interviews", interviewId), {
    status:              "scheduled",
    candidateJoined:     null,
    attendanceMarkedAt:  null,
    // Feedback is now due from TODAY, not the interview's original (likely
    // long-past) scheduledDate — see feedbackDeadlineBaseDate's own comment
    // in utils/feedbackDeadline.js.
    feedbackDeadlineBaseDate: todayIsoIST(),
    updatedAt:           new Date().toISOString(),
  });
  pushToEdgeIfApplicable(interviewId);
}

// Admin-only recovery for "the candidate cancelled before the panelist
// could submit feedback" — e.g. a candidate who cancelled right at/after
// the interview specifically to dodge a bad evaluation. markInterviewCancelled
// wipes feedback/feedbackDraft outright and the "Add Feedback" action is
// gated on status !== "cancelled", so there was nothing left for an admin
// to do about a conducted-but-uncaptured interview before this existed.
// Reopening can't recover feedback that was never actually submitted —
// there's nothing to restore — it just resets status back to "scheduled"
// and the attendance gate (same shape as reopenNoShowInterview above) so
// the panelist can go through the normal confirm-attendance + feedback
// flow themselves. Also clears the now-stale cancellation metadata, and
// rescheduledTo in case this interview had ALSO been superseded by a
// reschedule — reopening explicitly means "no, this one still stands."
// See handleReopenCancelled in InterviewsPage.jsx.
export async function reopenCancelledInterview(interviewId: string): Promise<void> {
  await updateDoc(doc(db, "interviews", interviewId), {
    status:             "scheduled",
    cancelledBy:        deleteField(),
    cancelReason:       deleteField(),
    rescheduledTo:      deleteField(),
    candidateJoined:    null,
    attendanceMarkedAt: null,
    feedbackDeadlineBaseDate: todayIsoIST(),
    updatedAt:          new Date().toISOString(),
  });
  pushToEdgeIfApplicable(interviewId);
}

// Admin-only recovery for "this wasn't really a drop-off, there's more to
// evaluate than I first thought" — same shape as reopenNoShowInterview/
// reopenCancelledInterview above. Resets status back to "scheduled" and the
// attendance gate so the panelist goes through confirm-attendance + the
// normal feedback flow themselves, clearing the now-stale dropOffReason.
// See handleReopenDroppedOff in InterviewsPage.jsx.
export async function reopenDroppedOffInterview(interviewId: string): Promise<void> {
  await updateDoc(doc(db, "interviews", interviewId), {
    status:             "scheduled",
    dropOffReason:      deleteField(),
    candidateJoined:    null,
    attendanceMarkedAt: null,
    feedbackDeadlineBaseDate: todayIsoIST(),
    updatedAt:          new Date().toISOString(),
  });
  pushToEdgeIfApplicable(interviewId);
}

export async function saveFeedbackDraft(id: string, feedback: Record<string, unknown>): Promise<void> {
  await updateDoc(doc(db, "interviews", id), {
    feedback: { ...feedback, submittedAt: new Date().toISOString() },
    updatedAt: new Date().toISOString(),
  });
  pushToEdgeIfApplicable(id);
}

// Autosaved, unvalidated in-progress evaluation input — distinct from `feedback`,
// which only ever holds a validated, explicitly-submitted evaluation.
export async function saveFeedbackAutoDraft(id: string, draftData: Record<string, unknown>): Promise<void> {
  await updateDoc(doc(db, "interviews", id), {
    feedbackDraft: { ...draftData, savedAt: new Date().toISOString() },
  });
}

export async function clearFeedbackAutoDraft(id: string): Promise<void> {
  await updateDoc(doc(db, "interviews", id), {
    feedbackDraft: deleteField(),
  });
}

async function pushToAcademyIfApplicable(interviewId: string) {
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return;
    await fetch("/api/push-academy-feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ interviewId }),
    });
  } catch (err) {
    console.error("Failed to push completed interview to Academy Nexus:", err);
  }
}

// Automatic Edge results sync: sends this interview's CURRENT result to the
// Edge portal (POST /api/push-edge-result, served by api/sync/edge-results.js). Called after every write that
// can change what Edge shows — status, feedback, recording/transcript link.
// Fire-and-forget: the server decides whether it's an Edge 2.0 interview
// (others are skipped), and a missed push is recovered by Edge's own
// "Sync results" button (api/sync/edge-results.js), so a failure here
// never blocks the action that triggered it.
const EDGE_RELEVANT_FIELDS = ["status", "feedback", "meetingRecordingUrl", "transcriptUrl", "templateId", "candidateUid"];

function pushToEdgeIfApplicable(interviewId: string) {
  (async () => {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) return;
    await fetch("/api/push-edge-result", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ interviewId }),
    });
  })().catch(err => console.error("Failed to push interview result to Edge:", err));
}

export interface ScheduleInterviewResult {
  meetLink: string;
  eventId: string;
  alreadyScheduled?: boolean;
  inProgress?: boolean;
  hostManagementWarning?: string;
}

const SCHEDULE_LOCK_TTL_MS = 3 * 60 * 1000;

// True when the failure means "we don't know whether the Calendar event got
// created" (timeout / dropped connection) rather than "Apps Script said it
// failed". Only in the second case is it safe to release the lock for an
// immediate retry.
function isAmbiguousScheduleError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return err instanceof TypeError || msg.includes("timed out");
}

// Creates the Calendar event + Meet link for an interview and saves it onto
// the interview doc, from the browser via the Apps Script web app. Used by
// the interviewer's Accept click and the admin's Send Invite/retry.
//
// Two things keep it from producing the "event exists but no link" and
// "two invites" problems it used to:
//  - a Firestore-transaction lock (scheduleStartedAt) taken BEFORE calling
//    Apps Script, so a double-click, or an Accept racing an admin's Send
//    Invite, can never both create an event;
//  - the interviewId goes to Apps Script, whose schedule action writes the
//    link straight to this interview itself — so the link is saved even if
//    this tab closes or the response never makes it back here.
export async function scheduleInterviewMeet(interviewId: string): Promise<ScheduleInterviewResult> {
  const ref = doc(db, "interviews", interviewId);

  const claim = await runTransaction(db, async (txn) => {
    const snap = await txn.get(ref);
    if (!snap.exists()) throw new Error("Interview not found.");
    const data: any = { id: snap.id, ...snap.data() };
    if (data.eventId || data.meetLink) return { kind: "already" as const, iv: data };
    const startedAt = data.scheduleStartedAt ? new Date(data.scheduleStartedAt).getTime() : 0;
    if (startedAt && Date.now() - startedAt < SCHEDULE_LOCK_TTL_MS) return { kind: "in_progress" as const, iv: data };
    txn.update(ref, { scheduleStartedAt: new Date().toISOString() });
    return { kind: "claimed" as const, iv: data };
  });

  if (claim.kind === "already") {
    return { meetLink: claim.iv.meetLink || "", eventId: claim.iv.eventId || "", alreadyScheduled: true };
  }
  if (claim.kind === "in_progress") {
    return { meetLink: "", eventId: "", inProgress: true };
  }
  const iv = claim.iv;

  const [{ callAppsScript }, { sendInviteConfirmationEmails }] = await Promise.all([
    import("../lib/appsScript"),
    import("../utils/inviteEmails"),
  ]);

  let result: any;
  try {
    result = await callAppsScript(
      import.meta.env.VITE_APPS_SCRIPT_URL,
      import.meta.env.VITE_APPS_SCRIPT_SECRET,
      {
        action:           "schedule",
        interviewId,
        candidateEmail:   iv.candidateEmail,
        interviewerEmail: iv.interviewerEmail,
        candidateName:    iv.candidateName,
        interviewerName:  iv.interviewerName,
        round:            iv.round,
        date:             iv.scheduledDate,
        startTime:        iv.scheduledTime,
        durationMinutes:  iv.duration || 60,
      },
      60000,
    );
  } catch (err) {
    // Definite failure → nothing was created, free the lock so a retry works
    // right away. Ambiguous (timeout/network) → the event may exist and
    // Apps Script may still be about to save its link, so keep the lock; it
    // expires on its own.
    if (!isAmbiguousScheduleError(err)) {
      await updateDoc(ref, { scheduleStartedAt: deleteField() }).catch(() => {});
    }
    throw err;
  }

  let meetLink: string = result.meetLink || "";
  // Google creates a Calendar event's Meet room asynchronously, so the
  // insert response can come back with an event id but no link yet — the
  // "invite went out, link never showed up" case. Ask for it again before
  // saving, so the interview isn't left as "invite sent" with an empty link.
  if (!meetLink && result.eventId) {
    meetLink = await fetchMeetLinkForEvent(interviewId, result.eventId);
  }

  // Persisted here, not just returned — every caller (self-book's
  // auto-confirm, admin's manual confirm/resend, interviewer Accept) used
  // to only console.error this, so an admin had no way to ever discover a
  // co-host grant failed unless they happened to be watching the browser
  // console at that exact moment. Now it's trackable from the Interviews
  // page itself (see the "Meet" column's warning badge) for someone to go
  // grant co-host access by hand in the Calendar event — cleared on the
  // next successful schedule/resend in case a retry fixes it.
  await updateDoc(ref, {
    meetLink,
    eventId: result.eventId || "",
    recallBotId: result.recallBotId || "",
    inviteSentAt: new Date().toISOString(),
    scheduleStartedAt: deleteField(),
    hostManagementWarning: result.hostManagementWarning || deleteField(),
    updatedAt: new Date().toISOString(),
  });
  if (meetLink) await sendInviteConfirmationEmails(iv, meetLink);
  return { meetLink, eventId: result.eventId || "", hostManagementWarning: result.hostManagementWarning };
}

// Looks up the Meet link of an already-created Calendar event via Apps
// Script's "getMeetLink" action (which waits for Google to finish creating
// it), retrying a few times. Returns "" if it still isn't there — or if the
// deployed script predates that action — rather than throwing, so callers
// can decide how to tell the user.
export async function fetchMeetLinkForEvent(interviewId: string, eventId: string, attempts = 3): Promise<string> {
  const { callAppsScript } = await import("../lib/appsScript");
  for (let i = 0; i < attempts; i++) {
    try {
      const res: any = await callAppsScript(
        import.meta.env.VITE_APPS_SCRIPT_URL,
        import.meta.env.VITE_APPS_SCRIPT_SECRET,
        { action: "getMeetLink", eventId, interviewId },
        30000,
      );
      if (res.meetLink) return res.meetLink as string;
    } catch (err) {
      console.error("getMeetLink failed:", err);
      if (err instanceof Error && err.message.includes("Unknown action")) return "";
    }
    await new Promise(r => setTimeout(r, 3000));
  }
  return "";
}

// Admin "Refresh Meet Link": saves the link onto an interview whose invite
// exists but whose link never got stored.
export async function refreshMeetLink(interviewId: string, eventId: string): Promise<string> {
  const link = await fetchMeetLinkForEvent(interviewId, eventId, 2);
  if (link) await updateDoc(doc(db, "interviews", interviewId), { meetLink: link, updatedAt: new Date().toISOString() });
  return link;
}

// Shared choke point behind both markInterviewCompleted and
// markInterviewPartiallyCompleted below — every path that can complete an
// interview (feedback submission, the interviewer's Mark as
// Completed/Partially Completed buttons, admin feedback edits, CSV/Sheet
// import) must funnel through one of those two so aiReportPending and the
// Academy Nexus push never get forgotten on a new code path.
// aiReportPending is what the Apps Script sweep queries on instead of
// rescanning every completed interview — a partial completion still gets a
// recording/transcript/AI report generated where one exists.
async function completeInterview(
  id: string,
  status: "completed" | "partially_completed",
  extraFields: Record<string, unknown> = {}
): Promise<void> {
  const ref = doc(db, "interviews", id);
  // Computed exactly once, right here, and frozen onto the interview from
  // here on — see the normalizedScore/finalStatus comment in types.ts for
  // why this must never be re-derived later from whatever the template's
  // rules happen to say "today". Reads the existing doc because
  // extraFields doesn't always carry a fresh feedback object (the
  // interviewer's own "Mark as Completed" button calls this with none —
  // feedback was already saved moments earlier by a separate submitFeedback
  // call) — this is the one place that has to work either way.
  let scoringFields: Record<string, unknown> = {};
  if (status === "completed") {
    const snap = await getDoc(ref);
    const existing = (snap.exists() ? snap.data() : {}) as Interview;
    const incomingFeedback = (extraFields as { feedback?: { finalVerdict?: number | null } }).feedback;
    const finalVerdict = incomingFeedback?.finalVerdict ?? existing.feedback?.finalVerdict;
    const templateId = existing.templateId;
    if (finalVerdict != null && templateId) {
      const rule = await getActiveScoringRule(templateId);
      if (rule) scoringFields = computeScoringFields(finalVerdict, rule);
    }
  }
  await updateDoc(ref, {
    ...extraFields,
    ...scoringFields,
    status,
    aiReportPending: true,
    aiReportPendingSince: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  pushToAcademyIfApplicable(id);
  pushToEdgeIfApplicable(id);
}

export async function markInterviewCompleted(
  id: string,
  extraFields: Record<string, unknown> = {}
): Promise<void> {
  await completeInterview(id, "completed", extraFields);
}

// `reason` is mandatory at the call site (enforced in the UI, not here) —
// carried through to admin views and the Download Feedback export for
// payment reconciliation / audit purposes.
export async function markInterviewPartiallyCompleted(
  id: string,
  reason: string,
  extraFields: Record<string, unknown> = {}
): Promise<void> {
  await completeInterview(id, "partially_completed", { ...extraFields, partialCompletionReason: reason });
}

// Admin correction after auditing the recording/transcript — e.g. a
// panelist marked "Completed" but the call only ran a few minutes before
// the candidate dropped. Deliberately minimal and distinct from
// completeInterview (a fresh completion, which re-triggers AI report
// generation + the Academy push) and markInterviewCancelled (a LIVE
// cancellation, which deletes feedback/recording/transcript and frees the
// slot). This never touches any of that — feedback, recording, transcript
// and the AI report are the evidence the correction was based on, and
// deleting them here would destroy the audit trail.
// "scheduled" is also a valid target — the escape hatch for an interview
// stuck on pending_acceptance that already has a working Meet link (see
// importScheduledInterview) or otherwise just needs a manual nudge past
// the interviewer's Accept gate.
export async function correctInterviewStatus(
  id: string,
  newStatus: "scheduled" | "partially_completed" | "cancelled" | "no_show" | "dropped_off",
  reason: string
): Promise<void> {
  const fields: Record<string, unknown> = {
    status: newStatus,
    auditCorrectionReason: reason,
    auditCorrectedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (newStatus === "partially_completed") fields.partialCompletionReason = reason;
  if (newStatus === "dropped_off") fields.dropOffReason = reason;
  await updateDoc(doc(db, "interviews", id), fields);
  pushToEdgeIfApplicable(id);
}

export async function submitFeedback(id: string, feedback: Record<string, unknown>): Promise<void> {
  await markInterviewCompleted(id, {
    feedback: { ...feedback, submittedAt: new Date().toISOString() },
  });
}

// One-time, self-guarding backfill so interviews completed BEFORE
// aiReportPending existed (see markInterviewCompleted above) still get
// picked up by the Apps Script sweep automatically, instead of only newly-
// completed interviews benefiting — matches what backfillAiReportPending_()
// in Code.gs does, but runs itself from the client so it doesn't depend on
// anyone manually running that Apps Script function.
//
// Guarded by a settings/aiReportBackfill marker doc so the (potentially
// large) status=="completed" query only ever runs once total, not once per
// admin session — re-running that query on every page load would reproduce
// the exact unbounded-read problem this whole aiReportPending mechanism was
// built to avoid. Only touches interviews that have literally never been
// considered (aiReportPendingSince still unset) — one that already tried
// and gave up (see GIVE_UP_AFTER_DAYS in Code.gs) is left alone rather than
// being re-queued forever.
export async function backfillAiReportPendingOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "aiReportBackfill");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const snap = await getDocs(query(collection(db, "interviews"), where("status", "==", "completed")));
  const now = new Date().toISOString();
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !data.aiReport && data.aiReportPendingSince == null;
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    targets.slice(i, i + 450).forEach(d => {
      const data = d.data() as Interview;
      batch.update(d.ref, {
        aiReportPending: true,
        aiReportPendingSince: data.createdAt || now,
      });
    });
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: now, count: targets.length });
}

// One-time, self-guarding cleanup for cancelled interviews that were
// carrying stale scoring data from BEFORE markInterviewCancelled existed
// (the old Cancel action only cleared eventId/meetLink, so an interview
// completed-and-scored and then later cancelled kept its feedback/aiReport/
// verdict). Same settings-marker-doc guard as backfillAiReportPendingOnce —
// runs the status=="cancelled" query exactly once total, not per session.
export async function clearCancelledInterviewScoringOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "cancelledScoringCleanup");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const snap = await getDocs(query(collection(db, "interviews"), where("status", "==", "cancelled")));
  const now = new Date().toISOString();
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !!(data.feedback || data.aiReport || data.meetingRecordingUrl || data.transcriptUrl || data.candidateJoined != null);
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    targets.slice(i, i + 450).forEach(d => {
      batch.update(d.ref, {
        feedback: deleteField(),
        feedbackDraft: deleteField(),
        aiReport: deleteField(),
        aiReportPending: false,
        aiReportPendingSince: deleteField(),
        meetingRecordingUrl: deleteField(),
        transcriptUrl: deleteField(),
        candidateJoined: deleteField(),
        attendanceMarkedAt: deleteField(),
        partialCompletionReason: deleteField(),
        updatedAt: now,
      });
    });
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: now, count: targets.length });
}

// One-time, self-guarding cleanup for the same kind of stale-scoring issue
// as clearCancelledInterviewScoringOnce above, but for no_show — before
// handleMarkNoShow (admin's InterviewsPage) was fixed to clear feedback
// itself, marking an interview no-show left whatever evaluation had
// already been entered/autosaved sitting right next to a status that says
// nobody showed up. Skips any record with auditCorrectionReason set — an
// admin using "Correct Status (Audit)" to mark no_show deliberately keeps
// feedback/recording as the evidence that correction was based on, and
// this must never touch that.
export async function clearNoShowInterviewScoringOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "noShowScoringCleanup");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const snap = await getDocs(query(collection(db, "interviews"), where("status", "==", "no_show")));
  const now = new Date().toISOString();
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !data.auditCorrectionReason && !!(data.feedback || data.feedbackDraft);
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    targets.slice(i, i + 450).forEach(d => {
      batch.update(d.ref, {
        feedback: deleteField(),
        feedbackDraft: deleteField(),
        updatedAt: now,
      });
    });
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: now, count: targets.length });
}

// One-time, self-guarding cleanup for the "Feedback Overdue before the
// interview even happened" bug: reopenNoShow/Cancelled/DroppedOff stamp
// feedbackDeadlineBaseDate to the reopen date, and until InterviewsPage's
// handleSave was fixed to clear it on a date change, a reopened interview
// that was then rescheduled (in-place, via the Edit modal) to a genuinely
// future date kept being judged against that old, now-stale base date —
// showing "Feedback Overdue" for a "scheduled" interview still weeks away.
// Clears feedbackDeadlineBaseDate wherever it's earlier than the
// interview's own scheduledDate (both plain "YYYY-MM-DD" strings, so a
// direct compare is enough), letting isFeedbackOverdue fall back to
// scheduledDate itself. See feedbackDeadlineBaseDate's own comment in
// utils/feedbackDeadline.js.
export async function clearStaleFeedbackDeadlineBaseDateOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "staleFeedbackDeadlineBaseDateCleanup");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const snap = await getDocs(query(collection(db, "interviews"), where("status", "==", "scheduled")));
  const now = new Date().toISOString();
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !!data.feedbackDeadlineBaseDate && !!data.scheduledDate && data.feedbackDeadlineBaseDate < data.scheduledDate;
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    targets.slice(i, i + 450).forEach(d => {
      batch.update(d.ref, {
        feedbackDeadlineBaseDate: deleteField(),
        updatedAt: now,
      });
    });
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: now, count: targets.length });
}

// One-time, self-guarding backfill so interviews whose feedback was saved
// BEFORE materializeFeedback started baking descriptor text onto
// feedback.domains (see attachDescriptors in templateEngine.js) get it too.
// Needed because at least one downstream consumer (Academy Nexus) reads
// feedback.domains straight off Firestore via its own service account,
// bypassing our API entirely — descriptors have to live on the document
// itself for every interview, not just ones submitted after this shipped.
// Same settings-marker-doc guard as the backfills above — runs its
// (potentially large) completed/partially_completed query exactly once
// total, not once per admin session. Only rewrites feedback.domains (via
// attachDescriptors, which is purely additive) — leaves every other
// feedback field, and any interview whose template can no longer be found
// (deleted/renamed since), untouched.
export async function backfillFeedbackDescriptorsOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "feedbackDescriptorsBackfill");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const [templates, integrity] = await Promise.all([getTemplates(), getInterviewIntegrity()]);
  const templateById = new Map(
    templates.map(t => [t.id, withIntegrityDomain(t, integrity.domainFields)])
  );

  const snap = await getDocs(
    query(collection(db, "interviews"), where("status", "in", ["completed", "partially_completed"]))
  );
  const targets = snap.docs.filter(d => !!(d.data() as Interview).feedback?.domains);

  let updated = 0;
  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    let batchHasWrites = false;

    for (const d of targets.slice(i, i + 450)) {
      const data = d.data() as Interview;
      const template = templateById.get(data.templateId || "");
      if (!template) continue;

      const domains = data.feedback!.domains!;
      const merged = { ...domains };
      let changed = false;
      for (const domain of template.domains) {
        const domainData = domains[domain.id];
        if (!domainData) continue;
        const withDescriptors = attachDescriptors(domainData, domain);
        if (withDescriptors !== domainData) {
          merged[domain.id] = withDescriptors;
          changed = true;
        }
      }
      if (!changed) continue;

      batch.update(d.ref, { "feedback.domains": merged });
      batchHasWrites = true;
      updated++;
    }

    if (batchHasWrites) await batch.commit();
  }

  await setDoc(markerRef, { completedAt: new Date().toISOString(), count: updated });
}

// One-time, self-guarding backfill so interviews created BEFORE
// withCandidateUid (above) started snapshotting Candidate.uid onto the
// interview doc get it too — same reasoning as
// backfillFeedbackDescriptorsOnce just above: Academy Nexus reads
// interview docs straight off Firestore via its own service account, so a
// field only present on newly-created interviews never reaches historical
// ones on its own. Same settings-marker-doc guard, runs once total.
export async function backfillCandidateUidOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "candidateUidBackfill");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const candidates = await getCandidates();
  const uidByCandidateId = new Map<string, string>(
    candidates.filter(c => !!c.uid).map(c => [c.id, c.uid as string])
  );

  const snap = await getDocs(collection(db, "interviews"));
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !data.candidateUid && !!data.candidateId && uidByCandidateId.has(data.candidateId);
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    for (const d of targets.slice(i, i + 450)) {
      const data = d.data() as Interview;
      batch.update(d.ref, { candidateUid: uidByCandidateId.get(data.candidateId) });
    }
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: new Date().toISOString(), count: targets.length });
}

// One-time, self-guarding backfill so interviews created BEFORE
// withProgramInfo (above) started snapshotting the template's Program
// assignment onto the interview doc get it too — same reasoning as the two
// backfills above. Same settings-marker-doc guard, runs once total.
export async function backfillProgramInfoOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "programInfoBackfill");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const [templates, programs] = await Promise.all([getTemplates(), getPrograms()]);
  const programById = new Map(programs.map(p => [p.id, p]));
  const programByTemplateId = new Map(
    templates
      .filter(t => t.program && programById.has(t.program))
      .map(t => [t.id, programById.get(t.program as string) as Program])
  );

  const snap = await getDocs(collection(db, "interviews"));
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !data.programId && !!data.templateId && programByTemplateId.has(data.templateId);
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    for (const d of targets.slice(i, i + 450)) {
      const data = d.data() as Interview;
      const program = programByTemplateId.get(data.templateId as string) as Program;
      batch.update(d.ref, { programId: program.id, programName: program.name });
    }
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: new Date().toISOString(), count: targets.length });
}

// One-time, self-guarding backfill for interviews created BEFORE
// withVendorId (above) started snapshotting the interviewer's vendor
// membership onto the interview doc — needed for the Vendor Dashboard's
// Firestore rules to correctly scope these older interviews too, not just
// ones scheduled after this existed. Same settings-marker-doc guard as the
// backfills above, runs once total.
export async function backfillVendorIdOnce(): Promise<void> {
  const markerRef = doc(db, "settings", "vendorIdBackfill");
  const markerSnap = await getDoc(markerRef);
  if (markerSnap.exists()) return;

  const usersSnap = await getDocs(collection(db, "users"));
  const vendorIdByUserId = new Map<string, string>(
    usersSnap.docs
      .filter(d => !!(d.data() as { vendorId?: string | null }).vendorId)
      .map(d => [d.id, (d.data() as { vendorId?: string }).vendorId as string])
  );

  const snap = await getDocs(collection(db, "interviews"));
  const targets = snap.docs.filter(d => {
    const data = d.data() as Interview;
    return !data.vendorId && !!data.interviewerId && vendorIdByUserId.has(data.interviewerId);
  });

  for (let i = 0; i < targets.length; i += 450) {
    const batch = writeBatch(db);
    for (const d of targets.slice(i, i + 450)) {
      const data = d.data() as Interview;
      batch.update(d.ref, { vendorId: vendorIdByUserId.get(data.interviewerId as string) });
    }
    await batch.commit();
  }

  await setDoc(markerRef, { completedAt: new Date().toISOString(), count: targets.length });
}

export async function importScheduledInterview(
  data: Omit<Interview, "id" | "status" | "feedback" | "candidateJoined" | "attendanceMarkedAt" | "questionsAsked" | "questionRemarks" | "createdAt" | "updatedAt">
): Promise<string> {
  const ref = await addDoc(collection(db, "interviews"), {
    ...(await withVendorId(await withProgramInfo(await withCandidateUid(data)))),
    // A row that already carries a real meeting link was already locked in
    // outside this app (e.g. set up directly in Calendar/the source sheet)
    // — there's nothing left for an interviewer to "accept," so defaulting
    // it to pending_acceptance anyway left it stuck showing a working Join
    // Meet link next to a status that implied nobody had agreed to it yet.
    status: data.meetLink ? "scheduled" : "pending_acceptance",
    candidateJoined: false,
    questionsAsked: [],
    questionRemarks: {},
    importedFromSheet: true,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  pushToEdgeIfApplicable(ref.id);
  return ref.id;
}

// A non-empty partialCompletionReason imports the row as partially completed
// (see buildFeedbackFromCSV in services/import.service.js).
export async function importCompletedInterview(
  data: Omit<Interview, "id" | "status" | "candidateJoined" | "attendanceMarkedAt" | "questionsAsked" | "questionRemarks" | "createdAt" | "updatedAt">,
  partialCompletionReason: string | null = null
): Promise<string> {
  const ref = await addDoc(collection(db, "interviews"), {
    ...(await withVendorId(await withProgramInfo(await withCandidateUid(data)))),
    status: partialCompletionReason ? "partially_completed" : "completed",
    ...(partialCompletionReason ? { partialCompletionReason } : {}),
    candidateJoined: true,
    attendanceMarkedAt: new Date().toISOString(),
    questionsAsked: [],
    questionRemarks: {},
    importedFromSheet: true,
    // No recording/transcript link yet (imported rows can carry one already,
    // via meetingRecordingUrl in `data`) — let the sweep try to find one.
    aiReportPending: !data.meetingRecordingUrl,
    aiReportPendingSince: new Date().toISOString(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  pushToEdgeIfApplicable(ref.id);
  return ref.id;
}

export function subscribeToInterviews(callback: (interviews: Interview[]) => void): () => void {
  const q = query(collection(db, "interviews"), orderBy("scheduledDate", "desc"));
  return onSnapshot(
    q,
    snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview))),
    err => reportFirestoreListenerError("interviews", err)
  );
}

// Scoped to [dateFrom, dateTo] (inclusive, "YYYY-MM-DD") — the admin
// Interviews page's default live subscription, so it only ever reads the
// selected date window instead of the whole collection. scheduledDate is a
// plain string field, so a range query on it needs no composite index (a
// single inequality/orderBy on the SAME field is covered by the automatic
// single-field index). Callers needing full history for something specific
// (e.g. CSV-import duplicate detection) should use a one-off getAllInterviews()
// call instead of widening this subscription.
export function subscribeToInterviewsInDateRange(
  dateFrom: string,
  dateTo: string,
  callback: (interviews: Interview[]) => void
): () => void {
  const q = query(
    collection(db, "interviews"),
    where("scheduledDate", ">=", dateFrom),
    where("scheduledDate", "<=", dateTo),
    orderBy("scheduledDate", "desc")
  );
  return onSnapshot(
    q,
    snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview))),
    err => reportFirestoreListenerError("interviews", err)
  );
}

// Unscoped by date range (unlike subscribeToInterviewsInDateRange above) —
// a student can flag a reschedule request (see requestReschedule in
// api/sso-handler.js) for an interview scheduled well outside whatever date
// window an admin happens to have the Interviews page set to, so this needs
// its own always-on query to surface them (badge on the Interviews nav item
// + the "Reschedule Requested" quick filter on InterviewsPage.jsx), the
// same way usePendingScheduleInvites already does for candidate bookings.
export function subscribeToRescheduleRequestedInterviews(
  callback: (interviews: Interview[]) => void
): () => void {
  const q = query(
    collection(db, "interviews"),
    where("rescheduleRequested", "==", true)
  );
  return onSnapshot(
    q,
    snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview))),
    err => reportFirestoreListenerError("interviews:rescheduleRequested", err)
  );
}

// Live single-interview subscription — used by the Interviewer Portal's
// interview-detail page so an admin's edit (reschedule, panelist swap, etc.)
// shows up immediately instead of only on the next page load.
export function subscribeToInterview(id: string, callback: (interview: Interview | null) => void): () => void {
  return onSnapshot(
    doc(db, "interviews", id),
    snap => callback(snap.exists() ? { id: snap.id, ...snap.data() } as Interview : null),
    err => reportFirestoreListenerError("interview", err)
  );
}

export function subscribeToInterviewerInterviews(
  interviewerEmail: string,
  interviewerId: string | undefined,
  callback: (interviews: Interview[]) => void
): () => void {
  // Matched by account ID when we have it, so changing someone's email never
  // hides their interviews. Email is still matched too, for older records
  // created before interviewerId was stored on each interview.
  let byIdDocs: Interview[] = [];
  let byEmailDocs: Interview[] = [];
  const emit = () => {
    const merged = new Map<string, Interview>();
    [...byIdDocs, ...byEmailDocs].forEach(i => merged.set(i.id, i));
    const docs = [...merged.values()];
    docs.sort((a, b) => (b.scheduledDate || "").localeCompare(a.scheduledDate || ""));
    callback(docs);
  };
  const toDocs = (snap: { docs: { id: string; data: () => Record<string, unknown> }[] }) =>
    snap.docs.map(d => ({ id: d.id, ...d.data() } as Interview));
  const onErr = (err: unknown) => reportFirestoreListenerError("interviewerInterviews", err);

  const unsubs: (() => void)[] = [];
  if (interviewerId) {
    unsubs.push(onSnapshot(
      query(collection(db, "interviews"), where("interviewerId", "==", interviewerId)),
      snap => { byIdDocs = toDocs(snap); emit(); },
      onErr
    ));
  }
  unsubs.push(onSnapshot(
    query(collection(db, "interviews"), where("interviewerEmail", "==", interviewerEmail)),
    snap => { byEmailDocs = toDocs(snap); emit(); },
    onErr
  ));
  return () => unsubs.forEach(u => u());
}

export async function archiveInterview(id: string): Promise<void> {
  await updateDoc(doc(db, "interviews", id), {
    archived: true,
    archivedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

export async function unarchiveInterview(id: string): Promise<void> {
  await updateDoc(doc(db, "interviews", id), {
    archived: false,
    archivedAt: null,
    updatedAt: new Date().toISOString(),
  });
}

export async function logInterviewHistory(
  interviewId: string,
  entry: Omit<InterviewHistoryEntry, "id" | "changedAt">
): Promise<void> {
  if (!entry.changes.length) return; // nothing actually changed — don't log a no-op entry
  await addDoc(collection(db, "interviews", interviewId, "history"), {
    ...entry,
    changedAt: new Date().toISOString(),
  });
}

export async function getInterviewHistory(interviewId: string): Promise<InterviewHistoryEntry[]> {
  const snap = await getDocs(query(
    collection(db, "interviews", interviewId, "history"),
    orderBy("changedAt", "desc")
  ));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as InterviewHistoryEntry));
}

export async function getCandidateAskedQuestions(
  candidateId: string,
  excludeInterviewId: string | null = null
): Promise<Set<string>> {
  const snap = await getDocs(query(
    collection(db, "interviews"),
    where("candidateId", "==", candidateId)
  ));
  const questionIds = new Set<string>();
  snap.docs.forEach(d => {
    if (excludeInterviewId && d.id === excludeInterviewId) return;
    (d.data().questionsAsked as (string | { questionId: string })[] || []).forEach(q => {
      if (typeof q === "string") questionIds.add(q);
      else if (q?.questionId) questionIds.add(q.questionId);
    });
  });
  return questionIds;
}
