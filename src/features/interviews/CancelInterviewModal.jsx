import Modal from "../../components/Modal";
import Button from "../../components/Button";
import { formatDate, formatTimeLabel } from "../../utils/dates";

const inputCls = "w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-colors";

const CAUSE_OPTIONS = [
  {
    value: "admin_issue",
    label: "Admin / Panelist issue",
    hint: "We'll first try to assign a different available interviewer at this exact same time — the candidate's booking stays as-is if that works. Falls back to a normal cancellation (candidate picks a new slot) only if nobody else is free.",
  },
  {
    value: "candidate_issue",
    label: "Candidate issue",
    hint: "Cancels immediately, same as today — no reassignment attempt, since the candidate isn't free at this time either. Counts toward the candidate's own cancellation limit, same as if they'd cancelled it themselves.",
  },
];

export default function CancelInterviewModal({
  cancelTarget, onClose,
  cause, setCause, reason, setReason,
  handleConfirmCancel, cancelling,
}) {
  return (
    <Modal
      open={!!cancelTarget}
      onClose={onClose}
      title={`Cancel Interview — ${cancelTarget?.candidateName || ""}`}>
      {cancelTarget && (
        <div className="space-y-4">
          <p className="text-xs text-gray-500">
            {cancelTarget.round || cancelTarget.templateName || "Interview"} · {formatDate(cancelTarget.scheduledDate)} · {formatTimeLabel(cancelTarget.scheduledTime)}
          </p>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-2">What's the cause? <span className="text-red-500">*</span></label>
            <div className="space-y-2">
              {CAUSE_OPTIONS.map(opt => (
                <label key={opt.value}
                  className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 cursor-pointer transition-colors ${
                    cause === opt.value ? "border-brand-400 bg-brand-50/60" : "border-gray-200 hover:bg-gray-50"
                  }`}>
                  <input type="radio" name="cancelCause" value={opt.value} checked={cause === opt.value}
                    onChange={() => setCause(opt.value)} className="mt-0.5 accent-brand-600" />
                  <span>
                    <span className="block text-sm font-semibold text-gray-800">{opt.label}</span>
                    <span className="block text-[11px] text-gray-500 mt-0.5 leading-snug">{opt.hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Reason <span className="text-red-500">*</span> <span className="font-normal text-gray-400">(shown to the candidate, unless it gets reassigned)</span></label>
            <textarea
              rows={3}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="e.g. Panelist had a last-minute emergency"
              className={`${inputCls} resize-none`}
            />
          </div>

          <div className="flex gap-3 pt-1">
            <Button
              variant="primary"
              onClick={handleConfirmCancel}
              disabled={cancelling || !cause || !reason.trim()}
              className="flex-1">
              {cancelling ? "Cancelling…" : "Confirm Cancellation"}
            </Button>
            <Button variant="secondary" onClick={onClose} className="px-5">
              Back
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
