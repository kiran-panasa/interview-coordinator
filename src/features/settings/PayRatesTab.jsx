import { useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Building2, UserX, ChevronDown } from "lucide-react";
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
// Only these three shown by default — the other three (Candidate Drop-Off,
// Cancelled, Declined) are real options but rarely priced, so they stay out
// of the way until "+ Add Outcome" brings one in on demand.
const DEFAULT_OUTCOMES = ["completed", "partially_completed", "no_show"];

// One editable cell. Typing a plain number sets a flat ₹ amount. Typing
// "NN%" instead prices it as that percentage of the SAME row's "Completed"
// rate (e.g. a no-show paid at 30% of a full completed interview) —
// resolved to an actual ₹ amount once, at entry time (completedAmount must
// already be set, or the % has nothing to compute from) and stored
// alongside the percentage for display/re-entry; it does not silently
// recompute later if Completed changes. Clearing back to blank deletes the
// underlying rate rather than leaving a ₹0 entry around.
function RateCell({ rate, completedAmount, isCompletedColumn, onChange }) {
  const [editing, setEditing] = useState(false);
  const draftFromRate = () => rate ? (rate.percentOfCompleted != null ? `${rate.percentOfCompleted}%` : String(rate.amount)) : "";
  const [draft, setDraft] = useState(draftFromRate);
  const [error, setError] = useState("");

  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === "") {
      setEditing(false); setError("");
      if (rate) onChange(null, null);
      return;
    }
    if (trimmed.endsWith("%")) {
      const pct = Number(trimmed.slice(0, -1));
      if (isNaN(pct) || pct < 0) { setError("Invalid %"); return; }
      if (completedAmount == null) { setError("Set Completed first"); return; }
      onChange(Math.round(completedAmount * (pct / 100)), pct);
      setEditing(false); setError("");
      return;
    }
    const next = Number(trimmed);
    if (isNaN(next)) { setError("Invalid"); return; }
    if (rate && next === rate.amount && rate.percentOfCompleted == null) { setEditing(false); return; }
    onChange(Math.max(0, next), null);
    setEditing(false); setError("");
  };

  if (editing) {
    return (
      <div className="relative">
        <input autoFocus value={draft}
          onChange={e => { setDraft(e.target.value); setError(""); }}
          onKeyDown={e => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setDraft(draftFromRate()); setEditing(false); setError(""); } }}
          onBlur={commit}
          placeholder={isCompletedColumn ? "₹" : "₹ or 30%"}
          className={`w-20 text-xs font-bold text-right border-b focus:outline-none bg-transparent ${error ? "border-red-400 text-red-600" : "border-brand-400 text-gray-800"}`} />
        {error && <p className="absolute right-0 top-full text-[10px] text-red-500 whitespace-nowrap">{error}</p>}
      </div>
    );
  }
  return (
    <button onClick={() => { setDraft(draftFromRate()); setEditing(true); }}
      className={`text-xs font-bold px-2 py-1 rounded-lg hover:bg-brand-50 transition-colors whitespace-nowrap ${rate ? "text-gray-800" : "text-gray-300"}`}>
      {rate ? (rate.percentOfCompleted != null ? `₹${rate.amount.toLocaleString("en-IN")} (${rate.percentOfCompleted}%)` : `₹${rate.amount.toLocaleString("en-IN")}`) : "—"}
    </button>
  );
}

