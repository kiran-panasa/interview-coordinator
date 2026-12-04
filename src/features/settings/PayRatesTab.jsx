import { useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Building2, UserX, ChevronDown, X, History } from "lucide-react";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { PAYABLE_OUTCOMES } from "../../types";
import { rateKeyFor, resolveCurrentPayRates, historyFor } from "../../utils/payRateHistory";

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

// Every past revision of one cell, newest first — a rate is never edited
// in place (see the PayRate type's own comment), so changing an amount
// always adds to this list instead of erasing what it used to be. Only
// rendered once there's more than just the current value to show.
export function RateHistoryList({ history }) {
  const [open, setOpen] = useState(false);
  if (history.length <= 1) return null;
  return (
    <span className="relative inline-block ml-1">
      <button onClick={() => setOpen(o => !o)} title="Revision history"
        className="text-gray-300 hover:text-brand-600 transition-colors align-middle">
        <History className="w-3 h-3" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 bottom-full mb-1 right-0 bg-white border border-gray-200 rounded-lg shadow-popover py-1.5 px-2.5 min-w-[170px] text-left">
            <p className="text-[9px] font-bold text-gray-400 uppercase tracking-wide mb-1">History</p>
            {history.map((h, i) => (
              <p key={h.id} className="text-[10px] text-gray-600 whitespace-nowrap py-0.5">
                <span className="font-semibold text-gray-800">
                  ₹{h.amount.toLocaleString("en-IN")}{h.percentOfCompleted != null ? ` (${h.percentOfCompleted}%)` : ""}
                </span>
                {" "}{i === 0 ? "from" : "until"} {h.effectiveFrom}
              </p>
            ))}
          </div>
        </>
      )}
    </span>
  );
}

// One editable cell. Typing a plain number sets a flat ₹ amount. Typing
// "NN%" instead prices it as that percentage of the SAME row's "Completed"
// rate (e.g. a no-show paid at 30% of a full completed interview) —
// resolved to an actual ₹ amount once, at entry time (completedAmount must
// already be set, or the % has nothing to compute from) and stored
// alongside the percentage for display/re-entry; it does not silently
// recompute later if Completed changes. A rate is never edited in place —
// submitting a new value here always adds a new revision effective today
// (see RateHistoryList above), never overwrites the old one. Clearing back
// to blank instead deletes the underlying rate's ENTIRE history, since that
// means "there was never a rate here."
function RateCell({ rate, history, completedAmount, isCompletedColumn, onChange }) {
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
    <span className="inline-flex items-center">
      <button onClick={() => { setDraft(draftFromRate()); setEditing(true); }}
        className={`text-xs font-bold px-2 py-1 rounded-lg hover:bg-brand-50 transition-colors whitespace-nowrap ${rate ? "text-gray-800" : "text-gray-300"}`}>
        {rate ? (rate.percentOfCompleted != null ? `₹${rate.amount.toLocaleString("en-IN")} (${rate.percentOfCompleted}%)` : `₹${rate.amount.toLocaleString("en-IN")}`) : "—"}
      </button>
      {rate && <RateHistoryList history={history} />}
    </span>
  );
}

