import { formatDateOrdinal } from "./dates";
import { programHue, durationHue } from "./invoiceColors";
import { getCompanyProfile } from "../api/companyProfile";
import { vendorBillingDetails, companyBillingDetails } from "./invoiceBilling";

// Same window.open + document.write + auto-print pattern AboutPage.jsx's
// own openPrintWindow already uses for the Interviewer/Content Team guides
// — reused here rather than imported since that one's a local helper, not
// exported. No new PDF library needed: the browser's own print-to-PDF is
// the actual document generator.
const STYLES = `
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f2937;max-width:800px;margin:40px auto;padding:0 24px;}
  h1{font-size:22px;margin:0 0 4px;}
  .sub{color:#6b7280;font-size:13px;margin:0 0 28px;}
  .brand-header{display:flex;align-items:center;justify-content:space-between;gap:16px;background:#0f172a;color:#fff;border-radius:12px;padding:20px 24px;margin-bottom:24px;}
  .brand-header h1{color:#fff;margin:0;}
  .brand-sub{color:#cbd5e1;font-size:12px;margin:3px 0 0;}
  .brand-logo{width:38px;height:38px;border-radius:999px;object-fit:contain;background:#fff;flex-shrink:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .billing{display:flex;justify-content:space-between;gap:24px;margin-bottom:20px;}
  .billing-col{flex:1;}
  .billing-label{font-size:11px;text-transform:uppercase;letter-spacing:.03em;color:#9ca3af;margin:0 0 4px;}
  .billing-name{font-size:14px;font-weight:700;color:#111827;margin:0 0 2px;}
  .billing-line{font-size:12px;color:#4b5563;margin:0 0 2px;line-height:1.5;}
  .meta{display:flex;justify-content:space-between;margin-bottom:24px;font-size:13px;padding-bottom:16px;border-bottom:1px solid #f3f4f6;}
  .meta div{line-height:1.6;}
  .meta b{display:block;color:#111827;font-size:14px;}
  table{width:100%;border-collapse:collapse;margin-bottom:28px;font-size:13px;}
  th{text-align:left;color:#6b7280;font-size:11px;text-transform:uppercase;letter-spacing:.03em;border-bottom:2px solid #e5e7eb;padding:8px 6px;}
  td{padding:8px 6px;border-bottom:1px solid #f3f4f6;}
  td.num,th.num{text-align:right;}
  .missing{color:#b45309;}
  .total-row td{border-top:2px solid #111827;border-bottom:none;font-weight:700;font-size:15px;padding-top:12px;}
  h2{font-size:14px;margin:0 0 10px;}
  /* Same colored-badge treatment as the on-screen breakdown
     (InvoiceBreakdown.jsx) — text stays plain gray always, the hue is
     just a background tint + dot, never the identity carrier, so it
     degrades gracefully if a printer/PDF viewer drops background colors.
     print-color-adjust forces the tint to actually show up when printed
     or saved as PDF instead of silently going white. */
  .badge{display:inline-flex;align-items:center;gap:5px;border-radius:999px;padding:2px 9px;font-size:11px;font-weight:600;color:#374151;white-space:nowrap;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  .dot{width:6px;height:6px;border-radius:999px;flex-shrink:0;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
  @media print{ body{margin:20px auto;} }
`;

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const OUTCOME_LABEL = {
  completed: "Completed", partially_completed: "Partially Completed", no_show: "No-Show",
  dropped_off: "Candidate Drop-Off", cancelled: "Cancelled", declined: "Declined",
  completed_late: "Completed (Late Feedback)",
};

// Mirrors InvoiceBreakdown.jsx's own MISSING_REASON_LABELS — see
// missingRateReason (payRateHistory.js) for what each actually means.
// Absent (older, already-frozen invoices generated before this was
// tracked) just shows the plain "no rate set" text with no reason.
const MISSING_REASON_LABEL = {
  no_rate: "no rate configured",
  program_mismatch: "no rate covers this program",
  not_yet_effective: "rate starts after this interview's date",
};

// Same colored-badge logic as InvoiceBreakdown.jsx's CategoryBadge, just
// built as a plain HTML/CSS string here since this document has no React.
function badge(label, hex) {
  return `<span class="badge" style="background:${hex}14;box-shadow:inset 0 0 0 1px ${hex}40"><span class="dot" style="background:${hex}"></span>${esc(label)}</span>`;
}

