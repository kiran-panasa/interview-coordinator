import { PAYABLE_OUTCOMES, LATE_FEEDBACK_OUTCOME } from "../types";
import { activeRateAsOf, missingRateReason } from "./payRateHistory";
import { isFeedbackLate } from "./feedbackDeadline";

// Shared by every invoice surface (a vendor's own "Invoice" tab and an
// individual interviewer's own invoice page) — tallies a set of already-
// scoped-and-date-filtered interviews into priced line items plus a
// per-interviewer breakdown, using the admin-configured Pay Rate Card
// (src/api/payRates.ts). Pure/read-only: callers decide which interviews
// are in scope (one vendor, or one interviewer, within one period) AND
// which rate set applies (pass only that vendor's own payRates, or only
// the shared "individual" ones — see the PayRate type's own comment on why
// pricing is scoped by WHO, not by program) — this function only counts
// and prices what it's handed. `payRates` is the FULL revision history for
// that scope (not pre-resolved to "current") — each interview is priced at
// whatever rate was actually in force on ITS OWN scheduled date, never
// "today's" rate, so a later rate revision never silently reaches back and
// changes how an already-worked interview prices out.
//
// Any of PAYABLE_OUTCOMES counts (every interview status that represents
// something that actually happened) — which ones are actually priced above
// ₹0 is entirely up to which rates the admin configured; everything else
// (scheduled, pending_acceptance — hasn't happened yet) is skipped
// entirely, same as it would be if it had no rate.
//
// feedbackDeadlineSettings is optional (omitting it, or passing null, just
// means nothing is ever treated as late). For a "completed" interview
// whose feedback was submitted late (isFeedbackLate), this looks for a
// rate filed under LATE_FEEDBACK_OUTCOME at that SAME scope — if the admin
// has configured one (directly or via the "Default % of Completed" card),
// that's what it pays, as its own separate line item ("Completed (Late
// Feedback)"), same as any other outcome. If no such rate exists yet, it
// simply falls back to the normal "completed" rate — a missing admin
// setup step never silently docks pay on its own; the deduction only ever
// happens because admin configured ITS OWN rate for this, same as they
// would for Partially Completed or No Show.
export function computeInvoice(interviews, payRates, feedbackDeadlineSettings) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const lineItemsByKey = new Map();
  const byInterviewer = new Map();

  interviews.forEach(iv => {
    if (!PAYABLE_OUTCOMES.includes(iv.status)) return;
    const duration = iv.duration || 0;
    const asOf = iv.scheduledDate || todayIso;
    const late = iv.status === "completed" && isFeedbackLate(iv, feedbackDeadlineSettings);
    const lateRate = late ? activeRateAsOf(payRates, duration, LATE_FEEDBACK_OUTCOME, iv.interviewerId, iv.programId, asOf) : null;
    const outcome = lateRate ? LATE_FEEDBACK_OUTCOME : iv.status;
    const rate = lateRate || activeRateAsOf(payRates, duration, iv.status, iv.interviewerId, iv.programId, asOf);
    const amount = rate ? rate.amount : 0;
    // Keyed by the SPECIFIC rate revision used, not just duration+outcome —
    // a rate revised partway through the invoice period naturally produces
    // two line items (old rate's count/subtotal, new rate's own), instead
    // of silently averaging or misreporting a single blended rate. A late
    // Completed with its OWN configured rate becomes its own line item
    // (outcome = LATE_FEEDBACK_OUTCOME) for the same reason; one that falls
    // back to the normal rate just blends into the normal Completed line.
    // An UNrated combo is additionally split by programId — otherwise
    // interviews from two different programs that are both unpriced (e.g.
    // one simply has no rate at all, the other has a rate but only for a
    // DIFFERENT program) would silently merge into one "no rate" bucket,
    // hiding exactly which program is the actual gap.
    const key = rate ? `${duration}|${outcome}|${rate.id}` : `${duration}|${outcome}|none|${iv.programId || "none"}`;

    if (!lineItemsByKey.has(key)) {
      lineItemsByKey.set(key, {
        duration,
        outcome,
        count: 0,
        rate: amount,
        subtotal: 0,
        // No matching rate card entry — still listed (so an admin notices
        // the gap) rather than silently priced at 0 with no explanation.
        hasRate: !!rate,
        ...(rate ? {} : {
          programName: iv.programName || null,
          missingReason: missingRateReason(payRates, duration, iv.status, iv.interviewerId, iv.programId, asOf),
        }),
      });
    }
    const line = lineItemsByKey.get(key);
    line.count += 1;
    line.subtotal = line.count * line.rate;

    const interviewerKey = iv.interviewerId || "unknown";
    if (!byInterviewer.has(interviewerKey)) {
      byInterviewer.set(interviewerKey, {
        interviewerId: interviewerKey,
        interviewerName: iv.interviewerName || iv.interviewerEmail || "—",
        countsByOutcome: {},
        total: 0,
      });
    }
    const p = byInterviewer.get(interviewerKey);
    p.countsByOutcome[outcome] = (p.countsByOutcome[outcome] || 0) + 1;
    p.total += amount;
  });

  const lineItems = [...lineItemsByKey.values()].sort((a, b) =>
    a.duration - b.duration || a.outcome.localeCompare(b.outcome)
  );
  const panelists = [...byInterviewer.values()].sort((a, b) => a.interviewerName.localeCompare(b.interviewerName));
  const total = lineItems.reduce((sum, l) => sum + l.subtotal, 0);
  const missingRateCount = lineItems.filter(l => !l.hasRate).length;

  return { lineItems, panelists, total, missingRateCount };
}
