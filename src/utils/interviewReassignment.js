import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../firebase";
import { getAvailableSlots, freeSlotsForInterview, bookSlotsForInterview } from "../api/availability";
import { updateInterview, logInterviewHistory, fetchMeetLinkForEvent } from "../api/interviews";
import { collapseSlotsByDurationGrouped, mergeSlotsAcrossInterviewers } from "./slotAvailability";
import { callAppsScript } from "../lib/appsScript";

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

  const eligibleIds = await getEligibleInterviewerIds(template);
  const pool = eligibleIds ? eligibleIds.filter(id => id !== interview.interviewerId) : null;
  if (eligibleIds && pool.length === 0) return null;

  const { slots, busyWindowsByInterviewer, loadByInterviewer } = await getAvailableSlots(
    interview.scheduledDate, interview.scheduledDate, pool
  );
  // Unrestricted template (pool === null) means getAvailableSlots fetched
  // every active interviewer, the one cancelling included — exclude them
  // from candidacy here instead.
  const candidateSlots = eligibleIds ? slots : slots.filter(s => s.interviewerId !== interview.interviewerId);
  if (!candidateSlots.length) return null;

  const collapsed = collapseSlotsByDurationGrouped(candidateSlots, interview.duration || 60, busyWindowsByInterviewer);
  const merged = mergeSlotsAcrossInterviewers(collapsed, loadByInterviewer);
  const match = merged.find(s => s.date === interview.scheduledDate && s.time === interview.scheduledTime && !s.isBooked);
  if (!match) return null;

  const newInterviewer = { id: match.interviewerId, name: match.interviewerName, email: match.interviewerEmail };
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