// gstRatePercent is the invoice's own frozen Invoice.gstRatePercent (0/absent
// for an "individual" invoice, or any vendor that never set one) — adds a
// GST + Total column per row plus a 3-way totals row (pre-tax Subtotal, GST,
// grand Total) instead of the plain single Total column, same as
// InvoiceBreakdown.jsx's on-screen table right above it.
function lineItemsTable(lineItems, total, gstRatePercent = 0) {
  const showsProgramColumn = lineItems.some(l => l.programName);
  // Sorted so color assignment is stable regardless of row order, and
  // scoped to just this invoice's own programs so two different ones
  // shown together here never land on the same badge color.
  const programOrder = [...new Set(lineItems.map(l => l.programName).filter(Boolean))].sort();
  const gstAmountFor = (subtotal) => Math.round(subtotal * gstRatePercent) / 100;
  const subtotalSum = lineItems.reduce((sum, l) => sum + l.subtotal, 0);
  const gstSum = gstRatePercent ? lineItems.reduce((sum, l) => sum + gstAmountFor(l.subtotal), 0) : 0;
  const rows = lineItems.map(l => `
    <tr>
      ${showsProgramColumn ? `<td>${l.programName ? badge(l.programName, programHue(l.programName, programOrder)) : "—"}</td>` : ""}
      <td>${badge(`${l.duration} min`, durationHue(l.duration))}</td>
      <td>${OUTCOME_LABEL[l.outcome] || l.outcome}</td>
      <td class="num">${l.count}</td>
      <td class="num">${l.hasRate ? `₹${l.rate.toLocaleString("en-IN")}`
        : `<span class="missing">${l.missingReason ? esc(MISSING_REASON_LABEL[l.missingReason] || l.missingReason) : "no rate set"}</span>`}</td>
      <td class="num">₹${l.subtotal.toLocaleString("en-IN")}</td>
      ${gstRatePercent > 0 ? `<td class="num">₹${gstAmountFor(l.subtotal).toLocaleString("en-IN")}</td><td class="num">₹${(l.subtotal + gstAmountFor(l.subtotal)).toLocaleString("en-IN")}</td>` : ""}
    </tr>`).join("");
  return `
    <h2>Breakdown</h2>
    <table>
      <thead><tr>${showsProgramColumn ? "<th>Program</th>" : ""}<th>Duration</th><th>Outcome</th><th class="num">Count</th><th class="num">Rate</th>
        <th class="num">${gstRatePercent > 0 ? "Amount" : "Subtotal"}</th>
        ${gstRatePercent > 0 ? `<th class="num">GST (${gstRatePercent}%)</th><th class="num">Total</th>` : ""}
      </tr></thead>
      <tbody>${rows}
        <tr class="total-row">
          <td colspan="${showsProgramColumn ? 5 : 4}">Total</td>
          <td class="num">₹${subtotalSum.toLocaleString("en-IN")}</td>
          ${gstRatePercent > 0 ? `<td class="num">₹${gstSum.toLocaleString("en-IN")}</td><td class="num">₹${total.toLocaleString("en-IN")}</td>` : ""}
        </tr>
      </tbody>
    </table>`;
}

function billingColumn(label, details) {
  const lines = [
    details.address && `<p class="billing-line">${esc(details.address).replace(/\n/g, "<br/>")}</p>`,
    details.email && `<p class="billing-line">${esc(details.email)}</p>`,
    details.phone && `<p class="billing-line">${esc(details.phone)}</p>`,
    details.gstin && `<p class="billing-line">GSTIN: ${esc(details.gstin)}</p>`,
    details.pan && `<p class="billing-line">PAN: ${esc(details.pan)}</p>`,
  ].filter(Boolean).join("");
  return `<div class="billing-col"><p class="billing-label">${label}</p><p class="billing-name">${esc(details.name)}</p>${lines}</div>`;
}

// `billedByRecord` is the live Vendor doc (scope "vendor") or User doc
// (scope "individual") this invoice belongs to — its own "Billed To"
// company/personal billing details (src/types.ts), looked up by the caller
// since the invoice itself only ever freezes vendorId/interviewerId, not
// their billing details. NxtWave's own fixed "Billed By" profile
// (src/api/companyProfile.ts) is fetched here directly — it's a single
// app-wide settings doc, never per-invoice.
export function openInvoicePrintWindow(invoice, billedByRecord) {
  const w = window.open("", "_blank");
  if (!w) { alert("Please allow popups for this site to view the invoice."); return; }
  const vendorDetails = vendorBillingDetails(invoice, billedByRecord);
  getCompanyProfile().then(companyProfile => {
    const companyDetails = companyBillingDetails(companyProfile);
    const logoUrl = `${window.location.origin}/nxtwave-logo-circle.png`;
    const body = `
      <div class="brand-header">
        <div>
          <h1>Invoice</h1>
          ${invoice.invoiceNumber ? `<p class="brand-sub">Invoice No # ${esc(invoice.invoiceNumber)}</p>` : ""}
        </div>
        <img class="brand-logo" src="${logoUrl}" alt="NxtWave" />
      </div>
      <div class="billing">
        ${billingColumn("Billed By", companyDetails)}
        ${billingColumn("Billed To", vendorDetails)}
      </div>
      <div class="meta">
        <div>${invoice.scope === "vendor" ? "Vendor Invoice" : "Individual Panelist Invoice"}</div>
        <div style="text-align:right;">
          Period: ${formatDateOrdinal(invoice.periodStart)} – ${formatDateOrdinal(invoice.periodEnd)}<br/>
          Generated: ${formatDateOrdinal(invoice.generatedAt.slice(0, 10))}
        </div>
      </div>
      ${lineItemsTable(invoice.lineItems, invoice.total, invoice.gstRatePercent || 0)}
    `;
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><title>Invoice — ${esc(vendorDetails.name)}</title><style>${STYLES}</style></head><body>${body}<script>window.onload=function(){setTimeout(function(){window.print();},400);}<\/script></body></html>`;
    // Navigated to a Blob URL instead of document.write()-ing into the
    // blank tab opened above — a plain window.open("", "_blank") leaves the
    // tab's own address at "about:blank" forever (document.write doesn't
    // change it), which is exactly what a browser's print "Headers and
    // footers" option then prints at the bottom of every page. A real (if
    // ugly) blob: URL replaces that. Browsers still don't let a page
    // suppress that header/footer entirely — unchecking "Headers and
    // footers" under the print dialog's "More settings" is the only full
    // fix, on the viewer's own end.
    const blobUrl = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    w.addEventListener("load", () => setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000));
    w.location.href = blobUrl;
  });
}
