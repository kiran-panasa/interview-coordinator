import { useEffect, useState } from "react";
import { IndianRupee, Download, Loader2 } from "lucide-react";
import { useAuth } from "../../AuthContext";
import { useCompanyProfile } from "../../hooks/queries";
import { getInvoicesForInterviewer, confirmInvoice } from "../../api/invoices";
import { downloadInvoicePdf } from "../../utils/invoicePdf";
import { formatDateOrdinal } from "../../utils/dates";
import InvoiceBreakdown from "../../features/interviews/InvoiceBreakdown";
import SignatureUpload from "../../features/interviews/SignatureUpload";

function Card({ children, className = "" }) {
  return <div className={`bg-white rounded-[1.75rem] border border-gray-100 shadow-soft ${className}`}>{children}</div>;
}

// A panelist under an "individual"-billingType vendor (or "No Vendor")
// invoices THEMSELVES — see PayRate's own comment in types.ts and the
// INVOICE_NAV_ITEM comment in VendorDashboardPage.jsx, which only shows
// that page's Invoice tab for an "invoiced" vendor's own lump-sum invoice.
// This is that promised other half: the same view/confirm/print flow,
// scoped to just this interviewer's own invoices (api/invoices.ts's
// getInvoicesForInterviewer + confirmInvoice already supported this scope
// from the start — only this page itself was missing).
export default function MyInvoicesPage() {
  const { currentUser, userProfile } = useAuth();
  const { data: companyProfile } = useCompanyProfile();
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState(null);
  // Keyed by invoice id so a signature picked for one invoice doesn't leak
  // onto another if more than one ever got expanded in the same session.
  const [signatures, setSignatures] = useState({});

  useEffect(() => {
    if (!currentUser?.uid) return;
    getInvoicesForInterviewer(currentUser.uid).then(setInvoices).finally(() => setLoading(false));
  }, [currentUser?.uid]);

  const handleConfirm = async (inv) => {
    const signature = signatures[inv.id];
    if (!signature) return;
    const name = userProfile?.displayName || currentUser.email;
    await confirmInvoice(inv.id, currentUser.uid, name, signature);
    setInvoices(cur => cur.map(x => x.id === inv.id
      ? { ...x, status: "confirmed", confirmedAt: new Date().toISOString(), confirmedBy: currentUser.uid, confirmedByName: name, confirmationSignature: signature }
      : x));
    setSignatures(cur => { const n = { ...cur }; delete n[inv.id]; return n; });
  };

  return (
    <div className="p-4 md:p-8 max-w-3xl mx-auto space-y-5">
      <h1 className="text-xl font-bold text-gray-900 tracking-tight flex items-center gap-2">
        <IndianRupee className="w-5 h-5 text-emerald-600" /> My Invoices
      </h1>

      {loading ? (
        <div className="flex items-center justify-center py-16 text-gray-400">
          <Loader2 className="w-5 h-5 animate-spin" />
        </div>
      ) : invoices.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="text-sm text-gray-400">No invoices generated yet.</p>
        </Card>
      ) : (
        <div className="space-y-2.5">
          {invoices.map(inv => {
            const status = inv.status || "pending_confirmation";
            const isOpen = expandedId === inv.id;
            return (
              <Card key={inv.id} className="overflow-hidden">
                <div role="button" tabIndex={0}
                  onClick={() => setExpandedId(cur => cur === inv.id ? null : inv.id)}
                  onKeyDown={e => { if (e.key === "Enter") setExpandedId(cur => cur === inv.id ? null : inv.id); }}
                  className="p-4 flex items-center justify-between gap-3 flex-wrap cursor-pointer hover:bg-gray-50/60 transition-colors">
                  <div>
                    <p className="text-sm font-bold text-gray-800">{formatDateOrdinal(inv.periodStart)} – {formatDateOrdinal(inv.periodEnd)}</p>
                    <p className="text-xs text-gray-400 mt-0.5">Generated {formatDateOrdinal(inv.generatedAt.slice(0, 10))} by {inv.generatedByName}</p>
                    <span className={`inline-block mt-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
                      status === "processed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                        : status === "confirmed" ? "bg-brand-50 text-brand-700 ring-brand-200"
                        : "bg-amber-50 text-amber-700 ring-amber-200"
                    }`}>
                      {status === "processed" ? "Processed" : status === "confirmed" ? "Confirmed" : "Pending your confirmation"}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <p className="text-base font-bold text-gray-900">₹{inv.total.toLocaleString("en-IN")}</p>
                    <button onClick={e => { e.stopPropagation(); downloadInvoicePdf(inv, userProfile); }}
                      className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </button>
                  </div>
                </div>
                {isOpen && (
                  <div className="px-4 pb-4 border-t border-gray-100 pt-4 space-y-3">
                    {/* Same Download PDF action as the collapsed row above —
                       repeated here too so it's reachable without closing
                       this breakdown first. */}
                    <div className="flex justify-end">
                      <button onClick={e => { e.stopPropagation(); downloadInvoicePdf(inv, userProfile); }}
                        className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
                        <Download className="w-3.5 h-3.5" /> Download PDF
                      </button>
                    </div>
                    <InvoiceBreakdown lineItems={inv.lineItems} panelists={inv.panelists} total={inv.total}
                      invoice={inv} billedByRecord={userProfile} companyProfile={companyProfile} />
                    {status === "pending_confirmation" && (
                      <div className="space-y-2.5 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                        <p className="text-xs text-amber-800">
                          I confirm the interview counts and payment amount above are accurate.
                        </p>
                        <SignatureUpload
                          value={signatures[inv.id] || null}
                          onChange={sig => setSignatures(cur => sig ? { ...cur, [inv.id]: sig } : (() => { const n = { ...cur }; delete n[inv.id]; return n; })())}
                        />
                        <div className="flex justify-end">
                          <button onClick={e => { e.stopPropagation(); handleConfirm(inv); }}
                            disabled={!signatures[inv.id]}
                            title={signatures[inv.id] ? "" : "Upload your signature first"}
                            className="flex-shrink-0 text-xs font-semibold text-white bg-brand-600 rounded-full px-4 py-1.5 hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                            Confirm &amp; Proceed
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
