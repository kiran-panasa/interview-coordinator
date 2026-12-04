import { useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Building2, UserX } from "lucide-react";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { PAYABLE_OUTCOMES } from "../../types";

// Same reserved pseudo-vendor-id as VendorDirectoryPage.jsx/
// VendorDashboardPage.jsx — "every active interviewer with no vendor set at
// all." Not a real vendors/{id} doc, so it's appended here as a synthetic
// entry rather than coming back from the vendors prop — always
// "Individual" (there's no company behind it to ever invoice), so it gets
// a rate card the same shape as any other Individual vendor's.
const NO_VENDOR_ID = "__none__";
const NO_VENDOR_PSEUDO = { id: NO_VENDOR_ID, name: "No Vendor", billingType: "individual" };

// The two most common durations shown by default — never a hard limit,
// just a starting point. "+ Duration" adds any custom length an admin
// types (there's nothing special about 60/90, just what's typical here).
const DEFAULT_DURATIONS = [60, 90];

// One editable cell — blank reads as "no rate set / unpaid" (not ₹0, which
// would look like a deliberate price). Click to type an amount; clearing
// it back to blank deletes the underlying rate rather than leaving a
// ₹0 entry around.
function RateCell({ amount, onChange }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(amount != null ? String(amount) : "");
  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed === "") { if (amount != null) onChange(null); return; }
    const next = Number(trimmed);
    if (isNaN(next) || next === amount) return;
    onChange(Math.max(0, next));
  };
  if (editing) {
    return (
      <input autoFocus type="number" min={0} value={draft}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setDraft(amount != null ? String(amount) : ""); setEditing(false); } }}
        onBlur={commit}
        className="w-20 text-xs font-bold text-gray-800 text-right border-b border-brand-400 focus:outline-none bg-transparent" />
    );
  }
  return (
    <button onClick={() => { setDraft(amount != null ? String(amount) : ""); setEditing(true); }}
      className={`text-xs font-bold px-2 py-1 rounded-lg hover:bg-brand-50 transition-colors ${amount != null ? "text-gray-800" : "text-gray-300"}`}>
      {amount != null ? `₹${amount.toLocaleString("en-IN")}` : "—"}
    </button>
  );
}

