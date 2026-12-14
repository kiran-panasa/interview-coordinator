import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, ChevronLeft, ChevronRight, Building2, User as UserIcon, Download, Trash2, Check } from "lucide-react";
import { useVendors, useUsers, useCompanyProfile } from "../../hooks/queries";
import { useAuth } from "../../AuthContext";
import { getPayRates, repairPayRateKeys } from "../../api/payRates";
import { getFeedbackDeadlineSettings } from "../../api/feedbackDeadlineSettings";
import {
  getInvoicesForMonth, createInvoice, confirmInvoice, markInvoiceProcessed, deleteInvoice,
} from "../../api/invoices";
import { getInterviewsForVendor, getInterviewsForInterviewers } from "../../api/interviews";
import { computeInvoice } from "../../utils/invoiceCalc";
import { downloadInvoicePdf } from "../../utils/invoicePdf";
import { formatDateOrdinal } from "../../utils/dates";
import Toast from "../../components/Toast";
import Modal from "../../components/Modal";
import InvoiceBreakdown from "../../features/interviews/InvoiceBreakdown";

const NO_VENDOR_ID = "__none__";

function monthStartIso(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; }
function monthEndIso(d) {
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, "0")}-${String(last.getDate()).padStart(2, "0")}`;
}
function monthLabel(d) { return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" }); }

function Card({ children, className = "" }) {
  return <div className={`bg-white rounded-[1.75rem] border border-gray-100 shadow-soft ${className}`}>{children}</div>;
}

// This admin's own centralized Invoices page — replaces having to browse
// into each vendor's own dashboard one at a time (Admin -> Vendor
// Dashboards) just to generate or check that period's invoice. Covers
// BOTH kinds this app invoices: an "Invoiced" vendor's own single lump-sum
// invoice, and every individual panelist's own invoice (every
// "Individual"-billingType vendor's panelists, plus "No Vendor"'s) — admin
// can generate either kind, for one or many at once, for a full calendar
// month at a time (the vendor/interviewer's own self-serve "Generate a new
// invoice" on their own dashboard still allows an arbitrary custom range;
// this bulk path always uses a full month, which is also what
// getInvoicesForMonth's exact-match query relies on).
export default function AdminInvoicesPage() {
  const { currentUser, userProfile } = useAuth();
  const { data: vendors = [] } = useVendors();
  const { data: users = [] } = useUsers();
  const { data: companyProfile } = useCompanyProfile();
  const [payRates, setPayRates] = useState([]);
  const [feedbackDeadlineSettings, setFeedbackDeadlineSettings] = useState(null);
  const [month, setMonth] = useState(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d; });
  const [invoices, setInvoices] = useState([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [selectedVendorIds, setSelectedVendorIds] = useState(new Set());
  const [selectedPanelistIds, setSelectedPanelistIds] = useState(new Set());
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState(null);

  const periodStart = monthStartIso(month);
  const periodEnd = monthEndIso(month);

  // One-time self-heal for a since-fixed bug (a program-split rate's key
  // used to ignore which program it was for) — see repairPayRateKeys'
  // own comment. A no-op once nothing's left to fix.
  useEffect(() => { repairPayRateKeys().then(() => getPayRates().then(setPayRates)); }, []);
  useEffect(() => { getFeedbackDeadlineSettings().then(setFeedbackDeadlineSettings); }, []);
  useEffect(() => {
    setLoadingInvoices(true);
    getInvoicesForMonth(periodStart).then(setInvoices).finally(() => setLoadingInvoices(false));
    setSelectedVendorIds(new Set());
    setSelectedPanelistIds(new Set());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodStart]);

  const invoicedVendors = useMemo(() => vendors.filter(v => v.billingType === "invoiced"), [vendors]);
  // Every group whose panelists each invoice themselves — "Individual"-
  // billingType vendors (the default) plus the "No Vendor" pseudo-group
  // (active interviewers with no vendor at all), same reserved id/shape
  // PayRatesTab.jsx/VendorDashboardPage.jsx already use for it.
  const individualGroups = useMemo(() => {
    const groups = vendors
      .filter(v => v.billingType !== "invoiced")
      .map(v => ({ id: v.id, name: v.name,
        panelists: users.filter(u => u.vendorId === v.id && u.role === "interviewer" && u.status === "active") }));
    const noVendorPanelists = users.filter(u => !u.vendorId && u.role === "interviewer" && u.status === "active");
    groups.push({ id: NO_VENDOR_ID, name: "No Vendor", panelists: noVendorPanelists });
    return groups.filter(g => g.panelists.length > 0);
  }, [vendors, users]);

  const existingKeys = useMemo(() => new Set(
    invoices.map(inv => inv.scope === "vendor" ? `v:${inv.vendorId}` : `i:${inv.interviewerId}`)
  ), [invoices]);

  const toggleVendor = (id) => setSelectedVendorIds(cur => {
    const next = new Set(cur);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const togglePanelist = (id) => setSelectedPanelistIds(cur => {
    const next = new Set(cur);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });
  const toggleGroup = (group) => setSelectedPanelistIds(cur => {
    const ids = group.panelists.map(p => p.id);
    const allSelected = ids.every(id => cur.has(id));
    const next = new Set(cur);
    ids.forEach(id => allSelected ? next.delete(id) : next.add(id));
    return next;
  });

  const selectedCount = selectedVendorIds.size + selectedPanelistIds.size;

  const handleGenerate = async () => {
    setGenerating(true);
    const generatedByName = userProfile?.displayName || userProfile?.email || "Admin";
    const vendorInterviewsCache = new Map();
    const getVendorInterviewsCached = async (vendorId) => {
      if (!vendorInterviewsCache.has(vendorId)) vendorInterviewsCache.set(vendorId, await getInterviewsForVendor(vendorId));
      return vendorInterviewsCache.get(vendorId);
    };
    let created = 0, skipped = 0;
    // "INV-Nov-02" style — the "02" is this invoice's own position among
    // every invoice (either scope) generated for this exact month so far,
    // continuing on from however many already exist for it (`invoices`,
    // loaded for this periodStart on mount/month-change) rather than
    // restarting at 1 every run.
    const monthAbbr = month.toLocaleDateString("en-US", { month: "short" });
    let nextSeq = invoices.length + 1;
    const nextInvoiceNumber = () => `INV-${monthAbbr}-${String(nextSeq++).padStart(2, "0")}`;

    for (const vendorId of selectedVendorIds) {
      if (existingKeys.has(`v:${vendorId}`)) { skipped++; continue; }
      const v = vendors.find(x => x.id === vendorId);
      const allInterviews = await getVendorInterviewsCached(vendorId);
      const periodInterviews = allInterviews.filter(iv => iv.scheduledDate >= periodStart && iv.scheduledDate <= periodEnd);
      const rates = payRates.filter(r => r.vendorId === vendorId && !r.interviewerId);
      const result = computeInvoice(periodInterviews, rates, feedbackDeadlineSettings, v?.billingGstRate || 0);
      await createInvoice({
        invoiceNumber: nextInvoiceNumber(),
        scope: "vendor", vendorId, vendorName: v?.name || "",
        periodStart, periodEnd, lineItems: result.lineItems, panelists: result.panelists, total: result.total,
        ...(v?.billingGstRate ? { gstRatePercent: v.billingGstRate } : {}),
        generatedBy: currentUser.uid, generatedByName,
      });
      created++;
    }

    // Group selected panelists by their real vendorId (shares one
    // getInterviewsForVendor call per vendor instead of one per panelist)
    // vs. "No Vendor" (its own batched getInterviewsForInterviewers).
    const byVendorId = new Map();
    const noVendorIds = [];
    selectedPanelistIds.forEach(pid => {
      const u = users.find(x => x.id === pid);
      if (!u) return;
      if (!u.vendorId) noVendorIds.push(pid);
      else { if (!byVendorId.has(u.vendorId)) byVendorId.set(u.vendorId, []); byVendorId.get(u.vendorId).push(pid); }
    });
    for (const [vendorId, pids] of byVendorId) {
      const allInterviews = await getVendorInterviewsCached(vendorId);
      for (const pid of pids) {
        if (existingKeys.has(`i:${pid}`)) { skipped++; continue; }
        const u = users.find(x => x.id === pid);
        const periodInterviews = allInterviews.filter(iv => iv.interviewerId === pid && iv.scheduledDate >= periodStart && iv.scheduledDate <= periodEnd);
        const rates = payRates.filter(r => r.interviewerId === pid);
        const result = computeInvoice(periodInterviews, rates, feedbackDeadlineSettings);
        await createInvoice({
          invoiceNumber: nextInvoiceNumber(),
          scope: "individual", interviewerId: pid, interviewerName: u?.displayName || u?.email || "—",
          periodStart, periodEnd, lineItems: result.lineItems, panelists: result.panelists, total: result.total,
          generatedBy: currentUser.uid, generatedByName,
        });
        created++;
      }
    }
    if (noVendorIds.length) {
      const allInterviews = await getInterviewsForInterviewers(noVendorIds);
      for (const pid of noVendorIds) {
        if (existingKeys.has(`i:${pid}`)) { skipped++; continue; }
        const u = users.find(x => x.id === pid);
        const periodInterviews = allInterviews.filter(iv => iv.interviewerId === pid && iv.scheduledDate >= periodStart && iv.scheduledDate <= periodEnd);
        const rates = payRates.filter(r => r.interviewerId === pid);
        const result = computeInvoice(periodInterviews, rates, feedbackDeadlineSettings);
        await createInvoice({
          invoiceNumber: nextInvoiceNumber(),
          scope: "individual", interviewerId: pid, interviewerName: u?.displayName || u?.email || "—",
          periodStart, periodEnd, lineItems: result.lineItems, panelists: result.panelists, total: result.total,
          generatedBy: currentUser.uid, generatedByName,
        });
        created++;
      }
    }

    const refreshed = await getInvoicesForMonth(periodStart);
    setInvoices(refreshed);
    setSelectedVendorIds(new Set());
    setSelectedPanelistIds(new Set());
    setGenerating(false);
    setToast({ message: `Generated ${created} invoice${created === 1 ? "" : "s"}${skipped ? ` — skipped ${skipped} already generated for ${monthLabel(month)}.` : "."}` });
  };

  // Normally the vendor contact/panelist confirms their own invoice from
  // their own dashboard (see confirmInvoice's own comment in api/invoices.ts)
  // — this is admin's own escape hatch for when they can't/won't (chasing
  // someone down just to unblock Mark Processed isn't always realistic),
  // or for testing. Same one-way status move either way.
  const handleConfirm = async (inv) => {
    const adminName = userProfile?.displayName || currentUser.email || "Admin";
    await confirmInvoice(inv.id, currentUser.uid, adminName);
    setInvoices(cur => cur.map(x => x.id === inv.id
      ? { ...x, status: "confirmed", confirmedAt: new Date().toISOString(), confirmedBy: currentUser.uid, confirmedByName: adminName }
      : x));
  };
  const handleMarkProcessed = async (inv) => {
    await markInvoiceProcessed(inv.id, currentUser.uid);
    setInvoices(cur => cur.map(x => x.id === inv.id ? { ...x, status: "processed", processedAt: new Date().toISOString(), processedBy: currentUser.uid } : x));
  };
  const handleDelete = async (inv) => {
    const who = inv.scope === "vendor" ? inv.vendorName : inv.interviewerName;
    if (!confirm(`Delete this invoice for "${who}" (${monthLabel(month)})? This can't be undone.`)) return;
    await deleteInvoice(inv.id);
    setInvoices(cur => cur.filter(x => x.id !== inv.id));
  };

  const vendorInvoices = invoices.filter(i => i.scope === "vendor").sort((a, b) => a.vendorName.localeCompare(b.vendorName));
  const individualInvoices = invoices.filter(i => i.scope === "individual").sort((a, b) => a.interviewerName.localeCompare(b.interviewerName));

  return (
    <div className="p-4 sm:p-6 md:p-8 space-y-5">
      {toast && <Toast message={toast.message} onDone={() => setToast(null)} />}
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 space-y-5 pb-1">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight flex items-center gap-2">
          <IndianRupee className="w-5 h-5 text-brand-500" /> Invoices
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Generate and review every vendor's and panelist's invoice for one month in one place.
        </p>
      </motion.div>

      <div className="flex items-center gap-2">
        <button onClick={() => setMonth(d => { const n = new Date(d); n.setMonth(n.getMonth() - 1); return n; })}
          className="p-2 rounded-full border border-gray-200 hover:bg-gray-50 transition-colors">
          <ChevronLeft className="w-4 h-4 text-gray-500" />
        </button>
        <p className="text-sm font-bold text-gray-800 w-40 text-center">{monthLabel(month)}</p>
        <button onClick={() => setMonth(d => { const n = new Date(d); n.setMonth(n.getMonth() + 1); return n; })}
          className="p-2 rounded-full border border-gray-200 hover:bg-gray-50 transition-colors">
          <ChevronRight className="w-4 h-4 text-gray-500" />
        </button>
      </div>
      </div>
      {/* ── end sticky header ── */}

      <Card className="p-5">
        <p className="text-sm font-bold text-gray-800 mb-3">Generate invoices for {monthLabel(month)}</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">Vendors (one lump invoice each)</p>
            {invoicedVendors.length === 0 ? (
              <p className="text-xs text-gray-400">No "Invoiced" vendors — set a vendor's billing type under Settings → General.</p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {invoicedVendors.map(v => {
                  const already = existingKeys.has(`v:${v.id}`);
                  return (
                    <label key={v.id} className={`flex items-center gap-2 px-2 py-1.5 rounded-lg ${already ? "opacity-40" : "hover:bg-gray-50 cursor-pointer"}`}>
                      <input type="checkbox" disabled={already} checked={selectedVendorIds.has(v.id)} onChange={() => toggleVendor(v.id)} />
                      <Building2 className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                      <span className="text-xs font-semibold text-gray-700 truncate">{v.name}</span>
                      {already && <span className="text-[10px] text-gray-400 ml-auto flex-shrink-0">already generated</span>}
                    </label>
                  );
                })}
              </div>
            )}
          </div>
          <div>
            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">Individual panelists (one invoice each)</p>
            {individualGroups.length === 0 ? (
              <p className="text-xs text-gray-400">No active panelists found.</p>
            ) : (
              <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                {individualGroups.map(group => (
                  <div key={group.id}>
                    <label className="flex items-center gap-2 px-2 py-1 cursor-pointer">
                      <input type="checkbox"
                        checked={group.panelists.every(p => existingKeys.has(`i:${p.id}`) || selectedPanelistIds.has(p.id))}
                        onChange={() => toggleGroup(group)} />
                      <span className="text-xs font-bold text-gray-600">{group.name}</span>
                    </label>
                    <div className="pl-6 space-y-1">
                      {group.panelists.map(p => {
                        const already = existingKeys.has(`i:${p.id}`);
                        return (
                          <label key={p.id} className={`flex items-center gap-2 px-2 py-1 rounded-lg ${already ? "opacity-40" : "hover:bg-gray-50 cursor-pointer"}`}>
                            <input type="checkbox" disabled={already} checked={selectedPanelistIds.has(p.id)} onChange={() => togglePanelist(p.id)} />
                            <UserIcon className="w-3 h-3 text-gray-400 flex-shrink-0" />
                            <span className="text-xs text-gray-700 truncate">{p.displayName || p.email}</span>
                            {already && <span className="text-[10px] text-gray-400 ml-auto flex-shrink-0">already generated</span>}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <button onClick={handleGenerate} disabled={selectedCount === 0 || generating}
          className="mt-4 px-5 py-2.5 bg-brand-600 text-white text-sm font-bold rounded-full hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
          {generating ? "Generating…" : `Generate ${selectedCount > 0 ? `(${selectedCount})` : ""}`}
        </button>
      </Card>

      <div>
        <p className="text-sm font-bold text-gray-800 mb-3">{monthLabel(month)} invoices</p>
        {loadingInvoices ? (
          <Card className="p-8 text-center"><p className="text-sm text-gray-400">Loading…</p></Card>
        ) : invoices.length === 0 ? (
          <Card className="p-8 text-center"><p className="text-sm text-gray-400">No invoices generated for {monthLabel(month)} yet.</p></Card>
        ) : (
          <div className="space-y-5">
            {vendorInvoices.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">Vendors</p>
                {vendorInvoices.map(inv => <InvoiceRow key={inv.id} inv={inv} label={inv.vendorName} icon={Building2}
                  billedByRecord={vendors.find(v => v.id === inv.vendorId)} companyProfile={companyProfile}
                  onConfirm={handleConfirm} onMarkProcessed={handleMarkProcessed} onDelete={handleDelete} />)}
              </div>
            )}
            {individualInvoices.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">Individual Panelists</p>
                {individualInvoices.map(inv => <InvoiceRow key={inv.id} inv={inv} label={inv.interviewerName} icon={UserIcon}
                  billedByRecord={users.find(u => u.id === inv.interviewerId)} companyProfile={companyProfile}
                  onConfirm={handleConfirm} onMarkProcessed={handleMarkProcessed} onDelete={handleDelete} />)}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function InvoiceRow({ inv, label, icon: Icon, billedByRecord, companyProfile, onConfirm, onMarkProcessed, onDelete }) {
  const [open, setOpen] = useState(false);
  const status = inv.status || "pending_confirmation";
  return (
    <>
      <Card className="overflow-hidden">
        <div role="button" tabIndex={0} onClick={() => setOpen(true)}
          onKeyDown={e => { if (e.key === "Enter") setOpen(true); }}
          className="p-4 flex items-center justify-between gap-3 flex-wrap cursor-pointer hover:bg-gray-50/60 transition-colors">
          <div className="flex items-center gap-2.5 min-w-0">
            <Icon className="w-4 h-4 text-gray-400 flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-800 truncate">{label}</p>
              <p className="text-xs text-gray-400 mt-0.5">Generated {formatDateOrdinal(inv.generatedAt.slice(0, 10))} by {inv.generatedByName}</p>
            </div>
            <span className={`flex-shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
              status === "processed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : status === "confirmed" ? "bg-brand-50 text-brand-700 ring-brand-200"
                : "bg-amber-50 text-amber-700 ring-amber-200"
            }`}>
              {status === "processed" ? "Processed" : status === "confirmed" ? "Confirmed" : "Pending confirmation"}
            </span>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <p className="text-base font-bold text-gray-900">₹{inv.total.toLocaleString("en-IN")}</p>
            {status === "pending_confirmation" && (
              <button onClick={e => { e.stopPropagation(); onConfirm(inv); }}
                title="Confirm on this panelist's/vendor's behalf — normally they'd do this themselves from their own dashboard."
                className="flex items-center gap-1.5 text-xs font-semibold text-white bg-brand-600 rounded-full px-3 py-1.5 hover:bg-brand-700 transition-colors">
                <Check className="w-3.5 h-3.5" /> Confirm
              </button>
            )}
            {status === "confirmed" && (
              <button onClick={e => { e.stopPropagation(); onMarkProcessed(inv); }}
                className="flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-full px-3 py-1.5 hover:bg-emerald-700 transition-colors">
                <Check className="w-3.5 h-3.5" /> Mark Processed
              </button>
            )}
            <button onClick={e => { e.stopPropagation(); downloadInvoicePdf(inv, billedByRecord); }}
              className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
              <Download className="w-3.5 h-3.5" /> Download PDF
            </button>
            <button onClick={e => { e.stopPropagation(); onDelete(inv); }} title="Delete this invoice"
              className="p-1.5 text-gray-300 hover:text-red-500 transition-colors">
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={label} wide>
        <div className="space-y-3">
          {/* Same Download PDF action as the collapsed row above — repeated
             here too so it's reachable without closing this modal first. */}
          <div className="flex justify-end">
            <button onClick={() => downloadInvoicePdf(inv, billedByRecord)}
              className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
              <Download className="w-3.5 h-3.5" /> Download PDF
            </button>
          </div>
          <InvoiceBreakdown lineItems={inv.lineItems} panelists={inv.panelists} total={inv.total} showPanelists={false}
            invoice={inv} billedByRecord={billedByRecord} companyProfile={companyProfile} />
        </div>
      </Modal>
    </>
  );
}
