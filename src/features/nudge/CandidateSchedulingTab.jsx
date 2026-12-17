import { useState, useEffect, useMemo, useRef } from "react";
import { motion } from "framer-motion";
import {
  CalendarRange, Users, Send, Download, Check, X, Copy, CheckCheck, Search, History,
} from "lucide-react";
import { formatDate, formatDateTime, formatTimeLabel } from "../../utils/dates";
import { DURATIONS } from "../../constants/durations";
import {
  createScheduleInvite, updateScheduleInvite, deleteScheduleInvite,
  markSlotFree, freeSlotsHeldByInvite, freeSlotsForInterview, createInterview, getTemplate, createNotification,
  logInviteHistory, getPreInterviewResources, updateCandidate,
  ensureRoundExists, getScheduleInvitesByEmail, getInviteHistory, getScheduleInvite,
} from "../../api/firestore";
import { scheduleInterviewMeet, getInterview, markInterviewCancelled, updateInterview, getInterviewsForCandidateTemplate } from "../../api/interviews";
import { callAppsScript } from "../../lib/appsScript";
import { ordinalLabel } from "../../utils/strings";
import KebabMenu from "../../components/KebabMenu";
import Pagination from "../../components/Pagination";
import Button from "../../components/Button";
import DatePicker from "../../components/DatePicker";
import { useVendors } from "../../hooks/queries";
import Modal from "../../components/Modal";
import { usePagination } from "../../hooks/usePagination";

const NUDGE_ROUND_OTHER = "__other__";

const fadeUp = {
  hidden:  { opacity: 0, y: 12 },
  visible: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: i * 0.05, duration: 0.3, ease: "easeOut" } }),
};

const APPS_SCRIPT_URL    = import.meta.env.VITE_APPS_SCRIPT_URL;
const APPS_SCRIPT_SECRET = import.meta.env.VITE_APPS_SCRIPT_SECRET;

