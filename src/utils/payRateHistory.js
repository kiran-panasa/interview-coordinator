// Shared by the admin's editable Pay Rate Card (PayRatesTab.jsx), each
// vendor's own read-only Rate Card (VendorDashboardPage.jsx), and invoice
// generation (invoiceCalc.js). A PayRate is never edited in place — see its
// own comment in types.ts — every change to "the same cell" (same vendor
// [+interviewer], duration, outcome) is a new document sharing the same
// rateKey, distinguished only by effectiveFrom. Same pattern as
// ScoringRuleVersion / api/scoringRules.ts.
// programIds (plural) is an unordered SET for key purposes — sorted before
// joining so the same group of programs always produces the same key
// regardless of the order they were picked in "+ Add Program".
export function rateKeyFor(vendorId, interviewerId, duration, outcome, programIds) {
  const progKey = programIds && programIds.length ? [...programIds].sort().join(",") : "";
  return `${vendorId}|${interviewerId || ""}|${progKey}|${duration}|${outcome}`;
}

// A brand-new rate's own default effectiveFrom — the most recent October
// 1st that isn't in the future (so it rolls forward every year instead of
// going stale as a hardcoded date would) — not "today", so a rate entered
// for the first time can still price interviews already scheduled earlier
// this invoicing cycle without the admin having to think about backdating
// at all. Also offered as a single click ("Backdate to Oct 1, YYYY") on an
// already-entered, never-revised row that still defaulted to today before
// this existed — see RowHistoryButton (PayRatesTab.jsx) and
// handleAddPayRate (SettingsPage.jsx), its only two callers.
export function defaultRateEffectiveFrom(today = new Date()) {
  const year = today.getMonth() >= 9 ? today.getFullYear() : today.getFullYear() - 1;
  return `${year}-10-01`;
}

// One rate per rateKey: whichever revision has the latest effectiveFrom
// that's still <= asOfDate (defaults to today) — "what a cell currently
// shows" everywhere it's displayed, never a specific invoice's own math
// (that's activeRateAsOf below, resolved per interview instead of once for
// the whole set).
export function resolveCurrentPayRates(payRates, asOfDate) {
  const cutoff = asOfDate || new Date().toISOString().slice(0, 10);
  const byKey = new Map();
  payRates.forEach(r => {
    if (r.effectiveFrom > cutoff) return;
    const existing = byKey.get(r.rateKey);
    if (!existing || r.effectiveFrom > existing.effectiveFrom) byKey.set(r.rateKey, r);
  });
  return [...byKey.values()];
}

function sameIdSet(a, b) {
  return a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");
}

// Reconstructs one whole ROW's (one duration, one program group) pricing
// history as a sequence of periods — one entry per distinct date any of
// its outcome columns was ever revised, each showing what EVERY column's
// value was as of that period's start. Lets the Pay Rate Card show "this
// is what the whole row looked like from X to Y, then from Y onward it
// became this" as one table, instead of an admin opening each cell's own
// history separately and mentally reassembling what the row looked like
// at any given time. A brand-new row with nothing ever revised yet
// returns exactly one period (today onward, "ongoing") — the point of
// filling this in today, not something that only appears later.
export function buildRowHistory(payRates, duration, groupIds, outcomes, interviewerId) {
  const matchesRow = (r) => r.duration === duration
    && (interviewerId === undefined || (r.interviewerId || null) === (interviewerId || null))
    && (groupIds == null ? !(r.programIds && r.programIds.length) : sameIdSet(r.programIds || [], groupIds));
  const relevant = payRates.filter(r => matchesRow(r) && outcomes.includes(r.outcome));
  const boundaries = [...new Set(relevant.map(r => r.effectiveFrom))].sort();
  const periods = boundaries.map((from, i) => {
    const to = boundaries[i + 1] || null; // null = ongoing (the current/last period)
    const valuesByOutcome = {};
    outcomes.forEach(o => {
      const candidates = relevant.filter(r => r.outcome === o && r.effectiveFrom <= from);
      valuesByOutcome[o] = candidates.reduce((best, r) => (!best || r.effectiveFrom > best.effectiveFrom) ? r : best, null);
    });
    return { from, to, valuesByOutcome };
  });
  return periods.reverse(); // newest/ongoing first
}

