import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatDateOrdinal } from "./dates";
import { programHue, durationHue } from "./invoiceColors";
import { getCompanyProfile } from "../api/companyProfile";
import { vendorBillingDetails, companyBillingDetails } from "./invoiceBilling";

// Real client-side PDF generation (jsPDF + jspdf-autotable) instead of
// invoiceDocument.js's window.print()-based flow. A print dialog can never
// be made to drop its own injected header/footer (date, page title, the
// tab's URL, page number) — that's a browser-level "Headers and footers"
// setting, not something a page can suppress. Calling doc.save(...) here
// triggers a genuine file download with no print dialog involved at all,
// so there is no browser-injected chrome to strip in the first place.

const OUTCOME_LABEL = {
  completed: "Completed", partially_completed: "Partially Completed", no_show: "No-Show",
  dropped_off: "Candidate Drop-Off", cancelled: "Cancelled", declined: "Declined",
  completed_late: "Completed (Late Feedback)",
};

const MISSING_REASON_LABEL = {
  no_rate: "no rate configured",
  program_mismatch: "no rate covers this program",
  not_yet_effective: "rate starts after this interview's date",
};

// jsPDF's built-in fonts (helvetica/times/courier) only cover WinAnsi —
// there's no ₹ glyph, so it would otherwise print as a missing-glyph box.
// "Rs." is the plain-text substitute, PDF-only (the on-screen/HTML-print
// versions keep ₹ since real fonts render it fine there).
function money(n) {
  return `Rs. ${Math.round(n).toLocaleString("en-IN")}`;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Blends a hue toward white to approximate the ~8% CSS tint
// (InvoiceBreakdown.jsx / invoiceDocument.js's `${hex}14` background) as a
// flat RGB, since PDF cell fills here are opaque.
function tint(hex, amount = 0.88) {
  const [r, g, b] = hexToRgb(hex);
  const mix = (c) => Math.round(c + (255 - c) * amount);
  return [mix(r), mix(g), mix(b)];
}

async function loadLogoDataUrl() {
  try {
    const res = await fetch(`${window.location.origin}/nxtwave-logo-circle.png`);
    const blob = await res.blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function drawBillingColumn(doc, x, colWidth, label, details, startY) {
  let y = startY;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(156, 163, 175);
  doc.text(label.toUpperCase(), x, y);
  y += 14;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(17, 24, 39);
  // Unlike the address/email/etc. lines below, this used to be a single
  // unwrapped doc.text() call — fine for a short name, but a long company
  // name (e.g. "Nxtwave Disruptive Technologies Private Limited") ran
  // straight past colWidth and visibly overlapped the other billing column.
  const nameLines = doc.splitTextToSize(details.name || "—", colWidth);
  doc.text(nameLines, x, y);
  y += 15 * nameLines.length;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(75, 85, 99);
  const lines = [];
  if (details.address) lines.push(...String(details.address).split("\n"));
  if (details.email) lines.push(details.email);
  if (details.phone) lines.push(details.phone);
  if (details.gstin) lines.push(`GSTIN: ${details.gstin}`);
  if (details.pan) lines.push(`PAN: ${details.pan}`);
  for (const line of lines) {
    const wrapped = doc.splitTextToSize(line, colWidth);
    doc.text(wrapped, x, y);
    y += 13 * wrapped.length;
  }
  return y;
}

function sanitizeFilename(s) {
  return String(s || "invoice").replace(/[^a-z0-9-]+/gi, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

// `billedByRecord` is the live Vendor doc (scope "vendor") or User doc
// (scope "individual") this invoice belongs to, same as
// openInvoicePrintWindow (invoiceDocument.js) — see invoiceBilling.js.
export async function downloadInvoicePdf(invoice, billedByRecord) {
  const vendorDetails = vendorBillingDetails(invoice, billedByRecord);
  const [companyProfile, logoDataUrl] = await Promise.all([getCompanyProfile(), loadLogoDataUrl()]);
  const companyDetails = companyBillingDetails(companyProfile);

  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 40;

  // Branded header banner — "Invoice", plus who it's for (whichever vendor
  // or individual panelist this invoice's own "Billed To" name resolves to,
  // same vendorDetails.name as the billing column below — never a
  // per-vendor hardcoded string, so a brand-new vendor gets this for free).
  const vendorLabel = vendorDetails.name || "";
  const bannerHeight = vendorLabel ? 80 : 64;
  doc.setFillColor(15, 23, 42); // #0f172a
  doc.rect(0, 0, pageWidth, bannerHeight, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.text("Invoice", marginX, 40);
  if (vendorLabel) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.setTextColor(203, 213, 225); // slate-300 — muted against the dark banner
    const maxW = pageWidth - marginX * 2 - 56; // leaves room for the logo
    const label = doc.getTextWidth(vendorLabel) > maxW
      ? `${doc.splitTextToSize(vendorLabel, maxW)[0]}…`
      : vendorLabel;
    doc.text(`— ${label}`, marginX, 60);
  }
  if (logoDataUrl) {
    try { doc.addImage(logoDataUrl, "PNG", pageWidth - marginX - 32, bannerHeight / 2 - 16, 32, 32); } catch { /* bad/unreadable image, skip it */ }
  }

  // Billed By / Billed To columns
  const colWidth = (pageWidth - marginX * 2 - 24) / 2;
  const columnStartY = bannerHeight + 32;
  const leftEnd = drawBillingColumn(doc, marginX, colWidth, "Billed By", companyDetails, columnStartY);
  const rightEnd = drawBillingColumn(doc, marginX + colWidth + 24, colWidth, "Billed To", vendorDetails, columnStartY);
  let y = Math.max(leftEnd, rightEnd) + 14;

  // Meta line: scope label left, Period/Generated right
  doc.setDrawColor(243, 244, 246);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 18;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(31, 41, 55);
  doc.text(invoice.scope === "vendor" ? "Vendor Invoice" : "Individual Panelist Invoice", marginX, y);
  doc.text(`Period: ${formatDateOrdinal(invoice.periodStart)} – ${formatDateOrdinal(invoice.periodEnd)}`, pageWidth - marginX, y, { align: "right" });
  doc.text(`Generated: ${formatDateOrdinal(invoice.generatedAt.slice(0, 10))}`, pageWidth - marginX, y + 13, { align: "right" });
  y += 34;

  const lineItems = invoice.lineItems;
  const showsProgramColumn = lineItems.some(l => l.programName);
  // Same stable, invoice-scoped assignment as InvoiceBreakdown.jsx /
  // invoiceDocument.js — see invoiceColors.js.
  const programOrder = [...new Set(lineItems.map(l => l.programName).filter(Boolean))].sort();
  const gstRatePercent = invoice.gstRatePercent || 0;
  const gstAmountFor = (subtotal) => Math.round(subtotal * gstRatePercent) / 100;
  const subtotalSum = lineItems.reduce((sum, l) => sum + l.subtotal, 0);
  const gstSum = gstRatePercent ? lineItems.reduce((sum, l) => sum + gstAmountFor(l.subtotal), 0) : 0;

  const programColIdx = showsProgramColumn ? 1 : -1;
  const durationColIdx = showsProgramColumn ? 2 : 1;

  const head = [[
    "Service",
    ...(showsProgramColumn ? ["Program"] : []),
    "Duration", "Outcome", "Count", "Rate",
    gstRatePercent > 0 ? "Amount" : "Subtotal",
    ...(gstRatePercent > 0 ? [`GST (${gstRatePercent}%)`, "Total"] : []),
  ]];
  const body = lineItems.map(l => [
    "Interviews",
    ...(showsProgramColumn ? [l.programName || "—"] : []),
    `${l.duration} min`,
    OUTCOME_LABEL[l.outcome] || l.outcome,
    String(l.count),
    l.hasRate ? money(l.rate) : (l.missingReason ? (MISSING_REASON_LABEL[l.missingReason] || l.missingReason) : "no rate set"),
    money(l.subtotal),
    ...(gstRatePercent > 0 ? [money(gstAmountFor(l.subtotal)), money(l.subtotal + gstAmountFor(l.subtotal))] : []),
  ]);
  const foot = [[
    "",
    ...(showsProgramColumn ? [""] : []),
    "Total", "", "", "",
    money(subtotalSum),
    ...(gstRatePercent > 0 ? [money(gstSum), money(invoice.total)] : []),
  ]];
  const numericColsFromEnd = gstRatePercent > 0 ? 4 : 2; // Count/Rate/Subtotal(/GST/Total) right-aligned

  // Badge hue for a body row's Program/Duration cell, or null elsewhere —
  // shared between didParseCell (tint fill) and didDrawCell (dot), same
  // palette InvoiceBreakdown.jsx/invoiceDocument.js already use.
  function hueFor(data) {
    if (data.section !== "body") return null;
    const item = lineItems[data.row.index];
    if (programColIdx !== -1 && data.column.index === programColIdx) {
      return item.programName ? programHue(item.programName, programOrder) : null;
    }
    if (data.column.index === durationColIdx) return durationHue(item.duration);
    return null;
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, top: 50 },
    head, body, foot,
    theme: "plain",
    styles: { fontSize: 9, textColor: [31, 41, 55], cellPadding: { top: 5, right: 5, bottom: 5, left: 5 } },
    headStyles: { textColor: [107, 114, 128], fontStyle: "bold", lineWidth: { bottom: 1 }, lineColor: [229, 231, 235] },
    footStyles: { textColor: [17, 24, 39], fontStyle: "bold", lineWidth: { top: 1.5 }, lineColor: [17, 24, 39] },
    bodyStyles: { lineWidth: { bottom: 0.5 }, lineColor: [243, 244, 246] },
    columnStyles: Object.fromEntries(
      head[0].map((_, i) => [i, i >= head[0].length - numericColsFromEnd ? { halign: "right" } : {}])
    ),
    didParseCell(data) {
      const hue = hueFor(data);
      if (hue) {
        data.cell.styles.fillColor = tint(hue);
        data.cell.styles.cellPadding = { top: 5, right: 5, bottom: 5, left: 12 };
      }
    },
    didDrawCell(data) {
      const hue = hueFor(data);
      if (!hue) return;
      const [r, g, b] = hexToRgb(hue);
      doc.setFillColor(r, g, b);
      doc.circle(data.cell.x + 6, data.cell.y + data.cell.height / 2, 1.8, "F");
    },
  });

  // Confirmation signature — same confirmationSignature data URL shown on
  // InvoiceBreakdown.jsx, placed below the table so it's visible on the
  // downloaded document too, not just on-screen. Absent on any invoice
  // confirmed before this existed, or admin's own "Confirm on their behalf"
  // escape hatch (no signature to attach there).
  if (invoice.confirmationSignature) {
    const pageHeight = doc.internal.pageSize.getHeight();
    const maxW = 140, maxH = 50;
    let sigY = doc.lastAutoTable.finalY + 28;
    if (sigY + maxH + 24 > pageHeight - marginX) {
      doc.addPage();
      sigY = marginX + 20;
    }
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(156, 163, 175);
    doc.text("CONFIRMED WITH SIGNATURE", marginX, sigY);
    sigY += 10;
    try {
      const { width, height } = doc.getImageProperties(invoice.confirmationSignature);
      const scale = Math.min(maxW / width, maxH / height, 1);
      const drawW = width * scale, drawH = height * scale;
      doc.addImage(invoice.confirmationSignature, "JPEG", marginX, sigY, drawW, drawH);
      doc.setDrawColor(209, 213, 219);
      doc.line(marginX, sigY + drawH + 4, marginX + maxW, sigY + drawH + 4);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(75, 85, 99);
      const signedLine = [
        invoice.confirmedByName || "Signed",
        invoice.confirmedAt ? formatDateOrdinal(invoice.confirmedAt.slice(0, 10)) : null,
      ].filter(Boolean).join(" — ");
      doc.text(signedLine, marginX, sigY + drawH + 16);
    } catch { /* bad/unreadable image, skip it */ }
  }

  const filename = `${sanitizeFilename(invoice.invoiceNumber) || "invoice"}-${sanitizeFilename(vendorDetails.name)}.pdf`;
  doc.save(filename);
}
