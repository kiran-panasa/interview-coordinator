import { useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Trash2, Pencil } from "lucide-react";
import { DURATIONS } from "../../constants/durations";

const OUTCOMES = [
  { value: "completed", label: "Completed" },
  { value: "no_show",   label: "No-Show" },
];

const inputCls = "text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-700";

// The admin-configured pricing table invoice generation (both a vendor's
// own "Invoice" tab and an individual interviewer's own invoice page)
// multiplies interview counts against — see src/utils/invoiceCalc.js. One
// rate per (Program, Duration, Outcome) combination, extensible by design:
// a program added later under Programs just needs its own rates added
// here, no code change required.
export default function PayRatesTab({ payRates, programs, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ programId: "", duration: 60, outcome: "completed", amount: "" });
  const [editingId, setEditingId] = useState(null);
  const [editAmount, setEditAmount] = useState("");

  const byProgram = new Map();
  payRates.forEach(r => {
    if (!byProgram.has(r.programId)) byProgram.set(r.programId, []);
    byProgram.get(r.programId).push(r);
  });
  // Programs with at least one rate first (in program order), then any
  // program with none yet — so a brand-new program is still visible to add
  // rates for, rather than silently absent until its first rate exists.
  const programIds = [...new Set([...programs.map(p => p.id)])];

  const openAdd = (programId) => {
    setDraft({ programId: programId || "", duration: 60, outcome: "completed", amount: "" });
    setAdding(true);
  };

  const submitAdd = async () => {
    const program = programs.find(p => p.id === draft.programId);
    if (!program || !draft.amount.trim() || isNaN(Number(draft.amount))) return;
    await handleAddPayRate({
      programId: program.id, programName: program.name,
      duration: Number(draft.duration), outcome: draft.outcome,
      amount: Math.max(0, Number(draft.amount)),
    });
    setAdding(false);
  };

  const startEdit = (rate) => { setEditingId(rate.id); setEditAmount(String(rate.amount)); };
  const commitEdit = async (rate) => {
    const next = Number(editAmount);
    setEditingId(null);
    if (isNaN(next) || next === rate.amount) return;
    await handleUpdatePayRateAmount(rate.id, Math.max(0, next));
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-2xl">
          What each completed/no-show interview pays, by Program and Duration — multiplied against actual interview
          counts to generate invoices (a vendor's own "Invoice" tab, or an individual interviewer's own invoice
          page). Add a rate for every (Program, Duration, Outcome) combination that should be paid; anything with
          no rate here is treated as unpaid.
        </p>
      </div>

      {programIds.length === 0 ? (
        <p className="text-xs text-gray-400">No programs defined yet — add one under Settings → General first.</p>
      ) : (
        programIds.map((programId, i) => {
          const program = programs.find(p => p.id === programId);
          const rates = (byProgram.get(programId) || []).sort((a, b) => a.duration - b.duration || a.outcome.localeCompare(b.outcome));
          return (
            <motion.div key={programId} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay: i * 0.03 }}
              className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
              <div className="flex items-center justify-between mb-3">
                <p className="text-sm font-bold text-gray-800">{program?.name || programId}</p>
                <button onClick={() => openAdd(programId)}
                  className="flex items-center gap-1 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-full px-3 py-1 hover:bg-brand-50 transition-colors">
                  <Plus className="w-3 h-3" /> Add Rate
                </button>
              </div>
              {rates.length === 0 ? (
                <p className="text-xs text-gray-400">No rates set for this program yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {rates.map(rate => (
                    <div key={rate.id} className="flex items-center gap-3 border border-gray-100 rounded-xl px-3 py-2">
                      <span className="text-xs font-semibold text-gray-700 w-20">{rate.duration} min</span>
                      <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset w-24 text-center ${
                        rate.outcome === "completed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : "bg-orange-50 text-orange-700 ring-orange-200"
                      }`}>
                        {rate.outcome === "completed" ? "Completed" : "No-Show"}
                      </span>
                      <span className="flex-1" />
                      {editingId === rate.id ? (
                        <input autoFocus type="number" min={0} value={editAmount}
                          onChange={e => setEditAmount(e.target.value)}
                          onKeyDown={e => { if (e.key === "Enter") commitEdit(rate); if (e.key === "Escape") setEditingId(null); }}
                          onBlur={() => commitEdit(rate)}
                          className="text-sm font-bold text-gray-800 border-b border-brand-400 focus:outline-none w-24 text-right" />
                      ) : (
                        <span className="text-sm font-bold text-gray-800">₹{rate.amount.toLocaleString("en-IN")}</span>
                      )}
                      <button onClick={() => startEdit(rate)} className="p-1 text-gray-300 hover:text-brand-600 transition-colors">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button onClick={() => handleDeletePayRate(rate)} className="p-1 text-gray-300 hover:text-red-500 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </motion.div>
          );
        })
      )}

      {adding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-gray-900/40" onClick={() => setAdding(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl shadow-popover p-5 w-full max-w-sm space-y-3">
            <p className="text-sm font-bold text-gray-900">Add Rate</p>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 mb-1">Program</label>
              <select value={draft.programId} onChange={e => setDraft(d => ({ ...d, programId: e.target.value }))} className={`${inputCls} w-full`}>
                <option value="">Select a program…</option>
                {programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-gray-500 mb-1">Duration</label>
                <select value={draft.duration} onChange={e => setDraft(d => ({ ...d, duration: Number(e.target.value) }))} className={`${inputCls} w-full`}>
                  {DURATIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
                </select>
              </div>
              <div className="flex-1">
                <label className="block text-[11px] font-semibold text-gray-500 mb-1">Outcome</label>
                <select value={draft.outcome} onChange={e => setDraft(d => ({ ...d, outcome: e.target.value }))} className={`${inputCls} w-full`}>
                  {OUTCOMES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-gray-500 mb-1">Amount (₹)</label>
              <input type="number" min={0} value={draft.amount} onChange={e => setDraft(d => ({ ...d, amount: e.target.value }))}
                placeholder="e.g. 500" className={`${inputCls} w-full`} />
            </div>
            <div className="flex gap-2 pt-1">
              <button onClick={submitAdd} disabled={!draft.programId || !draft.amount.trim()}
                className="flex-1 py-2 bg-brand-600 text-white text-xs font-bold rounded-lg hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                Save
              </button>
              <button onClick={() => setAdding(false)} className="px-4 py-2 text-xs font-semibold text-gray-500 hover:bg-gray-50 rounded-lg transition-colors">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
