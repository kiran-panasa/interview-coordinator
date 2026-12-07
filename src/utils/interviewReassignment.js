import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase";
import { getAvailableSlots, freeSlotsForInterview, bookSlotsForInterview } from "../api/availability";
import { updateInterview, createInterview, logInterviewHistory, fetchMeetLinkForEvent } from "../api/interviews";
import { createNotification } from "../api/notifications";
import { collapseSlotsByDurationGrouped, mergeSlotsAcrossInterviewers } from "./slotAvailability";
import { callAppsScript } from "../lib/appsScript";
import { formatDate, formatTimeLabel, timeToMinutes, toInterviewDateTime } from "./dates";

const APPS_SCRIPT_URL    = import.meta.env.VITE_APPS_SCRIPT_URL;
const APPS_SCRIPT_SECRET = import.meta.env.VITE_APPS_SCRIPT_SECRET;

// Cancels the old calendar event (if any) and creates a fresh one with the
// NEW interviewer as attendee, same Apps Script actions scheduleInterviewMeet
// (api/interviews.ts) uses — duplicated rather than reused because that
// function always sends a "your interview is confirmed" email on success,
// and a reassignment must stay silent to the candidate. Best-effort: a
// calendar failure here never blocks the reassignment itself (the
// interviewerId swap already happened) — it just leaves eventId/meetLink
// blank for someone to sort out by hand, same as any other calendar sync
// failure elsewhere in this app.
async function regenerateCalendarEvent(interview, newInterviewer) {
  if (!APPS_SCRIPT_URL) return { eventId: "", meetLink: "" };
  if (interview.eventId) {
    await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, { action: "cancel", eventId: interview.eventId }).catch(() => {});
  }
  try {
    const result = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action:           "schedule",
      interviewId:      interview.id,
      candidateEmail:   interview.candidateEmail,
      interviewerEmail: newInterviewer.email,
      candidateName:    interview.candidateName,
      interviewerName:  newInterviewer.name,
      round:            interview.round || interview.templateName,
      date:             interview.scheduledDate,
      startTime:        interview.scheduledTime,
      durationMinutes:  interview.duration || 60,
    }, 60000);
    let meetLink = result.meetLink || "";
    if (!meetLink && result.eventId) {
      meetLink = await fetchMeetLinkForEvent(interview.id, result.eventId).catch(() => "");
    }
    return { eventId: result.eventId || "", meetLink };
  } catch {
    return { eventId: "", meetLink: "" };
  }
}

// Same eligibility rule as findSkillMatchedInterviewerIds in
// api/sso-handler.js (Required Skills + an explicit hand-picked interviewer
// list combine, never add unqualified exceptions on top of each other) —
// duplicated here rather than imported since that one lives in a serverless
// function, not something this client-side code can import. Returns null
// for "no restriction, every active interviewer is eligible."
export async function getEligibleInterviewerIds(template) {
  const explicitIds = template?.interviewerIds?.length ? template.interviewerIds : null;
  if (!template?.skills?.length) return explicitIds;
  const snap = await getDocs(query(
    collection(db, "users"),
    where("role", "in", ["interviewer", "interviewer_content"]),
    where("status", "==", "active"),
  ));
  const pool = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  const skillMatched = pool
    .filter(u => template.skills.every(s => (u.skills || []).includes(s)))
    .map(u => u.id);
  // A tagging gap (nobody currently has the skill) falls back to the
  // explicit list as-is (or unrestricted) rather than zeroing out an
  // explicit pick — same reasoning as the server-side version.
  if (!skillMatched.length) return explicitIds;
  return explicitIds ? explicitIds.filter(id => skillMatched.includes(id)) : skillMatched;
}

// True once the interview's own slot has already happened — swapping in a
// different interviewer for a date/time that's already passed makes no
// sense (there's no "same slot" left to actually run), so both
// attemptReassignment and attemptDeclineReassignment skip straight to their
// normal cancel/decline handling instead of searching for a replacement.
function isSlotInPast(scheduledDate, scheduledTime) {
  if (!scheduledDate) return false;
  const totalMinutes = timeToMinutes(scheduledTime);
  return toInterviewDateTime(scheduledDate, Math.floor(totalMinutes / 60), totalMinutes % 60) < new Date();
}