// The revision that was actually in force on one specific interview's own
// date — NOT just "today's" rate — so an invoice always prices each
// interview at whatever the rate card said on the day it happened, even if
// it's since been revised.
//
// interviewerId matching is asymmetric, not equality — same shape as
// programIds just below: a rate with NO interviewerId is a flat,
// vendor-level rate that applies "regardless of which of its panelists did
// the interview" (see PayRate's own comment in types.ts), so it must match
// every interview for that vendor, whoever actually conducted it — an
// EQUALITY check here would compare that blank interviewerId against the
// interview's own real one and never match at all. Only a rate that itself
// has an interviewerId set (an "individual"-billingType vendor's own
// per-panelist rate) narrows to that one person's interviews.
//
// programIds matching is asymmetric, not equality: a rate with NO
// programIds set applies regardless of which program the interview was for
// (every vendor that's never used "+ Add Program" has only these) — only a
// rate that itself has programIds narrows to interviews whose own programId
// is one of them (several programs can deliberately SHARE one rate), and
// when both a general and a program-specific rate are both in force, the
// program-specific one wins (it's the more deliberate, more recent choice
// for that program, even if its own effectiveFrom is older).
export function activeRateAsOf(payRates, duration, outcome, interviewerId, programId, asOfDate) {
  const candidates = payRates.filter(r =>
    r.duration === duration && r.outcome === outcome
    && (!r.interviewerId || r.interviewerId === interviewerId)
    && r.effectiveFrom <= asOfDate
    && (!r.programIds || !r.programIds.length || r.programIds.includes(programId))
  );
  if (!candidates.length) return null;
  const specific = candidates.filter(r => r.programIds && r.programIds.length);
  const pool = specific.length ? specific : candidates;
  return pool.reduce((best, r) => (!best || r.effectiveFrom > best.effectiveFrom) ? r : best, null);
}

// Diagnoses WHY activeRateAsOf came up empty for one interview, so invoice
// generation can tell an admin apart these three distinct gaps instead of
// one blanket "no rate" — each needs a different fix on their end:
// - "no_rate": nothing's ever been entered for this duration+outcome at
//   all (for this vendor/interviewer scope) — add one in Pay Rates.
// - "program_mismatch": a rate exists for this duration+outcome, but only
//   scoped to OTHER programs (e.g. only Academy/Edge 2.0 configured, but
//   this interview was for a program like NIAT that was never added) —
//   add a rate covering this program too, or widen an existing one.
// - "not_yet_effective": a rate exists and does cover this program, but
//   its own effectiveFrom is AFTER this interview's date (e.g. the rate
//   was only entered today, after the interview's month already passed) —
//   same "never reach back" rule activeRateAsOf itself follows; the admin
//   needs to backdate that rate's effective date to cover this period.
export function missingRateReason(payRates, duration, outcome, interviewerId, programId, asOfDate) {
  const byDurationOutcome = payRates.filter(r =>
    r.duration === duration && r.outcome === outcome && (!r.interviewerId || r.interviewerId === interviewerId)
  );
  if (!byDurationOutcome.length) return "no_rate";
  const programMatch = byDurationOutcome.filter(r => !r.programIds || !r.programIds.length || r.programIds.includes(programId));
  if (!programMatch.length) return "program_mismatch";
  const effective = programMatch.filter(r => r.effectiveFrom <= asOfDate);
  if (!effective.length) return "not_yet_effective";
  return "no_rate"; // shouldn't happen (activeRateAsOf would have found one) — falls back to the generic message
}
