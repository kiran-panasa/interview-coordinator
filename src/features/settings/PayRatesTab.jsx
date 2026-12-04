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

// A full Duration × Outcome pricing grid — for ONE scope (an "Invoiced"
// vendor's own flat rate, panelists === null) or for EVERY panelist in an
// "Individual" vendor at once (panelists is the full list, each getting its
// own row per duration, with a Panelist column) — every cell independently
// editable, so setting a full set ("60 min Completed, 60 min No-Show, 60
// min Partially Completed, ... 90 min [same set]") for one or many
// panelists is just clicking through a table instead of repeating a form.
// `rates` is this vendor's FULL revision history (every past and present
// amount) — the grid itself only ever displays/edits the CURRENT one per
// cell (resolveCurrentPayRates), using the rest purely for each cell's own
// history list.
function RateGrid({ vendorId, rates, panelists, allPrograms, onUpsertCell, deleteRateKey }) {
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
  // differently from Edge 90 min Completed) — see PayRate.programId.
  const [programs, setPrograms] = useState(() => [...new Map(
    currentRates.filter(r => r.programId).map(r => [r.programId, { id: r.programId, name: r.programName }])
  ).values()]);

  const rateFor = (duration, outcome, interviewerId, programId) =>
    currentRates.find(r => r.duration === duration && r.outcome === outcome
      && (interviewerId == null || r.interviewerId === interviewerId)
      && (programId == null || r.programId === programId));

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
  const removeProgram = (prog) => {
    const affected = currentRates.filter(r => r.programId === prog.id);
    if (affected.length > 0 && !confirm(`"${prog.name}" has ${affected.length} rate(s) set — remove it and delete them (and their history)?`)) return;
    affected.forEach(r => deleteRateKey(r.rateKey));
    setPrograms(cur => cur.filter(p => p.id !== prog.id));
  };

  const outcomeOptions = PAYABLE_OUTCOMES.filter(o => !outcomes.includes(o)).map(o => ({ value: o, label: STATUS_LABELS[o] || o }));
  const programOptions = (allPrograms || []).filter(p => !programs.some(x => x.id === p.id)).map(p => ({ value: p.id, label: p.name }));

  // One row per duration, times whichever of Panelist/Program are active
  // for this vendor — both are opt-in dimensions (Panelist from the
  // vendor's own billingType, Program from "+ Add Program"), built once so
  // both the table body and "no panelists yet" fallback share it.
  const panelistList = panelists || [null];
  const programList = programs.length ? programs : [null];
  const rows = [];
  panelistList.forEach(panelist => {
    programList.forEach(program => {
      durations.forEach(duration => rows.push({ panelist, program, duration }));
    });
  });

  return (
    <div className="overflow-x-auto">
      <table className="text-xs">
        <thead>
          <tr>
            {panelists && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">Panelist</th>}
            {programs.length > 0 && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">Program</th>}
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
          {rows.map(({ panelist, program, duration }, rowIdx) => {
            const ivrId = panelist?.id;
            const progId = program?.id;
            const completedRate = rateFor(duration, "completed", ivrId, progId);
            const prevRow = rows[rowIdx - 1];
            const isNewPanelistBlock = rowIdx === 0 || prevRow.panelist?.id !== ivrId;
            const isNewProgramBlock = isNewPanelistBlock || prevRow.program?.id !== progId;
            return (
              <tr key={`${ivrId || "flat"}-${progId || "any"}-${duration}`}>
                {panelists && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {/* Only shown on this panelist's first row, so the name
                       reads once per block instead of repeating next to
                       every duration. */}
                    {isNewPanelistBlock ? (panelist.displayName || panelist.email) : ""}
                  </td>
                )}
                {programs.length > 0 && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {isNewProgramBlock ? (
                      <span className="inline-flex items-center gap-1">
                        {program.name}
                        <button onClick={() => removeProgram(program)} title="Remove this program" className="text-gray-300 hover:text-red-500 transition-colors">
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
                  const rate = rateFor(duration, o, ivrId, progId);
                  const key = rateKeyFor(vendorId, ivrId, duration, o, progId);
                  return (
                    <td key={o} className="px-3 py-1.5 text-right">
                      <RateCell
                        rate={rate}
                        history={rate ? historyFor(rates, key) : []}
                        isCompletedColumn={o === "completed"}
                        completedAmount={o === "completed" ? null : (completedRate?.amount ?? null)}
                        onChange={(amt, pct) => onUpsertCell(duration, o, rate, amt, pct, ivrId, program)}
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
           not a prominent toggle. */}
        <AddColumnMenu label="Add Program" options={programOptions} onAdd={pid => setPrograms(cur => [...cur, allPrograms.find(p => p.id === pid)])} />
      </div>
    </div>
  );
}

function VendorCard({ v, isNoVendor, rates, panelists, allPrograms, handleAddPayRate, handleDeletePayRateKey, delay }) {
  const isInvoiced = v.billingType === "invoiced";

  const upsertCell = (duration, outcome, existingRate, amount, percentOfCompleted, interviewerId, program) => {
    if (amount == null) {
      if (existingRate) handleDeletePayRateKey(existingRate.rateKey);
      return;
    }
    const panelist = interviewerId ? panelists.find(p => p.id === interviewerId) : null;
    handleAddPayRate({
      vendorId: v.id, vendorName: v.name, duration, outcome, amount,
      ...(percentOfCompleted != null ? { percentOfCompleted } : {}),
      ...(isInvoiced ? {} : { interviewerId: panelist?.id, interviewerName: panelist?.displayName || panelist?.email || "—" }),
      ...(program ? { programId: program.id, programName: program.name } : {}),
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
        <RateGrid vendorId={v.id} rates={rates} panelists={null} allPrograms={allPrograms} onUpsertCell={upsertCell} deleteRateKey={handleDeletePayRateKey} />
      ) : panelists.length === 0 ? (
        <p className="text-xs text-gray-400">No active interviewers here yet.</p>
      ) : (
        <RateGrid vendorId={v.id} rates={rates} panelists={panelists} allPrograms={allPrograms} onUpsertCell={upsertCell} deleteRateKey={handleDeletePayRateKey} />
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
export default function PayRatesTab({ payRates, vendors, users, allPrograms, handleAddPayRate, handleDeletePayRateKey }) {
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
          as a percentage of that row's own Completed rate. Blank means unpaid. "×" next to a Duration/Outcome
          removes it (and any rates already set there, after confirming). Changing an already-priced cell never
          overwrites it — the old amount is kept as history (the small clock icon next to a cell) and stays what
          every past interview priced out at; only interviews from today forward use the new amount. Most vendors
          never need this, but "+ Add Program" lets a duration/outcome price differently per program (e.g. Academy
          90 min Completed paid differently from Edge 90 min Completed) when it genuinely has to.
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
