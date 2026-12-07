import { formatDate } from "./dates";

// Same window.open + document.write + auto-print pattern AboutPage.jsx's
// own openPrintWindow already uses for the Interviewer/Content Team guides
// — reused here rather than imported since that one's a local helper, not
// exported. No new PDF library needed: the browser's own print-to-PDF is
// the actual document generator.
const STYLES = `
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#1f2937;max-width:800px;margin:40px auto;padding:0 24px;}
  h1{font-size:22px;margin:0 0 4px;}
  .sub{color:#6b7280;font-size:13px;margin:0 0 28px;}
  .meta{display:flex;justify-content:space-between;margin-bottom:24px;font-size:13px;}
  .meta div{line-height:1.6;}
  .meta b{display:block;color:#111827;font-size:14px;}
  table{width:100%;border-collapse:collapse;margin-bottom:28px;font-size:13px;}
  th{text-align:left;color:#6b7280;font-size:11px;text-transform:uppercase;letter-spacing:.03em;border-bottom:2px solid #e5e7eb;padding:8px 6px;}
  td{padding:8px 6px;border-bottom:1px solid #f3f4f6;}
  td.num,th.num{text-align:right;}
  .missing{color:#b45309;}
  .total-row td{border-top:2px solid #111827;border-bottom:none;font-weight:700;font-size:15px;padding-top:12px;}
  h2{font-size:14px;margin:0 0 10px;}
  @media print{ body{margin:20px auto;} }
`;

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const OUTCOME_LABEL = {
  completed: "Completed", partially_completed: "Partially Completed", no_show: "No-Show",
  dropped_off: "Candidate Drop-Off", cancelled: "Cancelled", declined: "Declined",
};

function lineItemsTable(lineItems, total) {
  const rows = lineItems.map(l => `
    <tr>
      <td>${l.duration} min</td>
      <td>${OUTCOME_LABEL[l.outcome] || l.outcome}${l.late ? ` <span class="missing">(late feedback)</span>` : ""}</td>
      <td class="num">${l.count}</td>
      <td class="num">${l.hasRate ? `₹${l.rate.toLocaleString("en-IN")}` : `<span class="missing">no rate set</span>`}</td>
      <td class="num">₹${l.subtotal.toLocaleString("en-IN")}</td>
    </tr>`).join("");
  return `
    <h2>Breakdown</h2>
    <table>
      <thead><tr><th>Duration</th><th>Outcome</th><th class="num">Count</th><th class="num">Rate</th><th class="num">Subtotal</th></tr></thead>
      <tbody>${rows}
        <tr class="total-row"><td colspan="4">Total</td><td class="num">₹${total.toLocaleString("en-IN")}</td></tr>
      </tbody>
    </table>`;
}

function panelistTable(panelists, lineItems) {
  if (!panelists || !panelists.length) return "";
  const outcomeColumns = [...new Set(lineItems.map(l => l.outcome))];
  const rows = panelists.map(p => `
    <tr>
      <td>${esc(p.interviewerName)}</td>
      ${outcomeColumns.map(o => `<td class="num">${p.countsByOutcome[o] || 0}</td>`).join("")}
      <td class="num">₹${p.total.toLocaleString("en-IN")}</td>
    </tr>`).join("");
  return `
    <h2>By Panelist</h2>
    <table>
      <thead><tr><th>Panelist</th>${outcomeColumns.map(o => `<th class="num">${OUTCOME_LABEL[o] || o}</th>`).join("")}<th class="num">Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

export function openInvoicePrintWindow(invoice) {
  const w = window.open("", "_blank");
  if (!w) { alert("Please allow popups for this site to view the invoice."); return; }
  const billedTo = invoice.vendorName || invoice.interviewerName || "—";
  const body = `
    <h1>Invoice</h1>
    <p class="sub">NxtWave Interview Coordinator</p>
    <div class="meta">
      <div><b>${esc(billedTo)}</b>${invoice.scope === "vendor" ? "Vendor" : "Individual Panelist"}</div>
      <div style="text-align:right;">
        Period: ${formatDate(invoice.periodStart)} – ${formatDate(invoice.periodEnd)}<br/>
        Generated: ${formatDate(invoice.generatedAt.slice(0, 10))}
      </div>
    </div>
    ${lineItemsTable(invoice.lineItems, invoice.total)}
    ${invoice.scope === "vendor" ? panelistTable(invoice.panelists, invoice.lineItems) : ""}
  `;
  w.document.write(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"/><title>Invoice — ${esc(billedTo)}</title><style>${STYLES}</style></head><body>${body}<script>window.onload=function(){setTimeout(function(){window.print();},400);}<\/script></body></html>`);
  w.document.close();
}
