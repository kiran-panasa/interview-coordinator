import { useRef, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Tag, Layers, ListChecks, Plus, Pencil, Trash2, X, FolderKanban, BellRing, Building2, Users, CalendarClock, Coffee, AlarmClockOff, Receipt } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  subscribeToNudgeReminderSettings, updateNudgeReminderSettings,
  subscribeToSelfBookCutoffSettings, updateSelfBookCutoffSettings,
  subscribeToInterviewerBreakSettings, updateInterviewerBreakSettings,
  subscribeToFeedbackDeadlineSettings, updateFeedbackDeadlineSettings,
  setCompanyProfile,
  updateProgram,
} from "../../api/firestore";
import { useTemplates, useCompanyProfile, QK } from "../../hooks/queries";
import { useAuth } from "../../AuthContext";
import Button from "../../components/Button";

function SectionTitle({ icon: Icon, label, count }) {
  return (
    <h2 className="text-sm font-bold text-gray-900 mb-3 flex items-center gap-2">
      <Icon className="w-4 h-4 text-gray-400" />
      {label}
      {count != null && count > 0 && (
        <span className="ml-1 px-2 py-0.5 text-xs font-bold bg-gray-100 text-gray-600 rounded-full">{count}</span>
      )}
    </h2>
  );
}

export default function GeneralTab({
  skills, rounds, programs,
  addingSkill, setAddingSkill, newSkillName, setNewSkillName,
  editingSkill, setEditingSkill,
  handleAddSkill, handleRenameSkill, handleDeleteSkill,
  addingRound, setAddingRound, newRoundName, setNewRoundName,
  editingRound, setEditingRound,
  handleAddRound, handleRenameRound, handleDeleteRound,
  vendors, users,
  addingVendor, setAddingVendor, newVendorName, setNewVendorName,
  newVendorBillingType, setNewVendorBillingType,
  editingVendor, setEditingVendor,
  handleAddVendor, handleRenameVendor, handleDeleteVendor, openManageVendorMembers, handleToggleVendorBillingType,
  addingProgram, setAddingProgram, newProgramName, setNewProgramName,
  editingProgram, setEditingProgram,
  handleAddProgram, handleRenameProgram, handleDeleteProgram, deletingProgram,
}) {
  const newProgramRef = useRef(null);
  useEffect(() => { if (addingProgram) newProgramRef.current?.focus(); }, [addingProgram]);

  const { data: templates = [] } = useTemplates();
  const handleSetProgramDefault = (programId, changes) => {
    updateProgram(programId, changes).catch(() => {});
  };

  const { currentUser } = useAuth();
  const [reminderSettings, setReminderSettings] = useState(null);
  const [reminderForm,     setReminderForm]     = useState(null);
  const [reminderSaving,   setReminderSaving]   = useState(false);
  const [reminderSaved,    setReminderSaved]    = useState(false);

  useEffect(() => subscribeToNudgeReminderSettings(s => {
    setReminderSettings(s);
    setReminderForm(f => f || s);
  }), []);

  const reminderDirty = reminderForm && reminderSettings && (
    reminderForm.reminder1DelayDays !== reminderSettings.reminder1DelayDays ||
    reminderForm.reminder2DelayDays !== reminderSettings.reminder2DelayDays ||
    reminderForm.sendTime           !== reminderSettings.sendTime
  );

  const handleSaveReminderSettings = async () => {
    setReminderSaving(true);
    try {
      await updateNudgeReminderSettings(reminderForm, currentUser.uid);
      setReminderSaved(true);
      setTimeout(() => setReminderSaved(false), 2000);
    } finally {
      setReminderSaving(false);
    }
  };

  const [cutoffSettings, setCutoffSettings] = useState(null);
  const [cutoffForm,     setCutoffForm]     = useState(null);
  const [cutoffSaving,   setCutoffSaving]   = useState(false);
  const [cutoffSaved,    setCutoffSaved]    = useState(false);

  useEffect(() => subscribeToSelfBookCutoffSettings(s => {
    setCutoffSettings(s);
    setCutoffForm(f => f || s);
  }), []);

  const cutoffDirty = cutoffForm && cutoffSettings && cutoffForm.cutoffTime !== cutoffSettings.cutoffTime;

  const handleSaveCutoffSettings = async () => {
    setCutoffSaving(true);
    try {
      await updateSelfBookCutoffSettings(cutoffForm, currentUser.uid);
      setCutoffSaved(true);
      setTimeout(() => setCutoffSaved(false), 2000);
    } finally {
      setCutoffSaving(false);
    }
  };

  const [breakSettings, setBreakSettingsState] = useState(null);
  const [breakForm,     setBreakForm]          = useState(null);
  const [breakSaving,   setBreakSaving]        = useState(false);
  const [breakSaved,    setBreakSaved]         = useState(false);

  useEffect(() => subscribeToInterviewerBreakSettings(s => {
    setBreakSettingsState(s);
    setBreakForm(f => f || s);
  }), []);

  const breakDirty = breakForm && breakSettings && (
    breakForm.afterCount !== breakSettings.afterCount || breakForm.breakMinutes !== breakSettings.breakMinutes
  );

  const handleSaveBreakSettings = async () => {
    setBreakSaving(true);
    try {
      await updateInterviewerBreakSettings(breakForm, currentUser.uid);
      setBreakSaved(true);
      setTimeout(() => setBreakSaved(false), 2000);
    } finally {
      setBreakSaving(false);
    }
  };

  const [fbDeadlineSettings, setFbDeadlineSettingsState] = useState(null);
  const [fbDeadlineForm,     setFbDeadlineForm]          = useState(null);
  const [fbDeadlineSaving,   setFbDeadlineSaving]        = useState(false);
  const [fbDeadlineSaved,    setFbDeadlineSaved]         = useState(false);

  useEffect(() => subscribeToFeedbackDeadlineSettings(s => {
    setFbDeadlineSettingsState(s);
    setFbDeadlineForm(f => f || s);
  }), []);

  const fbDeadlineDirty = fbDeadlineForm && fbDeadlineSettings && (
    fbDeadlineForm.graceDays !== fbDeadlineSettings.graceDays
    || fbDeadlineForm.graceTime !== fbDeadlineSettings.graceTime
  );

  const handleSaveFbDeadlineSettings = async () => {
    setFbDeadlineSaving(true);
    try {
      await updateFeedbackDeadlineSettings(fbDeadlineForm, currentUser.uid);
      setFbDeadlineSaved(true);
      setTimeout(() => setFbDeadlineSaved(false), 2000);
    } finally {
      setFbDeadlineSaving(false);
    }
  };

  const queryClient = useQueryClient();
  const { data: companyProfile } = useCompanyProfile();
  const [profileForm,   setProfileForm]   = useState(null);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaved,  setProfileSaved]  = useState(false);

  useEffect(() => { setProfileForm(f => f || companyProfile || null); }, [companyProfile]);

  const handleSaveCompanyProfile = async () => {
    setProfileSaving(true);
    try {
      await setCompanyProfile(profileForm, currentUser.uid);
      queryClient.invalidateQueries({ queryKey: QK.companyProfile });
      setProfileSaved(true);
      setTimeout(() => setProfileSaved(false), 2000);
    } finally {
      setProfileSaving(false);
    }
  };

  return (
    <div>
      {/* Company Billing Profile — NxtWave's own fixed "Billed By" details,
         printed on every invoice (src/utils/invoiceDocument.js). Set once
         here, never editable per-vendor/per-invoice — see the Vendors
         section below and Settings → Pay Rates for the OTHER side ("Billed
         To"), which IS per-vendor/per-panelist editable. */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <SectionTitle icon={Receipt} label="Company Billing Profile" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            Your own company's details, printed as "Billed By" on every invoice — set once here, not per invoice.
            Each vendor's/panelist's own "Billed To" details are set separately, under Settings → Pay Rates.
          </p>
          {!profileForm ? (
            <p className="text-xs text-gray-400">Loading…</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-600 mb-1">Company Name</label>
                <input value={profileForm.name}
                  onChange={e => setProfileForm(f => ({ ...f, name: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-600 mb-1">Address</label>
                <textarea rows={2} value={profileForm.address}
                  onChange={e => setProfileForm(f => ({ ...f, address: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">GSTIN</label>
                <input value={profileForm.gstin}
                  onChange={e => setProfileForm(f => ({ ...f, gstin: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">PAN</label>
                <input value={profileForm.pan}
                  onChange={e => setProfileForm(f => ({ ...f, pan: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 mt-4">
            <Button variant="primary" size="sm" onClick={handleSaveCompanyProfile} disabled={!profileForm || profileSaving}>
              {profileSaving ? "Saving…" : "Save"}
            </Button>
            {profileSaved && <span className="text-xs font-semibold text-emerald-600">Saved.</span>}
          </div>
        </div>
      </motion.div>

      {/* Nudge Reminders */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <SectionTitle icon={BellRing} label="Candidate Nudge Reminders" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            Controls the automatic Day 1 / Day 2 follow-up reminders sent to candidates who haven't booked a slot yet.
            After the final reminder, candidates who still haven't booked are flagged "No Response After 2 Reminders" and admins are notified.
          </p>
          {!reminderForm ? (
            <p className="text-xs text-gray-400">Loading…</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Reminder 1 — days after nudge</label>
                <input type="number" min={1} max={30} value={reminderForm.reminder1DelayDays}
                  onChange={e => setReminderForm(f => ({ ...f, reminder1DelayDays: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Reminder 2 — days after nudge</label>
                <input type="number" min={1} max={30} value={reminderForm.reminder2DelayDays}
                  onChange={e => setReminderForm(f => ({ ...f, reminder2DelayDays: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Send time (IST)</label>
                <input type="time" value={reminderForm.sendTime}
                  onChange={e => setReminderForm(f => ({ ...f, sendTime: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 mt-4">
            <Button variant="primary" size="sm" onClick={handleSaveReminderSettings} disabled={!reminderDirty || reminderSaving}>
              {reminderSaving ? "Saving…" : "Save"}
            </Button>
            {reminderSaved && <span className="text-xs font-semibold text-emerald-600">Saved.</span>}
          </div>
        </div>
      </motion.div>

      {/* Self-Book Window */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <SectionTitle icon={CalendarClock} label="Self-Book Window" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            Candidates can never book an interview for today — earliest is always tomorrow. This cutoff time decides
            how long that stays true: booked before the cutoff, tomorrow is open; booked at/after it, tomorrow closes
            too and the earliest becomes the day after — giving your team the rest of the day to prepare (e.g.
            granting co-host access) before anyone's working hours end. Applies to both new self-book and
            Request Reschedule.
          </p>
          {!cutoffForm ? (
            <p className="text-xs text-gray-400">Loading…</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Cutoff time (IST)</label>
                <input type="time" value={cutoffForm.cutoffTime}
                  onChange={e => setCutoffForm(f => ({ ...f, cutoffTime: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 mt-4">
            <Button variant="primary" size="sm" onClick={handleSaveCutoffSettings} disabled={!cutoffDirty || cutoffSaving}>
              {cutoffSaving ? "Saving…" : "Save"}
            </Button>
            {cutoffSaved && <span className="text-xs font-semibold text-emerald-600">Saved.</span>}
          </div>
        </div>
      </motion.div>

      {/* Interviewer Break */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <SectionTitle icon={Coffee} label="Interviewer Break" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            Back-to-back interviews are fine up to this many in a row — once an interviewer hits that count with no
            gap between them, the following slot is automatically held open for this long before a candidate can
            book into it again. Repeats through the day (e.g. 2 on, break, 2 on, break, ...), not just once.
          </p>
          {!breakForm ? (
            <p className="text-xs text-gray-400">Loading…</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Back-to-back interviews before a break</label>
                <input type="number" min={1} max={10} value={breakForm.afterCount}
                  onChange={e => setBreakForm(f => ({ ...f, afterCount: Math.max(1, Math.round(Number(e.target.value)) || 1) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Break duration</label>
                <select value={breakForm.breakMinutes}
                  onChange={e => setBreakForm(f => ({ ...f, breakMinutes: Number(e.target.value) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 bg-white cursor-pointer">
                  <option value={30}>30 minutes</option>
                  <option value={60}>1 hour</option>
                </select>
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 mt-4">
            <Button variant="primary" size="sm" onClick={handleSaveBreakSettings} disabled={!breakDirty || breakSaving}>
              {breakSaving ? "Saving…" : "Save"}
            </Button>
            {breakSaved && <span className="text-xs font-semibold text-emerald-600">Saved.</span>}
          </div>
        </div>
      </motion.div>

      {/* Feedback Deadline */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <SectionTitle icon={AlarmClockOff} label="Feedback Deadline" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            How long a panelist has to submit feedback after their interview, relative to the interview's OWN date —
            0 days means "the same day." An interview still sitting in "Scheduled" past this deadline is flagged as
            overdue (Interviews page, Interviewer Statistics, Vendor Dashboard). What a LATE submission actually
            pays is set in Settings → Pay Rates, same as any other outcome (its own rate per vendor/panelist, or a
            default % of Completed) — look for "Completed (Late Feedback)" there, under "+ Add Outcome".
          </p>
          {!fbDeadlineForm ? (
            <p className="text-xs text-gray-400">Loading…</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Days after the interview</label>
                <input type="number" min={0} max={30} value={fbDeadlineForm.graceDays}
                  onChange={e => setFbDeadlineForm(f => ({ ...f, graceDays: Math.max(0, Math.round(Number(e.target.value)) || 0) }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Due by (IST)</label>
                <input type="time" value={fbDeadlineForm.graceTime}
                  onChange={e => setFbDeadlineForm(f => ({ ...f, graceTime: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
            </div>
          )}
          <div className="flex items-center gap-3 mt-4">
            <Button variant="primary" size="sm" onClick={handleSaveFbDeadlineSettings} disabled={!fbDeadlineDirty || fbDeadlineSaving}>
              {fbDeadlineSaving ? "Saving…" : "Save"}
            </Button>
            {fbDeadlineSaved && <span className="text-xs font-semibold text-emerald-600">Saved.</span>}
          </div>
        </div>
      </motion.div>

      {/* Skills */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <SectionTitle icon={Tag} label="Skills" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">These skills are shared across templates and interviewer profiles for matching.</p>
          <div className="flex flex-wrap gap-2 mb-4">
            {skills.map(s => (
              <div key={s.id} className="group flex items-center gap-1 bg-brand-50 border border-brand-200 rounded-full pl-3 pr-1 py-0.5">
                {editingSkill?.id === s.id ? (
                  <input
                    autoFocus
                    value={editingSkill.name}
                    onChange={e => setEditingSkill(x => ({ ...x, name: e.target.value }))}
                    onKeyDown={e => { if (e.key === "Enter") handleRenameSkill(); if (e.key === "Escape") setEditingSkill(null); }}
                    onBlur={handleRenameSkill}
                    className="text-xs font-semibold text-brand-700 bg-transparent border-b border-brand-400 focus:outline-none w-24"
                  />
                ) : (
                  <span className="text-xs font-semibold text-brand-700">{s.name}</span>
                )}
                <div className="flex items-center gap-0.5 ml-1">
                  <button onClick={() => setEditingSkill({ id: s.id, name: s.name })}
                    className="p-0.5 text-brand-300 hover:text-brand-600 transition-colors opacity-0 group-hover:opacity-100">
                    <Pencil className="w-2.5 h-2.5" />
                  </button>
                  <button onClick={() => handleDeleteSkill(s)}
                    className="p-0.5 text-brand-300 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100">
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              </div>
            ))}
            {addingSkill ? (
              <input
                autoFocus
                value={newSkillName}
                onChange={e => setNewSkillName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleAddSkill(); if (e.key === "Escape") { setAddingSkill(false); setNewSkillName(""); } }}
                onBlur={() => { if (!newSkillName.trim()) { setAddingSkill(false); setNewSkillName(""); } }}
                placeholder="Skill name…"
                className="text-xs border border-brand-400 rounded-full px-3 py-1 focus:outline-none focus:ring-2 focus:ring-brand-400 w-36"
              />
            ) : (
              <button onClick={() => setAddingSkill(true)}
                className="flex items-center gap-1 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-full px-3 py-1 hover:bg-brand-50 transition-colors">
                <Plus className="w-3 h-3" />
                Add Skill
              </button>
            )}
          </div>
          {skills.length === 0 && !addingSkill && (
            <p className="text-xs text-gray-400">No skills defined yet. Click "Add Skill" to create the first one.</p>
          )}
        </div>
      </motion.div>

      {/* Rounds */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.03 }}
        className="mb-8"
      >
        <SectionTitle icon={ListChecks} label="Rounds" />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            These round names show up in Schedule Interview, Nudge → Candidates, and each Program's default round
            below. Picking "Other…" there and typing a new name also saves it here automatically.
          </p>
          <div className="flex flex-wrap gap-2 mb-4">
            {rounds.map(r => (
              <div key={r.id} className="group flex items-center gap-1 bg-brand-50 border border-brand-200 rounded-full pl-3 pr-1 py-0.5">
                {editingRound?.id === r.id ? (
                  <input
                    autoFocus
                    value={editingRound.name}
                    onChange={e => setEditingRound(x => ({ ...x, name: e.target.value }))}
                    onKeyDown={e => { if (e.key === "Enter") handleRenameRound(); if (e.key === "Escape") setEditingRound(null); }}
                    onBlur={handleRenameRound}
                    className="text-xs font-semibold text-brand-700 bg-transparent border-b border-brand-400 focus:outline-none w-32"
                  />
                ) : (
                  <span className="text-xs font-semibold text-brand-700">{r.name}</span>
                )}
                <div className="flex items-center gap-0.5 ml-1">
                  <button onClick={() => setEditingRound({ id: r.id, name: r.name })}
                    className="p-0.5 text-brand-300 hover:text-brand-600 transition-colors opacity-0 group-hover:opacity-100">
                    <Pencil className="w-2.5 h-2.5" />
                  </button>
                  <button onClick={() => handleDeleteRound(r)}
                    className="p-0.5 text-brand-300 hover:text-red-500 transition-colors opacity-0 group-hover:opacity-100">
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              </div>
            ))}
            {addingRound ? (
              <input
                autoFocus
                value={newRoundName}
                onChange={e => setNewRoundName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleAddRound(); if (e.key === "Escape") { setAddingRound(false); setNewRoundName(""); } }}
                onBlur={() => { if (!newRoundName.trim()) { setAddingRound(false); setNewRoundName(""); } }}
                placeholder="Round name…"
                className="text-xs border border-brand-400 rounded-full px-3 py-1 focus:outline-none focus:ring-2 focus:ring-brand-400 w-40"
              />
            ) : (
              <button onClick={() => setAddingRound(true)}
                className="flex items-center gap-1 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-full px-3 py-1 hover:bg-brand-50 transition-colors">
                <Plus className="w-3 h-3" />
                Add Round
              </button>
            )}
          </div>
          {rounds.length === 0 && !addingRound && (
            <p className="text-xs text-gray-400">No rounds defined yet. Click "Add Round" to create the first one.</p>
          )}
        </div>
      </motion.div>

      {/* Vendors */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.04 }}
        className="mb-8"
      >
        <SectionTitle icon={Building2} label="Vendors" count={vendors.length} />
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5">
          <p className="text-xs text-gray-400 mb-4">
            Groups interviewers by the outsourcing vendor they belong to — a label for filtering and reporting on
            Interviews and Interviewer Stats. It doesn't grant any login or access of its own.
          </p>
          <div className="space-y-2 mb-4">
            {vendors.map(v => {
              const memberCount = users.filter(u => u.vendorId === v.id).length;
              return (
                <div key={v.id} className="flex items-center gap-3 border border-gray-100 rounded-xl px-3 py-2">
                  {editingVendor?.id === v.id ? (
                    <input
                      autoFocus
                      value={editingVendor.name}
                      onChange={e => setEditingVendor(x => ({ ...x, name: e.target.value }))}
                      onKeyDown={e => { if (e.key === "Enter") handleRenameVendor(); if (e.key === "Escape") setEditingVendor(null); }}
                      onBlur={handleRenameVendor}
                      className="text-sm font-semibold text-gray-800 border-b border-brand-400 focus:outline-none flex-1"
                    />
                  ) : (
                    <span className="text-sm font-semibold text-gray-800 flex-1">{v.name}</span>
                  )}
                  <button onClick={() => openManageVendorMembers(v)}
                    className="flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-brand-600 px-2 py-1 rounded-lg hover:bg-brand-50 transition-colors">
                    <Users className="w-3.5 h-3.5" />
                    {memberCount} interviewer{memberCount !== 1 ? "s" : ""}
                  </button>
                  {/* "Invoiced" = a real company billed one lump sum a
                     month (gets the Invoice tab on its own Vendor
                     Dashboard); "Individual" (default) = just a grouping
                     label — each of its interviewers invoices themselves
                     instead. See the Vendor type's own comment. */}
                  <button onClick={() => handleToggleVendorBillingType(v)}
                    title={v.billingType === "invoiced"
                      ? "This vendor gets one monthly invoice — click to switch to Individual (each interviewer invoices themselves)."
                      : "Each of this vendor's interviewers invoices themselves — click to switch to Invoiced (one monthly invoice for this vendor)."}
                    className={`flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full ring-1 ring-inset transition-colors ${
                      v.billingType === "invoiced"
                        ? "bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100"
                        : "bg-gray-50 text-gray-500 ring-gray-200 hover:bg-gray-100"
                    }`}>
                    {v.billingType === "invoiced" ? "Invoiced" : "Individual"}
                  </button>
                  <button onClick={() => setEditingVendor({ id: v.id, name: v.name })}
                    className="p-1 text-gray-300 hover:text-brand-600 transition-colors">
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button onClick={() => handleDeleteVendor(v)}
                    className="p-1 text-gray-300 hover:text-red-500 transition-colors">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
          {addingVendor ? (
            <div className="flex items-center gap-2">
              <input
                autoFocus
                value={newVendorName}
                onChange={e => setNewVendorName(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") handleAddVendor(); if (e.key === "Escape") { setAddingVendor(false); setNewVendorName(""); } }}
                placeholder="Vendor name…"
                className="text-xs border border-brand-400 rounded-lg px-3 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 w-48"
              />
              {/* Must be chosen up front, not defaulted — a real
                 invoiced company and a grouping-only label need different
                 Pay Rate cards from the moment the vendor exists. */}
              <select
                value={newVendorBillingType}
                onChange={e => setNewVendorBillingType(e.target.value)}
                className="text-xs font-semibold border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-400 bg-white text-gray-600"
              >
                <option value="individual">Individual</option>
                <option value="invoiced">Invoiced</option>
              </select>
              <button onClick={handleAddVendor}
                className="text-xs font-semibold text-white bg-brand-600 rounded-lg px-3 py-1.5 hover:bg-brand-700 transition-colors">
                Add
              </button>
              <button onClick={() => { setAddingVendor(false); setNewVendorName(""); setNewVendorBillingType("individual"); }}
                className="text-xs font-semibold text-gray-400 hover:text-gray-600 px-1">
                Cancel
              </button>
            </div>
          ) : (
            <button onClick={() => setAddingVendor(true)}
              className="flex items-center gap-1 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-full px-3 py-1 hover:bg-brand-50 transition-colors">
              <Plus className="w-3 h-3" />
              Add Vendor
            </button>
          )}
          {vendors.length === 0 && !addingVendor && (
            <p className="text-xs text-gray-400 mt-2">No vendors defined yet. Click "Add Vendor" to create the first one.</p>
          )}
        </div>
      </motion.div>

      {/* Programs */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}
        className="mb-6"
      >
        <SectionTitle icon={Layers} label="Programs" />
        <p className="text-xs text-gray-400 mb-4">
          Programs group templates and candidates. They are used as filter tabs across the app. Set a default
          Template and Round per program to auto-fill Nudge's campaign fields when that program is selected —
          still changeable per campaign.
        </p>

        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden">
          {programs.length === 0 && !addingProgram ? (
            <div className="flex flex-col items-center justify-center py-14 gap-3">
              <FolderKanban className="w-10 h-10 text-gray-200" strokeWidth={1.5} />
              <p className="text-sm text-gray-400">No programs yet.</p>
              <button onClick={() => setAddingProgram(true)}
                className="text-sm font-semibold text-brand-600 hover:underline">
                Create the first program →
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-gray-50">
              {programs.map(p => {
                const programTemplates = templates.filter(t => !t.program || t.program === p.id);
                return (
                <li key={p.id} className="px-5 py-3.5 hover:bg-gray-50/70 transition-colors group">
                  <div className="flex items-center gap-3">
                    <span className="w-2 h-2 rounded-full bg-brand-400 flex-shrink-0" />
                    {editingProgram?.id === p.id ? (
                      <input
                        autoFocus
                        value={editingProgram.name}
                        onChange={e => setEditingProgram(s => ({ ...s, name: e.target.value }))}
                        onKeyDown={e => { if (e.key === "Enter") handleRenameProgram(); if (e.key === "Escape") setEditingProgram(null); }}
                        onBlur={handleRenameProgram}
                        className="flex-1 text-sm border-b border-brand-400 focus:outline-none bg-transparent text-gray-900 font-medium"
                      />
                    ) : (
                      <span className="flex-1 text-sm font-medium text-gray-900">{p.name}</span>
                    )}
                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={() => setEditingProgram({ id: p.id, name: p.name })}
                        className="p-1.5 text-gray-400 hover:text-brand-600 rounded-lg hover:bg-brand-50 transition-colors"
                        title="Rename">
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteProgram(p)}
                        disabled={deletingProgram}
                        className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 transition-colors disabled:opacity-40"
                        title="Delete program">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Nudge defaults — auto-fill Template/Round in Nudge when this
                      Program is selected as the filter, still overridable there. */}
                  <div className="flex items-center gap-3 mt-2 pl-5">
                    <div className="flex-1 max-w-[220px]">
                      <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-0.5">Default Template</label>
                      <select
                        value={p.defaultTemplateId || ""}
                        onChange={e => handleSetProgramDefault(p.id, { defaultTemplateId: e.target.value })}
                        className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500">
                        <option value="">— None —</option>
                        {programTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    </div>
                    <div className="flex-1 max-w-[220px]">
                      <label className="block text-[10px] font-semibold text-gray-400 uppercase tracking-wide mb-0.5">Default Round</label>
                      <select
                        value={p.defaultRound || ""}
                        onChange={e => handleSetProgramDefault(p.id, { defaultRound: e.target.value })}
                        className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 bg-white text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500">
                        <option value="">— None —</option>
                        {rounds.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}
                      </select>
                    </div>
                  </div>
                </li>
                );
              })}
            </ul>
          )}

          {/* Add program row */}
          <div className="px-5 py-3 border-t border-gray-100">
            {addingProgram ? (
              <div className="flex items-center gap-3">
                <span className="w-2 h-2 rounded-full bg-brand-300 flex-shrink-0" />
                <input
                  ref={newProgramRef}
                  value={newProgramName}
                  onChange={e => setNewProgramName(e.target.value)}
                  onKeyDown={e => { if (e.key === "Enter") handleAddProgram(); if (e.key === "Escape") { setAddingProgram(false); setNewProgramName(""); } }}
                  onBlur={() => { if (!newProgramName.trim()) { setAddingProgram(false); setNewProgramName(""); } }}
                  placeholder="Program name…"
                  className="flex-1 text-sm border-b border-brand-400 focus:outline-none bg-transparent text-gray-900"
                />
                <button onClick={handleAddProgram}
                  className="text-xs font-semibold text-brand-600 hover:text-brand-700 px-2 py-1">
                  Add
                </button>
                <button onClick={() => { setAddingProgram(false); setNewProgramName(""); }}
                  className="text-xs text-gray-400 hover:text-gray-600 px-1">
                  Cancel
                </button>
              </div>
            ) : (
              <button onClick={() => setAddingProgram(true)}
                className="flex items-center gap-2 text-sm font-semibold text-brand-600 hover:text-brand-700 transition-colors">
                <Plus className="w-4 h-4" />
                Add Program
              </button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
