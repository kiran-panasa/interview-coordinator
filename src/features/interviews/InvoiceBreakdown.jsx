import { AlertTriangle } from "lucide-react";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { programBadgeStyle, programDotColor, durationBadgeStyle, durationDotColor } from "../../utils/invoiceColors";
import { vendorBillingDetails, companyBillingDetails } from "../../utils/invoiceBilling";
import { formatDateOrdinal } from "../../utils/dates";

// Same "Billed By" (NxtWave's own fixed profile) / "Billed To" (this
// vendor's/panelist's own details) header the printable/PDF invoice shows
// (src/utils/invoicePdf.js) — shown here too so a user confirming or
// reviewing an invoice on-screen sees the exact same billing details
// without having to open the PDF first. Only renders once the caller
// passes an `invoice` (scope + vendorName/interviewerName) — older/other
// callers that don't pass one just skip it, same as before.
function BillingColumn({ label, details }) {
  return (
    <div>
      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-1">{label}</p>
      <p className="text-sm font-bold text-gray-800">{details.name}</p>
      {details.address && <p className="text-xs text-gray-500 whitespace-pre-line mt-0.5">{details.address}</p>}
      {details.email && <p className="text-xs text-gray-500 mt-0.5">{details.email}</p>}
      {details.phone && <p className="text-xs text-gray-500 mt-0.5">{details.phone}</p>}
      {details.gstin && <p className="text-xs text-gray-500 mt-0.5">GSTIN: {details.gstin}</p>}
      {details.pan && <p className="text-xs text-gray-500 mt-0.5">PAN: {details.pan}</p>}
    </div>
  );
}

function BillingHeader({ invoice, billedByRecord, companyProfile }) {
  return (
    <div className="bg-white rounded-xl border border-gray-100 p-4 space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <BillingColumn label="Billed By" details={companyBillingDetails(companyProfile)} />
        <BillingColumn label="Billed To" details={vendorBillingDetails(invoice, billedByRecord)} />
      </div>
    </div>
  );
}

// Program/Duration shown as a small colored pill — text stays plain gray
// (legibility never depends on which color a row landed on) with a
// colored dot + tinted background as a secondary scanning aid, so a long
// list of rows is easier to visually group by program or duration at a
// glance. See invoiceColors.js for the (validated, CVD-safe) palette and
// why Program/Duration deliberately never share a color pool.
function CategoryBadge({ label, style, dotColor }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold text-gray-700 whitespace-nowrap" style={style}>
      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: dotColor }} />
      {label}
    </span>
  );
}

// Human-readable explanation for each distinct way a line item can come up
// with no matching Pay Rate — see missingRateReason (payRateHistory.js) for
// what each actually means. Absent (older, already-frozen invoices
// generated before this was tracked) just falls back to the generic "no
// rate set" banner below, nothing per-row.
const MISSING_REASON_LABELS = {
  no_rate: "No rate configured for this duration + outcome",
  program_mismatch: "No rate covers this program",
  not_yet_effective: "A rate exists, but doesn't take effect until after this interview's date",
};

