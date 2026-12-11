import { PAYABLE_OUTCOMES, LATE_FEEDBACK_OUTCOME } from "../types";
import { activeRateAsOf, missingRateReason } from "./payRateHistory";
import { isFeedbackLate } from "./feedbackDeadline";

// Line items read program-major, then this fixed outcome order within each
// program (Completed, Partially Completed, No-Show, ... — same order
// PAYABLE_OUTCOMES itself declares, with the late-feedback pseudo-outcome
// last), then duration ascending — e.g. "Academy: 60min Completed, 90min
// Completed, 60min Partially Completed, ..." before moving on to the next
// program. An outcome somehow outside this list (there isn't one today)
// sorts after everything named here.
const OUTCOME_ORDER = [...PAYABLE_OUTCOMES, LATE_FEEDBACK_OUTCOME];
function outcomeRank(outcome) {
  const i = OUTCOME_ORDER.indexOf(outcome);
  return i === -1 ? OUTCOME_ORDER.length : i;
}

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
// gstRatePercent (e.g. 18) is that vendor's CURRENT Vendor.billingGstRate at
// generation time (0/undefined for every "individual" invoice, which has no
// GSTIN to begin with, and for any "invoiced" vendor that hasn't set one) —
// added on top of the pre-tax sum below into `total`, which callers then
// freeze onto the invoice as-is (see Invoice.gstRatePercent's own comment on
// why this is computed once at generation, not read live every time the
// invoice is viewed).
export function computeInvoice(interviews, payRates, feedbackDeadlineSettings, gstRatePercent = 0) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const lineItemsByKey = new Map();
  const byInterviewer = new Map();
  // An outcome this scope has NEVER priced at any duration/program at all
  // (e.g. Cancelled, if nobody ever set a rate for it here) reads as "we
  // deliberately never pay for this" rather than a gap to fix — those are
  // dropped from the invoice entirely below, not listed at ₹0. An outcome
  // that HAS a rate somewhere in this scope but not for this exact
  // duration/program/date (missingRateReason's "program_mismatch" /
  // "not_yet_effective") is a real, worth-fixing gap and still gets listed.
  const everConfiguredOutcomes = new Set(payRates.map(r => r.outcome));

  interviews.forEach(iv => {
    if (!PAYABLE_OUTCOMES.includes(iv.status)) return;
    const duration = iv.duration || 0;
    const asOf = iv.scheduledDate || todayIso;
    const late = iv.status === "completed" && isFeedbackLate(iv, feedbackDeadlineSettings);
    const lateRate = late ? activeRateAsOf(payRates, duration, LATE_FEEDBACK_OUTCOME, iv.interviewerId, iv.programId, asOf) : null;
    const outcome = lateRate ? LATE_FEEDBACK_OUTCOME : iv.status;
    const rate = lateRate || activeRateAsOf(payRates, duration, iv.status, iv.interviewerId, iv.programId, asOf);
    if (!rate && !everConfiguredOutcomes.has(iv.status)) return;
    const amount = rate ? rate.amount : 0;
    // Keyed by program first — every program gets its own line items, even
    // where two programs happen to share the exact same rate, so a vendor
    // with several programs always reads as one program's full set of rows
    // before the next's (see OUTCOME_ORDER/the lineItems sort below), and a
    // program that's missing a rate never gets silently merged into a
    // "no rate" bucket shared with a different, correctly-priced program.
    // Then the SPECIFIC rate revision used, not just duration+outcome — a
    // rate revised partway through the invoice period naturally produces
    // two line items (old rate's count/subtotal, new rate's own), instead
    // of silently averaging or misreporting a single blended rate. A late
    // Completed with its OWN configured rate becomes its own line item
    // (outcome = LATE_FEEDBACK_OUTCOME) for the same reason; one that falls
    // back to the normal rate just blends into the normal Completed line.
    const programKey = iv.programId || "none";
    const key = `${programKey}|${duration}|${outcome}|${rate ? rate.id : "none"}`;

    if (!lineItemsByKey.has(key)) {
      lineItemsByKey.set(key, {
        duration,
        outcome,
        programName: iv.programName || null,
        count: 0,
        rate: amount,
        subtotal: 0,
        // No matching rate card entry — still listed (so an admin notices
        // the gap) rather than silently priced at 0 with no explanation.
        hasRate: !!rate,
        ...(rate ? {} : {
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

  const lineItems = [...lineItemsByKey.values()].sort((a, b) => {
    // No-program lines (shouldn't really happen — every real interview is
    // for some actual program) sort after every named program instead of
    // before, so an edge case like this never jumps the queue ahead of
    // real, meaningful groups.
    if (!a.programName !== !b.programName) return a.programName ? -1 : 1;
    return (a.programName || "").localeCompare(b.programName || "")
      || outcomeRank(a.outcome) - outcomeRank(b.outcome)
      || a.duration - b.duration;
  });
  const panelists = [...byInterviewer.values()].sort((a, b) => a.interviewerName.localeCompare(b.interviewerName));
  const subtotal = lineItems.reduce((sum, l) => sum + l.subtotal, 0);
  // Rounded to the nearest paisa — same as every other ₹ amount here, never
  // carried as a fraction of a paisa into the frozen total.
  const gstAmount = gstRatePercent ? Math.round(subtotal * gstRatePercent) / 100 : 0;
  const total = subtotal + gstAmount;
  const missingRateCount = lineItems.filter(l => !l.hasRate).length;

  return { lineItems, panelists, total, missingRateCount };
}