// Shared by attemptReassignment (cancel) and attemptDeclineReassignment
// (decline) below — finds a different eligible interviewer with a real open
// slot at the interview's exact date/time, or null if nobody qualifies.
// Pure/read-only: never writes anything, just answers "who, if anyone."
async function findAvailableInterviewerForSlot(interview, template) {
  const eligibleIds = await getEligibleInterviewerIds(template);
  const pool = eligibleIds ? eligibleIds.filter(id => id !== interview.interviewerId) : null;
  if (eligibleIds && pool.length === 0) return null;

  const { slots, busyWindowsByInterviewer, loadByInterviewer } = await getAvailableSlots(
    interview.scheduledDate, interview.scheduledDate, pool
  );
  // Unrestricted template (pool === null) means getAvailableSlots fetched
  // every active interviewer, the one declining/cancelling included —
  // exclude them from candidacy here instead.
  const candidateSlots = eligibleIds ? slots : slots.filter(s => s.interviewerId !== interview.interviewerId);
  if (!candidateSlots.length) return null;

  const collapsed = collapseSlotsByDurationGrouped(candidateSlots, interview.duration || 60, busyWindowsByInterviewer);
  const merged = mergeSlotsAcrossInterviewers(collapsed, loadByInterviewer);
  const match = merged.find(s => s.date === interview.scheduledDate && s.time === interview.scheduledTime && !s.isBooked);
  if (!match) return null;
  return { id: match.interviewerId, name: match.interviewerName, email: match.interviewerEmail };
}

// Tries to keep a cancelled interview alive by swapping in a different
// eligible, available interviewer at the EXACT SAME date/time, instead of
// forcing the candidate back through self-book for a brand new slot. Only
// ever looks at interviewers who actually have a real open slot right then
// (same availability/busy-window/break-rule pipeline self-book itself
// uses), and breaks a tie between several free interviewers the same way
// self-book does (lowest current load, random among ties) — see
// mergeSlotsAcrossInterviewers.
//
// On success: performs the writes itself (moves the raw availability slot
// booking from the old interviewer to the new one, updates the interview
// doc's interviewerId/Name/Email in place plus lightweight
// reassignedCount/lastReassigned* marker fields for the admin "Reassigned"
// badge, and logs the full event into this interview's own history
// subcollection via logInterviewHistory — same place a manual admin
// reassign already logs to) and returns the new interviewer's
// {id, name, email}. Status is NEVER touched — the interview stays exactly
// as "scheduled" as it was, since nothing about it actually failed from the
// candidate's perspective.
//
// On failure (nobody eligible is free at that exact slot): makes NO writes
// at all and returns null — the caller is expected to fall through to its
// normal cancellation flow (status -> "cancelled", candidate sees the
// existing "Pick Another Slot" prompt).
export async function attemptReassignment(interview, template, { reason, cause, actorUid, actorName }) {
  if (!interview?.interviewerId || !interview?.scheduledDate || !interview?.scheduledTime) return null;
  if (isSlotInPast(interview.scheduledDate, interview.scheduledTime)) return null;

  const newInterviewer = await findAvailableInterviewerForSlot(interview, template);
  if (!newInterviewer) return null;
  const fromName = interview.interviewerName || interview.interviewerEmail || "—";

  await freeSlotsForInterview(interview.interviewerId, interview.scheduledDate, interview.scheduledTime, interview.duration || 60).catch(() => {});
  await bookSlotsForInterview(newInterviewer.id, interview.scheduledDate, interview.scheduledTime, interview.duration || 60, interview.id).catch(() => {});
  const { eventId: newEventId, meetLink: newMeetLink } = await regenerateCalendarEvent(interview, newInterviewer);

  await updateInterview(interview.id, {
    interviewerId: newInterviewer.id,
    interviewerName: newInterviewer.name,
    interviewerEmail: newInterviewer.email,
    eventId: newEventId,
    meetLink: newMeetLink,
    reassignedCount: (interview.reassignedCount || 0) + 1,
    lastReassignedFromName: fromName,
    lastReassignedToName: newInterviewer.name,
    lastReassignedAt: new Date().toISOString(),
    lastReassignReason: reason || "",
  });

  await logInterviewHistory(interview.id, {
    changes: [{ field: "interviewerId", label: "Interviewer", from: fromName, to: newInterviewer.name }],
    changedBy: actorUid || "system",
    changedByName: actorName || (cause === "interviewer_cancel" ? "Auto-reassigned (interviewer cancelled)" : "Auto-reassigned (admin cancellation)"),
    calendarSyncStatus: newEventId ? "synced" : "failed",
    notificationStatus: "not_applicable",
    reassignReason: reason || "",
  }).catch(() => {});

  return newInterviewer;
}

