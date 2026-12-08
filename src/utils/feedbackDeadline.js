import { toInterviewDateTime } from "./dates";

// "Today", as a "YYYY-MM-DD" IST calendar date — independent of the
// device's own local timezone (toISOString().slice(0,10) would silently
// shift to the wrong day for anyone not in a UTC+5:30-or-later zone).
// Used to stamp feedbackDeadlineBaseDate when an interview is reopened —
// see that field's own comment below.
export function todayIsoIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// The exact moment feedback is due for an interview on `scheduledDate` —
// always relative to the interview's OWN date (never "today"), in IST,
// same timezone handling as every other interview-time calculation in
// this app. graceDays=0 + graceTime="23:59" (the shipped default) means
// "due by 11:59 PM the same day the interview was on."
export function computeFeedbackDeadline(scheduledDate, settings) {
  if (!scheduledDate) return null;
  const graceDays = settings?.graceDays ?? 0;
  const [h, m] = (settings?.graceTime || "23:59").split(":").map(Number);
  const d = new Date(`${scheduledDate}T00:00:00+05:30`);
  d.setDate(d.getDate() + graceDays);
  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return toInterviewDateTime(dateStr, h, m);
}

// The date a deadline is computed FROM — normally the interview's own
// scheduledDate, but reopenNoShowInterview/reopenCancelledInterview/
// reopenDroppedOffInterview (api/interviews.ts) stamp
// feedbackDeadlineBaseDate with the reopen date whenever they reset status
// back to "scheduled". Without this, reopening an interview from weeks ago
// would hand the panelist a deadline that already passed before they even
// got the chance to respond — flagging a feedback submitted minutes after
// being reopened as "late" through no fault of theirs.
function deadlineBaseDate(interview) {
  return interview?.feedbackDeadlineBaseDate || interview?.scheduledDate;
}

// Still sitting in "scheduled" (feedback never submitted, status never
// moved off it) past its own deadline — the thing an admin currently has
// to spot by manually checking yesterday's date every morning. Settings
// absent/not yet loaded means "don't know yet," not "overdue" — callers
// should treat a missing `settings` as "nothing to flag."
export function isFeedbackOverdue(interview, settings) {
  if (!settings || interview?.status !== "scheduled") return false;
  const deadline = computeFeedbackDeadline(deadlineBaseDate(interview), settings);
  return !!deadline && new Date() > deadline;
}

// Feedback WAS submitted, but after its own deadline — the pay deduction
// (settings.latePenaltyPercent) applies in computeInvoice. Only meaningful
// for outcomes that actually involve submitting feedback; an interview
// that was no-show/cancelled/declined/dropped-off never required
// feedback in the first place, so lateness doesn't apply to it.
export function isFeedbackLate(interview, settings) {
  if (!settings || !["completed", "partially_completed"].includes(interview?.status)) return false;
  const submittedAt = interview.feedback?.submittedAt;
  if (!submittedAt) return false;
  const deadline = computeFeedbackDeadline(deadlineBaseDate(interview), settings);
  return !!deadline && new Date(submittedAt) > deadline;
}