function AddColumnMenu({ label, options, onAdd }) {
  const [open, setOpen] = useState(false);
  if (options.length === 0) return null;
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
        <Plus className="w-3 h-3" /> {label} <ChevronDown className="w-3 h-3" />
      </button>
      {open && (
        <div className="absolute z-10 mt-1 bg-white border border-gray-200 rounded-lg shadow-popover py-1 min-w-[140px]">
          {options.map(opt => (
            <button key={opt.value} onClick={() => { onAdd(opt.value); setOpen(false); }}
              className="block w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50">
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// A full Duration × Outcome pricing grid — for ONE scope (an "Invoiced"
// vendor's own flat rate, panelists === null) or for EVERY panelist in an
// "Individual" vendor at once (panelists is the full list, each getting its
// own row per duration, with a Panelist column) — every cell independently
// editable, so setting a full set ("60 min Completed, 60 min No-Show, 60
// min Partially Completed, ... 90 min [same set]") for one or many
// panelists is just clicking through a table instead of repeating a form.
function RateGrid({ rates, panelists, onUpsertCell }) {
  const existingDurations = [...new Set(rates.map(r => r.duration))];
  const existingOutcomes = [...new Set(rates.map(r => r.outcome))];
  const [durations, setDurations] = useState(() => [...new Set([...DEFAULT_DURATIONS, ...existingDurations])].sort((a, b) => a - b));
  const [outcomes, setOutcomes] = useState(() => {
    const ordered = PAYABLE_OUTCOMES.filter(o => DEFAULT_OUTCOMES.includes(o) || existingOutcomes.includes(o));
    return ordered;
  });
  const [addingDuration, setAddingDuration] = useState(false);
  const [newDuration, setNewDuration] = useState("");

  const rateFor = (duration, outcome, interviewerId) =>
    rates.find(r => r.duration === duration && r.outcome === outcome && (interviewerId == null || r.interviewerId === interviewerId));

  const commitNewDuration = () => {
    const n = Number(newDuration);
    setAddingDuration(false);
    setNewDuration("");
    if (!newDuration.trim() || isNaN(n) || n <= 0 || durations.includes(n)) return;
    setDurations(d => [...d, n].sort((a, b) => a - b));
  };

  const outcomeOptions = PAYABLE_OUTCOMES.filter(o => !outcomes.includes(o)).map(o => ({ value: o, label: STATUS_LABELS[o] || o }));

  // One row per duration (flat grid) or per (panelist, duration) — built
  // once so both the table body and "no panelists yet" fallback share it.
  const rows = panelists
    ? panelists.flatMap(p => durations.map(d => ({ panelist: p, duration: d })))
    : durations.map(d => ({ panelist: null, duration: d }));

  return (
    <div className="overflow-x-auto">
      <table className="text-xs">
        <thead>
          <tr>
            {panelists && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Panelist</th>}
            <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Duration</th>
            {outcomes.map(o => (
              <th key={o} className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">
                {STATUS_LABELS[o] || o}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {rows.map(({ panelist, duration }, rowIdx) => {
            const ivrId = panelist?.id;
            const completedRate = rateFor(duration, "completed", ivrId);
            return (
              <tr key={`${ivrId || "flat"}-${duration}`}>
                {panelists && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {/* Only shown on this panelist's first row, so the name
                       reads once per block instead of repeating next to
                       every duration. */}
                    {rowIdx === 0 || rows[rowIdx - 1].panelist?.id !== ivrId ? (panelist.displayName || panelist.email) : ""}
                  </td>
                )}
                <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">{duration} min</td>
                {outcomes.map(o => {
                  const rate = rateFor(duration, o, ivrId);
                  return (
                    <td key={o} className="px-3 py-1.5 text-right">
                      <RateCell
                        rate={rate}
                        isCompletedColumn={o === "completed"}
                        completedAmount={o === "completed" ? null : (completedRate?.amount ?? null)}
                        onChange={(amt, pct) => onUpsertCell(duration, o, rate, amt, pct, ivrId)}
                      />
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="flex items-center gap-4 mt-2 px-3">
        {addingDuration ? (
          <input autoFocus type="number" min={1} value={newDuration} onChange={e => setNewDuration(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") commitNewDuration(); if (e.key === "Escape") setAddingDuration(false); }}
            onBlur={commitNewDuration}
            placeholder="minutes" className="w-24 text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-brand-400" />
        ) : (
          <button onClick={() => setAddingDuration(true)}
            className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
            <Plus className="w-3 h-3" /> Add Duration
          </button>
        )}
        <AddColumnMenu label="Add Outcome" options={outcomeOptions} onAdd={o => setOutcomes(cur => [...cur, o])} />
      </div>
    </div>
  );
}

function VendorCard({ v, isNoVendor, rates, panelists, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate, delay }) {
  const isInvoiced = v.billingType === "invoiced";

  const upsertCell = (duration, outcome, existingRate, amount, percentOfCompleted, interviewerId) => {
    if (amount == null) {
      if (existingRate) handleDeletePayRate(existingRate);
      return;
    }
    if (existingRate) { handleUpdatePayRateAmount(existingRate.id, amount, percentOfCompleted); return; }
    const panelist = interviewerId ? panelists.find(p => p.id === interviewerId) : null;
    handleAddPayRate({
      vendorId: v.id, vendorName: v.name, duration, outcome, amount,
      ...(percentOfCompleted != null ? { percentOfCompleted } : {}),
      ...(isInvoiced ? {} : { interviewerId: panelist?.id, interviewerName: panelist?.displayName || panelist?.email || "—" }),
    });
  };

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
      </div>
      {isInvoiced ? (
        <RateGrid rates={rates} panelists={null} onUpsertCell={upsertCell} />
      ) : panelists.length === 0 ? (
        <p className="text-xs text-gray-400">No active interviewers here yet.</p>
      ) : (
        <RateGrid rates={rates} panelists={panelists} onUpsertCell={upsertCell} />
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
// label, each panelist paid on their own) gets every one of its panelists
// listed together in the same grid (a Panelist column), since there's no
// company-wide price to set.
export default function PayRatesTab({ payRates, vendors, users, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-2xl">
          What each interview outcome pays, by Duration — multiplied against actual interview counts to generate
          invoices. An "Invoiced" vendor gets one flat grid; an "Individual" vendor's grid lists every one of its
          panelists together instead, since there's no single company price to set. Billing type is set under
          Settings → General → Vendors. Click any cell to set its price — type a plain amount, or "30%" to price it
          as a percentage of that row's own Completed rate. Blank means unpaid. "Add Duration"/"Add Outcome" bring
          in anything not shown by default.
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