// Opens UPWARD (over the table) rather than downward — "+ Add Duration"/
// "+ Add Outcome" sit at the very bottom of a card that's often already
// scrolled into view edge-on (a long panelist table), so a menu opening
// below them used to render off-screen until scrolling further down.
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
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 bottom-full mb-1 bg-white border border-gray-200 rounded-lg shadow-popover py-1 min-w-[140px]">
            {options.map(opt => (
              <button key={opt.value} onClick={() => { onAdd(opt.value); setOpen(false); }}
                className="block w-full text-left px-3 py-1.5 text-xs text-gray-700 hover:bg-gray-50">
                {opt.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// Same upward-opening popover as AddColumnMenu, but a checklist instead of
// a plain list — "+ Add Program" picks a GROUP of one or more programs at
// once that all deliberately share the same price (e.g. Academy + Edge +
// NIAT all at ₹1,000 for 60 min), rather than adding them one at a time as
// separate rows.
function AddProgramGroupMenu({ options, onAdd }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState([]);
  if (options.length === 0) return null;
  const toggle = (id) => setSelected(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
  const confirmAdd = () => {
    if (selected.length === 0) return;
    onAdd(selected);
    setSelected([]);
    setOpen(false);
  };
  return (
    <div className="relative inline-block">
      <button onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
        <Plus className="w-3 h-3" /> Add Program <ChevronDown className="w-3 h-3" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 bottom-full mb-1 bg-white border border-gray-200 rounded-lg shadow-popover py-2 px-2.5 min-w-[190px]">
            <p className="text-[9px] font-bold text-gray-400 uppercase tracking-wide mb-1 px-0.5">Pick one or more — same price for all</p>
            <div className="max-h-40 overflow-y-auto space-y-0.5">
              {options.map(opt => (
                <label key={opt.value} className="flex items-center gap-1.5 px-1 py-1 text-xs text-gray-700 hover:bg-gray-50 rounded-lg cursor-pointer">
                  <input type="checkbox" checked={selected.includes(opt.value)} onChange={() => toggle(opt.value)} />
                  {opt.label}
                </label>
              ))}
            </div>
            <button onClick={confirmAdd} disabled={selected.length === 0}
              className="mt-1.5 w-full text-xs font-semibold text-white bg-brand-600 rounded-lg py-1 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-brand-700 transition-colors">
              Add{selected.length > 0 ? ` (${selected.length})` : ""}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// A full Duration × Outcome pricing grid for exactly ONE scope — an
// "Invoiced" vendor's own flat rate (interviewerId null), or ONE specific
// panelist's own rates in an "Individual" vendor (interviewerId set). Every
// scope gets its OWN independent Duration/Outcome/Program controls — one
// panelist's "+ Add Duration"/"×" never touches another panelist's rows,
// since each is its own instance of this component with its own local
// state (VendorCard renders one per panelist instead of one merged table,
// precisely so removing a row/column for one panelist can never remove it
// for anyone else). `rates` is already pre-filtered to just this scope's
// FULL revision history (every past and present amount) — the grid itself
// only ever displays/edits the CURRENT one per cell (resolveCurrentPayRates),
// using the rest purely for each cell's own history list.
function SingleScopeGrid({ vendorId, interviewerId, rates, allPrograms, onUpsertCell, deleteRateKey }) {
  const currentRates = resolveCurrentPayRates(rates);
  const existingDurations = [...new Set(currentRates.map(r => r.duration))];
  const existingOutcomes = [...new Set(currentRates.map(r => r.outcome))];
  const [durations, setDurations] = useState(() => [...new Set([...DEFAULT_DURATIONS, ...existingDurations])].sort((a, b) => a - b));
  // "Completed" always shows (every other outcome's "NN%" entry needs it as
  // a base) — every other outcome only shows if it already has a rate
  // SOMEWHERE in this table; a genuinely empty column stays out of the way
  // until "+ Add Outcome" brings it in on demand, and drops out again on
  // the next load if it's still never been given a rate.
  const [outcomes, setOutcomes] = useState(() => PAYABLE_OUTCOMES.filter(o => o === "completed" || existingOutcomes.includes(o)));
  const [addingDuration, setAddingDuration] = useState(false);
  const [newDuration, setNewDuration] = useState("");
  // Opt-in only — absent entirely (the default for every vendor) means the
  // grid behaves exactly as it always has, one row per duration. "+ Add
  // Program" turns a duration into its own Program × Duration block when
  // the SAME duration+outcome genuinely needs different pricing depending
  // on which program it was for (e.g. Academy 90 min Completed paid
  // differently from Edge 90 min Completed) — see PayRate.programIds. Each
  // "group" is one or more programs sharing a single price (picked together
  // in one "+ Add Program"), so `programGroups` is an array of arrays.
  const [programGroups, setProgramGroups] = useState(() => {
    const byKey = new Map();
    currentRates.filter(r => r.programIds && r.programIds.length).forEach(r => {
      const key = [...r.programIds].sort().join(",");
      if (!byKey.has(key)) byKey.set(key, r.programIds.map((id, i) => ({ id, name: r.programNames?.[i] || id })));
    });
    return [...byKey.values()];
  });

  const sameIdSet = (a, b) => a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");
  const rateFor = (duration, outcome, groupIds) =>
    currentRates.find(r => r.duration === duration && r.outcome === outcome
      && (groupIds == null ? !(r.programIds && r.programIds.length) : sameIdSet(r.programIds || [], groupIds)));

  const commitNewDuration = () => {
    const n = Number(newDuration);
    setAddingDuration(false);
    setNewDuration("");
    if (!newDuration.trim() || isNaN(n) || n <= 0 || durations.includes(n)) return;
    setDurations(d => [...d, n].sort((a, b) => a - b));
  };

  // Removing a duration/outcome that already has real rates deletes their
  // ENTIRE history too (there'd be nowhere left to see or manage them
  // otherwise) — a plain confirm names exactly how many, same pattern as
  // deleting a vendor with existing members elsewhere in this app.
  const removeDuration = (d) => {
    const affected = currentRates.filter(r => r.duration === d);
    if (affected.length > 0 && !confirm(`"${d} min" has ${affected.length} rate(s) set — remove the column and delete them (and their history)?`)) return;
    affected.forEach(r => deleteRateKey(r.rateKey));
    setDurations(cur => cur.filter(x => x !== d));
  };
  const removeOutcome = (o) => {
    const affected = currentRates.filter(r => r.outcome === o);
    if (affected.length > 0 && !confirm(`"${STATUS_LABELS[o] || o}" has ${affected.length} rate(s) set — remove the column and delete them (and their history)?`)) return;
    affected.forEach(r => deleteRateKey(r.rateKey));
    setOutcomes(cur => cur.filter(x => x !== o));
  };
  const removeProgramGroup = (group) => {
    const ids = group.map(p => p.id);
    const label = group.map(p => p.name).join(", ");
    const affected = currentRates.filter(r => sameIdSet(r.programIds || [], ids));
    if (affected.length > 0 && !confirm(`"${label}" has ${affected.length} rate(s) set — remove it and delete them (and their history)?`)) return;
    affected.forEach(r => deleteRateKey(r.rateKey));
    setProgramGroups(cur => cur.filter(g => g !== group));
  };

  const outcomeOptions = PAYABLE_OUTCOMES.filter(o => !outcomes.includes(o)).map(o => ({ value: o, label: STATUS_LABELS[o] || o }));
  // A program already in some group can't join another in the same scope —
  // there'd be no way to tell which group's price should apply to it.
  const usedProgramIds = new Set(programGroups.flatMap(g => g.map(p => p.id)));
  const programOptions = (allPrograms || []).filter(p => !usedProgramIds.has(p.id)).map(p => ({ value: p.id, label: p.name }));

  // One row per duration, times Program GROUP when it's in use for this scope.
  const groupList = programGroups.length ? programGroups : [null];
  const rows = [];
  groupList.forEach(group => {
    durations.forEach(duration => rows.push({ group, duration }));
  });

  return (
    <div className="overflow-x-auto">
      <table className="text-xs">
        <thead>
          <tr>
            {programGroups.length > 0 && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">Program</th>}
            <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">Duration</th>
            {outcomes.map(o => (
              <th key={o} className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">
                <span className="inline-flex items-center gap-1">
                  {STATUS_LABELS[o] || o}
                  {outcomes.length > 1 && (
                    <button onClick={() => removeOutcome(o)} title="Remove this outcome column" className="text-gray-300 hover:text-red-500 transition-colors">
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {rows.map(({ group, duration }, rowIdx) => {
            const groupIds = group ? group.map(p => p.id) : null;
            const groupKeyStr = groupIds ? groupIds.slice().sort().join(",") : "any";
            const completedRate = rateFor(duration, "completed", groupIds);
            const prevRow = rows[rowIdx - 1];
            const prevGroupKeyStr = prevRow ? (prevRow.group ? prevRow.group.map(p => p.id).slice().sort().join(",") : "any") : null;
            const isNewProgramBlock = rowIdx === 0 || prevGroupKeyStr !== groupKeyStr;
            return (
              <tr key={`${groupKeyStr}-${duration}`}>
                {programGroups.length > 0 && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {isNewProgramBlock ? (
                      <span className="inline-flex items-center gap-1">
                        {group.map(p => p.name).join(", ")}
                        <button onClick={() => removeProgramGroup(group)} title="Remove this program group" className="text-gray-300 hover:text-red-500 transition-colors">
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ) : ""}
                  </td>
                )}
                <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    {duration} min
                    <button onClick={() => removeDuration(duration)} title="Remove this duration row" className="text-gray-300 hover:text-red-500 transition-colors">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                </td>
                {outcomes.map(o => {
                  const rate = rateFor(duration, o, groupIds);
                  const key = rateKeyFor(vendorId, interviewerId, duration, o, groupIds);
                  return (
                    <td key={o} className="px-3 py-1.5 text-right">
                      <RateCell
                        rate={rate}
                        history={rate ? historyFor(rates, key) : []}
                        isCompletedColumn={o === "completed"}
                        completedAmount={o === "completed" ? null : (completedRate?.amount ?? null)}
                        onChange={(amt, pct) => onUpsertCell(duration, o, rate, amt, pct, group)}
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
        {/* Opt-in only — most vendors never need this, so it only shows up
           as another quiet "+" control, same footing as Duration/Outcome,
           not a prominent toggle. Picks one or more programs at once, since
           several can deliberately share the same price. */}
        <AddProgramGroupMenu options={programOptions}
          onAdd={ids => setProgramGroups(cur => [...cur, ids.map(id => allPrograms.find(p => p.id === id))])} />
      </div>
    </div>
  );
}

function VendorCard({ v, isNoVendor, rates, panelists, allPrograms, handleAddPayRate, handleDeletePayRateKey, delay }) {
  const isInvoiced = v.billingType === "invoiced";

  // Curried per scope (the flat vendor-level rate, or one specific
  // panelist) so each SingleScopeGrid instance's own onChange calls always
  // write with the right interviewerId baked in, without that grid needing
  // to know or pass it back itself.
  const upsertCellFor = (panelist) => (duration, outcome, existingRate, amount, percentOfCompleted, group) => {
    if (amount == null) {
      if (existingRate) handleDeletePayRateKey(existingRate.rateKey);
      return;
    }
    handleAddPayRate({
      vendorId: v.id, vendorName: v.name, duration, outcome, amount,
      ...(percentOfCompleted != null ? { percentOfCompleted } : {}),
      ...(isInvoiced ? {} : { interviewerId: panelist.id, interviewerName: panelist.displayName || panelist.email || "—" }),
      ...(group ? { programIds: group.map(p => p.id), programNames: group.map(p => p.name) } : {}),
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
        <SingleScopeGrid vendorId={v.id} interviewerId={null} rates={rates} allPrograms={allPrograms}
          onUpsertCell={upsertCellFor(null)} deleteRateKey={handleDeletePayRateKey} />
      ) : panelists.length === 0 ? (
        <p className="text-xs text-gray-400">No active interviewers here yet.</p>
      ) : (
        // One independent grid per panelist — each with its own Duration/
        // Outcome/Program controls, so removing a row/column for one
        // panelist can never remove it for another.
        <div className="space-y-5">
          {panelists.map((p, i) => (
            <div key={p.id} className={i > 0 ? "pt-5 border-t border-gray-100" : ""}>
              <p className="text-xs font-bold text-gray-600 mb-2">{p.displayName || p.email}</p>
              <SingleScopeGrid vendorId={v.id} interviewerId={p.id}
                rates={rates.filter(r => r.interviewerId === p.id)}
                allPrograms={allPrograms}
                onUpsertCell={upsertCellFor(p)}
                deleteRateKey={handleDeletePayRateKey}
              />
            </div>
          ))}
        </div>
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
// label, each panelist paid on their own) gets one independent grid per
// panelist instead, since there's no company-wide price to set and no
// panelist's own Duration/Outcome choices should affect another's.
export default function PayRatesTab({ payRates, vendors, users, allPrograms, handleAddPayRate, handleDeletePayRateKey }) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-2xl">
          What each interview outcome pays, by Duration — multiplied against actual interview counts to generate
          invoices. An "Invoiced" vendor gets one flat grid; an "Individual" vendor gets one independent grid per
          panelist instead, since there's no single company price to set — removing a Duration/Outcome only ever
          affects that one panelist. Billing type is set under
          Settings → General → Vendors. Click any cell to set its price — type a plain amount, or "30%" to price it
          as a percentage of that row's own Completed rate. Blank means unpaid. "×" next to a Duration/Outcome
          removes it (and any rates already set there, after confirming). Changing an already-priced cell never
          overwrites it — the old amount is kept as history (the small clock icon next to a cell) and stays what
          every past interview priced out at; only interviews from today forward use the new amount. Most vendors
          never need this, but "+ Add Program" lets a duration/outcome price differently per program (e.g. Academy
          90 min Completed paid differently from Edge 90 min Completed) when it genuinely has to — pick several
          programs at once there if they should all share the same price instead of a separate row each.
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
            <VendorCard key={v.id} v={v} isNoVendor={isNoVendor} rates={rates} panelists={panelists} allPrograms={allPrograms}
              handleAddPayRate={handleAddPayRate} handleDeletePayRateKey={handleDeletePayRateKey}
              delay={i * 0.03}
            />
          );
        })
      )}
    </div>
  );
}