// A declined interview is handled differently from a cancelled one, to
// match exactly how the existing MANUAL "Reassign Interviewer" admin action
// (openReassign/handleSave in InterviewsPage.jsx, the only pre-existing
// reassignment path in this app) already treats a decline: the declined
// record itself is left completely untouched (status stays "declined",
// declineReason intact — a permanent, accurate record for that
// interviewer), and a BRAND NEW interview is created for the new
// interviewer instead of swapping them in place. That new interview starts
// at "pending_acceptance", same as any other fresh assignment — unlike a
// cancellation reassignment, this interviewer has never agreed to host
// THIS interview, so they still get the normal Accept/Decline step (email +
// in-app notification), not a silent swap. The two interviews are
// cross-linked via reassignedFrom/reassignedTo, same fields the manual
// admin flow already uses, so admin tooling that reads those never has to
// know whether a given reassignment was manual or automatic.
//
// Returns the new interview's {id, interviewerId, interviewerName} on
// success, or null if nobody eligible has that slot open — caller falls
// through to its normal decline handling (today's unchanged behavior: admin
// sees it in the Declined list and can manually reassign).
export async function attemptDeclineReassignment(interview, template, { reason }) {
  if (!interview?.interviewerId || !interview?.scheduledDate || !interview?.scheduledTime) return null;
  if (isSlotInPast(interview.scheduledDate, interview.scheduledTime)) return null;

  const newInterviewer = await findAvailableInterviewerForSlot(interview, template);
  if (!newInterviewer) return null;

  const {
    id: _oldId, status: _oldStatus, declineReason: _oldDeclineReason,
    eventId: _oldEventId, meetLink: _oldMeetLink, createdAt: _oldCreatedAt,
    interviewerId: _oldInterviewerId, interviewerEmail: _oldInterviewerEmail, interviewerName: _oldInterviewerName,
    reassignedFrom: _oldReassignedFrom, reassignedTo: _oldReassignedTo,
    ...carryOver
  } = interview;

  const newId = await createInterview({
    ...carryOver,
    interviewerId: newInterviewer.id,
    interviewerEmail: newInterviewer.email,
    interviewerName: newInterviewer.name,
    reassignedFrom: interview.id,
    status: "pending_acceptance",
  });
  await bookSlotsForInterview(newInterviewer.id, interview.scheduledDate, interview.scheduledTime, interview.duration || 60, newId).catch(() => {});
  await updateInterview(interview.id, { reassignedTo: newId }).catch(() => {});

  // Logged on the OLD declined record too, not just the new one below — an
  // admin opening History on either side of the link sees the full story,
  // instead of only the new interview's own History knowing it happened.
  await logInterviewHistory(interview.id, {
    changes: [{ field: "reassignedTo", label: "Reassigned to", from: "—", to: newInterviewer.name }],
    changedBy: "system",
    changedByName: "Auto-reassigned (interviewer declined)",
    calendarSyncStatus: "not_applicable",
    notificationStatus: "not_applicable",
    reassignReason: reason || "",
  }).catch(() => {});

  createNotification({
    type:           "interview_approval",
    recipientId:    newInterviewer.id,
    recipientEmail: newInterviewer.email,
    interviewId:    newId,
    candidateName:  interview.candidateName,
    message:        `You have a new interview with ${interview.candidateName || "a candidate"} on ${formatDate(interview.scheduledDate)} at ${formatTimeLabel(interview.scheduledTime)} — please Accept or Decline.`,
    status:         "unread",
  }).catch(() => {});
  if (APPS_SCRIPT_URL && newInterviewer.email) {
    callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action:  "sendEmail",
      subject: "Action Required: Interview Assigned",
      body:
        `Hi ${newInterviewer.name || "there"},\n\nYou have a new interview scheduled:\n\n` +
        `Candidate: ${interview.candidateName || "—"}\nRound: ${interview.round || interview.templateName || ""}\n` +
        `Date: ${formatDate(interview.scheduledDate)}\nTime: ${formatTimeLabel(interview.scheduledTime)}\n` +
        `\nPlease log in to accept or decline:\n${typeof window !== "undefined" ? window.location.origin : ""}/interviewer/interviews/${newId}\n\n` +
        `Thank you.`,
      recipients: [{ email: newInterviewer.email, name: newInterviewer.name || newInterviewer.email }],
    }).catch(() => {});
  }

  await logInterviewHistory(newId, {
    changes: [{ field: "interviewerId", label: "Interviewer", from: interview.interviewerName || interview.interviewerEmail || "—", to: newInterviewer.name }],
    changedBy: "system",
    changedByName: "Auto-reassigned (interviewer declined)",
    calendarSyncStatus: "not_applicable",
    notificationStatus: "sent",
    reassignReason: reason || "",
  }).catch(() => {});

  return { id: newId, interviewerId: newInterviewer.id, interviewerName: newInterviewer.name };
}
