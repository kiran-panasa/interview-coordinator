import { useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Trash2, Pencil, Building2, UserX } from "lucide-react";
import { DURATIONS } from "../../constants/durations";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { PAYABLE_OUTCOMES } from "../../types";

const inputCls = "text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-700";

// Same reserved pseudo-vendor-id as VendorDirectoryPage.jsx/
// VendorDashboardPage.jsx — "every active interviewer with no vendor set at
// all." Not a real vendors/{id} doc, so it's appended here as a synthetic
// entry rather than coming back from the vendors prop — always
// "Individual" (there's no company behind it to ever invoice), so it gets
// a rate card the same shape as any other Individual vendor's.
const NO_VENDOR_ID = "__none__";
const NO_VENDOR_PSEUDO = { id: NO_VENDOR_ID, name: "No Vendor", billingType: "individual" };

function RateRow({ rate, showPanelist, onEdit, onDelete }) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(rate.amount));
  const commit = () => {
    setEditing(false);
    const next = Number(amount);
    if (isNaN(next) || next === rate.amount) return;
    onEdit(rate.id, Math.max(0, next));
  };
  return (
    <div className="flex items-center gap-3 border border-gray-100 rounded-xl px-3 py-2">
      {showPanelist && (
        <span className="text-xs font-semibold text-gray-700 w-36 truncate" title={rate.interviewerName}>{rate.interviewerName}</span>
      )}
      <span className="text-xs font-semibold text-gray-700 w-20">{rate.duration} min</span>
      <span className="text-[11px] font-semibold text-gray-600 bg-gray-50 ring-1 ring-inset ring-gray-200 px-2 py-0.5 rounded-full w-40 text-center truncate">
        {STATUS_LABELS[rate.outcome] || rate.outcome}
      </span>
      <span className="flex-1" />
      {editing ? (
        <input autoFocus type="number" min={0} value={amount}
          onChange={e => setAmount(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(false); }}
          onBlur={commit}
          className="text-sm font-bold text-gray-800 border-b border-brand-400 focus:outline-none w-24 text-right" />
      ) : (
        <span className="text-sm font-bold text-gray-800">₹{rate.amount.toLocaleString("en-IN")}</span>
      )}
      <button onClick={() => setEditing(true)} className="p-1 text-gray-300 hover:text-brand-600 transition-colors">
        <Pencil className="w-3.5 h-3.5" />
      </button>
      <button onClick={() => onDelete(rate)} className="p-1 text-gray-300 hover:text-red-500 transition-colors">
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

// panelists is null for an "invoiced" vendor (flat rate, no picker needed);
// an array (possibly empty) for an "individual" vendor, where a rate is
// meaningless without picking who it's for.
function AddRateForm({ panelists, onCancel, onSave }) {
  const [interviewerId, setInterviewerId] = useState(panelists?.[0]?.id || "");
  const [duration, setDuration] = useState(60);
  const [outcome, setOutcome] = useState("completed");
  const [amount, setAmount] = useState("");
  const needsPanelist = panelists != null;
  const submit = () => {
    if (!amount.trim() || isNaN(Number(amount))) return;
    if (needsPanelist && !interviewerId) return;
    const picked = needsPanelist ? panelists.find(p => p.id === interviewerId) : null;
    onSave({
      duration: Number(duration), outcome, amount: Math.max(0, Number(amount)),
      ...(needsPanelist ? { interviewerId: picked?.id, interviewerName: picked?.displayName || picked?.email || "—" } : {}),
    });
  };
  return (
    <div className="flex items-end gap-2 flex-wrap border border-dashed border-brand-300 rounded-xl p-3 bg-brand-50/30">
      {needsPanelist && (
        <div>
          <label className="block text-[10px] font-semibold text-gray-500 mb-1">Panelist</label>
          {panelists.length === 0 ? (
            <p className="text-xs text-gray-400 w-40">No active interviewers in this vendor yet.</p>
          ) : (
            <select value={interviewerId} onChange={e => setInterviewerId(e.target.value)} className={`${inputCls} w-40`}>
              {panelists.map(p => <option key={p.id} value={p.id}>{p.displayName || p.email}</option>)}
            </select>
          )}
        </div>
      )}
      <div>
        <label className="block text-[10px] font-semibold text-gray-500 mb-1">Duration</label>
        <select value={duration} onChange={e => setDuration(Number(e.target.value))} className={inputCls}>
          {DURATIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-[10px] font-semibold text-gray-500 mb-1">Outcome</label>
        <select value={outcome} onChange={e => setOutcome(e.target.value)} className={inputCls}>
          {PAYABLE_OUTCOMES.map(o => <option key={o} value={o}>{STATUS_LABELS[o] || o}</option>)}
        </select>
      </div>
      <div>
        <label className="block text-[10px] font-semibold text-gray-500 mb-1">Amount (₹)</label>
        <input type="number" min={0} value={amount} onChange={e => setAmount(e.target.value)} placeholder="e.g. 500" className={`${inputCls} w-28`} />
      </div>
      <button onClick={submit} disabled={!amount.trim() || (needsPanelist && !interviewerId)}
        className="px-3 py-1.5 bg-brand-600 text-white text-xs font-bold rounded-lg hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
        Save
      </button>
      <button onClick={onCancel} className="px-3 py-1.5 text-xs font-semibold text-gray-500 hover:bg-gray-100 rounded-lg transition-colors">
        Cancel
      </button>
    </div>
  );
}

// The admin-configured pricing table invoice generation (both a vendor's
// own "Invoice" tab and an individual interviewer's own invoice page)
// multiplies interview counts against — see src/utils/invoiceCalc.js. One
// card per vendor, shape driven by that vendor's own billingType: an
// "Invoiced" vendor (a real company contract) gets ONE flat rate card
// (Duration × Outcome); an "Individual" vendor (the default — just a
// grouping label, each panelist paid on their own) gets rates keyed by
// PANELIST too, since there's no company-wide price to set.
export default function PayRatesTab({ payRates, vendors, users, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate }) {
  const [adding, setAdding] = useState(null); // vendorId of the card currently showing its Add form, or null

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-2xl">
          What each interview outcome pays, by Duration — multiplied against actual interview counts to generate
          invoices. An "Invoiced" vendor gets one flat rate card; an "Individual" vendor's rates are set per
          panelist instead, since there's no single company price to set. Billing type is set under Settings →
          General → Vendors. Add a rate for every combination that should be paid — anything with no rate is
          treated as unpaid, and you decide which outcomes (Completed, No-Show, Cancelled, etc.) are even worth
          pricing.
        </p>
      </div>

      {vendors.length === 0 ? (
        <p className="text-xs text-gray-400">No vendors defined yet — add one under Settings → General first.</p>
      ) : (
        [...vendors, NO_VENDOR_PSEUDO].map((v, i) => {
          const isNoVendor = v.id === NO_VENDOR_ID;
          const isInvoiced = v.billingType === "invoiced";
          const rates = payRates.filter(r => r.vendorId === v.id);
          const sorted = [...rates].sort((a, b) =>
            (a.interviewerName || "").localeCompare(b.interviewerName || "") || a.duration - b.duration || a.outcome.localeCompare(b.outcome)
          );
          // "No Vendor" panelists have no vendorId at all rather than one
          // matching a real doc — same check getInterviewersWithoutVendor
          // (api/vendors.ts) uses.
          const vendorPanelists = users.filter(u =>
            (isNoVendor ? !u.vendorId : u.vendorId === v.id) && (u.role === "interviewer" || u.role === "interviewer_content") && u.status === "active"
          );

          return (
            <motion.div key={v.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay: i * 0.03 }}
              className={`bg-white rounded-[1.75rem] border shadow-soft p-5 ${isNoVendor ? "border-dashed border-gray-200" : "border-gray-100"}`}>
              <div className="flex items-center justify-between mb-1">
                <p className="text-sm font-bold text-gray-800 flex items-center gap-2">
                  {isNoVendor ? <UserX className="w-4 h-4 text-gray-400" /> : <Building2 className="w-4 h-4 text-gray-400" />} {v.name}
                  <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
                    isInvoiced ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-gray-50 text-gray-500 ring-gray-200"
                  }`}>
                    {isInvoiced ? "Invoiced" : "Individual"}
                  </span>
                </p>
                {adding !== v.id && (
                  <button onClick={() => setAdding(v.id)}
                    className="flex items-center gap-1 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-full px-3 py-1 hover:bg-brand-50 transition-colors">
                    <Plus className="w-3 h-3" /> Add Rate
                  </button>
                )}
              </div>
              <div className="space-y-1.5 mt-3">
                {sorted.map(rate => (
                  <RateRow key={rate.id} rate={rate} showPanelist={!isInvoiced} onEdit={handleUpdatePayRateAmount} onDelete={handleDeletePayRate} />
                ))}
                {sorted.length === 0 && adding !== v.id && (
                  <p className="text-xs text-gray-400">No rates set yet.</p>
                )}
                {adding === v.id && (
                  <AddRateForm
                    panelists={isInvoiced ? null : vendorPanelists}
                    onCancel={() => setAdding(null)}
                    onSave={data => { handleAddPayRate({ vendorId: v.id, vendorName: v.name, ...data }); setAdding(null); }}
                  />
                )}
              </div>
            </motion.div>
          );
        })
      )}
    </div>
  );
}
