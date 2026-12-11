import { useState, useRef, useEffect } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Building2, ChevronDown, X, History } from "lucide-react";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { PAY_RATE_OUTCOMES } from "../../types";
import { resolveCurrentPayRates, buildRowHistory, defaultRateEffectiveFrom } from "../../utils/payRateHistory";


// The two most common durations shown by default — never a hard limit,
// just a starting point. "+ Duration" adds any custom length an admin
// types (there's nothing special about 60/90, just what's typical here).
const DEFAULT_DURATIONS = [60, 90];

// One row's (one duration, one program group) FULL pricing history as a
// single table — every visible outcome column together, one line per
// period it's ever been priced for, newest/ongoing first. A brand-new row
// with nothing ever revised shows exactly one line ("today — ongoing");
// this only grows once an amount actually changes, never shows a "revised"
// entry that didn't happen.
export function RowHistoryButton({ payRates, duration, groupLabel, groupIds, outcomes, interviewerId, onBackdate }) {
  const [open, setOpen] = useState(false);
  const [anchorRef, style] = usePopoverPlacement(open);
  const periods = buildRowHistory(payRates, duration, groupIds, outcomes, interviewerId);
  if (!periods.length) return null;
  const isOnlyPeriod = periods.length === 1;
  const rowRateIds = isOnlyPeriod ? Object.values(periods[0].valuesByOutcome).filter(Boolean).map(r => r.id) : [];
  const defaultEffectiveFrom = defaultRateEffectiveFrom();
  // Already as far back as the default covers (either entered that way to
  // begin with, or already backdated once) — nothing left to fix here.
  const needsBackdate = isOnlyPeriod && periods[0].from > defaultEffectiveFrom;
  return (
    <>
      <button ref={anchorRef} onClick={() => setOpen(o => !o)} title="Full pricing history for this row"
        className="text-gray-300 hover:text-brand-600 transition-colors">
        <History className="w-3.5 h-3.5" />
      </button>
      {open && style && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div style={style} className="bg-white border border-gray-200 rounded-lg shadow-popover py-2.5 px-3 text-left">
            <p className="text-[10px] font-bold text-gray-800 mb-1.5 whitespace-nowrap">
              {groupLabel ? `${groupLabel} · ` : ""}{duration} min
            </p>
            <table className="text-[11px]">
              <thead>
                <tr>
                  {outcomes.map(o => (
                    <th key={o} className="text-right font-semibold text-gray-400 uppercase tracking-wide px-2 py-1 whitespace-nowrap">
                      {STATUS_LABELS[o] || o}
                    </th>
                  ))}
                  <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-2 py-1 whitespace-nowrap">Effective</th>
                </tr>
              </thead>
              <tbody>
                {periods.map((p, i) => (
                  <tr key={p.from} className={i > 0 ? "border-t border-gray-50" : ""}>
                    {outcomes.map(o => {
                      const r = p.valuesByOutcome[o];
                      return (
                        <td key={o} className="text-right px-2 py-1 whitespace-nowrap font-semibold text-gray-700">
                          {r ? `₹${r.amount.toLocaleString("en-IN")}${r.percentOfCompleted != null ? ` (${r.percentOfCompleted}%)` : ""}` : "—"}
                        </td>
                      );
                    })}
                    <td className="text-left px-2 py-1 whitespace-nowrap text-gray-500">
                      {p.to ? (
                        `${p.from} – ${p.to}`
                      ) : needsBackdate && onBackdate ? (
                        // The date shown is always real and visible — no
                        // clicking needed to see it. Only a row that's never
                        // actually been revised yet (nothing to protect) AND
                        // is still later than the default cutoff gets the
                        // backdate action too: one click sets it to the SAME
                        // default a brand-new entry already gets
                        // (defaultRateEffectiveFrom) — no date to pick,
                        // nothing to get wrong — the one exception to "never
                        // edit a rate in place" (see
                        // updatePayRatesEffectiveFrom's own comment). Once a
                        // real revision exists (a 2nd period), this
                        // disappears — that start date becomes real history
                        // instead.
                        <button onClick={() => onBackdate(rowRateIds, defaultEffectiveFrom)}
                          title={`Backdate to ${defaultEffectiveFrom} — this row has never actually been revised yet`}
                          className="underline decoration-dashed decoration-gray-300 underline-offset-2 hover:text-brand-600 hover:decoration-brand-400">
                          {p.from} · Ongoing
                        </button>
                      ) : (
                        `${p.from} · Ongoing`
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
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
// (see RowHistoryButton — one per ROW, not per cell), never overwrites the
// old one. Clearing back to blank instead deletes the underlying rate's
// ENTIRE history, since that means "there was never a rate here."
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

// Positions a popover with real viewport coordinates (position: fixed),
// computed from the trigger button's own getBoundingClientRect at the
// moment it opens, flipping to whichever side (above/below) actually has
// more room — a plain CSS "opens upward" rule (what this used to be) still
// runs off the TOP of the screen for a button that's already near the top
// of a scrolled view, same failure mode as the original "opens downward"
// bug it was meant to fix, just on the other edge.
function usePopoverPlacement(open) {
  const anchorRef = useRef(null);
  const [style, setStyle] = useState(null);
  useEffect(() => {
    if (!open) { setStyle(null); return; }
    const el = anchorRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    setStyle(spaceAbove > spaceBelow
      ? { position: "fixed", left: rect.left, bottom: window.innerHeight - rect.top + 4, zIndex: 20 }
      : { position: "fixed", left: rect.left, top: rect.bottom + 4, zIndex: 20 });
  }, [open]);
  return [anchorRef, style];
}

function AddColumnMenu({ label, options, onAdd }) {
  const [open, setOpen] = useState(false);
  const [anchorRef, style] = usePopoverPlacement(open);
  if (options.length === 0) return null;
  return (
    <div className="inline-block">
      <button ref={anchorRef} onClick={() => setOpen(o => !o)}
        className="flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline">
        <Plus className="w-3 h-3" /> {label} <ChevronDown className="w-3 h-3" />
      </button>
      {open && style && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div style={style} className="bg-white border border-gray-200 rounded-lg shadow-popover py-1 min-w-[140px]">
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

// Same viewport-aware popover as AddColumnMenu, but a checklist instead of
// a plain list — "+ Add Program" picks a GROUP of one or more programs at
// once that all deliberately share the same price (e.g. Academy + Edge +
// NIAT all at ₹1,000 for 60 min), rather than adding them one at a time as
// separate rows.
function AddProgramGroupMenu({ options, onAdd, small }) {
  const [open, setOpen] = useState(false);
  const [anchorRef, style] = usePopoverPlacement(open);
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
    <div className="inline-block">
      <button ref={anchorRef} onClick={() => setOpen(o => !o)}
        className={`flex items-center gap-1 font-semibold text-brand-600 hover:underline ${small ? "text-[10px]" : "text-xs"}`}>
        <Plus className="w-3 h-3" /> {small ? "Program" : "Add Program"} <ChevronDown className="w-3 h-3" />
      </button>
      {open && style && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div style={style} className="bg-white border border-gray-200 rounded-lg shadow-popover py-2 px-2.5 min-w-[190px]">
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
function SingleScopeGrid({ vendorId, interviewerId, rates, allPrograms, onUpsertCell, deleteRateKey, onBackdate }) {
  const currentRates = resolveCurrentPayRates(rates);
  const existingDurations = [...new Set(currentRates.map(r => r.duration))];
  const existingOutcomes = [...new Set(currentRates.map(r => r.outcome))];
  const [durations, setDurations] = useState(() => [...new Set([...DEFAULT_DURATIONS, ...existingDurations])].sort((a, b) => a - b));
  // "Completed" always shows (every other outcome's "NN%" entry needs it as
  // a base). Every other outcome column is DERIVED, not stored — it shows
  // if it either already has a rate SOMEWHERE in this table, or was just
  // opted into locally via "+ Add Outcome" but hasn't been given a rate
  // yet (locallyAddedOutcomes, this component's own pending additions).
  // Deriving it fresh every render (rather than seeding a stale copy once
  // and only ever adding to it) means a column also disappears the moment
  // its last rate goes away for ANY reason — including from somewhere else
  // entirely, like a Default % outcome being deleted in the card above
  // (handleSetPayRateDefaultPercentage, SettingsPage.jsx), which cascades
  // the delete down to every vendor/panelist's auto-filled sibling rate —
  // without that, this grid would keep showing an empty leftover column
  // until the next full page load.
  const [locallyAddedOutcomes, setLocallyAddedOutcomes] = useState([]);
  const outcomes = PAY_RATE_OUTCOMES.filter(o => o === "completed" || existingOutcomes.includes(o) || locallyAddedOutcomes.includes(o));
  const [addingDuration, setAddingDuration] = useState(false);
  const [newDuration, setNewDuration] = useState("");
  // Opt-in only — absent entirely (the default for every duration) means
  // the grid behaves exactly as it always has, one row per duration. "+ Add
  // Program" (now per-DURATION, not scope-wide — 60 min and 90 min can be
  // split completely differently: e.g. 60 min shared across every program,
  // but 90 min priced separately per program) turns one duration into its
  // own Program row-block when the SAME duration+outcome genuinely needs
  // different pricing depending on which program it was for (e.g. Edge 90
  // min paid ₹1,100, Academy 90 min paid ₹1,700) — see PayRate.programIds.
  // Each "group" is one or more programs sharing a single price (picked
  // together in one "+ Add Program"), so this is duration -> array of
  // groups -> array of programs.
  const [durationProgramGroups, setDurationProgramGroups] = useState(() => {
    const byDuration = {};
    currentRates.filter(r => r.programIds && r.programIds.length).forEach(r => {
      const key = [...r.programIds].sort().join(",");
      byDuration[r.duration] = byDuration[r.duration] || new Map();
      if (!byDuration[r.duration].has(key)) {
        byDuration[r.duration].set(key, r.programIds.map((id, i) => ({ id, name: r.programNames?.[i] || id })));
      }
    });
    const result = {};
    Object.keys(byDuration).forEach(d => { result[d] = [...byDuration[d].values()]; });
    return result;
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
    setDurationProgramGroups(cur => { const n = { ...cur }; delete n[d]; return n; });
  };
  const removeOutcome = (o) => {
    const affected = currentRates.filter(r => r.outcome === o);
    if (affected.length > 0 && !confirm(`"${STATUS_LABELS[o] || o}" has ${affected.length} rate(s) set — remove the column and delete them (and their history)?`)) return;
    affected.forEach(r => deleteRateKey(r.rateKey));
    setLocallyAddedOutcomes(cur => cur.filter(x => x !== o));
  };
  const addProgramGroupForDuration = (duration, ids) => {
    const group = ids.map(id => allPrograms.find(p => p.id === id));
    setDurationProgramGroups(cur => ({ ...cur, [duration]: [...(cur[duration] || []), group] }));
  };
  const removeProgramGroupForDuration = (duration, group) => {
    const ids = group.map(p => p.id);
    const label = group.map(p => p.name).join(", ");
    const affected = currentRates.filter(r => r.duration === duration && sameIdSet(r.programIds || [], ids));
    if (affected.length > 0 && !confirm(`"${label}" (${duration} min) has ${affected.length} rate(s) set — remove it and delete them (and their history)?`)) return;
    affected.forEach(r => deleteRateKey(r.rateKey));
    setDurationProgramGroups(cur => ({ ...cur, [duration]: (cur[duration] || []).filter(g => g !== group) }));
  };

  const outcomeOptions = PAY_RATE_OUTCOMES.filter(o => !outcomes.includes(o)).map(o => ({ value: o, label: STATUS_LABELS[o] || o }));
  // A program already in one of THIS duration's groups can't join another
  // group for the same duration — there'd be no way to tell which group's
  // price should apply to it. Independent per duration, so the same
  // program can still be its own group under a DIFFERENT duration.
  const programOptionsFor = (duration) => {
    const used = new Set((durationProgramGroups[duration] || []).flatMap(g => g.map(p => p.id)));
    return (allPrograms || []).filter(p => !used.has(p.id)).map(p => ({ value: p.id, label: p.name }));
  };

  const hasAnyProgramGroups = Object.values(durationProgramGroups).some(arr => arr && arr.length > 0);
  // One row per duration, times that duration's OWN program groups (or one
  // plain row if it has none) — independent per duration, not shared
  // scope-wide, so splitting 90 min by program never touches 60 min.
  const rows = [];
  durations.forEach(duration => {
    const groups = durationProgramGroups[duration] || [];
    if (groups.length === 0) rows.push({ duration, group: null });
    else groups.forEach(group => rows.push({ duration, group }));
  });

  return (
    <div className="overflow-x-auto">
      <table className="text-xs">
        <thead>
          <tr>
            {hasAnyProgramGroups && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">Program</th>}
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
            <th className="text-center font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap align-bottom">History</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {rows.map(({ group, duration }, rowIdx) => {
            const groupIds = group ? group.map(p => p.id) : null;
            const completedRate = rateFor(duration, "completed", groupIds);
            const prevRow = rows[rowIdx - 1];
            const isNewDurationBlock = rowIdx === 0 || prevRow.duration !== duration;
            return (
              <tr key={`${duration}-${groupIds ? groupIds.slice().sort().join(",") : "any"}`}>
                {hasAnyProgramGroups && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {group && (
                      <span className="inline-flex items-center gap-1">
                        {group.map(p => p.name).join(", ")}
                        <button onClick={() => removeProgramGroupForDuration(duration, group)} title="Remove this program group" className="text-gray-300 hover:text-red-500 transition-colors">
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    )}
                  </td>
                )}
                <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap align-top">
                  {/* The "X min" label itself repeats on every row sharing
                     this duration (not just the first) so it's never
                     ambiguous which duration a program row belongs to — the
                     remove/"+ Program" controls still only show once per
                     duration block, to avoid repeating them pointlessly. */}
                  <span className="inline-flex items-center gap-1">
                    {duration} min
                    {isNewDurationBlock && (
                      <button onClick={() => removeDuration(duration)} title="Remove this duration row" className="text-gray-300 hover:text-red-500 transition-colors">
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </span>
                  {isNewDurationBlock && (
                    <div className="mt-1 normal-case">
                      <AddProgramGroupMenu options={programOptionsFor(duration)} small
                        onAdd={ids => addProgramGroupForDuration(duration, ids)} />
                    </div>
                  )}
                </td>
                {outcomes.map(o => {
                  const rate = rateFor(duration, o, groupIds);
                  return (
                    <td key={o} className="px-3 py-1.5 text-right">
                      <RateCell
                        rate={rate}
                        isCompletedColumn={o === "completed"}
                        completedAmount={o === "completed" ? null : (completedRate?.amount ?? null)}
                        onChange={(amt, pct) => onUpsertCell(duration, o, rate, amt, pct, group)}
                      />
                    </td>
                  );
                })}
                <td className="px-3 py-1.5 text-center">
                  <RowHistoryButton payRates={rates} duration={duration}
                    groupLabel={group ? group.map(p => p.name).join(", ") : null}
                    groupIds={groupIds} outcomes={outcomes} interviewerId={interviewerId} onBackdate={onBackdate} />
                </td>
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
        <AddColumnMenu label="Add Outcome" options={outcomeOptions} onAdd={o => setLocallyAddedOutcomes(cur => [...cur, o])} />
      </div>
    </div>
  );
}

// A small click-to-expand form for the "Billed To" details printed on an
// invoice's header (src/utils/invoiceDocument.js) — an "Invoiced" vendor's
// own company details, or one "Individual" panelist's own simpler details.
// NxtWave's own "Billed By" profile is a separate fixed settings singleton
// (src/api/companyProfile.ts, edited under Settings → General) — only the
// vendor's/panelist's own side is ever editable here.
function BillingDetailsEditor({ fields, values, onSave }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({});
  const hasAny = fields.some(f => values[f.key]);

  const startEditing = () => {
    setDraft(Object.fromEntries(fields.map(f => [f.key, values[f.key] != null ? String(values[f.key]) : ""])));
    setOpen(true);
  };
  // Every field is edited/stored as a plain string except one flagged
  // `numeric` (currently just GST rate) — parsed back to a real number (or
  // null, if cleared) right here so every other field stays untouched.
  const save = () => {
    const out = { ...draft };
    fields.forEach(f => {
      if (f.numeric) out[f.key] = out[f.key] === "" ? null : Number(out[f.key]);
    });
    onSave(out);
    setOpen(false);
  };

  if (!open) {
    return (
      <button onClick={startEditing} className="text-[11px] font-semibold text-brand-600 hover:underline">
        {hasAny ? "Edit Billing Details" : "+ Add Billing Details"}
      </button>
    );
  }
  return (
    <div className="mt-1 mb-3 p-3 bg-gray-50 rounded-xl border border-gray-100 space-y-2 max-w-md">
      <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">Billing Details (shown on their invoice as "Billed To")</p>
      {fields.map(f => (
        <div key={f.key}>
          <label className="block text-[10px] text-gray-500 mb-0.5">{f.label}</label>
          {f.textarea ? (
            <textarea value={draft[f.key] || ""} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))}
              rows={2} className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-brand-400" />
          ) : (
            <input type={f.numeric ? "number" : "text"} step={f.numeric ? "0.01" : undefined} min={f.numeric ? "0" : undefined}
              value={draft[f.key] || ""} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))}
              className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-brand-400" />
          )}
        </div>
      ))}
      <div className="flex gap-3 pt-1">
        <button onClick={save} className="text-xs font-semibold text-white bg-brand-600 rounded-lg px-3 py-1 hover:bg-brand-700 transition-colors">Save</button>
        <button onClick={() => setOpen(false)} className="text-xs font-semibold text-gray-500 hover:underline">Cancel</button>
      </div>
    </div>
  );
}

const VENDOR_BILLING_FIELDS = [
  { key: "billingAddress", label: "Address", textarea: true },
  { key: "billingEmail",   label: "Email" },
  { key: "billingPhone",   label: "Phone" },
  { key: "billingGstin",   label: "GSTIN" },
  { key: "billingPan",     label: "PAN" },
  // Leave blank for a vendor whose invoice should carry no GST at all
  // (today's default, every vendor that existed before this field did).
  // Set, it's added on top of every line item's amount the next time an
  // invoice is generated for this vendor — see computeInvoice's own comment
  // on why it's frozen at generation time rather than read live.
  { key: "billingGstRate", label: "GST Rate (%) — leave blank for no GST", numeric: true },
];
const PANELIST_BILLING_FIELDS = [
  { key: "billingAddress", label: "Address", textarea: true },
  { key: "billingPan",     label: "PAN" },
];

function VendorCard({ v, rates, panelists, allPrograms, handleAddPayRate, handleDeletePayRateKey, handleBackdateRow, handleUpdateVendorBillingDetails, handleUpdatePanelistBillingDetails, delay }) {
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
      // A brand-new cell (nothing to protect yet) defaults further back
      // than today, so it can price interviews already scheduled earlier
      // this cycle without the admin having to backdate it by hand. A
      // REVISION of an already-priced cell still defaults to today, same
      // as always (handleAddPayRate) — that's the "never reaches back and
      // reprices already-worked interviews" guarantee, which only matters
      // once a real rate already exists to protect.
      ...(existingRate ? {} : { effectiveFrom: defaultRateEffectiveFrom() }),
    });
  };

  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay }}
      className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <p className="text-sm font-bold text-gray-800 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-gray-400" /> {v.name}
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
            isInvoiced ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-gray-50 text-gray-500 ring-gray-200"
          }`}>
            {isInvoiced ? "Invoiced" : "Individual"}
          </span>
        </p>
      </div>
      {isInvoiced ? (
        <>
          <BillingDetailsEditor fields={VENDOR_BILLING_FIELDS} values={v}
            onSave={details => handleUpdateVendorBillingDetails(v.id, details)} />
          <SingleScopeGrid vendorId={v.id} interviewerId={null} rates={rates} allPrograms={allPrograms}
            onUpsertCell={upsertCellFor(null)} deleteRateKey={handleDeletePayRateKey} onBackdate={handleBackdateRow} />
        </>
      ) : panelists.length === 0 ? (
        <p className="text-xs text-gray-400">No active interviewers here yet.</p>
      ) : (
        // One independent grid per panelist — each with its own Duration/
        // Outcome/Program controls, so removing a row/column for one
        // panelist can never remove it for another.
        <div className="space-y-5">
          {panelists.map((p, i) => (
            <div key={p.id} className={i > 0 ? "pt-5 border-t border-gray-100" : ""}>
              <p className="text-xs font-bold text-gray-600 mb-1">{p.displayName || p.email}</p>
              <BillingDetailsEditor fields={PANELIST_BILLING_FIELDS} values={p}
                onSave={details => handleUpdatePanelistBillingDetails(p.id, details)} />
              <SingleScopeGrid vendorId={v.id} interviewerId={p.id}
                rates={rates.filter(r => r.interviewerId === p.id)}
                allPrograms={allPrograms}
                onUpsertCell={upsertCellFor(p)}
                deleteRateKey={handleDeletePayRateKey}
                onBackdate={handleBackdateRow}
              />
            </div>
          ))}
        </div>
      )}
    </motion.div>
  );
}

// One outcome's default % of Completed, click-to-edit same as any other
// percentage field in this file — blank means "don't auto-fill this
// outcome at all."
function DefaultPercentField({ outcome, value, onChange }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value != null ? String(value) : "");
  const commit = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (trimmed === "") { if (value != null) onChange(null); return; }
    const n = Number(trimmed);
    if (isNaN(n) || n < 0) { setDraft(value != null ? String(value) : ""); return; }
    if (n !== value) onChange(n);
  };
  return (
    <div className="flex items-center gap-2 border border-gray-100 rounded-xl px-3 py-2">
      <span className="text-xs font-semibold text-gray-600">{STATUS_LABELS[outcome] || outcome}</span>
      {editing ? (
        <input autoFocus value={draft} onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") commit(); if (e.key === "Escape") { setDraft(value != null ? String(value) : ""); setEditing(false); } }}
          onBlur={commit}
          placeholder="%" className="w-14 text-xs font-bold text-right border-b border-brand-400 focus:outline-none bg-transparent" />
      ) : (
        <button onClick={() => { setDraft(value != null ? String(value) : ""); setEditing(true); }}
          className={`text-xs font-bold hover:underline ${value != null ? "text-gray-800" : "text-brand-600"}`}>
          {value != null ? `${value}%` : "+ %"}
        </button>
      )}
    </div>
  );
}

// Only these three shown by default — the other two (Cancelled, Declined)
// are real options but rarely priced, so they stay out of the way until
// "+ Add Outcome" brings one in on demand, same reasoning/pattern as
// SingleScopeGrid's own outcome columns.
const DEFAULT_VISIBLE_DEFAULT_OUTCOMES = ["partially_completed", "no_show", "dropped_off"];

// App-wide defaults (Partially Completed always 50% of Completed, No Show
// always 30%, etc.) — set ONCE here instead of per vendor/panelist. The
// moment ANY Completed rate is entered anywhere (any vendor, panelist,
// duration, program), these auto-fill as sibling rates at that same scope
// (see handleAddPayRate, SettingsPage.jsx) — never overwriting a cell that
// already has its own rate. An outcome left blank here is simply never
// auto-filled; a vendor/panelist who doesn't want an auto-filled outcome at
// all can still remove that column as usual.
function DefaultPercentagesCard({ defaults, onChange }) {
  const [visible, setVisible] = useState(() => PAY_RATE_OUTCOMES.filter(o =>
    o !== "completed" && (DEFAULT_VISIBLE_DEFAULT_OUTCOMES.includes(o) || defaults?.percentages?.[o] != null)
  ));
  const options = PAY_RATE_OUTCOMES.filter(o => o !== "completed" && !visible.includes(o)).map(o => ({ value: o, label: STATUS_LABELS[o] || o }));
  const removeOutcome = (o) => {
    if (defaults?.percentages?.[o] != null) onChange(o, null);
    setVisible(cur => cur.filter(x => x !== o));
  };
  return (
    <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
      <p className="text-sm font-bold text-gray-800 mb-1">Default % of Completed</p>
      <p className="text-xs text-gray-400 mb-3 max-w-2xl">
        Set once here — entering a Completed rate anywhere auto-fills these outcomes at this percentage, for
        every vendor and panelist, instead of typing it in per cell. Leave one blank to never auto-fill it.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        {visible.map(o => (
          <div key={o} className="relative">
            <DefaultPercentField outcome={o} value={defaults?.percentages?.[o]} onChange={pct => onChange(o, pct)} />
            <button onClick={() => removeOutcome(o)} title="Remove this outcome"
              className="absolute -top-1.5 -right-1.5 bg-white rounded-full text-gray-300 hover:text-red-500 transition-colors">
              <X className="w-3 h-3" />
            </button>
          </div>
        ))}
        <AddColumnMenu label="Add Outcome" options={options} onAdd={o => setVisible(cur => [...cur, o])} />
      </div>
    </div>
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
export default function PayRatesTab({
  payRates, vendors, users, allPrograms, payRateDefaults, handleSetPayRateDefaultPercentage,
  handleAddPayRate, handleDeletePayRateKey, handleBackdateRow,
  handleUpdateVendorBillingDetails, handleUpdatePanelistBillingDetails,
}) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
      </div>

      {/* Sticky so it's always reachable while scrolling through a long
         vendor list below — it's the one control that applies everywhere,
         not scoped to any one vendor card, so it shouldn't scroll away with
         them. bg-gray-50 matches the page background (AdminLayout) so
         vendor cards visibly pass underneath it instead of showing through. */}
      <div className="sticky top-0 z-10 bg-gray-50 pb-1 -mx-4 px-4 sm:-mx-6 sm:px-6 md:-mx-8 md:px-8">
        <DefaultPercentagesCard defaults={payRateDefaults} onChange={handleSetPayRateDefaultPercentage} />
      </div>

      {vendors.length === 0 ? (
        <p className="text-xs text-gray-400">No vendors defined yet — add one under Settings → General first.</p>
      ) : (
        // "No Vendor" (every active interviewer with no vendor set at all)
        // deliberately has no card here — it still gets its own read-only
        // Rate Card + Invoice generation on its own pseudo-dashboard at
        // Admin → Vendor Dashboards → No Vendor, same as every real vendor.
        vendors.map((v, i) => {
          const rates = payRates.filter(r => r.vendorId === v.id);
          const panelists = users.filter(u =>
            u.vendorId === v.id && u.role === "interviewer" && u.status === "active"
          );
          return (
            <VendorCard key={v.id} v={v} rates={rates} panelists={panelists} allPrograms={allPrograms}
              handleAddPayRate={handleAddPayRate} handleDeletePayRateKey={handleDeletePayRateKey}
              handleBackdateRow={handleBackdateRow}
              handleUpdateVendorBillingDetails={handleUpdateVendorBillingDetails}
              handleUpdatePanelistBillingDetails={handleUpdatePanelistBillingDetails}
              delay={i * 0.03}
            />
          );
        })
      )}
    </div>
  );
}
