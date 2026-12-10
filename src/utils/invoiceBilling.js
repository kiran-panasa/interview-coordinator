// Shared "Billed By" (NxtWave's own fixed company profile) / "Billed To"
// (this vendor's or panelist's own details) resolution — used by both the
// on-screen breakdown (InvoiceBreakdown.jsx) and the printable/PDF document
// (invoiceDocument.js), so the two can never show different details for the
// same invoice.

// The "Billed To" side — this vendor's own company billing details (scope
// "vendor") or this panelist's own simpler details (scope "individual"),
// from the live Vendor/User record (src/types.ts) passed in by the caller
// (not frozen on the invoice itself, so an address fixed AFTER an older
// invoice was generated still shows correctly today). `record` is optional
// — an older caller, or a record that hasn't loaded yet, just shows the
// name with no further details.
export function vendorBillingDetails(invoice, record) {
  const name = invoice.vendorName || invoice.interviewerName || "—";
  if (!record) return { name, address: "", email: "", phone: "", gstin: "", pan: "" };
  return invoice.scope === "vendor"
    ? { name, address: record.billingAddress || "", email: record.billingEmail || "", phone: record.billingPhone || "", gstin: record.billingGstin || "", pan: record.billingPan || "" }
    : { name, address: record.billingAddress || "", email: "", phone: "", gstin: "", pan: record.billingPan || "" };
}

// The "Billed By" side — NxtWave's own fixed company profile
// (src/api/companyProfile.ts) — same shape as the above so both sides can
// share one rendering component.
export function companyBillingDetails(companyProfile) {
  if (!companyProfile) return { name: "—", address: "", email: "", phone: "", gstin: "", pan: "" };
  return { name: companyProfile.name || "—", address: companyProfile.address || "", email: "", phone: "", gstin: companyProfile.gstin || "", pan: companyProfile.pan || "" };
}
