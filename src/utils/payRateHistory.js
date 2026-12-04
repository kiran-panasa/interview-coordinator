// Shared by the admin's editable Pay Rate Card (PayRatesTab.jsx), each
// vendor's own read-only Rate Card (VendorDashboardPage.jsx), and invoice
// generation (invoiceCalc.js). A PayRate is never edited in place — see its
// own comment in types.ts — every change to "the same cell" (same vendor
// [+interviewer], duration, outcome) is a new document sharing the same
// rateKey, distinguished only by effectiveFrom. Same pattern as
// ScoringRuleVersion / api/scoringRules.ts.
export function rateKeyFor(vendorId, interviewerId, duration, outcome) {
  return `${vendorId}|${interviewerId || ""}|${duration}|${outcome}`;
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

// Every revision ever entered for one cell, newest first — drives the
// small history list shown next to a priced cell.
export function historyFor(payRates, rateKey) {
  return payRates.filter(r => r.rateKey === rateKey).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
}

// The revision that was actually in force on one specific interview's own
// date — NOT just "today's" rate — so an invoice always prices each
// interview at whatever the rate card said on the day it happened, even if
// it's since been revised. Matches on interviewerId the same way the old
// single-rate-per-cell model did: an explicit id must match exactly, while
// a flat (vendor-level, no interviewerId) rate matches rows with none set.
export function activeRateAsOf(payRates, duration, outcome, interviewerId, asOfDate) {
  let best = null;
  payRates.forEach(r => {
    if (r.duration !== duration || r.outcome !== outcome) return;
    if ((r.interviewerId || null) !== (interviewerId || null)) return;
    if (r.effectiveFrom > asOfDate) return;
    if (!best || r.effectiveFrom > best.effectiveFrom) best = r;
  });
  return best;
}
