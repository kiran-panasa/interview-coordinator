import { useState } from "react";
import { motion } from "framer-motion";
import { IndianRupee, Plus, Trash2, Pencil, Building2, User } from "lucide-react";
import { DURATIONS } from "../../constants/durations";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { PAYABLE_OUTCOMES } from "../../types";

const inputCls = "text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-700";

function RateRow({ rate, onEdit, onDelete }) {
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

function AddRateForm({ onCancel, onSave }) {
  const [duration, setDuration] = useState(60);
  const [outcome, setOutcome] = useState("completed");
  const [amount, setAmount] = useState("");
  const submit = () => {
    if (!amount.trim() || isNaN(Number(amount))) return;
    onSave({ duration: Number(duration), outcome, amount: Math.max(0, Number(amount)) });
  };
  return (
    <div className="flex items-end gap-2 flex-wrap border border-dashed border-brand-300 rounded-xl p-3 bg-brand-50/30">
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
      <button onClick={submit} disabled={!amount.trim()}
        className="px-3 py-1.5 bg-brand-600 text-white text-xs font-bold rounded-lg hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
        Save
      </button>
      <button onClick={onCancel} className="px-3 py-1.5 text-xs font-semibold text-gray-500 hover:bg-gray-100 rounded-lg transition-colors">
        Cancel
      </button>
    </div>
  );
}

function RateCard({ icon: Icon, title, subtitle, rates, addingKey, adding, setAdding, onAdd, onEdit, onDelete, delay = 0 }) {
  const sorted = [...rates].sort((a, b) => a.duration - b.duration || a.outcome.localeCompare(b.outcome));
  return (
    <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, delay }}
      className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
      <div className="flex items-center justify-between mb-1">
        <p className="text-sm font-bold text-gray-800 flex items-center gap-2">
          <Icon className="w-4 h-4 text-gray-400" /> {title}
        </p>
        {adding !== addingKey && (
          <button onClick={() => setAdding(addingKey)}
            className="flex items-center gap-1 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-full px-3 py-1 hover:bg-brand-50 transition-colors">
            <Plus className="w-3 h-3" /> Add Rate
          </button>
        )}
      </div>
      {subtitle && <p className="text-[11px] text-gray-400 mb-3">{subtitle}</p>}
      <div className="space-y-1.5 mt-3">
        {sorted.map(rate => (
          <RateRow key={rate.id} rate={rate} onEdit={onEdit} onDelete={onDelete} />
        ))}
        {sorted.length === 0 && adding !== addingKey && (
          <p className="text-xs text-gray-400">No rates set yet.</p>
        )}
        {adding === addingKey && (
          <AddRateForm onCancel={() => setAdding(null)} onSave={data => { onAdd(data); setAdding(null); }} />
        )}
      </div>
    </motion.div>
  );
}

// The admin-configured pricing table invoice generation (both a vendor's
// own "Invoice" tab and an individual interviewer's own invoice page)
// multiplies interview counts against — see src/utils/invoiceCalc.js.
// Scoped by WHO is being paid, not by program: each "Invoiced" vendor gets
// its own negotiated rate card (a real company contract can price the same
// kind of interview differently from another vendor's), while every
// "Individual"-billingType vendor/grouping (and "No Vendor") shares ONE
// rate card, since there's no separate company contract behind any of them.
export default function PayRatesTab({ payRates, vendors, handleAddPayRate, handleUpdatePayRateAmount, handleDeletePayRate }) {
  const [adding, setAdding] = useState(null); // "individual" | vendorId | null

  const individualRates = payRates.filter(r => r.scope === "individual");
  const invoicedVendors = vendors.filter(v => v.billingType === "invoiced");
  const ratesForVendor = (vendorId) => payRates.filter(r => r.scope === "vendor" && r.vendorId === vendorId);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
          <IndianRupee className="w-4 h-4 text-gray-400" /> Pay Rates
        </h2>
        <p className="text-xs text-gray-400 mt-1 max-w-2xl">
          What each interview outcome pays, by Duration — multiplied against actual interview counts to generate
          invoices. Each "Invoiced" vendor gets its own rate card (set under Settings → General → Vendors); every
          "Individual"-billing vendor and interviewer shares the one rate card below. Add a rate for every
          (Duration, Outcome) combination that should be paid — anything with no rate is treated as unpaid, and
          you decide which outcomes (Completed, No-Show, Cancelled, etc.) are even worth pricing.
        </p>
      </div>

      <RateCard
        icon={User} title="Individual Rates"
        subtitle="Shared by every individually-paid interviewer, regardless of which vendor/grouping label they sit under."
        rates={individualRates}
        addingKey="individual" adding={adding} setAdding={setAdding}
        onAdd={data => handleAddPayRate({ scope: "individual", ...data })}
        onEdit={handleUpdatePayRateAmount} onDelete={handleDeletePayRate}
      />

      {invoicedVendors.length === 0 ? (
        <p className="text-xs text-gray-400">
          No vendors are marked "Invoiced" yet — mark one under Settings → General → Vendors to give it its own rate card.
        </p>
      ) : (
        invoicedVendors.map((v, i) => (
          <RateCard key={v.id}
            icon={Building2} title={v.name}
            rates={ratesForVendor(v.id)}
            addingKey={v.id} adding={adding} setAdding={setAdding}
            onAdd={data => handleAddPayRate({ scope: "vendor", vendorId: v.id, vendorName: v.name, ...data })}
            onEdit={handleUpdatePayRateAmount} onDelete={handleDeletePayRate}
            delay={(i + 1) * 0.03}
          />
        ))
      )}
    </div>
  );
}