function today() { return new Date().toISOString().slice(0, 10); }
function inDays(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const STATUS_BADGE = {
  sent:                 "bg-blue-50 text-blue-700 border-blue-200",
  otp_verified:         "bg-amber-50 text-amber-700 border-amber-200",
  pending_confirmation: "bg-violet-50 text-violet-700 border-violet-200",
  confirmed:            "bg-emerald-50 text-emerald-700 border-emerald-200",
  cancelled:            "bg-gray-100 text-gray-400 border-gray-200",
  slot_selected:        "bg-amber-50 text-amber-700 border-amber-200",
};
const STATUS_LABEL = {
  sent: "Invite Sent", otp_verified: "Verified", slot_selected: "Slot Selected",
  pending_confirmation: "Pending Confirmation", confirmed: "Confirmed", cancelled: "Cancelled",
};

export default function CandidateSchedulingTab({
  currentUser,
  templates, programs, candidates, users, rounds = [], activeInterviewers = [],
  invites,
  setToast,
  blockedDates = [],
  // "Pending Nudge" mode — only shows candidates freshly moved from Inbound
  // (nudgeStatus === "pending_nudge") that haven't been sent a first nudge
  // yet, so a bulk-import doesn't get lost inside the full candidate list.
  // Same component, same send-invite logic either way — just a narrower
  // starting candidate set. Candidates drop out of this view automatically
  // once handleSendInvites flips their nudgeStatus to "nudged".
  pendingOnly = false,
}) {
  const { data: vendors = [] } = useVendors();
  const vendorNameById = useMemo(() => new Map(vendors.map(v => [v.id, v.name])), [vendors]);

  const [dateStart,      setDateStart]      = useState(today());
  const [dateEnd,        setDateEnd]        = useState(inDays(7));
  const [expiryHours,    setExpiryHours]    = useState(24);
  const [filterProgram,  setFilterProgram]  = useState("");
  const [filterTemplate, setFilterTemplate] = useState("");
  const [round,          setRound]          = useState("");
  const [roundCustomMode, setRoundCustomMode] = useState(false);
  const [duration,        setDuration]        = useState(60);
  const [durationCustomMode, setDurationCustomMode] = useState(false);
  // Optional — restricts which of a panelist's slots are offered to the
  // candidate to this time-of-day window (e.g. business hours only), even
  // if the panelist submitted availability outside it. Empty = no restriction.
  const [timeWindowStart, setTimeWindowStart] = useState("");
  const [timeWindowEnd,   setTimeWindowEnd]   = useState("");
  // Optional — when set, only these interviewers' slots are offered to the
  // candidate, regardless of any other eligibility. Empty = every active
  // interviewer is eligible (see getAvailableSlots in api/availability.ts).
  const [panelistIds,     setPanelistIds]     = useState([]);
  const [selCandidates,  setSelCandidates]  = useState(new Set());
  const [sendingInvites, setSendingInvites] = useState(false);
  const [confirmingId,   setConfirmingId]   = useState(null);
  const [resendingId,    setResendingId]    = useState(null);
  const [deletingId,     setDeletingId]     = useState(null);
  const [copiedId,       setCopiedId]       = useState(null);
  // "Nudge History" — every invite ever sent to this candidate (across all
  // rounds/templates, not just the current one), each with its own
  // sent/resent/confirmed/cancelled timeline — see openNudgeHistory.
  const [historyFor,     setHistoryFor]     = useState(null); // { candidateName, candidateEmail } | null
  const [historyInvites, setHistoryInvites] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [candSearch,     setCandSearch]     = useState("");
  // Bulk Select by List — paste a batch of emails/UIDs (from a sheet, a
  // program roster, wherever) to check them all in one go instead of
  // clicking through dozens of individual rows, which gets impractical past
  // a handful of candidates when there are 1000+ in the table.
  const [bulkSelectOpen,   setBulkSelectOpen]   = useState(false);
  const [bulkSelectText,   setBulkSelectText]   = useState("");
  // Sent Invites log filters — Status/Template/Invite Sent On narrow by
  // exact match. Export Links CSV reads the same filtered list, so what's
  // on screen is what gets downloaded.
  const [inviteStatusFilter,   setInviteStatusFilter]   = useState("");
  const [inviteTemplateFilter, setInviteTemplateFilter] = useState("");
  const [inviteSentOn,         setInviteSentOn]         = useState("");
  const [bulkSelectResult, setBulkSelectResult] = useState(null); // { matched: Candidate[], unmatched: string[] }
  // Preview-before-send dialog — Send Invites opens this instead of sending
  // immediately, so nothing goes out until the admin has actually looked at
  // who/what they're about to send and confirmed it.
  const [previewOpen,    setPreviewOpen]    = useState(false);
  // Reject-booking dialog — holds the invite being rejected (null = closed).
  // The candidate needs a real explanation, not a silent status flip, so
  // this drafts the whole email around just the reason the admin types.
  const [rejectModal,    setRejectModal]    = useState(null);
  const [rejectReason,   setRejectReason]   = useState("");
  const [rejecting,      setRejecting]      = useState(false);
  // "Select Panelists" now opens as its own popup card instead of an inline
  // dropdown — the inline version rendered on top of (and got clipped by)
  // the candidate table right below it once the interviewer list got long.
  const [panelistPickerOpen, setPanelistPickerOpen] = useState(false);
  const [panelistSearch,     setPanelistSearch]     = useState("");

  // Grouped-by-vendor, search-filtered interviewer list for the "Select
  // Panelists" popup — same grouping SkillsSelect used to render inline.
  const panelistGroups = useMemo(() => {
    const q = panelistSearch.trim().toLowerCase();
    const matches = activeInterviewers.filter(u =>
      !q || u.displayName?.toLowerCase().includes(q) || u.email?.toLowerCase().includes(q)
    );
    const order = [];
    const buckets = new Map();
    for (const u of matches) {
      const key = u.vendorId ? (vendorNameById.get(u.vendorId) || "Vendor") : "Independent (No Vendor)";
      if (!buckets.has(key)) { buckets.set(key, []); order.push(key); }
      buckets.get(key).push(u);
    }
    order.sort((a, b) => (a === "Independent (No Vendor)" ? 1 : 0) - (b === "Independent (No Vendor)" ? 1 : 0) || a.localeCompare(b));
    return order.map(name => ({ name, members: buckets.get(name) }));
  }, [activeInterviewers, vendorNameById, panelistSearch]);

  // Soft default, not an enforced restriction — self-book (api/sso-handler.js's
  // findSkillMatchedInterviewerIds) already auto-scopes to interviewers whose
  // skills cover every skill the template requires; Nudge had no equivalent
  // at all, leaving it entirely to the admin to remember who's qualified.
  // This surfaces the same match as a one-click suggestion in the panelist
  // picker instead, so the admin can still hand-pick or override for
  // exceptions (e.g. a trusted interviewer working outside their tagged
  // skills) rather than being hard-blocked from choosing anyone else.
  const selectedTemplateSkills = templates.find(t => t.id === filterTemplate)?.skills || [];
  const skillMatchedInterviewers = useMemo(() => {
    if (!selectedTemplateSkills.length) return [];
    return activeInterviewers.filter(u => selectedTemplateSkills.every(s => (u.skills || []).includes(s)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeInterviewers, selectedTemplateSkills.join(",")]);
  const skillMatchedIds = useMemo(() => new Set(skillMatchedInterviewers.map(u => u.id)), [skillMatchedInterviewers]);

  const togglePanelist = (id) => setPanelistIds(prev =>
    prev.includes(id) ? prev.filter(v => v !== id) : [...prev, id]
  );
  const togglePanelistGroup = (members) => {
    const ids = members.map(u => u.id);
    const allSelected = ids.every(id => panelistIds.includes(id));
    setPanelistIds(prev => allSelected ? prev.filter(v => !ids.includes(v)) : [...new Set([...prev, ...ids])]);
  };

  // Guards handleConfirmBooking against a rapid double-click/double-tap
  // creating two Meet spaces + Calendar events + Interview docs for the same
  // booking. confirmingId (React state) isn't enough by itself — it doesn't
  // update the button's disabled attribute until the next render, and the
  // Apps Script "schedule" call is slow enough (Meet space + Calendar API
  // round-trip) for a second click to land well before that. A ref updates
  // synchronously, so it can't race the same way.
  const confirmingIdsRef = useRef(new Set());

  // Pending Nudge mode: if every candidate waiting for a first nudge belongs
  // to the same program, pre-select that program filter so the Template/Round
  // auto-fill (below) fires with zero clicks — the common case for a batch
  // just moved from Inbound. Only runs once (filterProgram still empty), so
  // it never overrides an admin's own choice.
  useEffect(() => {
    if (!pendingOnly || filterProgram) return;
    const pending = candidates.filter(c => c.nudgeStatus === "pending_nudge");
    const distinctPrograms = [...new Set(pending.map(c => c.program).filter(Boolean))];
    if (distinctPrograms.length === 1) setFilterProgram(distinctPrograms[0]);
  }, [pendingOnly, candidates]); // eslint-disable-line react-hooks/exhaustive-deps

  // Templates explicitly assigned to the selected program, plus any template
  // that hasn't been assigned to a program yet (so nothing vanishes silently).
  const templateOptions = useMemo(
    () => templates.filter(t => !filterProgram || !t.program || t.program === filterProgram),
    [templates, filterProgram]
  );

  // Program changed — auto-fill Template/Round from that program's configured
  // defaults (Settings → General → Programs), still overridable below. Falls
  // back to clearing the template if it no longer applies and no default exists.
  // Skipped when the Program change itself came FROM picking a Template (see
  // handleTemplateChange below) — otherwise a program whose own default
  // template differs would immediately stomp the template the admin just
  // explicitly chose.
  const templateJustPickedRef = useRef(false);
  useEffect(() => {
    if (templateJustPickedRef.current) { templateJustPickedRef.current = false; return; }
    const program = programs.find(p => p.id === filterProgram);
    if (program?.defaultTemplateId && templateOptions.some(t => t.id === program.defaultTemplateId)) {
      setFilterTemplate(program.defaultTemplateId);
      const defaultTmpl = templates.find(t => t.id === program.defaultTemplateId);
      if (defaultTmpl?.durationMinutes) {
        setDurationCustomMode(false);
        setDuration(defaultTmpl.durationMinutes);
      }
    } else if (filterTemplate && !templateOptions.some(t => t.id === filterTemplate)) {
      setFilterTemplate("");
    }
    if (program?.defaultRound) {
      setRound(program.defaultRound);
      setRoundCustomMode(false);
    }
  }, [filterProgram]); // eslint-disable-line react-hooks/exhaustive-deps

  // Picking a Template directly auto-selects its Program too, so the visible
  // "Filter by Program" field always reflects what was actually chosen
  // instead of silently staying on "All Programs".
  const handleTemplateChange = (tid) => {
    setFilterTemplate(tid);
    const tmpl = templates.find(t => t.id === tid);
    if (tmpl?.program && tmpl.program !== filterProgram) {
      templateJustPickedRef.current = true;
      setFilterProgram(tmpl.program);
    }
    // Duration follows the template's own default so the admin doesn't have
    // to remember/retype it per campaign — still editable below for a
    // one-off exception.
    if (tmpl?.durationMinutes) {
      setDurationCustomMode(false);
      setDuration(tmpl.durationMinutes);
    }
  };

  const filteredCandidates = candidates.filter(c => {
    if (pendingOnly && c.nudgeStatus !== "pending_nudge") return false;
    if (filterProgram  && c.program !== filterProgram) return false;
    if (filterTemplate && !(c.templateIds || []).includes(filterTemplate)) return false;
    if (candSearch) {
      const q = candSearch.trim().toLowerCase();
      const hay = [c.name, c.uid, c.email].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const toggleCand = (id) => setSelCandidates(prev => {
    const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next;
  });
  const toggleAllCands = () => {
    if (selCandidates.size === filteredCandidates.length) setSelCandidates(new Set());
    else setSelCandidates(new Set(filteredCandidates.map(c => c.id)));
  };

  // Matches against the FULL candidate list, not just whatever's currently
  // filtered/visible in the table — so pasting a roster works regardless of
  // what search/program filter happens to be set, and a match is added to
  // the existing selection (not a replace), so this can be run more than
  // once (e.g. two separate lists) without losing earlier picks.
  const handleBulkSelect = () => {
    const tokens = bulkSelectText.split(/[\n,]+/).map(t => t.trim()).filter(Boolean);
    if (!tokens.length) return;
    const byEmail = new Map(candidates.filter(c => c.email).map(c => [c.email.toLowerCase(), c]));
    const byUid   = new Map(candidates.filter(c => c.uid).map(c => [c.uid.toLowerCase(), c]));
    const matched = [];
    const matchedIds = new Set();
    const unmatched = [];
    for (const token of tokens) {
      const key = token.toLowerCase();
      const c = token.includes("@") ? byEmail.get(key) : (byUid.get(key) || byEmail.get(key));
      if (c && !matchedIds.has(c.id)) { matched.push(c); matchedIds.add(c.id); }
      else if (!c) unmatched.push(token);
    }
    if (matched.length) setSelCandidates(prev => new Set([...prev, ...matched.map(c => c.id)]));
    setBulkSelectResult({ matched, unmatched });
  };

  // Runs the same checks handleSendInvites always has, but only to decide
  // whether the preview dialog is even worth opening — nothing is sent from
  // here. Kept separate from the dialog's own Confirm button so the fields
  // are validated the moment "Send Invites" is clicked, not silently on Confirm.
  const openSendPreview = () => {
    if (selCandidates.size === 0) return;
    if (!filterTemplate) {
      setToast({ message: "Please select a template filter before sending invites.", type: "error" }); return;
    }
    if (!round) {
      setToast({ message: "Please select a round before sending invites.", type: "error" }); return;
    }
    if (!duration || duration <= 0) {
      setToast({ message: "Please enter a valid interview duration.", type: "error" }); return;
    }
    if ((timeWindowStart && !timeWindowEnd) || (!timeWindowStart && timeWindowEnd)) {
      setToast({ message: "Set both a start and end time for the slot time window, or leave both blank.", type: "error" }); return;
    }
    if (timeWindowStart && timeWindowEnd && timeWindowEnd <= timeWindowStart) {
      setToast({ message: "The time window's end must be after its start.", type: "error" }); return;
    }
    setPreviewOpen(true);
  };

  const handleSendInvites = async () => {
    if (selCandidates.size === 0) { setPreviewOpen(false); return; }
    const tmpl = templates.find(t => t.id === filterTemplate);
    setSendingInvites(true);
    try {
      await ensureRoundExists(round, rounds);
      const chosen = candidates.filter(c => selCandidates.has(c.id));
      const expiresAt = new Date(Date.now() + expiryHours * 3600 * 1000).toISOString();
      const link = `${window.location.origin}/student/schedule`;
      let sent = 0;
      const emailFailures = [];
      for (const c of chosen) {
        const inviteToken = crypto.randomUUID();
        const candidateProgramLabel = programs.find(p => p.id === c.program)?.name || "";
        const inviteId = await createScheduleInvite({
          candidateId:    c.id,
          candidateName:  c.name,
          candidateEmail: c.email,
          candidateUid:   c.uid || "",
          templateId:     filterTemplate,
          templateName:   tmpl?.name || "",
          round,
          duration,
          ...(timeWindowStart && timeWindowEnd ? { timeRangeStart: timeWindowStart, timeRangeEnd: timeWindowEnd } : {}),
          ...(panelistIds.length ? { interviewerIds: panelistIds } : {}),
          program:        c.program || "",
          programName:    candidateProgramLabel,
          dateRangeStart: dateStart,
          dateRangeEnd:   dateEnd,
          inviteToken,
          expiryHours,
          status:         "sent",
          sentAt:         new Date().toISOString(),
          expiresAt,
          sentBy:         currentUser.uid,
          nudgeCount:     1,
        });
        logInviteHistory(inviteId, "sent", "Initial nudge sent").catch(() => {});
        if (c.nudgeStatus === "pending_nudge") {
          updateCandidate(c.id, { nudgeStatus: "nudged" }).catch(() => {});
        }
        sent++;
        // One candidate's email failing shouldn't stop the rest of the batch —
        // but unlike a true fire-and-forget, we still surface who failed and why.
        if (!APPS_SCRIPT_URL) {
          emailFailures.push(`${c.name}: VITE_APPS_SCRIPT_URL is not configured`);
          continue;
        }
        if (!c.email) {
          emailFailures.push(`${c.name}: no email on file`);
          continue;
        }
        try {
          await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
            action:    "sendEmail",
            subject:   `Schedule Your Interview — ${round}`,
            recipients: [{ email: c.email, name: c.name }],
            body:
              `Hi ${c.name},\n\nYou've been invited to schedule your interview.\n\n` +
              `${candidateProgramLabel ? `Program: ${candidateProgramLabel}\n` : ""}Round: ${round}\nDate Range: ${formatDate(dateStart)} – ${formatDate(dateEnd)}\n` +
              `Duration: ${duration} minutes\n\n` +
              `Click below to pick your slot (link valid for ${expiryHours} hours):\n${link}?invite=${inviteToken}\n\n` +
              `NxtWave Interview Team`,
          });
        } catch (emailErr) {
          emailFailures.push(`${c.name}: ${emailErr.message}`);
        }
      }
      if (emailFailures.length > 0) {
        const extra = emailFailures.length > 1 ? ` (+${emailFailures.length - 1} more)` : "";
        setToast({
          message: `${sent} invite${sent !== 1 ? "s" : ""} created, but ${emailFailures.length} email(s) failed — ${emailFailures[0]}${extra}`,
          type: "error",
        });
      } else {
        setToast({ message: `${sent} invite${sent !== 1 ? "s" : ""} sent.` });
      }
      setSelCandidates(new Set());
      setPreviewOpen(false);
    } catch (e) { setToast({ message: "Failed: " + e.message, type: "error" }); }
    setSendingInvites(false);
  };

  const handleConfirmBooking = async (inv) => {
    if (confirmingIdsRef.current.has(inv.id)) return; // already in flight — see confirmingIdsRef comment above
    confirmingIdsRef.current.add(inv.id);
    setConfirmingId(inv.id);
    try {
      // Re-fetch fresh before trusting anything on `inv` — it's a snapshot
      // from this list's last render, and the whole point of the
      // idempotency check just below is to detect "an earlier attempt
      // already wrote interviewId here." Trusting the stale prop instead
      // of the real current doc defeats that check the moment this list
      // hasn't re-rendered yet (or the admin retries much later, in a
      // fresh render that still happened to pass a stale object) — exactly
      // what let a retry create a second, fully duplicate interview +
      // Calendar event for the same booking (confirmed on a real booking:
      // two interview rows, same candidate/interviewer/date/time, only one
      // with a Meet link).
      const freshInvite = await getScheduleInvite(inv.id);
      if (freshInvite) inv = { ...inv, ...freshInvite };

      const tmpl = inv.templateId ? await getTemplate(inv.templateId) : null;
      const ivr  = users.find(u => u.id === inv.bookedInterviewerId);
      const roundLabel = inv.round || tmpl?.name || "Interview";
      const durationMinutes = inv.duration || 60;

      // Idempotent: if an earlier attempt already got far enough to create
      // the interview record — even if the Meet-link step after it then
      // timed out — reuse that SAME record instead of creating a second
      // one. This used to call Apps Script directly before any interview
      // record existed, with no lock and no interviewId for it to save a
      // crashed/timed-out attempt onto — a timeout there (confirmed to
      // happen — "the email/calendar service didn't respond in time") left
      // nothing in Firestore for the admin to see, so clicking Confirm again
      // created a genuinely separate Calendar event and interview record.
      let id = inv.interviewId;
      if (!id) {
        if (!ivr?.email || !inv.candidateEmail) {
          throw new Error("Missing interviewer or candidate email — cannot schedule.");
        }
        id = await createInterview({
          candidateId:      inv.candidateId,
          candidateName:    inv.candidateName,
          candidateEmail:   inv.candidateEmail,
          interviewerId:    inv.bookedInterviewerId,
          interviewerName:  ivr?.displayName || ivr?.email || "",
          interviewerEmail: ivr?.email || "",
          scheduledDate:    inv.bookedDate,
          scheduledTime:    inv.bookedTime,
          duration:         durationMinutes,
          round:            roundLabel,
          templateId:       inv.templateId || "",
          templateName:     inv.templateName || "",
          createdBy:        currentUser.uid,
          // Candidate slots come from the panelist's own published availability
          // — skip the interviewer's separate manual accept/decline step for
          // this flow. The Meet link itself is created just below.
          status:           "scheduled",
        });
        // Linked immediately — a plain Firestore write, not the slow/
        // flaky step — so even if scheduleInterviewMeet below times out,
        // the interview already shows up in the Interviews page (Meet
        // pending, same as any other "Get link" case) and a retry of this
        // same function picks it up above instead of creating a second one.
        await updateScheduleInvite(inv.id, { status: "confirmed", interviewId: id });
        logInviteHistory(inv.id, "confirmed", "Booking confirmed by admin").catch(() => {});

        // This booking is a "Request Reschedule" from the Student Dashboard
        // (see handleRequestReschedule there) — no separate admin-approval
        // step gates it anymore; the candidate picks a new slot right away,
        // and confirming THAT booking (same step as any self-book) is what
        // now cancels the OLD interview and links the two together.
        // Best-effort throughout: never blocks confirming the new booking.
        if (inv.replacingInterviewId) {
          (async () => {
            try {
              const oldIv = await getInterview(inv.replacingInterviewId);
              if (oldIv && oldIv.status !== "cancelled") {
                if (oldIv.eventId) {
                  await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, { action: "cancel", eventId: oldIv.eventId }).catch(() => {});
                }
                if (oldIv.interviewerId && oldIv.scheduledDate && oldIv.scheduledTime) {
                  await freeSlotsForInterview(oldIv.interviewerId, oldIv.scheduledDate, oldIv.scheduledTime, oldIv.duration).catch(() => {});
                }
                await markInterviewCancelled(inv.replacingInterviewId, {
                  reason: `Rescheduled by candidate — picked a new slot on ${formatDate(inv.bookedDate)} at ${formatTimeLabel(inv.bookedTime)}.`
                    + (inv.rescheduleReason ? ` Reason: ${inv.rescheduleReason}` : ""),
                  cancelledBy: "admin",
                });
                if (APPS_SCRIPT_URL && oldIv.interviewerEmail) {
                  callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
                    action:  "sendEmail",
                    subject: `Interview Cancelled: ${oldIv.round || oldIv.templateName || "Interview"}`,
                    body:
                      `Hi {{name}},\n\nThe following interview has been cancelled — the candidate rescheduled to a new slot:\n\n` +
                      `Candidate: ${oldIv.candidateName || "—"}\nRound: ${oldIv.round || oldIv.templateName || "Interview"}\n` +
                      `Date: ${formatDate(oldIv.scheduledDate)}\nTime: ${formatTimeLabel(oldIv.scheduledTime)}\n\n` +
                      `They'll be interviewed at the new time instead — you may be assigned again depending on availability.\n\n— NxtWave Team`,
                    recipients: [{ email: oldIv.interviewerEmail, name: oldIv.interviewerName || "Panelist" }],
                  }).catch(() => {});
                }
              }
              await updateInterview(inv.replacingInterviewId, { rescheduledTo: id });
            } catch (e) {
              console.error("Failed to cancel/link the rescheduled-from interview:", e);
            }
          })();
        }
      }

      // Same transaction-locked, retry-safe path used everywhere else in
      // the app for this (interviewer Accept, admin Send Invite) — a
      // concurrent or retried call either reuses the existing meetLink/
      // eventId or detects the lock and backs off, instead of creating a
      // duplicate Calendar event.
      const result = await scheduleInterviewMeet(id);

      // Already fully scheduled (or another attempt is actively in
      // progress) from an EARLIER call — every notification below already
      // went out (or is about to) that time, so sending them again here
      // would just double up the interviewer/candidate emails.
      if (result.inProgress) {
        setToast({ message: "This booking is already being scheduled — check back in a moment." });
        confirmingIdsRef.current.delete(inv.id);
        setConfirmingId(null);
        return;
      }
      const alreadyDone = !!result.alreadyScheduled;

      // Interviewer isn't asked to Accept/Decline on this path (the slot was
      // already theirs to begin with) — but they still need to be told.
      if (!alreadyDone && ivr?.id) {
        createNotification({
          type:           "interview_approval",
          recipientId:    ivr.id,
          recipientEmail: ivr.email,
          interviewId:    id,
          candidateName:  inv.candidateName,
          message:        `You have a new interview with ${inv.candidateName} on ${formatDate(inv.bookedDate)} at ${formatTimeLabel(inv.bookedTime)}.`,
          status:         "unread",
        }).catch(() => {});
      }
      if (!alreadyDone && APPS_SCRIPT_URL && ivr?.email) {
        callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action:  "sendEmail",
          subject: "Action Required: Interview Assigned",
          body:
            `Hi ${ivr.displayName || ivr.email},\n\nYou have a new interview scheduled:\n\n` +
            `Candidate: ${inv.candidateName || "—"}\nRound: ${roundLabel}\n` +
            `Date: ${formatDate(inv.bookedDate)}\nTime: ${formatTimeLabel(inv.bookedTime)}\nDuration: ${durationMinutes} minutes\n` +
            (result?.meetLink ? `Meeting Link: ${result.meetLink}\n` : "") +
            `\nThank you.`,
          recipients: [{ email: ivr.email, name: ivr.displayName || ivr.email }],
        }).catch(() => {});
      }

      // Candidate confirmation — separate from the interviewer email above,
      // and the only place the admin-managed pre-interview resources (video
      // setup guide + instruction/reference docs) get attached. Interviewers
      // never see this section.
      if (!alreadyDone && APPS_SCRIPT_URL && inv.candidateEmail) {
        const resources = await getPreInterviewResources().catch(() => null);
        const instructionLines = [];
        if (resources?.videoGuideUrl) {
          instructionLines.push(`${resources.videoGuideLabel || "Video Setup Guide"}: ${resources.videoGuideUrl}`);
        }
        (resources?.documents || [])
          .filter(d => d.type === "instruction" && d.url)
          .forEach(d => instructionLines.push(`${d.label || "Interview Instructions"}: ${d.url}`));
        const referenceLines = (resources?.documents || [])
          .filter(d => d.type === "reference" && d.url)
          .map(d => `${d.label || "Reference Document"}: ${d.url}`);

        const instructionsBlock = instructionLines.length
          ? `\nPlease review the following before joining your interview:\n${instructionLines.map(l => `• ${l}`).join("\n")}\n`
          : "";
        const referenceBlock = referenceLines.length
          ? `\nAdditional Reference Documents:\n${referenceLines.map(l => `• ${l}`).join("\n")}\n`
          : "";

        callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action:  "sendEmail",
          subject: `Interview Confirmed — ${roundLabel}`,
          body:
            `Hi ${inv.candidateName},\n\nYour interview has been confirmed:\n\n` +
            `Round: ${roundLabel}\nDate: ${formatDate(inv.bookedDate)}\nTime: ${formatTimeLabel(inv.bookedTime)}\n` +
            `Your interview has been scheduled for ${durationMinutes} minutes.\n` +
            (result?.meetLink ? `Meeting Link: ${result.meetLink}\n` : "") +
            instructionsBlock + referenceBlock +
            `\nNxtWave Interview Team`,
          recipients: [{ email: inv.candidateEmail, name: inv.candidateName }],
        }).catch(() => {});
      }

      if (result?.hostManagementWarning) {
        console.error("Host management warning:", result.hostManagementWarning);
        setToast({ message: "Booking confirmed, but couldn't enable panelist recording access — see browser console for details.", type: "info" });
      } else {
        setToast({ message: `Booking confirmed for ${inv.candidateName}.` });
      }
    } catch (e) { setToast({ message: "Failed: " + e.message, type: "error" }); }
    confirmingIdsRef.current.delete(inv.id);
    setConfirmingId(null);
  };

  const openRejectModal = (inv) => { setRejectModal(inv); setRejectReason(""); };

  // The rest of the email is fixed — greeting, sign-off, the rebook link —
  // so the admin only ever types the one sentence that's actually specific
  // to this rejection. inviteToken still works after a reject (status just
  // goes to "cancelled", which SchedulePage treats as a fresh, still-valid
  // link), so pointing them back at it is accurate, not just a platitude.
  const buildRejectEmailBody = (inv, reason) => {
    const link = `${window.location.origin}/student/schedule?invite=${inv.inviteToken}`;
    return (
      `Hi ${inv.candidateName},\n\n` +
      `${reason.trim() || "Unfortunately we're unable to confirm the time you picked."}\n\n` +
      `You're welcome to pick a different time using your original scheduling link:\n${link}\n\n` +
      `NxtWave Interview Team`
    );
  };

  const handleRejectBooking = async () => {
    const inv = rejectModal;
    if (!inv || !rejectReason.trim()) return;
    setRejecting(true);
    try {
      // Frees every slot this booking held, not just the exact one clicked
      // — a longer interview can span more than one raw slot doc.
      await freeSlotsHeldByInvite(inv.bookedInterviewerId, inv.id);
      await markSlotFree(inv.bookedInterviewerId, inv.bookedSlotId);
      await updateScheduleInvite(inv.id, { status: "cancelled", bookedSlotId: null, bookedInterviewerId: null, bookedDate: null, bookedTime: null, rejectionReason: rejectReason.trim() });
      logInviteHistory(inv.id, "cancelled", `Booking rejected by admin: ${rejectReason.trim()}`).catch(() => {});
      if (APPS_SCRIPT_URL && inv.candidateEmail) {
        await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action:    "sendEmail",
          subject:   `Update on your ${inv.round || inv.templateName || "interview"} booking`,
          recipients: [{ email: inv.candidateEmail, name: inv.candidateName }],
          body:      buildRejectEmailBody(inv, rejectReason),
        });
      }
      setToast({ message: `Booking rejected — ${inv.candidateName} has been notified and their slot is freed.` });
      setRejectModal(null);
    } catch (e) { setToast({ message: "Failed: " + e.message, type: "error" }); }
    setRejecting(false);
  };

  const handleResendInvite = async (inv) => {
    setResendingId(inv.id);
    try {
      // Resending a still-pending booking (status can be pending_confirmation
      // here, not just sent/otp_verified) used to wipe the invite's booking
      // pointers without ever freeing the underlying slot(s) — leaving them
      // permanently stuck as booked with nothing attached to them anymore.
      if (inv.bookedInterviewerId) {
        await freeSlotsHeldByInvite(inv.bookedInterviewerId, inv.id).catch(() => {});
        if (inv.bookedSlotId) await markSlotFree(inv.bookedInterviewerId, inv.bookedSlotId).catch(() => {});
      }
      const newToken  = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + (inv.expiryHours || 24) * 3600 * 1000).toISOString();
      await updateScheduleInvite(inv.id, {
        inviteToken: newToken, status: "sent",
        sentAt: new Date().toISOString(), expiresAt,
        bookedSlotId: null, bookedInterviewerId: null, bookedDate: null, bookedTime: null,
      });
      logInviteHistory(inv.id, "sent", "Manually resent by admin").catch(() => {});
      const link = `${window.location.origin}/student/schedule`;
      const invProgramLabel = programs.find(p => p.id === inv.program)?.name || "";
      const invRound = inv.round || inv.templateName || "Interview";
      if (!APPS_SCRIPT_URL) throw new Error("VITE_APPS_SCRIPT_URL is not configured");
      await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
        action: "sendEmail",
        subject: `Schedule Your Interview — ${invRound}`,
        recipients: [{ email: inv.candidateEmail, name: inv.candidateName }],
        body:
          `Hi ${inv.candidateName},\n\nYou've been invited to schedule your interview.\n\n` +
          `${invProgramLabel ? `Program: ${invProgramLabel}\n` : ""}Round: ${invRound}\nDate Range: ${formatDate(inv.dateRangeStart)} – ${formatDate(inv.dateRangeEnd)}\n\n` +
          `Click below to pick your slot (link valid for ${inv.expiryHours || 24} hours):\n${link}?invite=${newToken}\n\n` +
          `NxtWave Interview Team`,
      });
      setToast({ message: `Invite resent to ${inv.candidateName}.` });
    } catch (e) { setToast({ message: "Failed: " + e.message, type: "error" }); }
    setResendingId(null);
  };

  const handleCopyLink = (inv) => {
    const link = `${window.location.origin}/student/schedule?invite=${inv.inviteToken}`;
    navigator.clipboard.writeText(link);
    setCopiedId(inv.id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Every invite this candidate has ever been sent, across every round —
  // resending reuses the same invite doc (see handleResendInvite above), so
  // a single candidate+round pair never grows its own list of docs just
  // from being nudged repeatedly; this instead pulls every scheduleInvites
  // doc for their email (one per round normally) and, for each, its own
  // sent/resent/confirmed/cancelled timeline from the history subcollection,
  // merged into one timeline so "how many times has this candidate been
  // nudged" has an actual answer.
  const openNudgeHistory = async (inv) => {
    setHistoryFor({ candidateName: inv.candidateName, candidateEmail: inv.candidateEmail });
    setHistoryLoading(true);
    try {
      const allInvites = await getScheduleInvitesByEmail(inv.candidateEmail);
      const withHistory = await Promise.all(allInvites.map(async i => ({
        ...i, history: await getInviteHistory(i.id).catch(() => []),
      })));
      setHistoryInvites(withHistory);
    } catch {
      setHistoryInvites([]);
    }
    setHistoryLoading(false);
  };

  const handleExportLinks = () => {
    const rows = [["Candidate Name", "Email", "Template", "Round", "Date Range", "Status", "Scheduling Link"]];
    filteredInvites.forEach(inv => {
      const link = inv.inviteToken
        ? `${window.location.origin}/student/schedule?invite=${inv.inviteToken}`
        : "—";
      rows.push([
        inv.candidateName, inv.candidateEmail, inv.templateName || "", inv.round || "",
        `${formatDate(inv.dateRangeStart)} – ${formatDate(inv.dateRangeEnd)}`,
        STATUS_LABEL[inv.status] || inv.status, link,
      ]);
    });
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href = url; a.download = "candidate_invite_links.csv"; a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteInvite = async (inv) => {
    const slotNote = inv.bookedSlotId ? " Their booked slot will be freed back up for other candidates." : "";
    if (!confirm(`Delete invite for ${inv.candidateName}? Their link stops working immediately.${slotNote} This cannot be undone.`)) return;
    setDeletingId(inv.id);
    try {
      await deleteScheduleInvite(inv.id);
      setToast({ message: `Invite for ${inv.candidateName} deleted — their link is now invalid.` });
    } catch (e) { setToast({ message: "Failed: " + e.message, type: "error" }); }
    setDeletingId(null);
  };

  const pendingBookings = invites.filter(i => i.status === "pending_confirmation");
  const programName = (id) => programs.find(p => p.id === id)?.name || id || "—";

  // Confirming a pending booking creates a brand-new interview — if the
  // candidate already completed this exact template before, that new one
  // is a real retake, and admin should know that at the moment they're
  // about to confirm it, not discover it afterward on the Interviews page.
  // Keyed on (candidateId, templateId) pairs present in pendingBookings
  // only (bounded, cheap), same pattern as attemptLabelByInterviewId in
  // InterviewsPage.jsx.
  const [nextAttemptByPair, setNextAttemptByPair] = useState(() => new Map());
  const pendingPairsKey = useMemo(() => {
    const keys = new Set();
    pendingBookings.forEach(inv => { if (inv.candidateId && inv.templateId) keys.add(`${inv.candidateId}|${inv.templateId}`); });
    return [...keys].sort().join(",");
  }, [pendingBookings]);
  useEffect(() => {
    if (!pendingPairsKey) { setNextAttemptByPair(new Map()); return; }
    const pairs = pendingPairsKey.split(",").map(k => { const [candidateId, templateId] = k.split("|"); return { candidateId, templateId }; });
    let cancelled = false;
    Promise.all(pairs.map(p => getInterviewsForCandidateTemplate(p.candidateId, p.templateId).catch(() => [])))
      .then(results => {
        if (cancelled) return;
        const map = new Map();
        pairs.forEach((p, i) => {
          const completedCount = (results[i] || []).filter(iv => iv.status === "completed").length;
          map.set(`${p.candidateId}|${p.templateId}`, completedCount + 1);
        });
        setNextAttemptByPair(map);
      })
      .catch(() => { if (!cancelled) setNextAttemptByPair(new Map()); });
    return () => { cancelled = true; };
  }, [pendingPairsKey]);

  const inviteTemplateOptions = useMemo(() => {
    const set = new Set();
    invites.forEach(inv => { if (inv.templateName) set.add(inv.templateName); });
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [invites]);

  const filteredInvites = useMemo(() => {
    return invites.filter(inv => {
      if (inviteStatusFilter && inv.status !== inviteStatusFilter) return false;
      if (inviteTemplateFilter && inv.templateName !== inviteTemplateFilter) return false;
      if (inviteSentOn) {
        const sentTime = inv.sentAt ? new Date(inv.sentAt).getTime() : null;
        if (sentTime == null) return false;
        if (sentTime < new Date(inviteSentOn + "T00:00:00").getTime()) return false;
        if (sentTime > new Date(inviteSentOn + "T23:59:59.999").getTime()) return false;
      }
      return true;
    });
  }, [invites, inviteStatusFilter, inviteTemplateFilter, inviteSentOn]);

  const inviteFiltersActive = !!(inviteStatusFilter || inviteTemplateFilter || inviteSentOn);
  const clearInviteFilters = () => {
    setInviteStatusFilter(""); setInviteTemplateFilter(""); setInviteSentOn("");
  };

  const candPagination = usePagination(filteredCandidates);
  const invPagination  = usePagination(filteredInvites);

  return (
    <div className="space-y-8">
      {/* Campaign config — sticky, docked right below NudgePage's own
         sticky title+tabs header via --nudge-header-h (set there). */}
      <motion.div
        initial="hidden" animate="visible" custom={1} variants={fadeUp}
        className="sticky z-10 bg-white rounded-[1.75rem] border border-gray-100 shadow-soft px-6 py-5"
        style={{ top: "var(--nudge-header-h, 3.5rem)" }}
      >
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-4 flex items-center gap-1.5">
          <CalendarRange className="w-3.5 h-3.5 text-gray-400" /> Scheduling Campaign
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Start Date</label>
            <DatePicker value={dateStart} onChange={e => setDateStart(e.target.value)} min={today()} blockedDates={blockedDates}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">End Date</label>
            <DatePicker value={dateEnd} onChange={e => setDateEnd(e.target.value)} min={dateStart || today()} blockedDates={blockedDates}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Invite Expiry (hours)</label>
            <input type="number" min={1} max={168} value={expiryHours} onChange={e => setExpiryHours(Number(e.target.value))}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Template (required)</label>
            <select value={filterTemplate} onChange={e => handleTemplateChange(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              <option value="">— Select template —</option>
              {templateOptions.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs font-semibold text-gray-600 mb-1">Filter by Program</label>
            <select value={filterProgram} onChange={e => setFilterProgram(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              <option value="">All Programs</option>
              {programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="flex-1 min-w-[220px]">
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-semibold text-gray-600">Round (required)</label>
              <a href="/admin/settings?section=General" target="_blank" rel="noreferrer"
                className="text-[11px] font-semibold text-brand-600 hover:underline">
                Manage rounds
              </a>
            </div>
            <select
              value={roundCustomMode ? NUDGE_ROUND_OTHER : round}
              onChange={e => {
                const v = e.target.value;
                if (v === NUDGE_ROUND_OTHER) { setRoundCustomMode(true); setRound(""); }
                else { setRoundCustomMode(false); setRound(v); }
              }}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              <option value="">— Select round —</option>
              {rounds.map(r => <option key={r.id} value={r.name}>{r.name}</option>)}
              <option value={NUDGE_ROUND_OTHER}>Other…</option>
            </select>
            {roundCustomMode && (
              <input type="text" value={round} onChange={e => setRound(e.target.value)}
                placeholder="Enter custom round name…" autoFocus
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mt-2 focus:outline-none focus:ring-2 focus:ring-brand-500" />
            )}
          </div>
          <div className="flex-1 min-w-[160px]">
            <label className="block text-xs font-semibold text-gray-600 mb-1">Interview Duration</label>
            <select
              value={durationCustomMode ? "custom" : duration}
              onChange={e => {
                const v = e.target.value;
                if (v === "custom") { setDurationCustomMode(true); }
                else { setDurationCustomMode(false); setDuration(Number(v)); }
              }}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              {DURATIONS.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}
              <option value="custom">Custom…</option>
            </select>
            {durationCustomMode && (
              <input type="number" min={1} value={duration} onChange={e => setDuration(Number(e.target.value))}
                placeholder="Minutes" autoFocus
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mt-2 focus:outline-none focus:ring-2 focus:ring-brand-500" />
            )}
          </div>
          <div>
            <Button
              variant="primary" size="md" icon={Send}
              onClick={openSendPreview}
              disabled={sendingInvites || selCandidates.size === 0}
            >
              {`Send Invites (${selCandidates.size})`}
            </Button>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-gray-100">
          <p className="text-xs font-semibold text-gray-500 mb-2">
            Restrict Slot Times <span className="text-gray-400 font-normal">— optional; only offer a panelist's slots that fall within this window, even if they submitted slots outside it</span>
          </p>
          <div className="flex items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Start Time</label>
              <input type="time" value={timeWindowStart} onChange={e => setTimeWindowStart(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
            </div>
            <span className="text-gray-400 pb-2.5">—</span>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">End Time</label>
              <input type="time" value={timeWindowEnd} onChange={e => setTimeWindowEnd(e.target.value)}
                className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
            </div>
            {(timeWindowStart || timeWindowEnd) && (
              <button type="button" onClick={() => { setTimeWindowStart(""); setTimeWindowEnd(""); }}
                className="text-xs text-gray-400 hover:text-gray-600 pb-2.5 transition-colors">
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-gray-100">
          <div className="flex items-center justify-between mb-2">
            <p className="text-xs font-semibold text-gray-500">Select Panelists</p>
            <button type="button" onClick={() => setPanelistPickerOpen(true)}
              className="text-xs font-semibold text-brand-600 hover:underline">
              {panelistIds.length ? "Edit selection" : "Choose panelists…"}
            </button>
          </div>
          {skillMatchedInterviewers.length > 0 && (
            <div className="flex items-center justify-between gap-3 bg-violet-50 border border-violet-200 rounded-lg px-3 py-2 mb-2">
              <p className="text-xs text-violet-700">
                <span className="font-semibold">{skillMatchedInterviewers.length} interviewer{skillMatchedInterviewers.length !== 1 ? "s" : ""}</span> match this template's required skills.
              </p>
              <button type="button" onClick={() => setPanelistIds(skillMatchedInterviewers.map(u => u.id))}
                className="text-xs font-semibold text-violet-700 hover:underline flex-shrink-0">
                Use matched panelists
              </button>
            </div>
          )}
          <div
            onClick={() => setPanelistPickerOpen(true)}
            className="min-h-[42px] w-full max-w-2xl border border-gray-200 rounded-xl px-3 py-2 flex flex-wrap gap-1.5 cursor-pointer bg-white hover:border-gray-300 transition-colors"
          >
            {panelistIds.length === 0 ? (
              <span className="text-sm text-gray-400 self-center">All active interviewers</span>
            ) : panelistIds.map(id => {
              const u = activeInterviewers.find(x => x.id === id);
              if (!u) return null;
              return (
                <span key={id} className="flex items-center gap-1 text-xs font-semibold bg-brand-50 text-brand-700 border border-brand-200 px-2.5 py-1 rounded-full">
                  {u.displayName || u.email}
                  <button type="button" onClick={e => { e.stopPropagation(); togglePanelist(id); }}
                    className="text-brand-400 hover:text-brand-700 leading-none">
                    <X className="w-3 h-3" strokeWidth={2.5} />
                  </button>
                </span>
              );
            })}
          </div>
        </div>
      </motion.div>

      {/* Select Panelists — its own popup card rather than an inline
         dropdown, so a long, vendor-grouped list never overlaps the
         candidate table underneath. */}
      <Modal open={panelistPickerOpen} onClose={() => setPanelistPickerOpen(false)} title="Select Panelists">
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              autoFocus type="text" value={panelistSearch} onChange={e => setPanelistSearch(e.target.value)}
              placeholder="Search interviewers…"
              className="w-full text-sm border border-gray-200 rounded-full pl-9 pr-3 py-2 focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <div className="border border-gray-100 rounded-xl max-h-80 overflow-y-auto">
            {panelistGroups.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-8">No interviewers match "{panelistSearch}"</p>
            ) : panelistGroups.map(({ name, members }) => (
              <div key={name}>
                <div className="flex items-center justify-between px-3 pt-2.5 pb-1 bg-gray-50/60 sticky top-0">
                  <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">{name}</span>
                  <button type="button" onClick={() => togglePanelistGroup(members)}
                    className="text-[11px] font-medium text-brand-600 hover:underline">
                    {members.every(u => panelistIds.includes(u.id)) ? "Clear" : "Select all"}
                  </button>
                </div>
                {members.map(u => (
                  <label key={u.id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-gray-50 cursor-pointer transition-colors">
                    <input type="checkbox" checked={panelistIds.includes(u.id)} onChange={() => togglePanelist(u.id)}
                      className="accent-brand-600 flex-shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-gray-900 truncate">{u.displayName || u.email}</p>
                      <p className="text-xs text-gray-400 truncate">{u.email}</p>
                    </div>
                    {skillMatchedIds.has(u.id) && (
                      <span className="text-[10px] font-semibold text-violet-600 bg-violet-50 border border-violet-200 px-1.5 py-0.5 rounded-full flex-shrink-0">
                        Skill match
                      </span>
                    )}
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-gray-400">
              {panelistIds.length ? `${panelistIds.length} selected` : "All active interviewers eligible"}
            </span>
            <div className="flex gap-3">
              {panelistIds.length > 0 && (
                <button type="button" onClick={() => setPanelistIds([])} className="text-xs text-gray-400 hover:text-red-500 transition-colors">Clear all</button>
              )}
              <Button variant="primary" size="sm" onClick={() => setPanelistPickerOpen(false)}>Done</Button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Candidate list */}
      <motion.div
        initial="hidden" animate="visible" custom={2} variants={fadeUp}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-gray-100 bg-gray-50/60 flex items-center justify-between gap-3 flex-wrap">
          <p className="text-xs font-bold text-gray-500 uppercase tracking-wide flex items-center gap-1.5 whitespace-nowrap">
            <Users className="w-3.5 h-3.5 text-gray-400" />
            {pendingOnly ? "Pending Nudge" : "Candidates"} {filterProgram || filterTemplate || candSearch
              ? `(filtered: ${filteredCandidates.length})`
              : pendingOnly ? `(${filteredCandidates.length} awaiting first nudge)` : `(${candidates.length} total)`}
          </p>
          <div className="flex items-center gap-3 ml-auto">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={candSearch}
                onChange={e => setCandSearch(e.target.value)}
                placeholder="Search name or UID…"
                className="text-xs border border-gray-200 rounded-full pl-8 pr-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-brand-500 bg-white text-gray-700 w-52"
              />
            </div>
            {filteredCandidates.length > 0 && (
              <button onClick={toggleAllCands} className="text-xs text-brand-600 hover:underline font-medium whitespace-nowrap">
                {selCandidates.size === filteredCandidates.length ? "Deselect all" : "Select all"}
              </button>
            )}
            <button
              onClick={() => { setBulkSelectText(""); setBulkSelectResult(null); setBulkSelectOpen(true); }}
              className="text-xs text-brand-600 hover:underline font-medium whitespace-nowrap"
            >
              Bulk Select by List…
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100">
              <th className="px-4 py-3 w-8"></th>
              {["Name", "Email", "Program", "Templates"].map(h => (
                <th key={h} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {filteredCandidates.length === 0 ? (
              <tr><td colSpan={5} className="text-center text-gray-400 py-10 text-sm">
                {pendingOnly
                  ? "No candidates awaiting a first nudge — everyone's been sent one, or nothing's come in from Inbound yet."
                  : candidates.length === 0 ? "No candidates yet." : "No candidates match the selected filters."}
              </td></tr>
            ) : candPagination.paged.map(c => (
              <tr key={c.id} className={`hover:bg-gray-50/70 transition-colors ${selCandidates.has(c.id) ? "bg-brand-50" : ""}`}>
                <td className="px-4 py-3">
                  <input type="checkbox" checked={selCandidates.has(c.id)} onChange={() => toggleCand(c.id)}
                    className="accent-brand-600 w-4 h-4 cursor-pointer" />
                </td>
                <td className="px-4 py-3 font-semibold text-gray-900">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {c.name}
                    {c.source && (
                      <span className="text-[10px] font-semibold text-gray-500 bg-gray-100 border border-gray-200 px-1.5 py-0.5 rounded-full">
                        From Inbound
                      </span>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 text-xs text-gray-500 font-mono">{c.email || "—"}</td>
                <td className="px-4 py-3">
                  {c.program
                    ? <span className="text-[11px] font-semibold bg-violet-50 text-violet-700 border border-violet-200 px-1.5 py-0.5 rounded-full">{programName(c.program)}</span>
                    : <span className="text-xs text-gray-300">—</span>}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {(c.templateIds || []).map(tid => {
                      const t = templates.find(x => x.id === tid);
                      return t ? (
                        <span key={tid} className="text-[10px] font-semibold bg-brand-50 text-brand-700 border border-brand-200 px-1.5 py-0.5 rounded-full">{t.name}</span>
                      ) : null;
                    })}
                    {!(c.templateIds || []).length && <span className="text-xs text-gray-300">—</span>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination page={candPagination.page} totalPages={candPagination.totalPages} total={candPagination.total} pageSize={candPagination.pageSize} onPageChange={candPagination.setPage} />
      </motion.div>

      {/* Bulk Select by List — paste emails/Student UIDs (one per line, or
         comma-separated) to check all of them at once, instead of clicking
         through individual rows one at a time across 1000+ candidates. */}
      <Modal open={bulkSelectOpen} onClose={() => setBulkSelectOpen(false)} title="Bulk Select by List">
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            Paste a list of candidate emails or Student UIDs — one per line, or comma-separated.
            Matches get added to your current selection (nothing already checked is lost).
          </p>
          <textarea
            rows={8}
            value={bulkSelectText}
            onChange={e => { setBulkSelectText(e.target.value); setBulkSelectResult(null); }}
            placeholder={"ashleygabriel006@gmail.com\nvnitish.6666@gmail.com\nSTU-2024-0417\n..."}
            className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
          />

          {bulkSelectResult && (
            <div className="space-y-2">
              <p className="text-sm">
                <span className="font-semibold text-emerald-700">{bulkSelectResult.matched.length} matched and selected.</span>
                {bulkSelectResult.unmatched.length > 0 && (
                  <span className="text-amber-700"> {bulkSelectResult.unmatched.length} not found.</span>
                )}
              </p>
              {bulkSelectResult.unmatched.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2.5 max-h-28 overflow-y-auto">
                  <p className="text-xs font-semibold text-amber-700 mb-1">Not found — check for typos or a different email/UID on file:</p>
                  <p className="text-xs text-amber-600 font-mono break-all">{bulkSelectResult.unmatched.join(", ")}</p>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={() => setBulkSelectOpen(false)}
              className="text-sm font-semibold text-gray-600 hover:text-gray-900 px-4 py-2.5 rounded-lg hover:bg-gray-50 transition-colors">
              Done
            </button>
            <Button variant="primary" size="md" onClick={handleBulkSelect} disabled={!bulkSelectText.trim()}>
              Match &amp; Select
            </Button>
          </div>
        </div>
      </Modal>

      {/* Invites log */}
      <motion.div initial="hidden" animate="visible" custom={3} variants={fadeUp}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <Send className="w-4 h-4 text-gray-400" /> Sent Invites
          </h2>
          {invites.length > 0 && (
            <button onClick={handleExportLinks}
              className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-3 py-1.5 rounded-lg transition-colors">
              <Download className="w-3.5 h-3.5" /> Export Links CSV
            </button>
          )}
        </div>
        {invites.length > 0 && (
          <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft px-4 py-3 mb-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 mb-1">Status</label>
                <select value={inviteStatusFilter} onChange={e => setInviteStatusFilter(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500">
                  <option value="">All Statuses</option>
                  {Object.entries(STATUS_LABEL).map(([val, label]) => <option key={val} value={val}>{label}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 mb-1">Template</label>
                <select value={inviteTemplateFilter} onChange={e => setInviteTemplateFilter(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500">
                  <option value="">All Templates</option>
                  {inviteTemplateOptions.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-500 mb-1">Invite Sent On</label>
                <DatePicker value={inviteSentOn} onChange={e => setInviteSentOn(e.target.value)} blockedDates={blockedDates}
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-brand-500" />
              </div>
              {inviteFiltersActive && (
                <div className="flex items-end">
                  <button onClick={clearInviteFilters}
                    className="text-xs font-semibold text-gray-400 hover:text-red-500 transition-colors pb-1.5">
                    Clear filters
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
        {filteredInvites.length === 0 ? (
          <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft flex flex-col items-center justify-center py-10">
            <p className="text-sm text-gray-400">{inviteFiltersActive ? "No invites match these filters." : "No invites sent yet."}</p>
          </div>
        ) : (
          <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden">
            {/* The action column (Copy + kebab) was getting squeezed off the
               right edge on narrower screens with no way to reach it — the
               table had no horizontal scroll of its own, so overflow just
               got clipped by the card's rounded-corner overflow-hidden
               above. min-w-[760px] plus this inner scroll container means
               the table now scrolls sideways here instead of hiding columns. */}
            <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[760px]">
              <thead>
                <tr className="border-b border-gray-100">
                  {["Candidate", "Template", "Round", "Date Range", "Status", "Sent At", ""].map((h, i) => (
                    <th key={i} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {invPagination.paged.map(inv => (
                  <tr key={inv.id} className="hover:bg-gray-50/70 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-gray-900">{inv.candidateName}</p>
                      <p className="text-xs text-gray-400">{inv.candidateEmail}</p>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-600">{inv.templateName || "—"}</td>
                    <td className="px-4 py-3 text-xs text-gray-600">{inv.round || "—"}</td>
                    <td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap">
                      {formatDate(inv.dateRangeStart)} – {formatDate(inv.dateRangeEnd)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`text-[11px] font-semibold border px-2 py-0.5 rounded-full whitespace-nowrap ${STATUS_BADGE[inv.status] || "bg-gray-100 text-gray-500 border-gray-200"}`}>
                        {STATUS_LABEL[inv.status] || inv.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-400 whitespace-nowrap">
                      {inv.sentAt ? formatDateTime(inv.sentAt) : "—"}
                    </td>
                    <td className="px-4 py-3 w-[130px]">
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <button
                          onClick={() => handleCopyLink(inv)}
                          disabled={!inv.inviteToken}
                          title="Copy scheduling link"
                          className={`flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors disabled:opacity-40 ${
                            copiedId === inv.id
                              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                              : "bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100"
                          }`}>
                          {copiedId === inv.id ? (
                            <>
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                              </svg>
                              Copied
                            </>
                          ) : (
                            <>
                              <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                              </svg>
                              Copy
                            </>
                          )}
                        </button>
                        <KebabMenu actions={[
                          {
                            label: resendingId === inv.id ? "Resending…" : "Resend",
                            onClick: () => handleResendInvite(inv),
                            disabled: resendingId === inv.id || deletingId === inv.id || ["confirmed", "cancelled"].includes(inv.status),
                          },
                          {
                            label: "Nudge History",
                            onClick: () => openNudgeHistory(inv),
                          },
                          {
                            label: deletingId === inv.id ? "Deleting…" : "Delete",
                            onClick: () => handleDeleteInvite(inv),
                            danger: true,
                            disabled: resendingId === inv.id || deletingId === inv.id,
                          },
                        ]} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <Pagination page={invPagination.page} totalPages={invPagination.totalPages} total={invPagination.total} pageSize={invPagination.pageSize} onPageChange={invPagination.setPage} />
          </div>
        )}
      </motion.div>

      {/* Pending bookings */}
      {pendingBookings.length > 0 && (
        <div>
          <div className="flex items-center gap-2 mb-3">
            <h2 className="text-sm font-bold text-gray-700">Pending Confirmations</h2>
            <span className="text-xs font-bold bg-violet-100 text-violet-700 px-2 py-0.5 rounded-full">{pendingBookings.length}</span>
          </div>
          <div className="space-y-3">
            {pendingBookings.map(inv => {
              const cand = candidates.find(c => c.id === inv.candidateId);
              const isFromInbound = !!cand?.source;
              const candProgramName = cand?.program ? programName(cand.program) : null;
              const nextAttempt = nextAttemptByPair.get(`${inv.candidateId}|${inv.templateId}`) || 1;
              return (
              <div key={inv.id} className="bg-white border border-violet-200 rounded-xl px-5 py-4 flex items-center gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-bold text-gray-900">{inv.candidateName}</p>
                    <span className="text-[11px] font-extrabold text-red-600 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full uppercase tracking-wide">
                      Action Required
                    </span>
                    {candProgramName && (
                      <span className="text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 px-2 py-0.5 rounded-full">
                        {candProgramName}
                      </span>
                    )}
                    {isFromInbound && (
                      <span className="text-[11px] font-semibold text-gray-500 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-full">
                        From Inbound
                      </span>
                    )}
                    {nextAttempt > 1 && (
                      <span className="text-[11px] font-bold uppercase tracking-wide text-violet-600 bg-violet-50 border border-violet-200 px-2 py-0.5 rounded-full">
                        {ordinalLabel(nextAttempt)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400">{inv.candidateEmail}</p>
                  <div className="flex gap-4 mt-1.5">
                    <span className="text-xs font-semibold text-brand-700">{inv.templateName}</span>
                    <span className="text-xs text-gray-600">{formatDate(inv.bookedDate)} · {formatTimeLabel(inv.bookedTime)}</span>
                    <span className="text-xs text-gray-400">{users.find(u => u.id === inv.bookedInterviewerId)?.displayName || "Interviewer"}</span>
                  </div>
                  {/* This booking replaces an existing interview (see
                     "Request Reschedule" on the Student Dashboard) — the
                     candidate's reason shows right here, exactly when
                     confirming is also what approves it; nothing was sent
                     to admin separately back when they first asked. */}
                  {inv.replacingInterviewId && (
                    <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-2">
                      <span className="font-semibold">Reschedule</span> — confirming this cancels their earlier interview.
                      {inv.rescheduleReason && <> Reason: "{inv.rescheduleReason}"</>}
                    </p>
                  )}
                </div>
                <div className="flex gap-2 flex-shrink-0">
                  <button
                    onClick={() => handleConfirmBooking(inv)}
                    disabled={confirmingId === inv.id}
                    className="flex items-center gap-1.5 text-xs font-semibold bg-emerald-600 text-white px-3 py-2 rounded-full hover:bg-emerald-700 disabled:opacity-60 transition-colors">
                    {confirmingId === inv.id ? "Confirming…" : "✓ Confirm"}
                  </button>
                  <button
                    onClick={() => openRejectModal(inv)}
                    disabled={confirmingId === inv.id}
                    className="flex items-center gap-1.5 text-xs font-semibold border border-red-200 text-red-500 px-3 py-2 rounded-full hover:bg-red-50 disabled:opacity-60 transition-colors">
                    ✕ Reject
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Preview & Confirm — Send Invites opens this instead of sending
         straight away. Candidates can be dropped right here; adding more
         means closing this (Back to Edit — nothing is lost, selection stays)
         and checking more boxes in the table above, then reopening it. */}
      <Modal open={previewOpen} onClose={() => !sendingInvites && setPreviewOpen(false)} title="Review Before Sending" wide>
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Template</p>
              <p className="text-gray-900 font-medium">{templates.find(t => t.id === filterTemplate)?.name || "—"}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Round</p>
              <p className="text-gray-900 font-medium">{round || "—"}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Program</p>
              <p className="text-gray-900 font-medium">{filterProgram ? (programs.find(p => p.id === filterProgram)?.name || "—") : "All Programs"}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Interview Duration</p>
              <p className="text-gray-900 font-medium">{duration} minutes</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Slot Date Range</p>
              <p className="text-gray-900 font-medium">{formatDate(dateStart)} – {formatDate(dateEnd)}</p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Invite Expiry</p>
              <p className="text-gray-900 font-medium">{expiryHours} hours</p>
            </div>
            {(timeWindowStart && timeWindowEnd) && (
              <div>
                <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Restrict Slot Times</p>
                <p className="text-gray-900 font-medium">{timeWindowStart} – {timeWindowEnd}</p>
              </div>
            )}
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">Panelists</p>
              <p className="text-gray-900 font-medium">
                {panelistIds.length
                  ? panelistIds.map(id => activeInterviewers.find(u => u.id === id)?.displayName
                      || activeInterviewers.find(u => u.id === id)?.email || "—").join(", ")
                  : "All active interviewers"}
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-gray-100">
            <div className="flex items-center justify-between mb-2">
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide">
                Candidates ({selCandidates.size})
              </p>
              <p className="text-[11px] text-gray-400">Remove anyone who shouldn't get this invite</p>
            </div>
            {selCandidates.size === 0 ? (
              <p className="text-sm text-gray-400 py-4 text-center">No candidates selected — closing this and picking some from the table.</p>
            ) : (
              <div className="max-h-64 overflow-y-auto border border-gray-100 rounded-xl divide-y divide-gray-50 scrollbar-thin">
                {candidates.filter(c => selCandidates.has(c.id)).map(c => (
                  <div key={c.id} className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">{c.name}</p>
                      <p className="text-xs text-gray-400 truncate">
                        {c.email || <span className="text-red-500">No email on file — this invite will fail to send</span>}
                      </p>
                    </div>
                    <button
                      onClick={() => toggleCand(c.id)}
                      title="Remove from this batch"
                      className="flex-shrink-0 text-gray-300 hover:text-red-500 hover:bg-red-50 rounded-lg p-1.5 transition-colors">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              disabled={sendingInvites}
              className="text-sm font-semibold text-gray-600 hover:text-gray-900 px-4 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors">
              Back to Edit
            </button>
            <Button
              variant="primary" size="md" icon={Send}
              onClick={handleSendInvites}
              disabled={sendingInvites || selCandidates.size === 0}
            >
              {sendingInvites ? "Sending…" : `Confirm & Send (${selCandidates.size})`}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Reject Booking — the admin only ever types the one line that's
         actually specific to this rejection; everything else in the email
         (greeting, rebook link, sign-off) is fixed by buildRejectEmailBody. */}
      <Modal open={!!rejectModal} onClose={() => !rejecting && setRejectModal(null)} title="Reject Booking">
        {rejectModal && (
          <div className="space-y-4">
            <div className="bg-gray-50 border border-gray-100 rounded-xl px-4 py-3">
              <p className="text-sm font-bold text-gray-900">{rejectModal.candidateName}</p>
              <p className="text-xs text-gray-500">
                {rejectModal.round || rejectModal.templateName} · {formatDate(rejectModal.bookedDate)} at {formatTimeLabel(rejectModal.bookedTime)}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                Reason to share with {rejectModal.candidateName.split(" ")[0]} <span className="text-red-500">*</span>
              </label>
              <textarea
                value={rejectReason}
                onChange={e => setRejectReason(e.target.value)}
                rows={3}
                autoFocus
                placeholder="e.g. This time no longer works for the panelist — please pick another slot."
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none"
              />
            </div>
            <div>
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5">Email Preview</p>
              <pre className="text-xs text-gray-600 bg-gray-50 border border-gray-100 rounded-xl px-4 py-3 whitespace-pre-wrap font-sans">
                {buildRejectEmailBody(rejectModal, rejectReason)}
              </pre>
            </div>
            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setRejectModal(null)}
                disabled={rejecting}
                className="text-sm font-semibold text-gray-600 hover:text-gray-900 px-4 py-2.5 rounded-lg hover:bg-gray-50 disabled:opacity-50 transition-colors">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRejectBooking}
                disabled={rejecting || !rejectReason.trim()}
                className="flex items-center gap-1.5 text-sm font-semibold bg-red-600 text-white px-4 py-2.5 rounded-full hover:bg-red-700 disabled:opacity-50 transition-colors">
                {rejecting ? "Rejecting…" : "Reject & Notify Candidate"}
              </button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={!!historyFor} onClose={() => setHistoryFor(null)} title={`Nudge History — ${historyFor?.candidateName || ""}`} wide>
        {historyFor && (
          historyLoading ? (
            <p className="text-sm text-gray-400 text-center py-8">Loading…</p>
          ) : historyInvites.length === 0 ? (
            <div className="text-center py-10">
              <History className="w-8 h-8 text-gray-200 mx-auto mb-2" />
              <p className="text-sm text-gray-400">No invites have been sent to this candidate yet.</p>
            </div>
          ) : (
            <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1">
              {historyInvites.map(inv => (
                <div key={inv.id} className="border border-gray-100 rounded-xl p-4">
                  <div className="flex items-center justify-between gap-3 mb-2.5">
                    <p className="text-sm font-semibold text-gray-800">{inv.round || inv.templateName || "Interview"}</p>
                    <span className={`text-[11px] font-semibold border px-2 py-0.5 rounded-full whitespace-nowrap ${STATUS_BADGE[inv.status] || "bg-gray-100 text-gray-500 border-gray-200"}`}>
                      {STATUS_LABEL[inv.status] || inv.status}
                    </span>
                  </div>
                  {inv.history.length === 0 ? (
                    <p className="text-xs text-gray-400">No events recorded.</p>
                  ) : (
                    <div className="space-y-1.5">
                      {inv.history.map(h => (
                        <p key={h.id} className="text-xs text-gray-600">
                          <span className="text-gray-400">{formatDateTime(h.at)}</span>{" — "}
                          <span className="font-semibold text-gray-700">{STATUS_LABEL[h.status] || h.status}</span>
                          {h.note ? <span className="text-gray-400"> · {h.note}</span> : null}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        )}
      </Modal>
    </div>
  );
}
