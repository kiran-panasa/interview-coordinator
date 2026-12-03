// Shared by every invoice surface (a vendor's own "Invoice" tab and an
// individual interviewer's own invoice page) — tallies a set of already-
// scoped-and-date-filtered interviews into priced line items plus a
// per-interviewer breakdown, using the admin-configured Pay Rate Card
// (src/api/payRates.ts). Pure/read-only: callers decide which interviews
// are in scope (one vendor, or one interviewer, within one period) —
// this function only counts and prices what it's handed.
//
// Only "completed" and "no_show" count — the only two outcomes this app
// currently pays for; everything else (scheduled, cancelled, declined,
// partially_completed, dropped_off) is silently skipped, same as it would
// be if no rate existed for it.
export function computeInvoice(interviews, payRates) {
  const rateByKey = new Map(payRates.map(r => [`${r.programId}|${r.duration}|${r.outcome}`, r]));
  const lineItemsByKey = new Map();
  const byInterviewer = new Map();

  interviews.forEach(iv => {
    if (iv.status !== "completed" && iv.status !== "no_show") return;
    const key = `${iv.programId || ""}|${iv.duration || 0}|${iv.status}`;
    const rate = rateByKey.get(key);
    const amount = rate ? rate.amount : 0;

    if (!lineItemsByKey.has(key)) {
      lineItemsByKey.set(key, {
        programId: iv.programId || "",
        programName: iv.programName || "Unassigned Program",
        duration: iv.duration || 0,
        outcome: iv.status,
        count: 0,
        rate: amount,
        subtotal: 0,
        // No matching rate card entry — still listed (so an admin notices
        // the gap) rather than silently priced at 0 with no explanation.
        hasRate: !!rate,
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
        completed: 0,
        noShow: 0,
        total: 0,
      });
    }
    const p = byInterviewer.get(interviewerKey);
    if (iv.status === "completed") p.completed += 1; else p.noShow += 1;
    p.total += amount;
  });

  const lineItems = [...lineItemsByKey.values()].sort((a, b) =>
    a.programName.localeCompare(b.programName) || a.duration - b.duration || a.outcome.localeCompare(b.outcome)
  );
  const panelists = [...byInterviewer.values()].sort((a, b) => a.interviewerName.localeCompare(b.interviewerName));
  const total = lineItems.reduce((sum, l) => sum + l.subtotal, 0);
  const missingRateCount = lineItems.filter(l => !l.hasRate).length;

  return { lineItems, panelists, total, missingRateCount };
}
