export const STYLES = {
  not_started:        "bg-gray-50   text-gray-500   ring-gray-200 [&>span]:bg-gray-300",
  pending_acceptance: "bg-amber-50 text-amber-700 ring-amber-200 [&>span]:bg-amber-500",
  scheduled:          "bg-blue-50  text-blue-700  ring-blue-200 [&>span]:bg-blue-500",
  completed:          "bg-emerald-50 text-emerald-700 ring-emerald-200 [&>span]:bg-emerald-500",
  partially_completed: "bg-amber-50 text-amber-700 ring-amber-200 [&>span]:bg-amber-500",
  cancelled:          "bg-gray-100  text-gray-500  ring-gray-200 [&>span]:bg-gray-400",
  declined:           "bg-red-50   text-red-600   ring-red-200 [&>span]:bg-red-500",
  no_show:            "bg-orange-50 text-orange-600 ring-orange-200 [&>span]:bg-orange-500",
  // Distinct from no_show (never joined at all) and partially_completed
  // (enough happened to still evaluate) — the candidate joined, then left
  // before there was anything meaningful to assess. Rose, not orange/amber,
  // so it reads as its own thing at a glance rather than a shade of no-show.
  dropped_off:        "bg-rose-50 text-rose-600 ring-rose-200 [&>span]:bg-rose-500",
  // Auto-closed by the nightly cron (api/cron/close-overdue-feedback.js) —
  // a real terminal status, distinct from the "Feedback Overdue" flag
  // (still "scheduled", not yet force-closed). Darker red than declined/
  // no_show since it represents a harder stop (feedback will never come).
  no_feedback_submitted: "bg-red-50 text-red-700 ring-red-200 [&>span]:bg-red-600",
  active:             "bg-emerald-50 text-emerald-700 ring-emerald-200 [&>span]:bg-emerald-500",
  pending:            "bg-amber-50 text-amber-700 ring-amber-200 [&>span]:bg-amber-500",
  admin:              "bg-brand-50 text-brand-700 ring-brand-200 [&>span]:bg-brand-500",
  interviewer:        "bg-teal-50  text-teal-700  ring-teal-200 [&>span]:bg-teal-500",
  // Candidate nudge lifecycle (src/utils/nudgeLifecycle.js) — scheduled/
  // completed/cancelled/no_show above are reused as-is for the "interview
  // outcome" states, these cover the reminder/booking sub-stages.
  nudge_sent:         "bg-gray-100  text-gray-600  ring-gray-200 [&>span]:bg-gray-400",
  reminder_1_sent:    "bg-amber-50  text-amber-700 ring-amber-200 [&>span]:bg-amber-500",
  reminder_2_sent:    "bg-orange-50 text-orange-700 ring-orange-200 [&>span]:bg-orange-500",
  no_response:        "bg-red-50    text-red-600   ring-red-200 [&>span]:bg-red-500",
  slot_booked:        "bg-violet-50 text-violet-700 ring-violet-200 [&>span]:bg-violet-500",
  // Inbound requests (src/pages/admin/InboundPage.jsx) — "pending" above is reused as-is.
  moved_to_nudge:     "bg-emerald-50 text-emerald-700 ring-emerald-200 [&>span]:bg-emerald-500",
  dismissed:          "bg-gray-100  text-gray-500  ring-gray-200 [&>span]:bg-gray-400",
};

export const LABELS = {
  not_started:        "No Interview Taken Yet",
  pending_acceptance: "Pending Acceptance",
  scheduled:          "Scheduled",
  completed:          "Completed",
  partially_completed: "Partially Completed",
  cancelled:          "Cancelled",
  declined:           "Declined",
  no_show:            "No Show",
  dropped_off:        "Candidate Drop-Off",
  no_feedback_submitted: "Feedback Never Submitted",
  active:             "Active",
  pending:            "Pending",
  admin:              "Admin",
  interviewer:        "Interviewer",
  nudge_sent:         "Nudge Sent",
  reminder_1_sent:    "Reminder 1 Sent",
  reminder_2_sent:    "Reminder 2 Sent",
  no_response:        "No Response After 2 Reminders",
  slot_booked:        "Slot Booked",
  moved_to_nudge:     "Moved to Nudge",
  dismissed:          "Dismissed",
  // Not a real Interview.status — a Pay Rates-only pseudo-outcome
  // (src/types.ts's LATE_FEEDBACK_OUTCOME) for a Completed interview whose
  // feedback was submitted after its deadline, priced separately from a
  // normal Completed when the admin's configured a rate for it. Never
  // passed to <Badge>, only read via STATUS_LABELS[...] in Pay Rates/
  // invoice UI.
  completed_late:     "Completed (Late Feedback)",
};

import { memo } from "react";

function Badge({ value }) {
  const cls = STYLES[value] || "bg-gray-100 text-gray-600 ring-gray-200 [&>span]:bg-gray-400";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset whitespace-nowrap ${cls}`}>
      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" />
      {LABELS[value] ?? value}
    </span>
  );
}

export default memo(Badge);
