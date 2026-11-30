import { useState, useEffect } from "react";
import { CalendarDays, AlertTriangle } from "lucide-react";
import Modal from "../../components/Modal";
import Button from "../../components/Button";
import DatePicker from "../../components/DatePicker";
import TimePicker from "../../components/TimePicker";
import SearchableSelect from "../../components/SearchableSelect";
import { formatDate, formatTimeLabel } from "../../utils/dates";
import { getInterviewsForCandidateTemplate } from "../../api/interviews";
import { computeBlocked, countAttemptsNoShowsCancellations } from "../../utils/candidateBlocking";

const OTHER_VALUE = "__other__";

const inputCls = "w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-colors";
const labelCls = "block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1";

export default function ScheduleInterviewModal({
  open, onClose,
  editTarget, form, setField, handleSave, saving,
  candidates, interviewers, templates,
  programs = [],
  availDates, availTimes,
  rounds = [], DURATIONS,
  blockedDates = [],
  reassignMode = false,
}) {
  const roundNames = rounds.map(r => r.name);
  // A template's own `program` field is inconsistent across records — some
  // store the Program's actual name directly ("NIAT"), others store its
  // Firestore doc id (see the Program id/name comment on this field in
  // types.ts) — so resolve through `programs` first and only fall back to
  // treating it as an already-readable name. Grouped into <optgroup>s, in
  // the same order as `programs` itself (matching the Program tab order
  // used elsewhere), with same-named templates across different programs
  // no longer ambiguous — each only ever appears under its own program.
  const programNameById = new Map(programs.map(p => [p.id, p.name]));
  const resolveProgramLabel = (t) => {
    if (!t.program) return null;
    return programNameById.get(t.program) || t.program;
  };
  // Draft/Archived are deliberately still shown everywhere else in the app
  // (see the STATUS_OPTIONS comment in TemplateLifecycleTab.jsx — only
  // student-facing visibility is affected by status), but scheduling a
  // NEW interview should only ever offer templates actually ready to use.
  // The one currently assigned to this interview is kept even if it's
  // since gone inactive, so editing an existing interview never silently
  // hides its own template out from under it.
  const schedulableTemplates = templates.filter(t => (t.status || "active") === "active" || t.id === form.templateId);
  const templateGroups = new Map(); // label -> templates[]
  const unassigned = [];
  schedulableTemplates.forEach(t => {
    const label = resolveProgramLabel(t);
    if (!label) { unassigned.push(t); return; }
    if (!templateGroups.has(label)) templateGroups.set(label, []);
    templateGroups.get(label).push(t);
  });
  const orderedLabels = [
    ...programs.map(p => p.name).filter(name => templateGroups.has(name)),
    ...[...templateGroups.keys()].filter(label => !programs.some(p => p.name === label)),
  ];
  const [customRound, setCustomRound] = useState(() => !!form.round && !roundNames.includes(form.round));
  const todayStr = new Date().toISOString().slice(0, 10);

  // Re-derive whenever the modal is (re)opened, e.g. for a different edit target
  useEffect(() => {
    if (open) setCustomRound(!!form.round && !roundNames.includes(form.round));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editTarget]);

  // Evaluation Template has no required-field validation (InterviewsPage.jsx's
  // handleSave) — deliberately, since a genuinely template-less "generic
  // feedback" interview is a real, intentional choice. But it also means an
  // admin can silently leave it blank on a quick/ad-hoc booking for a
  // candidate who already has an assigned template, and that completed
  // interview then never counts toward ANY template's attempt/no-show/
  // cancel limit — both /api/sso/me and resolveSelfBookTarget key purely on
  // an exact templateId match, so a blank one is invisible to both. If this
  // candidate has exactly one assigned template, fill it in automatically
  // the moment they're picked for a NEW interview — the unambiguous, almost
  // certainly-correct case. Never overwrites a value already set (by this
  // effect or by hand), and never runs while editing an existing interview.
  useEffect(() => {
    if (editTarget || !open || !form.candidateId || form.templateId) return;
    const candidate = candidates.find(c => c.id === form.candidateId);
    const assigned = candidate?.templateIds || [];
    if (assigned.length === 1) setField("templateId", assigned[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editTarget, open, form.candidateId]);

  // Covers the remaining case the auto-fill above can't resolve on its own
  // (no assigned template at all to default to, or more than one so it's
  // genuinely ambiguous which round this is) — still lets the admin
  // deliberately proceed template-less, just makes sure that's a choice and
  // not an accident.
  const candidateForTemplateCheck = form.candidateId ? candidates.find(c => c.id === form.candidateId) : null;
  const assignedTemplateCount = candidateForTemplateCheck?.templateIds?.length || 0;
  const showNoTemplateWarning = !editTarget && !form.templateId && assignedTemplateCount > 0;

  // Admins can always schedule past a candidate's attempt/no-show/cancel
  // limit (by design — that's the whole point of being able to override
  // the self-book flow), but it was happening silently with no indication
  // the candidate was already blocked. This just surfaces it so it's a
  // deliberate choice, not an invisible side effect — it never prevents
  // saving. Skipped when editing an already-scheduled interview (editTarget)
  // — this interview IS the one being evaluated, so re-warning about it
  // against its own template is noise, not useful.
  const [blockWarning, setBlockWarning] = useState("");
  // Same gap this just closed on the candidate's own self-book side
  // (resolveSelfBookTarget, api/sso-handler.js) — a candidate must never
  // end up with two ACTIVE (unresolved) interviews for the same template
  // at once. Admin scheduling still isn't blocked outright (same reasoning
  // as blockWarning above — overriding is the whole point of this page),
  // just surfaced so it's a deliberate choice. Shows the existing
  // interview's own date/time so it's obvious at a glance whether it's a
  // same-day duplicate or just an earlier one that hasn't resolved yet.
  const [duplicateWarning, setDuplicateWarning] = useState("");
  useEffect(() => {
    let cancelled = false;
    setBlockWarning("");
    setDuplicateWarning("");
    if (editTarget || !form.candidateId || !form.templateId) return;
    const candidate = candidates.find(c => c.id === form.candidateId);
    const template = templates.find(t => t.id === form.templateId);
    if (!candidate || !template) return;
    getInterviewsForCandidateTemplate(form.candidateId, form.templateId).then(list => {
      if (cancelled) return;
      const counts = countAttemptsNoShowsCancellations(list);
      const { blocked, blockReason } = computeBlocked(template, form.templateId, candidate, counts);
      if (blocked) setBlockWarning(blockReason);
      const active = list.find(iv => ["scheduled", "pending_acceptance"].includes(iv.status));
      if (active) {
        const sameDate = active.scheduledDate === form.scheduledDate;
        setDuplicateWarning(
          `Already has this round scheduled on ${formatDate(active.scheduledDate)} at ${formatTimeLabel(active.scheduledTime)}`
          + (sameDate ? " — the same date you're booking now." : ".")
        );
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [editTarget, form.candidateId, form.templateId, form.scheduledDate, candidates, templates]);

  return (
    <Modal open={open} onClose={onClose}
      title={editTarget ? "Edit Interview" : reassignMode ? "Reassign Interviewer" : "Schedule Interview"} wide>
      <div className="space-y-4">
        <div>
          <label className={labelCls}>Candidate *</label>
          <SearchableSelect
            options={candidates.map(c => ({ id: c.id, label: `${c.name}${c.uid ? ` · ${c.uid}` : ""}` }))}
            value={form.candidateId}
            onChange={id => setField("candidateId", id)}
            placeholder="— Select candidate —"
            searchPlaceholder="Search by name or UID…"
          />
        </div>

        <div>
          <label className={labelCls}>Interviewer *</label>
          <SearchableSelect
            options={interviewers.map(u => ({ id: u.id, label: u.displayName || u.email }))}
            value={form.interviewerId}
            onChange={id => setField("interviewerId", id)}
            placeholder="— Select interviewer —"
            searchPlaceholder="Search by name…"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className={labelCls}>Date *</label>
            <DatePicker min={todayStr} value={form.scheduledDate} onChange={e => setField("scheduledDate", e.target.value)}
              blockedDates={blockedDates} disableBlocked className={inputCls} />
            {form.interviewerId && availDates.length === 0 &&
              <p className="flex items-center gap-1 text-xs text-amber-600 mt-1">
                <AlertTriangle className="w-3 h-3 flex-shrink-0" /> No availability submitted — pick any date, it'll still be scheduled and reserved for this interview
              </p>
            }
          </div>
          <div>
            <label className={labelCls}>Start Time *</label>
            <TimePicker value={form.scheduledTime} onChange={e => setField("scheduledTime", e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Duration *</label>
            <select value={form.duration} onChange={e => setField("duration", e.target.value ? Number(e.target.value) : "")} className={inputCls}>
              <option value="">— Select duration —</option>
              {DURATIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
            </select>
          </div>
        </div>

        {/* Pure convenience — click to fill in the field, never a restriction.
           Date/Start Time above always accept any value; this just surfaces
           what the interviewer already told you they're free for. */}
        {form.interviewerId && form.scheduledDate && availTimes.length > 0 && (
          <div className="-mt-2">
            <p className="text-[11px] text-gray-400 mb-1">Interviewer submitted availability at:</p>
            <div className="flex flex-wrap gap-1.5">
              {availTimes.map(t => (
                <button key={t} type="button" onClick={() => setField("scheduledTime", t)}
                  className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                    form.scheduledTime === t
                      ? "bg-brand-600 text-white border-brand-600"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                  }`}>
                  {formatTimeLabel(t)}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className={labelCls}>Round *</label>
            <a href="/admin/settings?section=General" target="_blank" rel="noreferrer"
              className="text-[11px] font-semibold text-brand-600 hover:underline">
              Manage rounds
            </a>
          </div>
          <select
            value={customRound ? OTHER_VALUE : form.round}
            onChange={e => {
              const v = e.target.value;
              if (v === OTHER_VALUE) {
                setCustomRound(true);
                setField("round", "");
              } else {
                setCustomRound(false);
                setField("round", v);
              }
            }}
            className={inputCls}>
            <option value="">— Select round —</option>
            {roundNames.map(r => <option key={r} value={r}>{r}</option>)}
            <option value={OTHER_VALUE}>Other…</option>
          </select>
          {customRound && (
            <input
              type="text"
              value={form.round}
              onChange={e => setField("round", e.target.value)}
              placeholder="Enter custom round name — e.g. Managerial Round, Technical Discussion… (saved for next time)"
              autoFocus
              className={`${inputCls} mt-2`}
            />
          )}
        </div>

        <div>
          <label className={labelCls}>Notes (admin only)</label>
          <textarea rows={2} placeholder="Any notes for this interview…" value={form.notes}
            onChange={e => setField("notes", e.target.value)}
            className={`${inputCls} resize-none`} />
        </div>

        <div className="border-t border-gray-100 pt-4">
          <label className={labelCls}>Evaluation Template</label>
          <select value={form.templateId} onChange={e => setField("templateId", e.target.value)} className={inputCls}>
            <option value="">— No template (generic feedback) —</option>
            {orderedLabels.map(label => (
              <optgroup key={label} label={label}>
                {templateGroups.get(label).map(t => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </optgroup>
            ))}
            {unassigned.length > 0 && (
              <optgroup label="No Program">
                {unassigned.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
              </optgroup>
            )}
          </select>
          {duplicateWarning && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              This candidate already has an active interview for this template. {duplicateWarning}
            </p>
          )}
          {blockWarning && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              This candidate is already blocked for this template — {blockWarning.toLowerCase()}. Scheduling anyway will create another attempt.
            </p>
          )}
          {showNoTemplateWarning && (
            <p className="flex items-start gap-1.5 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-2">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              This candidate has {assignedTemplateCount} assigned template{assignedTemplateCount === 1 ? "" : "s"} — leaving this blank means this interview won't count toward any of their attempt/no-show/cancellation limits.
            </p>
          )}
        </div>

        <div className="flex gap-3 pt-2">
          <Button variant="primary" size="lg" icon={CalendarDays} onClick={handleSave} disabled={saving} className="flex-1">
            {saving ? "Saving…" : editTarget ? "Update Interview" : "Schedule Interview"}
          </Button>
          <Button variant="secondary" size="lg" onClick={onClose} className="px-5">
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}