// On-screen rendering of a computed/frozen invoice (computeInvoice's shape,
// or a saved Invoice record — same fields) — shared by a vendor's own
// Invoice tab and an individual interviewer's own invoice page, so the two
// never drift apart visually. The downloadable PDF is built separately by
// downloadInvoicePdf (src/utils/invoicePdf.js).
export default function InvoiceBreakdown({ lineItems, panelists, total, showPanelists = true, invoice, billedByRecord, companyProfile }) {
  const missing = lineItems.filter(l => !l.hasRate);
  const showsProgramColumn = lineItems.some(l => l.programName);
  // Only ever set for a "vendor"-scope invoice whose Vendor had a GST rate
  // configured at the moment it was generated (see Invoice.gstRatePercent's
  // own comment) — an "individual" invoice, or any vendor that never set
  // one, keeps the plain Subtotal-only table exactly as before this existed.
  const gstRate = invoice?.gstRatePercent || 0;
  const gstAmountFor = (subtotal) => Math.round(subtotal * gstRate) / 100;
  const gstTotal = gstRate ? lineItems.reduce((sum, l) => sum + gstAmountFor(l.subtotal), 0) : 0;
  // Sorted so color assignment is stable regardless of row order, and
  // scoped to just this invoice's own programs so two different ones
  // shown together here never land on the same badge color (see
  // invoiceColors.js's programHue).
  const programOrder = [...new Set(lineItems.map(l => l.programName).filter(Boolean))].sort();
  // Fixed-order columns for the panelist table — every outcome that
  // actually occurs anywhere in this invoice gets its own column, in the
  // same order line items are priced in, so every panelist row lines up
  // under the same headers (same reasoning as Uploads' own "By Template"
  // table).
  const outcomeColumns = [...new Set(lineItems.map(l => l.outcome))];

  return (
    <div className="space-y-4">
      {invoice && <BillingHeader invoice={invoice} billedByRecord={billedByRecord} companyProfile={companyProfile} />}
      {missing.length > 0 && (
        <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-3">
          <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0 mt-0.5" />
          <p className="text-xs text-amber-800">
            {missing.length} combination{missing.length === 1 ? "" : "s"} below {missing.length === 1 ? "has" : "have"} no matching rate in Settings → Pay Rates
            (see the reason under each one), so {missing.length === 1 ? "it's" : "they're"} counted at ₹0 — fix the rate there if it should be paid.
          </p>
        </div>
      )}
      <div className="bg-white rounded-xl border border-gray-100 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-gray-100">
              <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Service</th>
              {showsProgramColumn && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Program</th>}
              <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Duration</th>
              <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Outcome</th>
              <th className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Count</th>
              <th className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Rate</th>
              <th className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">{gstRate ? "Amount" : "Subtotal"}</th>
              {gstRate > 0 && <th className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">GST ({gstRate}%)</th>}
              {gstRate > 0 && <th className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Total</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {lineItems.length === 0 ? (
              <tr><td colSpan={(showsProgramColumn ? 7 : 6) + (gstRate > 0 ? 2 : 0)} className="text-center text-gray-400 py-6">No payable interviews in this period.</td></tr>
            ) : lineItems.map((l, i) => (
              <tr key={i}>
                <td className="px-3 py-2 text-gray-700">Interviews</td>
                {showsProgramColumn && (
                  <td className="px-3 py-2">
                    {l.programName
                      ? <CategoryBadge label={l.programName} style={programBadgeStyle(l.programName, programOrder)} dotColor={programDotColor(l.programName, programOrder)} />
                      : <span className="text-gray-400">—</span>}
                  </td>
                )}
                <td className="px-3 py-2">
                  <CategoryBadge label={`${l.duration} min`} style={durationBadgeStyle(l.duration)} dotColor={durationDotColor(l.duration)} />
                </td>
                <td className="px-3 py-2 font-semibold text-gray-700">
                  {STATUS_LABELS[l.outcome] || l.outcome}
                  {l.missingReason && (
                    <p className="text-[11px] font-normal text-amber-600 mt-0.5">{MISSING_REASON_LABELS[l.missingReason]}</p>
                  )}
                </td>
                <td className="px-3 py-2 text-right text-gray-700">{l.count}</td>
                <td className="px-3 py-2 text-right text-gray-600">{l.hasRate ? `₹${l.rate.toLocaleString("en-IN")}` : <span className="text-amber-600">—</span>}</td>
                <td className="px-3 py-2 text-right font-semibold text-gray-800">₹{l.subtotal.toLocaleString("en-IN")}</td>
                {gstRate > 0 && <td className="px-3 py-2 text-right text-gray-600">₹{gstAmountFor(l.subtotal).toLocaleString("en-IN")}</td>}
                {gstRate > 0 && <td className="px-3 py-2 text-right font-semibold text-gray-800">₹{(l.subtotal + gstAmountFor(l.subtotal)).toLocaleString("en-IN")}</td>}
              </tr>
            ))}
          </tbody>
          {lineItems.length > 0 && (
            <tfoot>
              <tr className="border-t-2 border-gray-800">
                <td colSpan={showsProgramColumn ? 6 : 5} className="px-3 py-2.5 text-right font-bold text-gray-900">Total</td>
                <td className="px-3 py-2.5 text-right font-bold text-gray-900">₹{(gstRate ? total - gstTotal : total).toLocaleString("en-IN")}</td>
                {gstRate > 0 && <td className="px-3 py-2.5 text-right font-bold text-gray-900">₹{gstTotal.toLocaleString("en-IN")}</td>}
                {gstRate > 0 && <td className="px-3 py-2.5 text-right font-bold text-gray-900">₹{total.toLocaleString("en-IN")}</td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {showPanelists && panelists && panelists.length > 0 && (
        <div>
          <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">By Panelist</p>
          <div className="bg-white rounded-xl border border-gray-100 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-gray-100">
                  <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Panelist</th>
                  {outcomeColumns.map(outcome => (
                    <th key={outcome} className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">
                      {STATUS_LABELS[outcome] || outcome}
                    </th>
                  ))}
                  <th className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {panelists.map(p => (
                  <tr key={p.interviewerId}>
                    <td className="px-3 py-2 font-semibold text-gray-700">{p.interviewerName}</td>
                    {outcomeColumns.map(outcome => (
                      <td key={outcome} className="px-3 py-2 text-right text-gray-600">{p.countsByOutcome[outcome] || 0}</td>
                    ))}
                    <td className="px-3 py-2 text-right font-semibold text-gray-800">₹{p.total.toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {invoice?.confirmationSignature && (
        <div className="bg-white rounded-xl border border-gray-100 p-4">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide mb-2">Confirmed with signature</p>
          <img src={invoice.confirmationSignature} alt="Confirmation signature" className="h-14 object-contain border-b border-gray-300 pb-1" />
          <p className="text-xs text-gray-500 mt-1.5">
            {invoice.confirmedByName || "Signed"}
            {invoice.confirmedAt && ` — ${formatDateOrdinal(invoice.confirmedAt.slice(0, 10))}`}
          </p>
        </div>
      )}
    </div>
  );
}