// A full Duration × Outcome pricing grid for ONE scope (a vendor's own flat
// rate, or one specific panelist's own rate) — every cell independently
// editable, so setting "60 min Completed, 60 min No-Show, 60 min Partially
// Completed, ... 90 min [same set]" for one panelist/vendor is just
// clicking through a table instead of repeating a whole Add-Rate form per
// combination.
function RateGrid({ rates, onUpsertCell }) {
  const existingDurations = [...new Set(rates.map(r => r.duration))];
  const [durations, setDurations] = useState(() => [...new Set([...DEFAULT_DURATIONS, ...existingDurations])].sort((a, b) => a - b));
  const [addingDuration, setAddingDuration] = useState(false);
  const [newDuration, setNewDuration] = useState("");

  const rateFor = (duration, outcome) => rates.find(r => r.duration === duration && r.outcome === outcome);

  const commitNewDuration = () => {
    const n = Number(newDuration);
    setAddingDuration(false);
    setNewDuration("");
    if (!newDuration.trim() || isNaN(n) || n <= 0 || durations.includes(n)) return;
    setDurations(d => [...d, n].sort((a, b) => a - b));
  };

  return (
    <div className="overflow-x-auto">
      <table className="text-xs">
        <thead>
          <tr>
            <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Duration</th>
            {PAYABLE_OUTCOMES.map(o => (
              <th key={o} className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">
                {STATUS_LABELS[o] || o}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {durations.map(d => (
            <tr key={d}>
              <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">{d} min</td>
              {PAYABLE_OUTCOMES.map(o => {
                const rate = rateFor(d, o);
                return (
                  <td key={o} className="px-3 py-1.5 text-right">
                    <RateCell amount={rate?.amount ?? null} onChange={amt => onUpsertCell(d, o, rate, amt)} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {addingDuration ? (
        <div className="flex items-center gap-2 mt-2 px-3">
          <input autoFocus type="number" min={1} value={newDuration} onChange={e => setNewDuration(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") commitNewDuration(); if (e.key === "Escape") setAddingDuration(false); }}
            onBlur={commitNewDuration}
            placeholder="minutes" className="w-24 text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-brand-400" />
        </div>
      ) : (
        <button onClick={() => setAddingDuration(true)}
          className="flex items-center gap-1 text-xs font-semibold text-brand-600 mt-2 ml-3 hover:underline">
          <Plus className="w-3 h-3" /> Add Duration
        </button>
      )}
    </div>
  );
}

function VendorCard({ v, isNoVendor, rates, panelists, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate, delay }) {
  const isInvoiced = v.billingType === "invoiced";
  const [panelistId, setPanelistId] = useState(panelists[0]?.id || "");
  const panelist = panelists.find(p => p.id === panelistId);

  // One upsert path for every grid cell — looks up the panelist name fresh
  // each time rather than trusting a possibly-stale closure, since this is
  // re-created on every render anyway.
  const upsertCell = (duration, outcome, existingRate, amount) => {
    if (amount == null) {
      if (existingRate) handleDeletePayRate(existingRate);
      return;
    }
    if (existingRate) { handleUpdatePayRateAmount(existingRate.id, amount); return; }
    handleAddPayRate({
      vendorId: v.id, vendorName: v.name, duration, outcome, amount,
      ...(isInvoiced ? {} : { interviewerId: panelist?.id, interviewerName: panelist?.displayName || panelist?.email || "—" }),
    });
  };

  const gridRates = isInvoiced ? rates : rates.filter(r => r.interviewerId === panelistId);

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay }}
      className={`bg-white rounded-[1.75rem] border shadow-soft p-5 ${isNoVendor ? "border-dashed border-gray-200" : "border-gray-100"}`}>
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <p className="text-sm font-bold text-gray-800 flex items-center gap-2">
          {isNoVendor ? <UserX className="w-4 h-4 text-gray-400" /> : <Building2 className="w-4 h-4 text-gray-400" />} {v.name}
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
            isInvoiced ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-gray-50 text-gray-500 ring-gray-200"
          }`}>
            {isInvoiced ? "Invoiced" : "Individual"}
          </span>
        </p>
        {!isInvoiced && (
          panelists.length === 0 ? (
            <p className="text-xs text-gray-400">No active interviewers here yet.</p>
          ) : (
            <select value={panelistId} onChange={e => setPanelistId(e.target.value)}
              className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-700">
              {panelists.map(p => <option key={p.id} value={p.id}>{p.displayName || p.email}</option>)}
            </select>
          )
        )}
      </div>
      {isInvoiced || panelistId ? (
        <RateGrid rates={gridRates} onUpsertCell={upsertCell} />
      ) : (
        <p className="text-xs text-gray-400">Add an interviewer to this vendor first, under Settings → General → Vendors.</p>
      )}
    </motion.div>
  );
}

// The admin-configured pricing table invoice generation (both a vendor's
// own "Invoice" tab and an individual interviewer's own invoice page)
// multiplies interview counts against — see src/utils/invoiceCalc.js. One
// card per vendor, shape driven by that vendor's own billingType: an
// "Invoiced" vendor (a real company contract) gets ONE flat Duration ×
// Outcome grid; an "Individual" vendor (the default — just a grouping
// label, each panelist paid on their own) gets its own grid per panelist,
// switchable via the selector in that card's header.
export default function PayRatesTab({ payRates, vendors, users, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-2xl">
          What each interview outcome pays, by Duration — multiplied against actual interview counts to generate
          invoices. An "Invoiced" vendor gets one flat grid; an "Individual" vendor's grid is per panelist instead
          (pick who from the selector), since there's no single company price to set. Billing type is set under
          Settings → General → Vendors. Click any cell to set its price — blank means unpaid, and you decide which
          outcomes (Completed, No-Show, Cancelled, etc.) are even worth pricing. "Add Duration" isn't limited to 60/90.
        </p>
      </div>

      {vendors.length === 0 ? (
        <p className="text-xs text-gray-400">No vendors defined yet — add one under Settings → General first.</p>
      ) : (
        [...vendors, NO_VENDOR_PSEUDO].map((v, i) => {
          const isNoVendor = v.id === NO_VENDOR_ID;
          const rates = payRates.filter(r => r.vendorId === v.id);
          // "No Vendor" panelists have no vendorId at all rather than one
          // matching a real doc — same check getInterviewersWithoutVendor
          // (api/vendors.ts) uses.
          const panelists = users.filter(u =>
            (isNoVendor ? !u.vendorId : u.vendorId === v.id) && (u.role === "interviewer" || u.role === "interviewer_content") && u.status === "active"
          );
          return (
            <VendorCard key={v.id} v={v} isNoVendor={isNoVendor} rates={rates} panelists={panelists}
              handleAddPayRate={handleAddPayRate} handleUpdatePayRateAmount={handleUpdatePayRateAmount} handleDeletePayRate={handleDeletePayRate}
              delay={i * 0.03}
            />
          );
        })
      )}
    </div>
  );
}
