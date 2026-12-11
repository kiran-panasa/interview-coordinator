import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { deleteField } from "firebase/firestore";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Plus, Upload, X, Video, Archive, ArchiveRestore, Inbox, Link2, Search, FileSpreadsheet, Loader2, Sparkles, CalendarPlus,
} from "lucide-react";
import { formatDate, parseInterviewStart, compareTimeLabels, formatTimeLabel, compareByInterviewDate } from "../../utils/dates";
import { ordinalLabel } from "../../utils/strings";
import { DURATIONS } from "../../constants/durations";
import { collapseSlotsByDuration } from "../../utils/slotAvailability";
import { parseImportCSV, parseLinksCSV, downloadImportTemplate, callAppsScript, VERDICT_MAP } from "../../utils/interviewImport";
import { parseBulkScheduleCSV, downloadBulkScheduleTemplate } from "../../utils/bulkSchedule";
import BulkScheduleModal from "../../features/interviews/BulkScheduleModal";
import { exportFeedbackToExcel } from "../../utils/feedbackExport";
import { sendInviteConfirmationEmails } from "../../utils/inviteEmails";
import { scheduleInterviewMeet, refreshMeetLink, correctInterviewStatus, getInterviewsForCandidateTemplate } from "../../api/interviews";
import { subscribeToFeedbackDeadlineSettings } from "../../api/feedbackDeadlineSettings";
import { isFeedbackOverdue, isFeedbackLate } from "../../utils/feedbackDeadline";
import { buildFeedbackFromCSV } from "../../services/import.service";
import { useAuth } from "../../AuthContext";
import {
  createInterview, updateInterview, markInterviewCompleted, markInterviewCancelled, markInterviewNoShow, markInterviewDroppedOff, reopenNoShowInterview, reopenCancelledInterview, reopenDroppedOffInterview,
  backfillAiReportPendingOnce, clearCancelledInterviewScoringOnce, clearNoShowInterviewScoringOnce, clearStaleFeedbackDeadlineBaseDateOnce, backfillFeedbackDescriptorsOnce, backfillCandidateUidOnce, backfillProgramInfoOnce, backfillVendorIdOnce, deleteInterview,
  archiveInterview, unarchiveInterview,
  getInterviewerAvailability, getInterviewerBusyWindows, bookSlotsForInterview, freeSlotsForInterview, freeOrphanedBookedSlotsOnce,
  getTemplate, importCompletedInterview, importScheduledInterview, markInterviewPartiallyCompleted,
  createNotification, subscribeToBlockedDates, getInterviewIntegrity,
  logInterviewHistory, getInterviewHistory,
  getScheduleInviteByInterviewId, updateScheduleInvite,
  getAllInterviews, getInterview, getInterviewerInterviews,
  ensureRoundExists, seedDefaultRoundsOnce,
} from "../../api/firestore";
import { useInterviewsInDateRange } from "../../hooks/subscriptions";
import { useTemplates, usePrograms, useCandidates, useUsers, useRounds, useVendors, QK } from "../../hooks/queries";
import Badge from "../../components/Badge";
import Toast from "../../components/Toast";
import KebabMenu from "../../components/KebabMenu";
import Pagination from "../../components/Pagination";
import Button from "../../components/Button";
import PanelistAuditModal from "../../features/interviews/PanelistAuditModal";
import { usePagination } from "../../hooks/usePagination";
import ScheduleInterviewModal from "../../features/interviews/ScheduleInterviewModal";
import FeedbackViewModal from "../../features/interviews/FeedbackViewModal";
import ImportModal from "../../features/interviews/ImportModal";
import UploadLinksModal from "../../features/interviews/UploadLinksModal";
import DatePicker from "../../components/DatePicker";
import FeedbackEditModal from "../../features/interviews/FeedbackEditModal";
import AssignmentLinksModal from "../../features/interviews/AssignmentLinksModal";
import InterviewHistoryModal from "../../features/interviews/InterviewHistoryModal";
import CorrectStatusModal from "../../features/interviews/CorrectStatusModal";
import CancelInterviewModal from "../../features/interviews/CancelInterviewModal";
import { attemptReassignment } from "../../utils/interviewReassignment";
import CopyButton from "../../components/CopyButton";
import AiReportModal from "../../features/interviews/AiReportModal";
import SearchableSelect from "../../components/SearchableSelect";
import SkillsSelect from "../../components/SkillsSelect";

const APPS_SCRIPT_URL    = import.meta.env.VITE_APPS_SCRIPT_URL;
const APPS_SCRIPT_SECRET = import.meta.env.VITE_APPS_SCRIPT_SECRET;

function todayIso() { return new Date().toISOString().slice(0, 10); }
function yesterdayIso() { const d = new Date(); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); }

const STATUSES  = ["All", "pending_acceptance", "scheduled", "completed", "partially_completed", "cancelled", "declined", "no_show", "dropped_off"];
// A partially completed interview is "done" for the same purposes a fully
// completed one is (viewing/downloading feedback, recording/transcript/AI
// report actions, archiving) — it just carries a mandatory reason alongside.
// dropped_off is deliberately NOT included — like no_show, there's no
// feedback/recording evidence worth surfacing for it.
const isDoneStatus = (status) => status === "completed" || status === "partially_completed";
const STATUS_LABEL = {
  pending_acceptance: "Pending Acceptance", scheduled: "Scheduled",
  completed: "Completed", partially_completed: "Partially Completed",
  cancelled: "Cancelled", no_show: "No Show", dropped_off: "Candidate Drop-Off",
};

const EMPTY_FORM = {
  candidateId: "", interviewerId: "", scheduledDate: "", scheduledTime: "",
  duration: "", meetLink: "", round: "", notes: "", templateId: "",
};

const isUUID = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s || "");

// Builds the field-level diff logged to interviews/{id}/history on every
// edit — human-readable labels/values, not raw ids, since this is what an
// admin reviewing the change log actually wants to read.
function buildInterviewChanges(before, after) {
  const changes = [];
  const push = (field, label, from, to) => {
    if ((from ?? "") !== (to ?? "")) changes.push({ field, label, from: from ?? null, to: to ?? null });
  };
  push("candidateId",   "Candidate",           before.candidateName,   after.candidateName);
  push("interviewerId", "Interviewer",         before.interviewerName, after.interviewerName);
  push("scheduledDate", "Date",                before.scheduledDate,   after.scheduledDate);
  push("scheduledTime", "Time",                formatTimeLabel(before.scheduledTime), formatTimeLabel(after.scheduledTime));
  push("duration",      "Duration (minutes)",  before.duration,        after.duration);
  push("round",         "Round",               before.round,          after.round);
  push("templateId",    "Evaluation Template", before.templateName,   after.templateName);
  push("notes",         "Notes",               before.notes,          after.notes);
  return changes;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function InterviewsPage() {
  const { currentUser, userProfile } = useAuth();
  const queryClient = useQueryClient();
  const { data: candidates  = [] } = useCandidates();
  const { data: usersAll    = [] } = useUsers();
  const { data: vendors     = [] } = useVendors();
  const { data: templates   = [] } = useTemplates();
  const [feedbackDeadlineSettings, setFeedbackDeadlineSettings] = useState(null);
  useEffect(() => subscribeToFeedbackDeadlineSettings(setFeedbackDeadlineSettings), []);
  const { data: programs    = [] } = usePrograms();
  const { data: rounds      = [] } = useRounds();
  const interviewers = useMemo(() =>
    usersAll.filter(u => u.role === "interviewer" && u.status === "active"),
    [usersAll]
  );
  // interviewerId isn't reliably set on every interview doc — some only
  // ever got interviewerEmail (see subscribeToInterviewerInterviews's own
  // dual id/email match, api/interviews.ts). A notification's recipientId
  // has to be the real Firebase Auth uid (useUserNotifications matches on
  // that alone, no email fallback), so resolve it from the live
  // interviewers list by email whenever the interview doc's own
  // interviewerId is missing — otherwise the notification silently never
  // gets created at all, even though the row itself still shows up fine
  // (via the email match) on that interviewer's own My Interviews.
  const resolveInterviewerUserId = (interviewerId, interviewerEmail) =>
    interviewerId || interviewers.find(u => (u.email || "").toLowerCase() === (interviewerEmail || "").toLowerCase())?.id || "";
  // Interviews page now only ever reads the currently-selected date window
  // (defaults to yesterday+today) instead of the whole collection — see
  // useInterviewsInDateRange / subscribeToInterviewsInDateRange. Declared
  // ahead of the subscription itself since the hook needs these as args.
  const [filterDateFrom, setFilterDateFrom] = useState(yesterdayIso());
  const [filterDateTo,   setFilterDateTo]   = useState(todayIso());
  const { interviews } = useInterviewsInDateRange(filterDateFrom, filterDateTo);

  // Auto-heals rows stuck with an eventId but no meetLink — Google creates
  // the Meet room a little after the Calendar event, and occasionally later
  // than the couple of retries scheduleInterviewMeet/getMeetLink already do
  // right after Accept/Send Invite. Rather than leaving that permanently on
  // the admin to notice and fix by hand (pasting the link off Calendar),
  // silently retry once per affected row whenever this page has one loaded —
  // covers a reload, a filter change, or simply leaving the tab open.
  const meetLinkRetried = useRef(new Set());
  useEffect(() => {
    const stuck = interviews.filter(iv =>
      iv.eventId && !iv.meetLink && iv.status !== "cancelled" && iv.status !== "declined"
      && !meetLinkRetried.current.has(iv.id)
    );
    stuck.forEach((iv, i) => {
      meetLinkRetried.current.add(iv.id);
      // Staggered so a page full of stuck rows doesn't fire a burst of
      // simultaneous Apps Script calls.
      setTimeout(() => {
        refreshMeetLink(iv.id, iv.eventId).catch(err => console.error(`Background Meet link retry failed for ${iv.id}:`, err));
      }, i * 4000);
    });
  }, [interviews]);
  const [searchParams, setSearchParams] = useSearchParams();
  const [blockedDates, setBlockedDates] = useState([]);
  useEffect(() => subscribeToBlockedDates(setBlockedDates), []);
  // Self-guarding — see backfillAiReportPendingOnce in src/api/interviews.ts.
  // Only ever does real work the first time any admin loads this page after
  // deploy; every load after that is a single cheap marker-doc read.
  useEffect(() => { backfillAiReportPendingOnce().catch(err => console.error("aiReportPending backfill failed:", err)); }, []);
  // Self-guarding — see clearCancelledInterviewScoringOnce in src/api/interviews.ts.
  // One-time cleanup for cancelled interviews that carried stale feedback/
  // scoring from before markInterviewCancelled existed.
  useEffect(() => { clearCancelledInterviewScoringOnce().catch(err => console.error("Cancelled-interview scoring cleanup failed:", err)); }, []);
  // Self-guarding — see clearNoShowInterviewScoringOnce in src/api/interviews.ts.
  // One-time cleanup for no-show interviews that carried stale feedback/
  // scoring from before handleMarkNoShow cleared it.
  useEffect(() => { clearNoShowInterviewScoringOnce().catch(err => console.error("No-show scoring cleanup failed:", err)); }, []);
  // Self-guarding — see clearStaleFeedbackDeadlineBaseDateOnce in src/api/interviews.ts.
  // One-time cleanup for interviews reopened and then rescheduled to a
  // future date whose feedbackDeadlineBaseDate was never updated, which
  // showed "Feedback Overdue" before the interview had even happened.
  useEffect(() => { clearStaleFeedbackDeadlineBaseDateOnce().catch(err => console.error("Stale feedback-deadline-base-date cleanup failed:", err)); }, []);
  // Self-guarding — see backfillFeedbackDescriptorsOnce in src/api/interviews.ts.
  // One-time backfill so historical feedback (saved before descriptor text
  // was baked into feedback.domains) gets it too — needed for consumers that
  // read Firestore directly rather than through our own API.
  useEffect(() => { backfillFeedbackDescriptorsOnce().catch(err => console.error("Feedback descriptors backfill failed:", err)); }, []);
  // Self-guarding — see backfillCandidateUidOnce in src/api/interviews.ts.
  // One-time backfill so historical interviews (created before
  // candidateUid was snapshotted at creation time) get it too.
  useEffect(() => { backfillCandidateUidOnce().catch(err => console.error("candidateUid backfill failed:", err)); }, []);
  // Self-guarding — see backfillProgramInfoOnce in src/api/interviews.ts.
  // One-time backfill so historical interviews (created before
  // programId/programName was snapshotted at creation time) get it too.
  useEffect(() => { backfillProgramInfoOnce().catch(err => console.error("Program info backfill failed:", err)); }, []);
  // Self-guarding — see backfillVendorIdOnce in src/api/interviews.ts.
  // One-time backfill so historical interviews (created before vendorId
  // was snapshotted at creation time) get it too — needed for the Vendor
  // Dashboard's Firestore rules to correctly scope these older interviews.
  useEffect(() => { backfillVendorIdOnce().catch(err => console.error("Vendor ID backfill failed:", err)); }, []);
  // Self-guarding — see freeOrphanedBookedSlotsOnce in src/api/availability.ts.
  // One-time cleanup for availability slots left stuck isBooked:true by the
  // old single-slot free on cancel/decline/delete, from before
  // freeSlotsForInterview existed.
  useEffect(() => { freeOrphanedBookedSlotsOnce().catch(err => console.error("Orphaned booked-slots cleanup failed:", err)); }, []);
  // Self-guarding — see seedDefaultRoundsOnce in src/api/rounds.ts. Seeds
  // the new admin-managed rounds collection with the old hardcoded round
  // lists once, so nothing existing admins relied on disappears.
  useEffect(() => {
    seedDefaultRoundsOnce()
      .then(seeded => { if (seeded) queryClient.invalidateQueries({ queryKey: QK.rounds }); })
      .catch(err => console.error("Rounds seed failed:", err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [activeProgram, setActiveProgram] = useState("all");
  const [filterStatus,   setFilterStatus]   = useState("All");
  const [filterIvr,      setFilterIvr]      = useState("All");
  const [filterVendor,   setFilterVendor]   = useState("All");
  const [filterTemplates, setFilterTemplates] = useState([]); // template names, empty = All
  const [filterSource,   setFilterSource]   = useState("All"); // "All" | "self_book"
  const [candSearch,     setCandSearch]     = useState("");
  const [showModal,     setShowModal]     = useState(false);
  const [editTarget,    setEditTarget]    = useState(null);
  // Set only when the modal was opened via "Reassign Interviewer" on a
  // declined interview (see openReassign) — routes handleSave's normal
  // "create a brand-new interview" path (editTarget stays null) while also
  // cross-linking the old and new docs, instead of mutating the declined
  // interview in place. That keeps the original interviewer's own decline
  // permanently visible on their side — reassigning to someone else is a
  // new assignment for them, not a silent identity swap on the same record.
  const [reassignFromId, setReassignFromId] = useState(null);
  // Cancel Interview modal (see CancelInterviewModal.jsx) — cancelTarget is
  // the interview being cancelled; cause/reason are the two required fields
  // it collects before handleConfirmCancel can run.
  const [cancelTarget,     setCancelTarget]     = useState(null);
  const [cancelCause,      setCancelCause]      = useState("");
  const [cancelReasonText, setCancelReasonText] = useState("");
  const [cancelling,       setCancelling]       = useState(false);
  const [form,          setForm]          = useState(EMPTY_FORM);
  const [slots,         setSlots]         = useState([]);
  const [availDates,    setAvailDates]    = useState([]);
  const [availTimes,    setAvailTimes]    = useState([]);
  const [saving,        setSaving]        = useState(false);
  const [inviting,      setInviting]      = useState({});  // { [interviewId]: true }
  // Tracks an interview whose last Send Invite attempt reported failure —
  // the Calendar event/Meet space can still have been created server-side
  // even when the client-side call times out or the connection drops (Apps
  // Script keeps running after the browser gives up waiting), so a bare
  // retry risks creating a duplicate. See sendInvite below.
  const [sendInviteFailed, setSendInviteFailed] = useState({}); // { [interviewId]: true }
  const [feedbackModal,     setFeedbackModal]     = useState(null); // { interview, template }
  const [feedbackEditModal, setFeedbackEditModal] = useState(null); // interview
  const [feedbackEditForm,  setFeedbackEditForm]  = useState({ overallRecommendation: "", comments: "", markCompleted: true });
  const [feedbackEditSaving, setFeedbackEditSaving] = useState(false);
  const [assignmentLinksModal,   setAssignmentLinksModal]   = useState(null); // interview
  const [assignmentLinksForm,    setAssignmentLinksForm]    = useState([]);
  const [assignmentLinksSaving,  setAssignmentLinksSaving]  = useState(false);
  const [correctStatusModal, setCorrectStatusModal] = useState(null); // interview
  const [correctStatusNew,   setCorrectStatusNew]   = useState("");
  const [correctStatusReason, setCorrectStatusReason] = useState("");
  const [correctingStatus,   setCorrectingStatus]   = useState(false);
  const [toast,         setToast]         = useState(null);
  const [showImport,      setShowImport]      = useState(false);
  const [csvText,         setCsvText]         = useState("");
  const [parsedRows,      setParsedRows]      = useState(null);
  const [importing,       setImporting]       = useState(false);
  const [dlTemplateId,    setDlTemplateId]    = useState("");
  const [showArchived,    setShowArchived]    = useState(false);
  const [showUploadLinks, setShowUploadLinks] = useState(false);
  const [linksCsvText,    setLinksCsvText]    = useState("");
  const [linksParsedRows, setLinksParsedRows] = useState(null);
  const [linksImporting,  setLinksImporting]  = useState(false);
  // Separate from the Import from Sheet state above — bulk scheduling
  // always creates new interviews (never upserts onto an existing one),
  // so it's kept as its own modal/flow rather than another mode of that one.
  const [showBulkSchedule,       setShowBulkSchedule]       = useState(false);
  const [bulkScheduleCsvText,    setBulkScheduleCsvText]    = useState("");
  const [bulkScheduleParsedRows, setBulkScheduleParsedRows] = useState(null);
  const [bulkScheduling,         setBulkScheduling]         = useState(false);
  const [bulkScheduleProgress,   setBulkScheduleProgress]   = useState(null); // { done, total }
  const [bulkScheduleResult,     setBulkScheduleResult]     = useState(null); // { succeeded, failedCount } — last run's outcome, kept visible until the modal is reopened/re-parsed
  const [transcriptLoading, setTranscriptLoading] = useState({}); // { [interviewId]: true }
  const [recordingLoading,  setRecordingLoading]  = useState({}); // { [interviewId]: true }
  const [downloadingFeedback, setDownloadingFeedback] = useState(false);
  const [aiReportTarget,    setAiReportTarget]    = useState(null); // interview being viewed/generated
  const [aiReportLoading,   setAiReportLoading]   = useState(false);
  const [bulkAiGenerating,  setBulkAiGenerating]  = useState(false);
  const [bulkAiProgress,    setBulkAiProgress]    = useState(null); // { generated }
  const [bulkPanelistGenerating, setBulkPanelistGenerating] = useState(false);
  const [bulkPanelistProgress,  setBulkPanelistProgress]   = useState(null); // { generated }
  const [aiReportStatus,    setAiReportStatus]    = useState(null); // { status: "processing"|"not_found", message }
  const [panelistAuditTarget,  setPanelistAuditTarget]  = useState(null); // interview being viewed/generated
  const [panelistAuditLoading, setPanelistAuditLoading] = useState(false);
  const [historyModal,      setHistoryModal]      = useState(null); // interview
  const [historyEntries,    setHistoryEntries]    = useState([]);
  const [historyLoading,    setHistoryLoading]    = useState(false);

  const [busyWindows, setBusyWindows] = useState([]);

  useEffect(() => {
    if (!form.interviewerId) { setSlots([]); setAvailDates([]); setAvailTimes([]); setBusyWindows([]); return; }
    const todayStr = new Date().toISOString().slice(0, 10);
    // Generous, single-query window — this is an admin-only page (not the
    // high-traffic public one), so there's no read-budget pressure that'd
    // justify tightening it to whatever date range happens to be selected.
    const farOut = new Date(); farOut.setFullYear(farOut.getFullYear() + 2);
    Promise.all([
      getInterviewerAvailability(form.interviewerId),
      // The interviewer's REAL interviews (manual, nudge, import — any
      // source) — this is what makes the time picker correctly refuse a
      // time that's already taken even when no availability slot doc
      // matches it at all, which is the common case for manual scheduling.
      // Excludes editTarget's own interview — otherwise its existing
      // booking would show up as a conflict with itself, and re-picking
      // its own current time (or anything overlapping its own duration)
      // would be wrongly refused when editing it.
      getInterviewerBusyWindows(form.interviewerId, todayStr, farOut.toISOString().slice(0, 10), editTarget?.id),
    ]).then(([s, bw]) => {
      // Same self-conflict fix for the raw availability slot doc(s) this
      // interview itself booked (manual scheduling's own markSlotBooked) —
      // treat them as free again while editing this interview.
      const sAdjusted = editTarget
        ? s.map(x => x.interviewId === editTarget.id ? { ...x, isBooked: false } : x)
        : s;
      // Only future slots are ever schedulable — a slot dated before today
      // can never be booked, regardless of time.
      const free = sAdjusted.filter(x => !x.isBooked && x.date >= todayStr);
      setSlots(sAdjusted);
      setBusyWindows(bw);
      setAvailDates([...new Set(free.map(x => x.date))].sort());
      setAvailTimes([]);
    });
  }, [form.interviewerId, editTarget?.id]);

  // availTimes/availDates are suggestions only — Date/Start Time are always
  // free-entry fields (see ScheduleInterviewModal), never gated to these.
  // Admins schedule around calls/messages with interviewers all the time,
  // and picking any panelist + any time here still correctly blocks that
  // slot for everyone else, since Slot Overview and the nudge candidate
  // picker both check real interviews (busyWindows), not just this list.
  useEffect(() => {
    if (!form.scheduledDate || !form.interviewerId) { setAvailTimes([]); return; }
    const now = new Date();
    const daySlots = slots
      .filter(s => s.date === form.scheduledDate)
      .map(s => ({ ...s, interviewerId: form.interviewerId }));
    // collapseSlotsByDuration is duration-aware: a start time is dropped if
    // ANYTHING (another raw slot, or a real interview via busyWindows)
    // overlaps any part of [time, time + form.duration) — not just if the
    // start time's own slot doc happens to be marked booked.
    const usable = collapseSlotsByDuration(daySlots, form.duration || 60, { [form.interviewerId]: busyWindows })
      .filter(s => {
        if (s.isBooked) return false;
        const start = parseInterviewStart(s.date, s.time);
        // For today, only show times still ahead of the current time.
        return !start || start > now;
      });
    setAvailTimes(usable.map(s => s.time).sort(compareTimeLabels));
    // No longer clears form.scheduledTime here — this used to wipe it every
    // time this list recomputed, including the instant Edit opened (before
    // the admin had touched anything at all), which is what made the Edit
    // modal show a blank time for an interview that already had one.
  }, [form.scheduledDate, form.duration, busyWindows]); // eslint-disable-line react-hooks/exhaustive-deps

  const openNew  = () => { setEditTarget(null); setReassignFromId(null); setForm(EMPTY_FORM); setShowModal(true); };
  const openEdit = (iv) => {
    setEditTarget(iv);
    setReassignFromId(null);
    setForm({
      candidateId:   iv.candidateId,
      interviewerId: iv.interviewerId,
      scheduledDate: iv.scheduledDate,
      scheduledTime: iv.scheduledTime,
      duration:      iv.duration || 60,
      meetLink:      iv.meetLink  || "",
      round:         iv.round     || "",
      notes:         iv.notes     || "",
      templateId:    iv.templateId || "",
    });
    setShowModal(true);
  };

  // Reassigning a declined interview opens the SAME "Schedule Interview"
  // form pre-filled from the declined one, but with editTarget left null —
  // so Save takes the normal "create a brand-new interview" path (which
  // already notifies whoever gets picked as interviewer to Accept/Decline)
  // instead of mutating the declined record. reassignFromId is what
  // handleSave uses afterward to cross-link the two docs.
  const openReassign = (iv) => {
    setEditTarget(null);
    setReassignFromId(iv.id);
    setForm({
      candidateId:   iv.candidateId,
      interviewerId: "", // force an explicit pick — never silently reuse who just declined
      scheduledDate: iv.scheduledDate,
      scheduledTime: iv.scheduledTime,
      duration:      iv.duration || 60,
      meetLink:      "",
      round:         iv.round     || "",
      notes:         iv.notes     || "",
      templateId:    iv.templateId || "",
    });
    setShowModal(true);
  };

  // A Partially Completed interview is never resumed/rescheduled in place —
  // no more carrying feedback forward or cross-linking sessions. "Schedule
  // a Meet" just opens a completely fresh Schedule Interview form,
  // pre-filled with the same candidate/template/round for convenience but
  // otherwise fully editable, with editTarget/reassignFromId both left
  // null — so Save takes the plain "create a brand-new, unrelated
  // interview" path. The Partially Completed record itself is never
  // touched and keeps showing exactly as it is, permanently.
  const openScheduleFreshMeet = (iv) => {
    setEditTarget(null);
    setReassignFromId(null);
    setForm({
      candidateId:   iv.candidateId,
      interviewerId: iv.interviewerId,
      scheduledDate: "",
      scheduledTime: "",
      duration:      iv.duration || 60,
      meetLink:      "",
      round:         iv.round     || "",
      notes:         iv.notes     || "",
      templateId:    iv.templateId || "",
    });
    setShowModal(true);
  };

  const handleSave = async () => {
    if (!form.candidateId || !form.interviewerId || !form.scheduledDate || !form.scheduledTime || !form.duration || !form.round)
      return setToast({ message: "Fill in all required fields.", type: "error" });
    // Only blocks an actual NEW move into the past — editing an interview
    // that's already in the past (fixing its duration, notes, round, etc.
    // after it happened) without touching its date/time must stay allowed,
    // or an admin could never correct a mistake on anything once its own
    // scheduled time has passed. Still blocks moving it to a DIFFERENT past
    // date/time, same as creating a brand-new interview in the past.
    const dateTimeChanged = !editTarget || editTarget.scheduledDate !== form.scheduledDate || editTarget.scheduledTime !== form.scheduledTime;
    if (dateTimeChanged) {
      const chosenStart = parseInterviewStart(form.scheduledDate, form.scheduledTime);
      if (chosenStart && chosenStart < new Date())
        return setToast({ message: "Cannot schedule an interview in the past — please pick a future date and time.", type: "error" });
    }

    setSaving(true);
    try {
      await ensureRoundExists(form.round, rounds);
      const candidate   = candidates.find(c => c.id === form.candidateId);
      const interviewer = interviewers.find(u => u.id === form.interviewerId);
      const template    = templates.find(t => t.id === form.templateId);
      const data = {
        ...form,
        candidateName:    candidate?.name         || "",
        candidateEmail:   candidate?.email        || "",
        roleAppliedFor:   candidate?.roleAppliedFor || "",
        resumeLink:       candidate?.resumeLink   || "",
        interviewerEmail: interviewer?.email      || "",
        interviewerName:  interviewer?.displayName || interviewer?.email || "",
        codingProblems:   (template?.questions?.coding  || []).slice(0, template?.codingProblems || 2),
        theorySubject:    (template?.questions?.theory  || []).join(", "),
        templateName:     template?.name || "",
      };

      if (editTarget) {
        const candidateChanged   = editTarget.candidateId   !== form.candidateId;
        const interviewerChanged = editTarget.interviewerId !== form.interviewerId;
        const dateChanged        = editTarget.scheduledDate !== form.scheduledDate;
        const timeChanged        = editTarget.scheduledTime !== form.scheduledTime;
        const durationChanged    = (editTarget.duration || 60)   !== (form.duration || 60);
        const roundChanged       = (editTarget.round || "")      !== (form.round || "");
        const templateChanged    = (editTarget.templateId || "") !== (form.templateId || "");
        const notesChanged       = (editTarget.notes || "")      !== (form.notes || "");
        const anyChanged = candidateChanged || interviewerChanged || dateChanged || timeChanged ||
          durationChanged || roundChanged || templateChanged || notesChanged;
        const calendarRelevantChange = candidateChanged || interviewerChanged || dateChanged || timeChanged || durationChanged;

        if (!anyChanged) {
          setToast({ message: "No changes to save." });
          setShowModal(false);
          setSaving(false);
          return;
        }

        // Swapping the panelist needs a reason — same idea as Cancel
        // Interview's reason prompt (handleCancel below): a plain "you've
        // been reassigned" email with no explanation reads like something
        // went wrong on the outgoing panelist's end even when it's purely
        // operational (a scheduling conflict, load balancing, etc.). Asked
        // up front, before anything is actually touched, so cancelling the
        // prompt leaves the interview completely untouched.
        let interviewerChangeReason = "";
        if (interviewerChanged) {
          const promptText = window.prompt(
            `Reassigning from ${editTarget.interviewerName || editTarget.interviewerEmail || "the current panelist"} to ${interviewer?.displayName || interviewer?.email || "the new panelist"}.\n\nReason (recorded on the outgoing panelist's own record):`
          );
          if (promptText === null) { setSaving(false); return; }
          if (!promptText.trim()) {
            setToast({ message: "A reason is required to reassign the interviewer.", type: "error" });
            setSaving(false);
            return;
          }
          interviewerChangeReason = promptText.trim();
        }

        // Reassigning away from a panelist on an interview still genuinely
        // in flight (or a self-booked one, which skips Accept/Decline
        // entirely and lives at "scheduled" the whole time) is handled as
        // a full cancel-of-the-old + create-of-the-new, not an in-place
        // swap — so the outgoing panelist keeps a permanent "Cancelled"
        // record of their own (with the reason above) in their My
        // Interviews instead of the interview just silently vanishing from
        // their list the instant someone else takes it over. Mirrors the
        // dedicated "Reassign Interviewer" action already used for
        // declined interviews (openReassign) — this reaches the same
        // outcome from the plain Edit modal too. A correction of WHO ran a
        // terminal (completed/cancelled/declined/no-show) interview is a
        // data fix, not a live handoff, so that case keeps the old simple
        // in-place update below instead.
        const isLiveReassignment = interviewerChanged && (
          editTarget.bookingSource === "self_book"
            ? editTarget.status === "scheduled"
            : ["scheduled", "pending_acceptance"].includes(editTarget.status)
        );

        if (isLiveReassignment) {
          try {
            await freeSlotsForInterview(editTarget.interviewerId, editTarget.scheduledDate, editTarget.scheduledTime, editTarget.duration).catch(() => {});
            await bookSlotsForInterview(form.interviewerId, form.scheduledDate, form.scheduledTime, form.duration, editTarget.id).catch(() => {});

            if (editTarget.eventId && APPS_SCRIPT_URL) {
              await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, { action: "cancel", eventId: editTarget.eventId }).catch(() => {});
            }
            await markInterviewCancelled(editTarget.id, { reason: interviewerChangeReason, cancelledBy: "admin" });
            // In-app notification for the outgoing panelist, not just the
            // "removed" email further below — same reasoning as every
            // other cancel path (see cancelInterviewByCandidate and
            // handleCancel above): an email is easy to miss, and this is
            // what makes the Cancelled record on their own My Interviews
            // actually discoverable instead of just quietly sitting there.
            const outgoingInterviewerId = resolveInterviewerUserId(editTarget.interviewerId, editTarget.interviewerEmail);
            if (outgoingInterviewerId) {
              createNotification({
                type:           "interview_cancelled",
                recipientId:    outgoingInterviewerId,
                recipientEmail: editTarget.interviewerEmail,
                interviewId:    editTarget.id,
                candidateName:  editTarget.candidateName,
                message:        `Your interview with ${editTarget.candidateName || "a candidate"} on ${formatDate(editTarget.scheduledDate)} at ${formatTimeLabel(editTarget.scheduledTime)} was cancelled. Reason: ${interviewerChangeReason}`,
                status:         "unread",
              }).catch(() => {});
            }

            // Self-booked interviews skip Accept/Decline entirely — the
            // candidate already confirmed this exact slot themselves (see
            // confirmSelfBooking in booking.service.js), so the
            // replacement has to land already "scheduled" with its own
            // Meet link right away instead of sitting at
            // pending_acceptance waiting on the new interviewer to log in.
            // Otherwise the candidate's confirmed booking (now invisible
            // as a reassignedTo record on StudentDashboardPage) would be
            // stranded with no working link until someone accepts — the
            // exact disruption reassigning the panelist shouldn't cause.
            const isSelfBookReassign = editTarget.bookingSource === "self_book";

            // A fresh record for the new panelist. For an admin-scheduled
            // interview this is the normal "Schedule Interview" shape —
            // pending_acceptance, Meet link once accepted/invited. For a
            // self-booked one it's forced straight to "scheduled" above.
            // `data.meetLink` is the OLD (now-cancelled) event's link,
            // carried over from the edit form — it must NOT follow onto
            // the new doc, or scheduleInterviewMeet/accept would see it
            // already "has a link" and skip creating a real one.
            const { meetLink: _staleMeetLink, ...newInterviewData } = data;
            const newId = await createInterview({
              ...newInterviewData,
              ...(isSelfBookReassign ? { status: "scheduled" } : {}),
              createdBy: currentUser.uid,
              reassignedFrom: editTarget.id,
            });
            await updateInterview(editTarget.id, { reassignedTo: newId }).catch(() => {});

            if (isSelfBookReassign) {
              await scheduleInterviewMeet(newId).catch(() => {});
              if (form.interviewerId) {
                createNotification({
                  type:           "interview_approval",
                  recipientId:    form.interviewerId,
                  recipientEmail: data.interviewerEmail,
                  interviewId:    newId,
                  candidateName:  data.candidateName,
                  message:        `You have a new interview with ${data.candidateName || "a candidate"} on ${formatDate(form.scheduledDate)} at ${formatTimeLabel(form.scheduledTime)}.`,
                  status:         "unread",
                }).catch(() => {});
              }
            } else if (form.interviewerId) {
              createNotification({
                type:           "interview_approval",
                recipientId:    form.interviewerId,
                recipientEmail: data.interviewerEmail,
                interviewId:    newId,
                candidateName:  data.candidateName,
                message:        `You have a new interview with ${data.candidateName || "a candidate"} on ${formatDate(form.scheduledDate)} at ${formatTimeLabel(form.scheduledTime)} — please Accept or Decline.`,
                status:         "unread",
              }).catch(() => {});
              if (APPS_SCRIPT_URL && data.interviewerEmail) {
                callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
                  action:  "sendEmail",
                  subject: "Action Required: Interview Assigned",
                  body:
                    `Hi ${data.interviewerName || "there"},\n\nYou have a new interview scheduled:\n\n` +
                    `Candidate: ${data.candidateName || "—"}\nRound: ${form.round}\n` +
                    `Date: ${formatDate(form.scheduledDate)}\nTime: ${formatTimeLabel(form.scheduledTime)}\n\n` +
                    `Please log in to accept or decline:\n${window.location.origin}/interviewer/interviews/${newId}\n\n` +
                    `Thank you.`,
                  recipients: [{ email: data.interviewerEmail, name: data.interviewerName || data.interviewerEmail }],
                }).catch(() => {});
              }
            }

            // Candidate never sees WHO their interviewer is (same privacy
            // stance as the booking flow itself) — only worth telling them
            // if the date/time ALSO moved in this same save.
            if ((dateChanged || timeChanged) && data.candidateEmail && APPS_SCRIPT_URL) {
              callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
                action:  "sendEmail",
                subject: `Interview Updated: ${form.round || "Interview"}`,
                body:
                  `Hi ${data.candidateName},\n\nThis interview has been updated:\n\n` +
                  `Round: ${form.round}\nDate: ${formatDate(form.scheduledDate)}\nTime: ${formatTimeLabel(form.scheduledTime)}\n\n— NxtWave Team`,
                recipients: [{ email: data.candidateEmail, name: data.candidateName }],
              }).catch(() => {});
            }

            await logInterviewHistory(editTarget.id, {
              changes: [{ field: "interviewerId", label: "Interviewer", from: editTarget.interviewerName, to: data.interviewerName }],
              changedBy: currentUser.uid,
              changedByName: userProfile?.displayName || userProfile?.email || currentUser.email || "Admin",
              calendarSyncStatus: "not_applicable",
              notificationStatus: "sent",
              reassignReason: interviewerChangeReason,
            }).catch(() => {});

            setToast({ message: isSelfBookReassign
              ? "Reassigned — the outgoing panelist's record now shows Cancelled, the new panelist has a confirmed Meet link, and the candidate's booking wasn't affected."
              : "Reassigned — the outgoing panelist's record now shows Cancelled, and the new panelist has been notified."
            });
            setShowModal(false);
          } catch (e) {
            setToast({ message: e.message, type: "error" });
          }
          setSaving(false);
          return;
        }

        if (dateChanged || timeChanged || interviewerChanged) {
          await freeSlotsForInterview(editTarget.interviewerId, editTarget.scheduledDate, editTarget.scheduledTime, editTarget.duration).catch(() => {});
          await bookSlotsForInterview(form.interviewerId, form.scheduledDate, form.scheduledTime, form.duration, editTarget.id).catch(() => {});
        }

        // A previous reopenNoShow/Cancelled/DroppedOff stamped
        // feedbackDeadlineBaseDate to that reopen date — if this save ALSO
        // moves the interview to a new date, that stale base date must not
        // survive, or feedback for a now-future interview gets judged
        // against a long-past date and shows "Feedback Overdue" before the
        // interview has even happened. See feedbackDeadlineBaseDate's own
        // comment in utils/feedbackDeadline.js.
        if (dateChanged && editTarget.feedbackDeadlineBaseDate) {
          data.feedbackDeadlineBaseDate = deleteField();
        }

        await updateInterview(editTarget.id, data);

        let calendarSyncStatus = "not_applicable";
        let calendarSyncError  = "";
        let notificationStatus = "not_applicable";

        // What the interview's status is AFTER this save (data.status is
        // only set above, by the reassignment branch — otherwise it's
        // whatever editTarget.status already was).
        const resultingStatus = data.status || editTarget.status;

        if (calendarRelevantChange && APPS_SCRIPT_URL) {
          // Re-read the interview's CURRENT eventId rather than trusting
          // editTarget — that's just a snapshot from when this modal was
          // opened. If the interviewer accepted (auto-creating their own
          // Meet) while this modal sat open, editTarget would still say "no
          // meet yet" and blindly creating one here would produce a second,
          // duplicate Calendar event for the same interview.
          const current = await getInterview(editTarget.id).catch(() => null);
          const currentEventId = current?.eventId || editTarget.eventId;

          if (currentEventId) {
            // Reschedule the EXISTING Calendar event/Meet space in place —
            // never delete+recreate, so the same Meet link stays associated
            // with this interview (single source of truth, no duplicates).
            // Retried up to 3x — Apps Script occasionally returns a
            // transient "An error occurred" Google-side glitch unrelated to
            // the request itself (confirmed earlier via its own Executions
            // log showing calls completing normally); safe to retry here
            // specifically because "reschedule" just re-patches the SAME
            // event to the SAME target state each time, never creating a
            // duplicate or a second side effect.
            const rescheduleArgs = {
              action:              "reschedule",
              eventId:             currentEventId,
              date:                form.scheduledDate,
              startTime:           form.scheduledTime,
              durationMinutes:     form.duration || 60,
              candidateEmail:      data.candidateEmail,
              candidateName:       data.candidateName,
              interviewerEmail:    data.interviewerEmail,
              interviewerName:     data.interviewerName,
              round:               form.round,
              prevCandidateEmail:  candidateChanged   ? editTarget.candidateEmail   : "",
              prevInterviewerEmail: interviewerChanged ? editTarget.interviewerEmail : "",
            };
            try {
              let lastErr;
              for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                  await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, rescheduleArgs);
                  lastErr = null;
                  break;
                } catch (e) {
                  lastErr = e;
                  if (attempt < 3) await new Promise(r => setTimeout(r, 1500 * attempt));
                }
              }
              if (lastErr) throw lastErr;
              calendarSyncStatus = "synced";
            } catch (e) {
              calendarSyncStatus = "failed";
              calendarSyncError  = e.message || String(e);
              console.error("Calendar reschedule failed:", e);
            }
          } else if (resultingStatus !== "pending_acceptance") {
            // No Meet has ever been created for this interview, and nobody
            // still needs to Accept it (e.g. a scheduled interview whose
            // time/duration just changed) — create one now instead of
            // leaving it for whatever happens to trigger scheduling next.
            // scheduleInterviewMeet takes a Firestore lock first, so even if
            // something else races it, only one side ever creates an event.
            try {
              const result = await scheduleInterviewMeet(editTarget.id);
              calendarSyncStatus = (result.meetLink || result.alreadyScheduled || result.inProgress) ? "synced" : "failed";
            } catch (e) {
              calendarSyncStatus = "failed";
              calendarSyncError  = e.message || String(e);
              console.error("Meet creation on edit failed:", e);
            }
          }
          // else: still pending_acceptance (e.g. this edit just reassigned
          // the panelist) — the Meet is deliberately left for THEM to
          // create by clicking Accept, same as a brand-new interview. A
          // Meet appearing here before they've agreed to the assignment is
          // what made "it shows a Meet but still says Pending Acceptance"
          // look like a bug — it's the same interview correctly waiting on
          // its new panelist, not evidence they already accepted.
        }

        // Notify whoever's affected: current candidate/interviewer of the
        // update, plus anyone who was just removed from the interview.
        try {
          const recipients = [];
          // Candidate never sees WHO their interviewer is (same privacy
          // stance as the booking flow itself — see InlineSlotPicker.jsx) —
          // a pure reassignment with the date/time untouched is invisible
          // to them and not worth an email. Still notified whenever the
          // date/time actually moves, interviewer swap or not.
          if ((dateChanged || timeChanged) && data.candidateEmail) {
            recipients.push({ email: data.candidateEmail, name: data.candidateName || "Candidate", kind: "updated" });
          }
          if ((dateChanged || timeChanged || candidateChanged) && !interviewerChanged && data.interviewerEmail) {
            recipients.push({ email: data.interviewerEmail, name: data.interviewerName || "Panelist", kind: "updated" });
          }
          if (interviewerChanged && data.interviewerEmail) {
            recipients.push({ email: data.interviewerEmail, name: data.interviewerName || "Panelist", kind: "assigned" });
          }
          if (interviewerChanged && editTarget.interviewerEmail) {
            recipients.push({ email: editTarget.interviewerEmail, name: editTarget.interviewerName || "Panelist", kind: "removed", reason: interviewerChangeReason });
          }
          if (candidateChanged && editTarget.candidateEmail) {
            recipients.push({ email: editTarget.candidateEmail, name: editTarget.candidateName || "Candidate", kind: "removed" });
          }

          if (APPS_SCRIPT_URL && recipients.length) {
            await Promise.all(recipients.map(r => callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
              action: "sendEmail",
              subject: r.kind === "removed"
                ? `Interview Update: ${form.round || "Interview"}`
                : r.kind === "assigned"
                  ? "Action Required: Interview Assigned"
                  : `Interview Updated: ${form.round || "Interview"}`,
              body: r.kind === "removed"
                ? `Hi ${r.name},\n\nThis interview has been reassigned to another panelist and is no longer on your schedule.\n\n` +
                  (r.reason ? `Reason: ${r.reason}\n\n` : "") +
                  `If you have any questions, please reach out to the interview coordination team.\n\n— NxtWave Team`
                : `Hi ${r.name},\n\nThis interview has been updated:\n\n` +
                  `Candidate: ${data.candidateName || "—"}\nRound: ${form.round}\n` +
                  `Date: ${formatDate(form.scheduledDate)}\nTime: ${formatTimeLabel(form.scheduledTime)}\n` +
                  (data.meetLink ? `Meeting Link: ${data.meetLink}\n` : "") +
                  (r.kind === "assigned"
                    ? (resultingStatus === "pending_acceptance"
                        ? `\nPlease log in to accept or decline:\n${window.location.origin}/interviewer/interviews/${editTarget.id}\n`
                        : `\nThis interview is already confirmed — no action needed from you. View it here:\n${window.location.origin}/interviewer/interviews/${editTarget.id}\n`)
                    : "") +
                  `\n— NxtWave Team`,
              recipients: [{ email: r.email, name: r.name }],
            })));
            notificationStatus = "sent";
          }
        } catch (e) {
          notificationStatus = "failed";
          console.error("Interview update notification failed:", e);
        }

        if (interviewerChanged && form.interviewerId) {
          createNotification({
            type:           "interview_approval",
            recipientId:    form.interviewerId,
            recipientEmail: data.interviewerEmail,
            interviewId:    editTarget.id,
            candidateName:  data.candidateName,
            message:        resultingStatus === "pending_acceptance"
              ? `You've been assigned to an interview with ${data.candidateName || "a candidate"} on ${formatDate(form.scheduledDate)} at ${formatTimeLabel(form.scheduledTime)} — please Accept or Decline.`
              : `You've been assigned to an interview with ${data.candidateName || "a candidate"} on ${formatDate(form.scheduledDate)} at ${formatTimeLabel(form.scheduledTime)} — already confirmed, no action needed.`,
            status:         "unread",
          }).catch(() => {});
        }

        // Keep the linked Nudge invite (if any) pointing at the same
        // booking — the Candidate Portal reads scheduleInvites, not
        // interviews directly, so this is what keeps it accurate.
        if (dateChanged || timeChanged || interviewerChanged) {
          try {
            const linkedInvite = await getScheduleInviteByInterviewId(editTarget.id);
            if (linkedInvite) {
              await updateScheduleInvite(linkedInvite.id, {
                bookedDate:          form.scheduledDate,
                bookedTime:          form.scheduledTime,
                bookedInterviewerId: form.interviewerId,
              });
            }
          } catch (e) {
            console.error("Failed to sync linked invite after interview edit:", e);
          }
        }

        await logInterviewHistory(editTarget.id, {
          changes:            buildInterviewChanges(editTarget, data),
          changedBy:          currentUser.uid,
          changedByName:      userProfile?.displayName || userProfile?.email || currentUser.email || "Admin",
          calendarSyncStatus,
          calendarSyncError,
          notificationStatus,
          ...(interviewerChangeReason ? { reassignReason: interviewerChangeReason } : {}),
        }).catch(() => {});

        if (calendarSyncStatus === "failed") {
          // A toast alone auto-dismisses after 3 seconds regardless of type
          // — far too easy to miss for a failure this consequential (the
          // real Google Calendar event is now silently out of sync with
          // what this app shows: wrong time, wrong attendee, or both).
          // alert() blocks until acknowledged, matching how other
          // must-not-miss failures are already surfaced elsewhere in this
          // app (e.g. InlineSlotPicker's booking failure).
          alert(
            `Interview details were saved here, but the actual Google Calendar event could NOT be updated automatically (${calendarSyncError}).\n\n` +
            `The calendar invite may still show the OLD time and/or panelist. Please check it directly in Google Calendar and fix it manually, ` +
            `or open this interview's Edit again, change something trivial (e.g. re-pick the same time), and Save to retry the sync.`
          );
          setToast({ message: "Interview updated, but the calendar event couldn't be synced — see the alert for what to do.", type: "error" });
        } else {
          setToast({ message: "Interview updated." });
        }
      } else {
        const id = await createInterview({
          ...data, createdBy: currentUser.uid,
          ...(reassignFromId ? { reassignedFrom: reassignFromId } : {}),
        });
        await bookSlotsForInterview(form.interviewerId, form.scheduledDate, form.scheduledTime, form.duration, id).catch(() => {});

        // Cross-link the declined interview to this new one — purely for
        // admin visibility (see the note under its Declined badge). Its own
        // status/declineReason are left completely untouched, so the
        // original interviewer keeps a permanent, accurate record of their
        // decline instead of it disappearing the moment someone else is
        // assigned.
        if (reassignFromId) {
          await updateInterview(reassignFromId, { reassignedTo: id }).catch(() => {});
        }

        // New interview needs the interviewer's Accept/Decline — notify them
        if (form.interviewerId) {
          createNotification({
            type:           "interview_approval",
            recipientId:    form.interviewerId,
            recipientEmail: data.interviewerEmail,
            interviewId:    id,
            candidateName:  data.candidateName,
            message:        `You have a new interview with ${data.candidateName || "a candidate"} on ${formatDate(form.scheduledDate)} at ${formatTimeLabel(form.scheduledTime)} — please Accept or Decline.`,
            status:         "unread",
          }).catch(() => {});
          if (APPS_SCRIPT_URL && data.interviewerEmail) {
            callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
              action:  "sendEmail",
              subject: "Action Required: Interview Assigned",
              body:
                `Hi ${data.interviewerName || "there"},\n\nYou have a new interview scheduled:\n\n` +
                `Candidate: ${data.candidateName || "—"}\nRound: ${form.round}\n` +
                `Date: ${formatDate(form.scheduledDate)}\nTime: ${formatTimeLabel(form.scheduledTime)}\n` +
                (data.meetLink ? `Meeting Link: ${data.meetLink}\n` : "") +
                `\nPlease log in to accept or decline:\n${window.location.origin}/interviewer/interviews/${id}\n\n` +
                `Thank you.`,
              recipients: [{ email: data.interviewerEmail, name: data.interviewerName || data.interviewerEmail }],
            }).catch(() => {});
          }
        }

        setToast({ message: reassignFromId ? "Reassigned — the new interviewer has been notified." : "Interview scheduled." });
        setReassignFromId(null);
      }
      setShowModal(false);
    } catch (e) { setToast({ message: e.message, type: "error" }); }
    setSaving(false);
  };

  // ── Send calendar invite ────────────────────────────────────────────────────

  // scheduleStartedAt is stamped while an event is being created and cleared
  // when done; older than the 3-minute lock means it gave up.
  const isScheduleInFlight = (iv) =>
    !!iv.scheduleStartedAt && !iv.eventId && !iv.meetLink
    && Date.now() - new Date(iv.scheduleStartedAt).getTime() < 3 * 60 * 1000;

  const sendInvite = async (iv) => {
    setInviting(s => ({ ...s, [iv.id]: true }));
    setSendInviteFailed(s => ({ ...s, [iv.id]: false }));
    try {
      // Locked so it refuses a second event while one is already being
      // created (or was, via the interviewer's Accept); Apps Script saves
      // the link onto the interview itself, so it shows up here live.
      const result = await scheduleInterviewMeet(iv.id);

      if (result.inProgress) {
        setToast({ message: "An invite is already being created for this interview — the Meet link will appear here within a minute.", type: "info" });
      } else if (result.alreadyScheduled) {
        setToast({ message: "This interview already has an invite — nothing new was created.", type: "info" });
      } else if (!result.meetLink) {
        setToast({ message: "Calendar invite created, but Google hasn't finished creating its Meet link yet. Use \"Refresh Meet Link\" from this row's menu in a minute.", type: "info" });
      } else if (result.hostManagementWarning) {
        console.error("Host management warning:", result.hostManagementWarning);
        setToast({ message: "Invite sent, but couldn't enable panelist recording access — see browser console for details.", type: "info" });
      } else {
        setToast({ message: "Calendar invite sent! Meet link saved." });
      }
    } catch (e) {
      setSendInviteFailed(s => ({ ...s, [iv.id]: true }));
      setToast({
        message: `Couldn't confirm the invite went through (${e.message}). If the Calendar event was still created, the Meet link will appear here on its own within a minute or two. If it doesn't, use "Add Meet Link Manually" from the row's menu rather than sending again, to avoid a duplicate.`,
        type: "error",
      });
    }
    setInviting(s => ({ ...s, [iv.id]: false }));
  };

  // ── Transcript ───────────────────────────────────────────────────────────────

  // Shared by the "Transcript" click-to-open button and the kebab's copy
  // icon — resolves (and caches into Firestore) the transcript link on
  // demand instead of requiring it to already be stored, so the copy icon
  // can show up for every completed interview, not just ones the sweep has
  // already reached.
  const resolveTranscriptUrl_ = async (iv) => {
    if (iv.transcriptUrl) return iv.transcriptUrl;
    if (!iv.eventId && !iv.meetLink) {
      const err = new Error("No Meet link/event on this interview — nothing to look up.");
      err.status = "no_link";
      throw err;
    }
    const result = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action:       "getTranscript",
      eventId:      iv.eventId || "",
      meetLink:     iv.meetLink || "",
      recallBotId:  iv.recallBotId || "",
      candidateName: iv.candidateName,
    });
    if (result?.status === "ready" && result.transcriptUrl) {
      await updateInterview(iv.id, { transcriptUrl: result.transcriptUrl });
      return result.transcriptUrl;
    }
    const err = new Error(result?.message || result?.error || "Transcript not available for this interview.");
    err.status = result?.status || "error";
    throw err;
  };

  const handleViewTranscript = async (iv) => {
    setTranscriptLoading(s => ({ ...s, [iv.id]: true }));
    try {
      const url = await resolveTranscriptUrl_(iv);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      if (e.status === "processing") {
        setToast({ message: e.message, type: "info" });
      } else {
        setToast({ message: "Couldn't open transcript: " + e.message, type: "error" });
      }
    }
    setTranscriptLoading(s => ({ ...s, [iv.id]: false }));
  };

  // ── Meet Recording ───────────────────────────────────────────────────────────

  // Same pattern as resolveTranscriptUrl_ above — used by both the click-to-
  // open button and the kebab's copy icon.
  const resolveRecordingUrl_ = async (iv) => {
    if (iv.meetingRecordingUrl) return iv.meetingRecordingUrl;
    if (!iv.eventId && !iv.meetLink) {
      const err = new Error("No Meet link/event on this interview — nothing to look up.");
      err.status = "no_link";
      throw err;
    }
    const result = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action:        "getRecording",
      eventId:       iv.eventId || "",
      meetLink:      iv.meetLink || "",
      recallBotId:   iv.recallBotId || "",
      transcriptUrl: iv.transcriptUrl || "",
    });
    if (result?.status === "ready" && result.recordingUrl) {
      await updateInterview(iv.id, { meetingRecordingUrl: result.recordingUrl });
      return result.recordingUrl;
    }
    const err = new Error(result?.message || result?.error || "Recording not available for this interview.");
    err.status = result?.status || "error";
    throw err;
  };

  const handleViewRecording = async (iv) => {
    setRecordingLoading(s => ({ ...s, [iv.id]: true }));
    try {
      const url = await resolveRecordingUrl_(iv);
      window.open(url, "_blank", "noopener");
    } catch (e) {
      if (e.status === "processing" || e.status === "not_found") {
        setToast({ message: e.message, type: "info" });
      } else {
        setToast({ message: "Couldn't open recording: " + e.message, type: "error" });
      }
    }
    setRecordingLoading(s => ({ ...s, [iv.id]: false }));
  };

  // ── AI Report ────────────────────────────────────────────────────────────────

  // Deliberately does NOT run the recording/transcript discovery chain
  // (Calendar attachment scan, Meet API fallback, etc.) from a click — that's
  // slow (the "up to a minute" spinner the user was seeing even when the
  // transcript wasn't ready yet) and is already the background sweep's job
  // (see aiReportPending in src/api/interviews.ts / sweepRecordingsPipeline_
  // in Code.gs, which runs every 15 minutes and populates iv.transcriptUrl +
  // iv.aiReport automatically). This only ever does two things: show a
  // cached report instantly, or — once a transcript is already known —
  // make the single (fast) Gemini call to generate one. If no transcript is
  // cached yet, it reports status immediately with no network call at all.
  const handleViewAiReport = async (iv) => {
    setAiReportTarget(iv);
    setAiReportStatus(null);
    if (iv.aiReport) return; // already cached — modal renders it directly

    if (!iv.transcriptUrl) {
      if (!iv.eventId && !iv.meetLink) {
        setToast({ message: "No Meet link/event on this interview — nothing to analyze.", type: "error" });
        setAiReportTarget(null);
        return;
      }
      setAiReportStatus({
        status: "processing",
        message: "Transcript not ready yet — the report will be generated automatically once it's available. Check back in a few minutes.",
      });
      return;
    }

    setAiReportLoading(true);
    try {
      const result = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
        action:         "generateAiReport",
        transcriptUrl:  iv.transcriptUrl,
        candidateName:  iv.candidateName,
        round:          iv.round || iv.templateName || "Interview",
        templateName:   iv.templateName || "",
      });
      if (result?.status === "ready" && result.report) {
        const aiReport = { ...result.report, generatedAt: new Date().toISOString() };
        await updateInterview(iv.id, { aiReport });
        setAiReportTarget({ ...iv, aiReport });
      } else if (result?.status === "processing" || result?.status === "not_found") {
        setAiReportStatus({ status: result.status, message: result.message });
      } else {
        throw new Error(result?.message || result?.error || "No report returned.");
      }
    } catch (e) {
      // Keep the modal open instead of closing it — this is usually Gemini's
      // daily quota being exhausted (429 RESOURCE_EXHAUSTED), and closing
      // the modal here meant "Generate with Claude" was never reachable:
      // that fallback button only renders when `status` is set, which never
      // happened on this path before.
      setAiReportStatus({ status: "error", message: e.message });
    }
    setAiReportLoading(false);
  };

  const handleRegenerateAiReport = async () => {
    if (!aiReportTarget) return;
    const iv = { ...aiReportTarget, aiReport: undefined };
    await handleViewAiReport(iv);
  };

  // Re-reads the interview from the live `interviews` list (not the stale
  // snapshot captured when the modal opened) so "Check Again" actually picks
  // up a transcriptUrl the background sweep found in the meantime.
  const handleRetryAiReport = () => {
    if (!aiReportTarget) return;
    const latest = interviews.find(x => x.id === aiReportTarget.id) || aiReportTarget;
    handleViewAiReport(latest);
  };

  // Shared core, used by both the single-interview button (below) and the
  // bulk "Generate Missing AI Reports" action — fetches the transcript TEXT
  // via Apps Script's "getTranscriptText" action (it already has read
  // access to the Google Doc; this app has no Google credentials of its
  // own) and turns it into a report via /api/generate-ai-report, then
  // writes it onto the interview. Throws (caller decides how to surface
  // the failure) rather than swallowing it, so the bulk loop can tell
  // "no transcript yet" apart from "Claude call failed" per interview.
  const generateClaudeReportFor = async (iv) => {
    const transcriptUrl = await resolveTranscriptUrl_(iv);
    const textResult = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action: "getTranscriptText",
      transcriptUrl,
    });
    if (textResult?.status !== "ready" || !textResult.text) {
      const err = new Error(textResult?.message || textResult?.error || "Couldn't read the transcript's text content.");
      err.noTranscript = true;
      throw err;
    }

    const idToken = await currentUser.getIdToken();
    const res = await fetch("/api/generate-ai-report", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        transcriptText: textResult.text,
        candidateName:  iv.candidateName,
        round:          iv.round || iv.templateName || "Interview",
        templateName:   iv.templateName || "",
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json?.message || `HTTP ${res.status}`);

    const aiReport = { ...json.report, generatedAt: new Date().toISOString() };
    await updateInterview(iv.id, { aiReport });
    return aiReport;
  };

  // Alternate generator alongside the Gemini path above (handleViewAiReport)
  // — for a report that never showed up (transcript came through but Gemini
  // never produced one — e.g. Gemini's own daily quota got exhausted — or
  // an admin just wants a second take).
  const handleGenerateWithClaude = async (ivArg) => {
    const iv = ivArg || aiReportTarget;
    if (!iv) return;
    setAiReportLoading(true);
    setAiReportStatus(null);
    try {
      const aiReport = await generateClaudeReportFor(iv);
      setAiReportTarget({ ...iv, aiReport });
    } catch (e) {
      setToast({ message: "Couldn't generate report with Claude: " + e.message, type: "error" });
    }
    setAiReportLoading(false);
  };

  // Safety-net manual trigger — the nightly sweep (cron/generate-ai-reports.js)
  // is the PRIMARY path, generating this automatically once a completed
  // interview's transcript is ready, for any interview whose template has
  // an auditRubricKey assigned. This exists for when that hasn't happened
  // yet (transcript came in late, the sweep errored) or an admin wants to
  // regenerate. Shares /api/generate-ai-report (reportType: "panelist")
  // rather than a separate endpoint — see that file's own comment on why.
  const generatePanelistAuditFor = async (iv) => {
    const template = templates.find(t => t.id === iv.templateId);
    const rubricKey = template?.auditRubricKey;
    if (!rubricKey) {
      throw new Error("This interview's template has no Panelist Audit Rubric assigned (Templates → Lifecycle).");
    }
    const transcriptUrl = await resolveTranscriptUrl_(iv);
    const textResult = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action: "getTranscriptText",
      transcriptUrl,
    });
    if (textResult?.status !== "ready" || !textResult.text) {
      const err = new Error(textResult?.message || textResult?.error || "Couldn't read the transcript's text content.");
      err.noTranscript = true;
      throw err;
    }

    // Same "last 2 of this SAME panelist's own past audits" lookback as the
    // sweep (see getPriorFindingsForPanelist in api/_lib/aiReportSweep.js),
    // done client-side here since this is a one-off admin-triggered call.
    const priorInterviews = await getInterviewerInterviews(iv.interviewerEmail || "");
    const priorFindings = priorInterviews
      .filter(x => x.id !== iv.id && x.status === "completed" && x.panelistAudit)
      .sort((a, b) => (b.scheduledDate || "").localeCompare(a.scheduledDate || ""))
      .slice(0, 2)
      .flatMap(x => {
        const audit = x.panelistAudit;
        return [
          ...(audit.criticalFindings || []).map(f => `[Critical, ${x.scheduledDate}] ${f.issue}`),
          ...(audit.remarks || []).filter(r => r.severity === "fix").map(r => `[Fix, ${x.scheduledDate}] ${r.area}: ${r.remark}`),
        ];
      });

    const idToken = await currentUser.getIdToken();
    const res = await fetch("/api/generate-ai-report", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({
        reportType:    "panelist",
        transcriptText: textResult.text,
        rubricKey,
        panelistName:  iv.interviewerName,
        panelistEmail: iv.interviewerEmail,
        round:         iv.round || iv.templateName || "Interview",
        templateName:  iv.templateName || "",
        priorFindings,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) throw new Error(json?.message || `HTTP ${res.status}`);

    const panelistAudit = { ...json.panelistAudit, generatedAt: new Date().toISOString() };
    await updateInterview(iv.id, { panelistAudit });
    return panelistAudit;
  };

  const handleGeneratePanelistAudit = async (ivArg) => {
    const iv = ivArg || panelistAuditTarget;
    if (!iv) return;
    setPanelistAuditLoading(true);
    try {
      const panelistAudit = await generatePanelistAuditFor(iv);
      setPanelistAuditTarget({ ...iv, panelistAudit });
    } catch (e) {
      setToast({ message: "Couldn't generate panelist audit: " + e.message, type: "error" });
    }
    setPanelistAuditLoading(false);
  };

  // Runs server-side (see /api/generate-ai-reports-bulk.js), scanning the
  // last 14 days of completed interviews regardless of the admin's current
  // page filters (date range, interviewer, vendor, etc.) — this used to
  // sweep the client-side `filtered` array one interview at a time, which
  // meant it silently missed anything outside whatever date range happened
  // to be selected on screen.
  const handleBulkGenerateAiReports = async () => {
    if (!window.confirm("Generate AI reports with Claude for completed interviews missing one from the last 14 days? This can take a few minutes — please don't close this tab while it runs.")) return;

    setBulkAiGenerating(true);
    let totalSucceeded = 0, totalNoTranscript = 0, totalFailed = 0, firstError = null, noProgressRounds = 0;
    let quotaExceeded = false, quotaSkipped = 0;
    try {
      const idToken = await currentUser.getIdToken();
      // The endpoint only processes a handful of interviews per call (see
      // the maxPerRun comment in generate-ai-reports-bulk.js) so each
      // request comfortably finishes inside Vercel's function time limit —
      // a single big request used to get killed mid-batch by Vercel itself
      // once Claude's per-interview analysis time added up, which surfaced
      // client-side as an opaque "Unexpected token... is not valid JSON"
      // error. Looping here instead lets one click still clear everything.
      for (let round = 0; round < 25; round++) {
        setBulkAiProgress({ generated: totalSucceeded });
        const res = await fetch("/api/generate-ai-reports-bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json?.message || `HTTP ${res.status}`);

        totalSucceeded += json.succeeded;
        totalNoTranscript += json.noTranscript;
        totalFailed += json.failed;
        if (!firstError && json.errors?.[0]?.message) firstError = json.errors[0].message;

        // The free-tier Gemini key's daily cap — no point looping further
        // today, since every remaining interview would hit the same wall;
        // tomorrow's automatic sweep picks them up on its own.
        if (json.quotaExceeded) { quotaExceeded = true; quotaSkipped = json.quotaSkipped || 0; break; }

        if (json.attempted < 1) break; // nothing left to do
        // Stop early if two rounds in a row made zero real progress (e.g.
        // the same items keep failing for a persistent reason) instead of
        // burning through all 25 rounds reprocessing the same failures.
        noProgressRounds = json.succeeded === 0 ? noProgressRounds + 1 : 0;
        if (noProgressRounds >= 2) break;
      }

      if (quotaExceeded) {
        setToast({
          message: `${totalSucceeded} generated, then the daily AI quota was reached` +
            (quotaSkipped ? ` (~${quotaSkipped} remaining)` : "") + " — the rest will generate automatically once it resets.",
          type: totalSucceeded ? "success" : "info",
        });
      } else if (totalSucceeded + totalNoTranscript + totalFailed === 0) {
        setToast({ message: "No completed interviews in the last 14 days are missing an AI report.", type: "info" });
      } else {
        const parts = [`${totalSucceeded} generated`];
        if (totalNoTranscript) parts.push(`${totalNoTranscript} skipped (no transcript yet)`);
        if (totalFailed) parts.push(`${totalFailed} failed${firstError ? ` (${firstError})` : ""}`);
        setToast({ message: parts.join(", ") + ".", type: totalSucceeded ? "success" : "error" });
      }
    } catch (e) {
      setToast({ message: `Couldn't generate reports (${totalSucceeded} succeeded before this): ` + e.message, type: "error" });
    }
    setBulkAiProgress(null);
    setBulkAiGenerating(false);
  };

  // Same looping pattern as handleBulkGenerateAiReports above, but scoped
  // to Panelist Audits only, within the admin's CURRENTLY selected date
  // range (filterDateFrom/filterDateTo) — the nightly automatic sweep and
  // the general "Generate Missing AI Reports" button both use a fixed
  // rolling 14-day window instead, which doesn't cover an admin
  // deliberately looking further back or at a specific range.
  const handleBulkGeneratePanelistAudits = async () => {
    if (!window.confirm(`Generate Panelist Audits for every completed interview (any panelist, any program) between ${formatDate(filterDateFrom)} and ${formatDate(filterDateTo)} that's missing one? This can take a few minutes — please don't close this tab while it runs.`)) return;

    setBulkPanelistGenerating(true);
    let totalSucceeded = 0, totalNoTranscript = 0, totalFailed = 0, firstError = null, noProgressRounds = 0;
    let quotaExceeded = false, quotaSkipped = 0;
    try {
      const idToken = await currentUser.getIdToken();
      for (let round = 0; round < 25; round++) {
        setBulkPanelistProgress({ generated: totalSucceeded });
        const res = await fetch("/api/generate-ai-reports-bulk", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({ startDate: filterDateFrom, endDate: filterDateTo, panelistOnly: true }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) throw new Error(json?.message || `HTTP ${res.status}`);

        totalSucceeded += json.panelistAuditsSucceeded;
        totalFailed += json.panelistAuditsFailed;
        totalNoTranscript += json.noTranscript;
        if (!firstError && json.errors?.[0]?.message) firstError = json.errors[0].message;

        // The free-tier Gemini key's daily cap — no point looping further
        // today; tomorrow's automatic sweep picks the rest up on its own.
        if (json.quotaExceeded) { quotaExceeded = true; quotaSkipped = json.quotaSkipped || 0; break; }

        if (json.attempted < 1) break;
        noProgressRounds = (json.panelistAuditsSucceeded === 0) ? noProgressRounds + 1 : 0;
        if (noProgressRounds >= 2) break;
      }

      if (quotaExceeded) {
        setToast({
          message: `${totalSucceeded} generated, then the daily AI quota was reached` +
            (quotaSkipped ? ` (~${quotaSkipped} remaining)` : "") + " — the rest will generate automatically once it resets.",
          type: totalSucceeded ? "success" : "info",
        });
      } else if (totalSucceeded + totalNoTranscript + totalFailed === 0) {
        setToast({ message: "No completed interviews in this date range are missing a Panelist Audit.", type: "info" });
      } else {
        const parts = [`${totalSucceeded} generated`];
        if (totalNoTranscript) parts.push(`${totalNoTranscript} skipped (no transcript yet)`);
        if (totalFailed) parts.push(`${totalFailed} failed${firstError ? ` (${firstError})` : ""}`);
        setToast({ message: parts.join(", ") + ".", type: totalSucceeded ? "success" : "error" });
      }
    } catch (e) {
      setToast({ message: `Couldn't generate panelist audits (${totalSucceeded} succeeded before this): ` + e.message, type: "error" });
    }
    setBulkPanelistProgress(null);
    setBulkPanelistGenerating(false);
  };

  // Backs the "AI Report" link column in the Download Feedback export — a
  // deep link of the form /admin/interviews?aiReport=<id> opens this page
  // and auto-opens that interview's AI Report modal, instead of the export
  // needing some separately-hosted report page that doesn't exist. Falls
  // back to a single-doc fetch when the target isn't in the currently-
  // loaded date window (interviews is now date-scoped — see
  // useInterviewsInDateRange above — so an older report's interview won't
  // always be in this array).
  useEffect(() => {
    const targetId = searchParams.get("aiReport");
    if (!targetId) return;
    const iv = interviews.find(x => x.id === targetId);
    if (iv) {
      handleViewAiReport(iv);
    } else {
      getInterview(targetId)
        .then(fetched => { if (fetched) handleViewAiReport(fetched); })
        .catch(err => console.error("Failed to load interview for aiReport deep link:", err));
    }
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete("aiReport");
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, interviews]);

  // Same deep-link pattern as the aiReport one above, but for Panelist
  // Audit — lets an admin copy a link straight to one interview's audit
  // (see the kebab menu's copyValue below) and share it with another
  // admin, who just needs to be logged in and open it.
  useEffect(() => {
    const targetId = searchParams.get("panelistAudit");
    if (!targetId) return;
    const iv = interviews.find(x => x.id === targetId);
    if (iv) {
      setPanelistAuditTarget(iv);
    } else {
      getInterview(targetId)
        .then(fetched => { if (fetched) setPanelistAuditTarget(fetched); })
        .catch(err => console.error("Failed to load interview for panelistAudit deep link:", err));
    }
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete("panelistAudit");
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, interviews]);

  // ── Cancel interview (+ calendar event) ────────────────────────────────────

  const openCancelModal = (iv) => {
    setCancelTarget(iv);
    setCancelCause("");
    setCancelReasonText("");
  };

  // Replaces the old single window.prompt() — now collects a required Cause
  // (Admin/Panelist issue vs Candidate issue, see CancelInterviewModal.jsx)
  // alongside the reason. "admin_issue" first tries attemptReassignment
  // (same-slot, different interviewer) before falling through to an actual
  // cancellation; "candidate_issue" skips straight to cancelling, and —
  // unlike every other admin/interviewer cancellation — counts toward the
  // candidate's own cancel limit, since functionally it's the candidate's
  // own cancellation just performed on their behalf (see cancelCause on the
  // Interview type, and its use in candidateBlocking.js/
  // candidateTemplateStatus.js).
  const handleConfirmCancel = async () => {
    const iv = cancelTarget;
    const reason = cancelReasonText.trim();
    if (!iv || !cancelCause || !reason) return;
    setCancelling(true);
    try {
      if (cancelCause === "admin_issue") {
        const template = templates.find(t => t.id === iv.templateId);
        const reassigned = await attemptReassignment(iv, template, {
          reason, cause: "admin_issue",
          actorUid: currentUser?.uid, actorName: userProfile?.displayName || userProfile?.email || currentUser?.email || "Admin",
        }).catch(() => null);
        if (reassigned) {
          setToast({ message: `Reassigned to ${reassigned.name} instead — the candidate's booking stays as-is.` });
          setCancelTarget(null);
          setCancelling(false);
          return;
        }
      }
      if (iv.eventId) {
        await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, { action: "cancel", eventId: iv.eventId }).catch(() => {});
      }
      await markInterviewCancelled(iv.id, { reason, cancelledBy: "admin", cancelCause });
      await freeSlotsForInterview(iv.interviewerId, iv.scheduledDate, iv.scheduledTime, iv.duration).catch(() => {});

      // Candidate and interviewer get different wording — the candidate is
      // told the team will follow up to reschedule, but that line doesn't
      // belong in the interviewer's copy (they're not the one waiting on a
      // new slot), so these go as two separate sends rather than one shared
      // body for both recipients.
      const subject = `Interview Cancelled: ${iv.round || iv.templateName || "Interview"}`;
      if (APPS_SCRIPT_URL && iv.candidateEmail) {
        callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action:  "sendEmail",
          subject,
          body:
            `Hi {{name}},\n\nThe following interview has been cancelled:\n\n` +
            `Round: ${iv.round || iv.templateName || "Interview"}\n` +
            `Date: ${formatDate(iv.scheduledDate)}\nTime: ${formatTimeLabel(iv.scheduledTime)}\n` +
            `Reason: ${reason}\n\n` +
            `Please log into your dashboard and pick a new slot at your convenience — you'll find it under the Notifications tab.\n\n— NxtWave Team`,
          recipients: [{ email: iv.candidateEmail, name: iv.candidateName || "Candidate" }],
        }).catch(() => {});
      }
      if (APPS_SCRIPT_URL && iv.interviewerEmail) {
        callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action:  "sendEmail",
          subject,
          body:
            `Hi {{name}},\n\nThe following interview has been cancelled:\n\n` +
            `Candidate: ${iv.candidateName || "—"}\nRound: ${iv.round || iv.templateName || "Interview"}\n` +
            `Date: ${formatDate(iv.scheduledDate)}\nTime: ${formatTimeLabel(iv.scheduledTime)}\n\n` +
            `If you have any questions, please reach out to the interview coordination team.\n\n— NxtWave Team`,
          recipients: [{ email: iv.interviewerEmail, name: iv.interviewerName || "Panelist" }],
        }).catch(() => {});
      }

      notifyAdmins("interview_cancelled", `Interview with ${iv.candidateName} on ${formatDate(iv.scheduledDate)} was cancelled.`, iv);
      // In-app notification for the interviewer themselves, not just the
      // email above and the other admins — an email is easy to miss, and
      // nothing else told them this slot was gone until they happened to
      // revisit My Interviews and noticed it.
      const cancelledInterviewerId = resolveInterviewerUserId(iv.interviewerId, iv.interviewerEmail);
      if (cancelledInterviewerId) {
        createNotification({
          type:           "interview_cancelled",
          recipientId:    cancelledInterviewerId,
          recipientEmail: iv.interviewerEmail,
          interviewId:    iv.id,
          candidateName:  iv.candidateName,
          message:        `Your interview with ${iv.candidateName || "a candidate"} on ${formatDate(iv.scheduledDate)} at ${formatTimeLabel(iv.scheduledTime)} was cancelled. Reason: ${reason}`,
          status:         "unread",
        }).catch(() => {});
      }
      setToast({ message: "Interview cancelled and both parties notified by email." });
      setCancelTarget(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setCancelling(false);
  };

  const handleDelete = async (iv) => {
    const label = `${iv.candidateName} — ${iv.round} on ${formatDate(iv.scheduledDate)}`;
    if (!confirm(`Permanently delete interview:\n"${label}"?\n\nThis cannot be undone.`)) return;
    try {
      if (iv.eventId) {
        await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, { action: "cancel", eventId: iv.eventId }).catch(() => {});
      }
      await freeSlotsForInterview(iv.interviewerId, iv.scheduledDate, iv.scheduledTime, iv.duration).catch(() => {});
      await deleteInterview(iv.id);
      setToast({ message: "Interview deleted." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  // Fans a single in-app notification out to every active admin — same
  // "loop over admins, create one notification each" shape used for the
  // interviewer-facing interview_approval notification above.
  const notifyAdmins = (type, message, iv) => {
    usersAll
      .filter(u => u.role === "admin" && u.status === "active")
      .forEach(a => {
        createNotification({
          type,
          recipientId:    a.id,
          recipientEmail: a.email,
          interviewId:    iv.id,
          candidateName:  iv.candidateName,
          message,
          status:         "unread",
        }).catch(() => {});
      });
  };

  // A no-show interview should never carry evaluation data — if the
  // interviewer already entered (or autosaved) scores before this gets
  // clicked, markInterviewNoShow discards them along with the status
  // change, same as the interviewer's own "mark no-show" does. Warn
  // explicitly first since that's a real, irreversible loss, not just a
  // status flip.
  const handleMarkNoShow = async (iv) => {
    const hasScoring = !!(iv.feedback || iv.feedbackDraft);
    const message = hasScoring
      ? `"${iv.candidateName}" already has evaluation scores entered for this interview. Marking it as no-show will permanently discard them — a no-show can't carry a score.\n\nContinue?`
      : `Mark "${iv.candidateName}" as no-show?`;
    if (!confirm(message)) return;
    try {
      await markInterviewNoShow(iv.id);
      notifyAdmins("no_show", `${iv.candidateName} was marked as a no-show for their interview on ${formatDate(iv.scheduledDate)}.`, iv);
      setToast({ message: "Marked as no-show." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  // Admin's direct equivalent of the interviewer's own "Candidate Drop-Off"
  // button (InterviewDetail.jsx) — for when an admin is correcting the
  // record after the fact (e.g. the interviewer reported it to admin
  // directly instead of marking it themselves). Same end state: no
  // evaluation data, distinct from no-show since the candidate did join.
  const handleMarkDroppedOff = async (iv) => {
    const hasScoring = !!(iv.feedback || iv.feedbackDraft);
    const reason = window.prompt(
      (hasScoring
        ? `"${iv.candidateName}" already has evaluation scores entered for this interview. Marking it as a candidate drop-off will permanently discard them.\n\n`
        : "") + `Mark "${iv.candidateName}" as a candidate drop-off (joined, then left before anything meaningful could be evaluated)?\n\nReason:`
    );
    if (reason === null) return;
    if (!reason.trim()) { setToast({ message: "A reason is required.", type: "error" }); return; }
    try {
      await markInterviewDroppedOff(iv.id, reason.trim());
      notifyAdmins("dropped_off", `${iv.candidateName} was marked as a candidate drop-off for their interview on ${formatDate(iv.scheduledDate)}.`, iv);
      setToast({ message: "Marked as candidate drop-off." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  // Recovery for "marked no-show, but the candidate actually joined late" —
  // resets status back to scheduled so the interviewer's own attendance
  // gate reappears and they can proceed through the normal feedback flow.
  // See reopenNoShowInterview in api/interviews.ts.
  // Invite exists (eventId) but its Meet link never got saved — Google
  // creates the room a little after the event, so ask for it again.
  const handleRefreshMeetLink = async (iv) => {
    try {
      const link = await refreshMeetLink(iv.id, iv.eventId);
      setToast(link
        ? { message: "Meet link found and saved." }
        : { message: "Google hasn't produced a Meet link for this event yet — try again in a minute, or use \"Add Meet Link Manually\".", type: "info" });
    } catch (e) {
      setToast({ message: `Couldn't refresh the Meet link: ${e.message}`, type: "error" });
    }
  };

  const handleReopenNoShow = async (iv) => {
    if (!confirm(`Reopen "${iv.candidateName}"'s interview?\n\nThis clears the no-show mark so ${iv.interviewerName || "the panelist"} can confirm attendance and submit feedback.`)) return;
    try {
      await reopenNoShowInterview(iv.id);
      const reopenedInterviewerId = resolveInterviewerUserId(iv.interviewerId, iv.interviewerEmail);
      if (reopenedInterviewerId) {
        createNotification({
          type:           "feedback_reminder",
          recipientId:    reopenedInterviewerId,
          recipientEmail: iv.interviewerEmail,
          interviewId:    iv.id,
          candidateName:  iv.candidateName,
          message:        `${iv.candidateName}'s interview on ${formatDate(iv.scheduledDate)} was reopened — they joined after being marked no-show. Please confirm attendance and submit your feedback.`,
          status:         "unread",
        }).catch(() => {});
      }
      setToast({ message: "Interview reopened — the panelist can now confirm attendance and submit feedback." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  // Same recovery shape as handleReopenNoShow above, for the OTHER way a
  // conducted interview can end up with no feedback captured: the
  // candidate cancelled before the panelist got to submit it (including
  // cancelling right at/after the interview specifically to avoid a bad
  // evaluation — see reopenCancelledInterview for the full story).
  const handleReopenCancelled = async (iv) => {
    if (!confirm(`Reopen "${iv.candidateName}"'s interview?\n\nThis undoes the cancellation so ${iv.interviewerName || "the panelist"} can confirm attendance and submit feedback. There's no feedback to recover — it was never actually submitted before the cancellation wiped it — this just reopens the record so they can submit it now.`)) return;
    try {
      await reopenCancelledInterview(iv.id);
      const reopenedInterviewerId = resolveInterviewerUserId(iv.interviewerId, iv.interviewerEmail);
      if (reopenedInterviewerId) {
        createNotification({
          type:           "feedback_reminder",
          recipientId:    reopenedInterviewerId,
          recipientEmail: iv.interviewerEmail,
          interviewId:    iv.id,
          candidateName:  iv.candidateName,
          message:        `${iv.candidateName}'s interview on ${formatDate(iv.scheduledDate)} was reopened by an admin — the cancellation was undone. Please confirm attendance and submit your feedback.`,
          status:         "unread",
        }).catch(() => {});
      }
      setToast({ message: "Interview reopened — the panelist can now confirm attendance and submit feedback." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  // Same recovery shape as handleReopenNoShow/handleReopenCancelled above,
  // for "this wasn't really a drop-off, there's more to evaluate than I
  // first thought" — see reopenDroppedOffInterview for the full story.
  const handleReopenDroppedOff = async (iv) => {
    if (!confirm(`Reopen "${iv.candidateName}"'s interview?\n\nThis undoes the candidate drop-off mark so ${iv.interviewerName || "the panelist"} can confirm attendance and submit feedback.`)) return;
    try {
      await reopenDroppedOffInterview(iv.id);
      const reopenedInterviewerId = resolveInterviewerUserId(iv.interviewerId, iv.interviewerEmail);
      if (reopenedInterviewerId) {
        createNotification({
          type:           "feedback_reminder",
          recipientId:    reopenedInterviewerId,
          recipientEmail: iv.interviewerEmail,
          interviewId:    iv.id,
          candidateName:  iv.candidateName,
          message:        `${iv.candidateName}'s interview on ${formatDate(iv.scheduledDate)} was reopened by an admin — the drop-off mark was undone. Please confirm attendance and submit your feedback.`,
          status:         "unread",
        }).catch(() => {});
      }
      setToast({ message: "Interview reopened — the panelist can now confirm attendance and submit feedback." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleArchive = async (iv) => {
    try {
      await archiveInterview(iv.id);
      setToast({ message: "Interview archived." });
    } catch (e) { setToast({ message: e.message, type: "error" }); }
  };

  const handleUnarchive = async (iv) => {
    try {
      await unarchiveInterview(iv.id);
      setToast({ message: "Interview restored to active." });
    } catch (e) { setToast({ message: e.message, type: "error" }); }
  };

  // When candidateName was stored as a UUID (name/uid swap at import time),
  // resolve the real name from the candidates list for display.
  const resolvedName = (iv) => {
    if (!isUUID(iv.candidateName)) return iv.candidateName;
    const c = candidates.find(c => c.id === iv.candidateId);
    if (!c) return iv.candidateName;
    return isUUID(c.name) && c.uid ? c.uid : c.name;
  };

  // Recovery path for when "Send Invite" reported an error but the Calendar
  // event/Meet link was actually created server-side (see sendInvite's
  // catch block) — lets the admin paste the link Apps Script already made
  // instead of sending again and creating a duplicate Meet.
  const handleManualMeetLink = async (iv) => {
    const link = window.prompt(
      "Paste the Meet link for this interview from Google Calendar:",
      iv.meetLink || ""
    );
    if (!link) return;
    const trimmed = link.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      setToast({ message: "That doesn't look like a valid link (must start with http:// or https://).", type: "error" });
      return;
    }
    try {
      await updateInterview(iv.id, {
        meetLink: trimmed,
        inviteSentAt: new Date().toISOString(),
      });
      // "Your interview is confirmed, here's the join link" only makes
      // sense before the interview happens — backfilling a link onto an
      // already-completed interview (so its transcript/recording can be
      // looked up) shouldn't trigger that email.
      // Correcting a link that was already there shouldn't re-send the
      // "you're confirmed" emails — only a first-time link does.
      if (!iv.meetLink && !isDoneStatus(iv.status)) {
        await sendInviteConfirmationEmails(iv, trimmed);
        setSendInviteFailed(s => ({ ...s, [iv.id]: false }));
        setToast({ message: "Meet link saved and confirmation emails sent." });
      } else {
        setToast({ message: "Meet link saved." });
      }
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleFixName = async (iv) => {
    const correctName = resolvedName(iv);
    if (correctName === iv.candidateName) return;
    try {
      await updateInterview(iv.id, { candidateName: correctName });
      setToast({ message: "Candidate name corrected." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const openFeedback = async (iv) => {
    const tmpl = iv.templateId ? await getTemplate(iv.templateId) : null;
    setFeedbackModal({ interview: iv, template: tmpl });
  };

  // CSV import needs to detect an EXISTING interview for a candidate+
  // template regardless of when it happened, to update it instead of
  // creating a duplicate (see interviewImport.js) — the page's own
  // `interviews` is now date-scoped (see useInterviewsInDateRange above),
  // so this does its own one-off full fetch instead, rather than widening
  // the page's continuous subscription just for this occasional action.
  const handleParseCSV = async () => {
    const allInterviews = await getAllInterviews().catch(err => {
      setToast({ message: "Couldn't check existing interviews: " + err.message, type: "error" });
      return null;
    });
    if (!allInterviews) return;
    const result = parseImportCSV(csvText, candidates, interviewers, templates, allInterviews);
    if (result.globalError) { setToast({ message: result.globalError, type: "error" }); return; }
    setParsedRows(result.rows);
  };

  const handleImport = async () => {
    const validRows = parsedRows.filter(r => r.errors.length === 0);
    setImporting(true);
    const results = await Promise.all(validRows.map(async (row) => {
      try {
        const {
          candidate, interviewer, template, scheduledDate, scheduledTime, verdict, domainData, hasDomainFeedback,
          existingInterview, meetingLink, meetingRecordingLink, transcriptLink,
        } = row.resolved;
        const linkFields = {
          ...(meetingLink          ? { meetLink: meetingLink }                     : {}),
          ...(meetingRecordingLink ? { meetingRecordingUrl: meetingRecordingLink } : {}),
          ...(transcriptLink       ? { transcriptUrl: transcriptLink }             : {}),
        };

        // Row matches an interview that already exists (completed or still
        // scheduled) — update it in place instead of creating a duplicate.
        // This is how meeting/recording links get attached after the fact,
        // for both past completed interviews and upcoming scheduled ones.
        if (existingInterview) {
          if (verdict || hasDomainFeedback) {
            const { feedback, partialCompletionReason } = buildFeedbackFromCSV(template, domainData, verdict, row.raw.notes);
            const fields = { ...linkFields, feedback, candidateJoined: true };
            if (partialCompletionReason) {
              await markInterviewPartiallyCompleted(existingInterview.id, partialCompletionReason, fields);
            } else {
              await markInterviewCompleted(existingInterview.id, fields);
            }
          } else if (Object.keys(linkFields).length > 0) {
            await updateInterview(existingInterview.id, linkFields);
          }
          return { ok: true };
        }

        const interviewerEmail = interviewer?.email || row.raw.interviewerEmail;
        const interviewerName  = interviewer?.displayName || row.raw.interviewerEmail;
        const interviewerId    = interviewer?.id || "";
        const base = {
          candidateId:      candidate.id,
          candidateName:    candidate.name,
          candidateEmail:   candidate.email,
          interviewerId,
          interviewerEmail,
          interviewerName,
          templateId:       template?.id   || "",
          templateName:     template?.name || "",
          scheduledDate,
          scheduledTime,
          round:    row.raw.round,
          meetLink: meetingLink || "",
          ...(meetingRecordingLink ? { meetingRecordingUrl: meetingRecordingLink } : {}),
          ...(transcriptLink       ? { transcriptUrl: transcriptLink }             : {}),
        };
        if (verdict || hasDomainFeedback) {
          const { feedback, partialCompletionReason } = buildFeedbackFromCSV(template, domainData, verdict, row.raw.notes);
          await importCompletedInterview({ ...base, feedback }, partialCompletionReason);
        } else {
          await importScheduledInterview(base);
        }
        return { ok: true };
      } catch (e) {
        return { ok: false, msg: `Row ${row.rowNum}: ${e.message}` };
      }
    }));
    setImporting(false);
    const done   = results.filter(r => r.ok).length;
    const failed = results.filter(r => !r.ok).map(r => r.msg);
    if (failed.length) {
      setToast({ message: `${done} imported, ${failed.length} failed. Check console.`, type: "error" });
    } else {
      setToast({ message: `${done} interview${done !== 1 ? "s" : ""} imported successfully.` });
      setShowImport(false); setCsvText(""); setParsedRows(null);
    }
  };

  // ── Bulk Schedule — separate from Import from Sheet above, which stays
  // exactly as it was for bringing in already-completed interview data.
  // This always creates brand-new interviews, one real createInterview()
  // call per row (same function the single "Schedule Interview" button
  // uses — blocked-date/past-date checks, slot booking, interviewer
  // notification + email, all included), never an upsert.

  const handleParseBulkScheduleCSV = async () => {
    const allInterviews = await getAllInterviews().catch(err => {
      setToast({ message: "Couldn't check existing interviews: " + err.message, type: "error" });
      return null;
    });
    if (!allInterviews) return;
    const result = parseBulkScheduleCSV(bulkScheduleCsvText, candidates, interviewers, templates, allInterviews);
    if (result.globalError) { setToast({ message: result.globalError, type: "error" }); return; }
    setBulkScheduleParsedRows(result.rows);
    setBulkScheduleResult(null);
  };

  // Sequential, not Promise.all'd — ensureRoundExists can race itself across
  // concurrent rows naming a brand-new round, and a live "N of M" progress
  // indicator needs it anyway for a batch that can take a while.
  const handleBulkSchedule = async () => {
    const validRows = bulkScheduleParsedRows.filter(r => r.errors.length === 0);
    setBulkScheduling(true);
    let succeeded = 0;
    // Keeps the full row (not just a string) so a failure can be shown back
    // in the preview table and exported to fix+retry — a bare error string
    // gave no way to tell WHICH of e.g. 14 rows actually failed or why,
    // beyond a transient toast with only the first one.
    const failedRows = [];
    for (let i = 0; i < validRows.length; i++) {
      setBulkScheduleProgress({ done: i, total: validRows.length });
      const row = validRows[i];
      try {
        const { candidate, interviewer, template, scheduledDate, scheduledTime, duration } = row.resolved;
        await ensureRoundExists(row.raw.round, rounds);

        const data = {
          candidateId:      candidate.id,
          candidateName:    candidate.name,
          candidateEmail:   candidate.email,
          roleAppliedFor:   candidate.roleAppliedFor || "",
          resumeLink:       candidate.resumeLink || "",
          interviewerId:    interviewer.id,
          interviewerEmail: interviewer.email,
          interviewerName:  interviewer.displayName || interviewer.email,
          templateId:       template.id,
          templateName:     template.name,
          codingProblems:   (template.questions?.coding || []).slice(0, template.codingProblems || 2),
          theorySubject:    (template.questions?.theory || []).join(", "),
          scheduledDate, scheduledTime,
          duration: duration || 60,
          round:    row.raw.round,
          notes:    row.raw.notes || "",
          createdBy: currentUser.uid,
        };

        const id = await createInterview(data);
        await bookSlotsForInterview(interviewer.id, scheduledDate, scheduledTime, duration || 60, id).catch(() => {});

        createNotification({
          type:           "interview_approval",
          recipientId:    interviewer.id,
          recipientEmail: interviewer.email,
          interviewId:    id,
          candidateName:  candidate.name,
          message:        `You have a new interview with ${candidate.name || "a candidate"} on ${formatDate(scheduledDate)} at ${formatTimeLabel(scheduledTime)} — please Accept or Decline.`,
          status:         "unread",
        }).catch(() => {});
        if (APPS_SCRIPT_URL) {
          callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
            action:  "sendEmail",
            subject: "Action Required: Interview Assigned",
            body:
              `Hi ${interviewer.displayName || "there"},\n\nYou have a new interview scheduled:\n\n` +
              `Candidate: ${candidate.name || "—"}\nRound: ${row.raw.round}\n` +
              `Date: ${formatDate(scheduledDate)}\nTime: ${formatTimeLabel(scheduledTime)}\n\n` +
              `Please log in to accept or decline:\n${window.location.origin}/interviewer/interviews/${id}\n\nThank you.`,
            recipients: [{ email: interviewer.email, name: interviewer.displayName || interviewer.email }],
          }).catch(() => {});
        }

        succeeded++;
      } catch (e) {
        failedRows.push({ ...row, scheduleError: e.message });
      }
    }
    setBulkScheduleProgress(null);
    setBulkScheduling(false);
    setBulkScheduleResult({ succeeded, failedCount: failedRows.length });
    if (failedRows.length) {
      console.error("Bulk schedule failures:", failedRows.map(r => `Row ${r.rowNum}: ${r.scheduleError}`));
      setToast({ message: `${succeeded} scheduled, ${failedRows.length} failed — see details below.`, type: succeeded ? "info" : "error" });
      // Replace the preview with ONLY the failed rows, so re-clicking
      // "Schedule" retries just those instead of re-submitting the whole
      // original batch and risking a duplicate interview for every row
      // that already succeeded.
      setBulkScheduleParsedRows(failedRows);
    } else {
      setToast({ message: `${succeeded} interview${succeeded !== 1 ? "s" : ""} scheduled — panelists have been notified.` });
      setShowBulkSchedule(false); setBulkScheduleCsvText(""); setBulkScheduleParsedRows(null); setBulkScheduleResult(null);
    }
  };

  // ── Upload meeting/recording links for existing interviews ─────────────────

  const handleParseLinksCSV = async () => {
    // Same reasoning as handleParseCSV above — needs full history to match
    // existing interviews, not just the page's currently-loaded date window.
    const allInterviews = await getAllInterviews().catch(err => {
      setToast({ message: "Couldn't check existing interviews: " + err.message, type: "error" });
      return null;
    });
    if (!allInterviews) return;
    const result = parseLinksCSV(linksCsvText, candidates, templates, allInterviews);
    if (result.globalError) { setToast({ message: result.globalError, type: "error" }); return; }
    setLinksParsedRows(result.rows);
  };

  const handleImportLinks = async () => {
    const validRows = linksParsedRows.filter(r => r.errors.length === 0);
    setLinksImporting(true);
    const results = await Promise.all(validRows.map(async (row) => {
      try {
        const { existingInterview, meetingLink, meetingRecordingLink, transcriptLink, assignmentLinks } = row.resolved;
        const update = {
          ...(meetingLink          ? { meetLink: meetingLink }                     : {}),
          ...(meetingRecordingLink ? { meetingRecordingUrl: meetingRecordingLink } : {}),
          ...(transcriptLink       ? { transcriptUrl: transcriptLink }             : {}),
          // Replaces, not merges — same as every other link column here;
          // a re-upload is meant to be the new source of truth for that row.
          ...(assignmentLinks?.length ? { assignmentLinks } : {}),
        };
        await updateInterview(existingInterview.id, update);
        return { ok: true };
      } catch (e) {
        return { ok: false, msg: `Row ${row.rowNum}: ${e.message}` };
      }
    }));
    setLinksImporting(false);
    const done   = results.filter(r => r.ok).length;
    const failed = results.filter(r => !r.ok).map(r => r.msg);
    if (failed.length) {
      setToast({ message: `${done} updated, ${failed.length} failed. Check console.`, type: "error" });
      console.error("Link upload failures:", failed);
    } else {
      setToast({ message: `${done} interview${done !== 1 ? "s" : ""} updated with links.` });
      setShowUploadLinks(false); setLinksCsvText(""); setLinksParsedRows(null);
    }
  };

  const setField = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const templateProgramMap = useMemo(
    () => new Map(templates.map(t => [t.id, t.program || ""])),
    [templates]
  );
  const templateProgram = useCallback(
    (templateId) => templateProgramMap.get(templateId) || "",
    [templateProgramMap]
  );

  const archivedCount = useMemo(
    () => interviews.filter(i => i.archived === true).length,
    [interviews]
  );
  const workingSet = useMemo(
    () => interviews.filter(i => (i.archived === true) === showArchived),
    [interviews, showArchived]
  );

  const programWorkingSet = useMemo(() => workingSet.filter(i => {
    if (activeProgram === "unassigned") return !templateProgram(i.templateId);
    if (activeProgram !== "all") return templateProgram(i.templateId) === activeProgram;
    return true;
  }), [workingSet, activeProgram, templateProgram]);

  const ivrKey = (i) => i.interviewerId || i.interviewerEmail || "";
  // Every filter except the active Program tab — shared by `filtered` below
  // and by each Program tab's own count (see the tab bar further down), so
  // a Status/Date/Interviewer/Vendor/etc. filter narrows what each tab's
  // badge shows the same way it narrows the table, instead of the badges
  // staying frozen at the program's unfiltered total.
  const matchesOtherFilters = useCallback((i) => {
    if (filterStatus !== "All" && i.status !== filterStatus) return false;
    if (filterDateFrom && i.scheduledDate < filterDateFrom) return false;
    if (filterDateTo   && i.scheduledDate > filterDateTo)   return false;
    if (filterIvr      !== "All" && ivrKey(i) !== filterIvr) return false;
    // Matches the interview's OWN snapshotted vendorId (see withVendorId,
    // api/interviews.ts) — the same field the Vendor Dashboard and
    // Firestore's own security rules go by, not a live lookup of the
    // interviewer's CURRENT vendor assignment. A live lookup silently
    // diverges from the Vendor Dashboard's own counts the moment an
    // interviewer is reassigned to a different vendor (or removed), which
    // is what made this page's Vendor-filtered count disagree with
    // Interviewer Statistics for the same filters — same root cause
    // already fixed there, see InterviewerStatsPage.jsx's
    // interviewBelongsToVendor.
    if (filterVendor   !== "All" && i.vendorId !== filterVendor) return false;
    if (filterTemplates.length && !filterTemplates.includes(i.templateName)) return false;
    if (filterSource   !== "All" && i.bookingSource !== filterSource) return false;
    if (candSearch) {
      const q = candSearch.trim().toLowerCase();
      const hay = [i.candidateName, i.candidateEmail, i.candidateUid].filter(Boolean).join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }, [filterStatus, filterDateFrom, filterDateTo, filterIvr, filterVendor, filterTemplates, filterSource, candSearch]);

  // A search query bypasses the active Program tab (searches workingSet,
  // not the tab-scoped programWorkingSet) — otherwise a candidate on a
  // different tab than the one you happen to be viewing silently returns
  // zero results, which reads as "search is broken" rather than "search
  // worked, but you're on the wrong tab."
  const filtered = useMemo(() => {
    const base = candSearch.trim() ? workingSet : programWorkingSet;
    return base.filter(matchesOtherFilters);
  }, [workingSet, programWorkingSet, candSearch, matchesOtherFilters]);

  const { paged: pagedInterviews, page: ivrPage, setPage: setIvrPage, totalPages: ivrTotalPages, total: ivrTotal, pageSize: ivrPageSize } = usePagination(filtered, 10);

  // "1st Attempt"/"2nd Attempt"/... — when the SAME candidate has more
  // than one interview for the SAME template (a reschedule, or a genuine
  // retake), labels which attempt this one is instead of two same-named
  // rows looking like an unexplained duplicate. This page's own
  // `interviews` is date-range-scoped, so counting attempts from it alone
  // could miss an earlier one outside the selected window — instead, for
  // each unique (candidate, template) pair on the CURRENT page only
  // (bounded to at most `pageSize` rows, so this stays cheap), a direct
  // query fetches that pair's FULL history with no date restriction at
  // all. Only labeled when there's genuinely more than one.
  const [attemptLabelByInterviewId, setAttemptLabelByInterviewId] = useState(new Map());
  // Keyed on the actual (candidate, template) pairs present, not
  // `pagedInterviews` itself — that array gets a new reference on every
  // live Firestore update in the date range (even an unrelated interview
  // changing), which would otherwise re-run this query on every such
  // update instead of only when the pairs on this page genuinely change.
  const pairsKey = useMemo(() => {
    const keys = new Set();
    pagedInterviews.forEach(iv => { if (iv.candidateId && iv.templateId) keys.add(`${iv.candidateId}|${iv.templateId}`); });
    return [...keys].sort().join(",");
  }, [pagedInterviews]);
  useEffect(() => {
    if (!pairsKey) { setAttemptLabelByInterviewId(new Map()); return; }
    const pairs = pairsKey.split(",").map(k => { const [candidateId, templateId] = k.split("|"); return { candidateId, templateId }; });
    let cancelled = false;
    Promise.all(pairs.map(p => getInterviewsForCandidateTemplate(p.candidateId, p.templateId).catch(() => [])))
      .then(results => {
        if (cancelled) return;
        const map = new Map();
        results.forEach(list => {
          if (list.length < 2) return;
          // The attempt number only advances once an attempt actually
          // completes — a cancelled/declined booking is just a retry of
          // the SAME attempt, not a new one, so it shares that attempt's
          // number instead of bumping it. The first one in the sequence
          // still counts as attempt #1, it just doesn't get its own badge
          // (see the n > 1 check) until there's a genuine 2nd to compare it
          // against.
          let n = 1;
          list
            .slice()
            .sort(compareByInterviewDate)
            .forEach(iv => {
              if (n > 1) map.set(iv.id, ordinalLabel(n));
              if (iv.status === "completed") n++;
            });
        });
        setAttemptLabelByInterviewId(map);
      })
      .catch(() => { if (!cancelled) setAttemptLabelByInterviewId(new Map()); });
    return () => { cancelled = true; };
  }, [pairsKey]);

  // Interviewers are keyed by account ID (falls back to email for older
  // records without one), and labelled by their current name — so an email
  // change never leaves an old address showing up as the option label.
  const ivrOptions = useMemo(() => {
    const byKey = new Map();
    programWorkingSet.forEach(i => {
      const key = ivrKey(i);
      if (key && !byKey.has(key)) {
        const user = usersAll.find(u => u.id === i.interviewerId || (i.interviewerEmail && u.email === i.interviewerEmail));
        byKey.set(key, user?.displayName || i.interviewerName || user?.email || i.interviewerEmail || key);
      }
    });
    return [...byKey.entries()].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [programWorkingSet, usersAll]);

  const uniqueTemplates = useMemo(
    () => [...new Set(programWorkingSet.map(i => i.templateName))].filter(Boolean).sort(),
    [programWorkingSet]
  );

  function openFeedbackEdit(iv) {
    setFeedbackEditForm({
      overallRecommendation: iv.feedback?.overallRecommendation || "",
      comments:              iv.feedback?.comments || "",
      markCompleted:         iv.status !== "completed",
    });
    setFeedbackEditModal(iv);
  }

  async function handleSaveFeedbackEdit() {
    if (!feedbackEditModal) return;
    if (feedbackEditModal.status === "cancelled") {
      setToast({ message: "This interview is cancelled — feedback can't be added.", type: "error" });
      return;
    }
    setFeedbackEditSaving(true);
    try {
      const feedback = {
        ...(feedbackEditModal.feedback || {}),
        overallRecommendation: feedbackEditForm.overallRecommendation,
        comments:              feedbackEditForm.comments,
        submittedAt:           feedbackEditModal.feedback?.submittedAt || new Date().toISOString(),
      };
      if (feedbackEditForm.markCompleted) {
        await markInterviewCompleted(feedbackEditModal.id, { feedback, candidateJoined: true });
      } else {
        await updateInterview(feedbackEditModal.id, { feedback });
      }
      if (feedbackEditForm.markCompleted) {
        notifyAdmins("interview_completed", `Interview with ${feedbackEditModal.candidateName} has been completed.`, feedbackEditModal);
      }
      setToast({ message: "Feedback saved.", type: "success" });
      setFeedbackEditModal(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setFeedbackEditSaving(false);
  }

  function openAssignmentLinks(iv) {
    setAssignmentLinksForm(iv.assignmentLinks?.length ? [...iv.assignmentLinks] : [""]);
    setAssignmentLinksModal(iv);
  }

  async function handleSaveAssignmentLinks() {
    if (!assignmentLinksModal) return;
    setAssignmentLinksSaving(true);
    try {
      const links = assignmentLinksForm.map(l => l.trim()).filter(Boolean);
      await updateInterview(assignmentLinksModal.id, { assignmentLinks: links });
      setToast({ message: "Assignment links saved." });
      setAssignmentLinksModal(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setAssignmentLinksSaving(false);
  }

  function openCorrectStatus(iv) {
    setCorrectStatusNew("");
    setCorrectStatusReason("");
    setCorrectStatusModal(iv);
  }

  async function handleCorrectStatus() {
    if (!correctStatusModal || !correctStatusNew || !correctStatusReason.trim()) return;
    setCorrectingStatus(true);
    try {
      const before = correctStatusModal.status;
      await correctInterviewStatus(correctStatusModal.id, correctStatusNew, correctStatusReason.trim());
      await logInterviewHistory(correctStatusModal.id, {
        changes: [
          { field: "status", label: "Status", from: STATUS_LABEL[before] || before, to: STATUS_LABEL[correctStatusNew] || correctStatusNew },
          { field: "auditCorrectionReason", label: "Audit Remark", from: null, to: correctStatusReason.trim() },
        ],
        changedBy:     currentUser.uid,
        changedByName: userProfile?.displayName || userProfile?.email || currentUser.email || "Admin",
        calendarSyncStatus: "not_applicable",
        notificationStatus: "not_applicable",
      }).catch(() => {});
      setToast({ message: "Status corrected." });
      setCorrectStatusModal(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setCorrectingStatus(false);
  }

  async function openHistory(iv) {
    setHistoryModal(iv);
    setHistoryLoading(true);
    try {
      const entries = await getInterviewHistory(iv.id);
      setHistoryEntries(entries);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setHistoryLoading(false);
  }

  // Runs `worker` over `items` with at most `limit` in flight at once —
  // used below so resolving dozens/hundreds of missing recording/transcript
  // links doesn't fire them all at the same instant (Apps Script Web Apps
  // have a concurrent-execution ceiling) while still being much faster than
  // doing them one at a time.
  async function mapWithConcurrency(items, limit, worker) {
    const results = new Array(items.length);
    let next = 0;
    async function run() {
      while (next < items.length) {
        const i = next++;
        results[i] = await worker(items[i], i);
      }
    }
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
    return results;
  }

  // Same idea as resolveRecordingUrl_/resolveTranscriptUrl_ but for the AI
  // report — skips straight to the Gemini call (no Calendar/Drive discovery)
  // since by the time this runs, transcriptUrl is either already on the
  // interview or was just resolved earlier in the same download pass.
  const resolveAiReportForExport_ = async (iv, transcriptUrl) => {
    if (iv.aiReport) return iv.aiReport;
    if (!transcriptUrl) {
      const err = new Error("No transcript available yet.");
      err.status = "processing";
      throw err;
    }
    const result = await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
      action:        "generateAiReport",
      transcriptUrl,
      candidateName: iv.candidateName,
      round:         iv.round || iv.templateName || "Interview",
      templateName:  iv.templateName || "",
    });
    if (result?.status === "ready" && result.report) {
      const aiReport = { ...result.report, generatedAt: new Date().toISOString() };
      await updateInterview(iv.id, { aiReport, aiReportPending: false });
      return aiReport;
    }
    const err = new Error(result?.message || result?.error || "AI report not available.");
    err.status = result?.status || "error";
    throw err;
  };

  // Download Feedback previously only ever showed a recording/transcript/AI
  // report link if the background sweep had already found/generated it —
  // for any interview it hasn't reached yet, this now does the same live
  // lookups the "Meet Recording"/"Transcript"/"AI Report" actions do, in
  // parallel across the export set, right before generating the file (AI
  // report resolution runs last per interview so it can use a transcript
  // that was just discovered a moment earlier in the same pass). Each
  // resolver also persists what it finds back onto the interview doc, so
  // this doubles as an on-demand backfill — the next download (or the
  // sweep) won't need to re-fetch it. A genuinely unavailable resource
  // (never recorded, still processing) is left blank, same as everywhere
  // else — never a fake link.
  async function withResolvedLinks(list) {
    return mapWithConcurrency(list, 8, async (iv) => {
      // Was `iv.status !== "completed"` — silently skipped partially
      // completed interviews, which have a real recording/transcript too
      // (the interview did happen, just wasn't fully finished). They'd
      // only ever get backfilled by the 15-min sweep, same stale-download
      // risk this function exists to close for "completed" ones.
      if (!isDoneStatus(iv.status) || (!iv.eventId && !iv.meetLink)) return iv;
      const patch = {};
      if (!iv.meetingRecordingUrl) {
        try { patch.meetingRecordingUrl = await resolveRecordingUrl_(iv); }
        catch (e) { console.warn(`Recording not resolved for "${iv.candidateName}" (${iv.id}, status=${e.status || "?"}):`, e.message); }
      }
      if (!iv.transcriptUrl) {
        try { patch.transcriptUrl = await resolveTranscriptUrl_(iv); }
        catch (e) { console.warn(`Transcript not resolved for "${iv.candidateName}" (${iv.id}, status=${e.status || "?"}):`, e.message); }
      }
      if (!iv.aiReport) {
        try {
          patch.aiReport = await resolveAiReportForExport_(iv, patch.transcriptUrl || iv.transcriptUrl);
        } catch (e) {
          console.warn(`AI report not resolved for "${iv.candidateName}" (${iv.id}, status=${e.status || "?"}):`, e.message);
        }
      }
      return Object.keys(patch).length ? { ...iv, ...patch } : iv;
    });
  }

  const handleDownloadFeedback = async () => {
    if (filtered.length === 0) {
      setToast({ message: "No interviews match the current filters.", type: "error" });
      return;
    }
    setDownloadingFeedback(true);
    try {
      const integrity = await getInterviewIntegrity().catch(() => null);
      const resolved = await withResolvedLinks(filtered);
      await exportFeedbackToExcel(resolved, templates, programs, candidates, undefined, integrity?.domainFields);
    } finally {
      setDownloadingFeedback(false);
    }
  };

  const handleDownloadSingleFeedback = async (iv) => {
    const slug = (iv.candidateName || "candidate").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_");
    setDownloadingFeedback(true);
    try {
      const integrity = await getInterviewIntegrity().catch(() => null);
      const [resolved] = await withResolvedLinks([iv]);
      await exportFeedbackToExcel([resolved], templates, programs, candidates, `feedback_${slug}`, integrity?.domainFields);
    } finally {
      setDownloadingFeedback(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 md:p-8">
      {/* Sticky header: title/actions + Program tabs + the whole filter row
         stay reachable while scrolling a long interview table — top-14
         clears AdminLayout's fixed mobile top bar, md:top-0 on desktop. */}
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6"
      >
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight">Interviews</h1>
          <p className="text-sm text-gray-500 mt-1">
            {interviews.length - archivedCount} active{archivedCount > 0 && ` · ${archivedCount} archived`}
            {" "}<span className="text-gray-400">({formatDate(filterDateFrom)} – {formatDate(filterDateTo)})</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" icon={Link2}
            onClick={() => { setShowUploadLinks(true); setLinksCsvText(""); setLinksParsedRows(null); }}>
            Upload Links
          </Button>
          <Button variant="secondary" icon={Upload}
            onClick={() => { setShowImport(true); setCsvText(""); setParsedRows(null); }}>
            Import from Sheet
          </Button>
          <Button variant="secondary" icon={CalendarPlus}
            onClick={() => { setShowBulkSchedule(true); setBulkScheduleCsvText(""); setBulkScheduleParsedRows(null); setBulkScheduleResult(null); }}>
            Bulk Schedule
          </Button>
          <Button variant="primary" icon={Plus} onClick={openNew}>
            Schedule Interview
          </Button>
        </div>
      </motion.div>

      {/* ── Program Tabs ── */}
      {programs.length > 0 && (
        <div className="flex border-b border-gray-200 mb-5 overflow-x-auto scrollbar-thin">
          {[
            { id: "all",        label: "All",        count: workingSet.filter(matchesOtherFilters).length },
            ...programs.map(p => ({ id: p.id, label: p.name, count: workingSet.filter(i => templateProgram(i.templateId) === p.id && matchesOtherFilters(i)).length })),
            { id: "unassigned", label: "Unassigned", count: workingSet.filter(i => !templateProgram(i.templateId) && matchesOtherFilters(i)).length },
          ].map(tab => (
            <button key={tab.id} onClick={() => { setActiveProgram(tab.id); setFilterTemplates([]); setIvrPage(1); }}
              className={`flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap flex-shrink-0 transition-colors ${
                activeProgram === tab.id
                  ? "border-brand-600 text-brand-600"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}>
              {tab.label}
              <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full ${
                activeProgram === tab.id ? "bg-brand-100 text-brand-700" : "bg-gray-100 text-gray-500"
              }`}>{tab.count}</span>
            </button>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="flex gap-3 mb-5 flex-wrap items-center">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="text" value={candSearch}
            onChange={e => { setCandSearch(e.target.value); setIvrPage(1); }}
            placeholder="Search candidate…"
            className="border border-gray-200 rounded-full pl-8 pr-3 py-1.5 text-sm text-gray-700 w-48 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
        </div>
        <select
          value={filterStatus}
          onChange={e => { setFilterStatus(e.target.value); setIvrPage(1); }}
          className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500">
          {STATUSES.map(s => <option key={s} value={s}>{s === "All" ? "All Statuses" : s.replace(/_/g," ")}</option>)}
        </select>
        <div className="flex items-center gap-1.5">
          {/* Drives the actual Firestore query (see useInterviewsInDateRange) —
              never left empty/unbounded, so clearing snaps back to the
              yesterday+today default instead of re-loading everything. */}
          <DatePicker value={filterDateFrom}
            onChange={e => { setFilterDateFrom(e.target.value || yesterdayIso()); setIvrPage(1); }}
            blockedDates={blockedDates}
            className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
          <span className="text-gray-400 text-sm">–</span>
          <DatePicker value={filterDateTo} min={filterDateFrom || undefined}
            onChange={e => { setFilterDateTo(e.target.value || todayIso()); setIvrPage(1); }}
            blockedDates={blockedDates}
            className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500" />
        </div>
        <div className="w-52">
          <SkillsSelect
            skills={uniqueTemplates.map(t => ({ id: t, name: t }))}
            value={filterTemplates}
            onChange={ids => { setFilterTemplates(ids); setIvrPage(1); }}
            placeholder="All Templates"
            searchPlaceholder="Search templates…"
          />
        </div>
        <SearchableSelect
          className="w-48"
          options={[{ id: "All", label: "All Interviewers" }, ...ivrOptions]}
          value={filterIvr}
          onChange={id => { setFilterIvr(id); setIvrPage(1); }}
          placeholder="All Interviewers"
          searchPlaceholder="Search interviewer…"
        />
        <select value={filterVendor} onChange={e => { setFilterVendor(e.target.value); setIvrPage(1); }}
          className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500">
          <option value="All">All Vendors</option>
          {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <select value={filterSource} onChange={e => { setFilterSource(e.target.value); setIvrPage(1); }}
          title="How the booking was made"
          className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500">
          <option value="All">Booked via: Any</option>
          <option value="self_book">Booked via: Self-Book</option>
        </select>
        {(filterStatus !== "All" || filterDateFrom !== yesterdayIso() || filterDateTo !== todayIso() || filterIvr !== "All" || filterVendor !== "All" || filterTemplates.length > 0 || filterSource !== "All" || candSearch) && (
          <button onClick={() => {
            setFilterStatus("All"); setFilterDateFrom(yesterdayIso()); setFilterDateTo(todayIso());
            setFilterIvr("All"); setFilterVendor("All"); setFilterTemplates([]); setFilterSource("All"); setCandSearch(""); setIvrPage(1);
          }}
            className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 px-2 transition-colors">
            <X className="w-3.5 h-3.5" /> Clear
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button onClick={handleBulkGenerateAiReports} disabled={bulkAiGenerating}
            title="Generates reports with Claude for completed interviews from the last 14 days that are missing one — useful when Gemini's own daily quota runs out"
            className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-full border border-violet-200 text-violet-700 bg-violet-50 hover:bg-violet-100 transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
            {bulkAiGenerating
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
              : <Sparkles className="w-3.5 h-3.5" />}
            {bulkAiGenerating
              ? `Generating${bulkAiProgress?.generated ? ` (${bulkAiProgress.generated} so far)` : "…"}`
              : "Generate Missing AI Reports"}
          </button>
          <button onClick={handleBulkGeneratePanelistAudits} disabled={bulkPanelistGenerating}
            title={`Generates Panelist Audits for every panelist/program's completed interviews between ${formatDate(filterDateFrom)} and ${formatDate(filterDateTo)} that are missing one`}
            className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-full border border-indigo-200 text-indigo-700 bg-indigo-50 hover:bg-indigo-100 transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
            {bulkPanelistGenerating
              ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
              : <Sparkles className="w-3.5 h-3.5" />}
            {bulkPanelistGenerating
              ? `Generating${bulkPanelistProgress?.generated ? ` (${bulkPanelistProgress.generated} so far)` : "…"}`
              : "Generate Missing Panelist Audits"}
          </button>
          <button onClick={handleDownloadFeedback} disabled={downloadingFeedback}
            className="flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 hover:border-gray-300 transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
            {downloadingFeedback ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
            {downloadingFeedback ? "Fetching recording/transcript/AI report links…" : `Download Feedback${filtered.length !== workingSet.length ? ` (${filtered.length})` : ""}`}
          </button>
          <button
            onClick={() => { setShowArchived(s => !s); setIvrPage(1); }}
            className={`flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-full border transition-colors ${
              showArchived
                ? "bg-amber-50 text-amber-700 border-amber-200 font-semibold"
                : "text-gray-500 border-gray-200 hover:bg-gray-50"
            }`}>
            {showArchived
              ? <><ArchiveRestore className="w-3.5 h-3.5" /> Active</>
              : <><Archive className="w-3.5 h-3.5" /> Archived{archivedCount > 0 ? ` (${archivedCount})` : ""}</>}
          </button>
        </div>
      </div>
      </div>
      {/* ── end sticky header ── */}

      {/* Table */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.1 }}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden"
      >
        {/* overflow-hidden above is just for the rounded corners — this
           inner wrapper is what actually lets the table scroll sideways on
           a phone instead of being clipped with no way to see the rest. */}
        <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50/60">
              {["Candidate", "Interviewer", "Template", "Round", "Date & Time", "Meet", "Status", "Normalized Score", "Final Status", ""].map(h => (
                <th key={h} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {filtered.length === 0 ? (
              <tr><td colSpan={10} className="py-16">
                <div className="flex flex-col items-center gap-2 text-gray-400">
                  <Inbox className="w-8 h-8 text-gray-300" />
                  <p className="text-sm">No interviews found</p>
                </div>
              </td></tr>
            ) : pagedInterviews.map((iv, idx) => (
              <motion.tr
                key={iv.id}
                initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2, delay: idx * 0.02 }}
                className="odd:bg-white even:bg-gray-50/40 hover:bg-gray-50/70 transition-colors"
              >
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5">
                    <p className="font-semibold text-gray-900">{resolvedName(iv)}</p>
                    {attemptLabelByInterviewId.has(iv.id) && (
                      <span className="text-[10px] font-bold uppercase tracking-wide text-violet-600 bg-violet-50 border border-violet-200 px-1.5 py-0.5 rounded-full flex-shrink-0">
                        {attemptLabelByInterviewId.get(iv.id)}
                      </span>
                    )}
                    {iv.bookingSource === "self_book" && (
                      <span title="Candidate booked and confirmed this slot themselves — no admin review step"
                        className="text-[10px] font-bold uppercase tracking-wide text-sky-600 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-full flex-shrink-0">
                        Self-Booked
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400">{iv.candidateEmail}</p>
                </td>
                <td className="px-4 py-3 text-gray-700 text-xs">
                  <p>{iv.interviewerName || iv.interviewerEmail}</p>
                </td>
                <td className="px-4 py-3 text-gray-600 text-xs max-w-[140px]">
                  <span className="line-clamp-2">{iv.templateName || "—"}</span>
                </td>
                <td className="px-4 py-3 text-gray-600">{iv.round}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <p className="text-gray-700">{formatDate(iv.scheduledDate)}</p>
                  <p className="text-xs text-gray-400">{formatTimeLabel(iv.scheduledTime)} · {iv.duration || 60}m</p>
                </td>
                <td className="px-4 py-3">
                  {iv.meetLink ? (
                    <div className="inline-flex items-center gap-1">
                      <a href={iv.meetLink} target="_blank" rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full hover:bg-emerald-100 transition-colors">
                        <Video className="w-3 h-3" />
                        Join Meet
                      </a>
                      <CopyButton value={iv.meetLink} />
                    </div>
                  ) : iv.eventId ? (
                    <button
                      onClick={() => handleRefreshMeetLink(iv)}
                      className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full hover:bg-amber-100 transition-colors"
                      title="Invite created — Google hasn't returned the Meet link yet. Click to check again."
                    >
                      Get link
                    </button>
                  ) : (
                    <span className="text-xs text-gray-300">—</span>
                  )}
                  {/* Resumed interview — every earlier session's Meet/recording
                     stays reachable here too, not just the current one. */}
                  {iv.priorSessions?.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {iv.priorSessions.map((s, i) => (
                        <span key={i} className="inline-flex items-center gap-0.5 text-[10px] font-medium text-gray-400">
                          S{i + 1}:
                          {s.meetLink && (
                            <a href={s.meetLink} target="_blank" rel="noreferrer"
                              title={`Session ${i + 1} Meet — ${s.scheduledDate || ""} ${formatTimeLabel(s.scheduledTime)}`}
                              className="text-emerald-600 hover:underline">Meet</a>
                          )}
                          {s.meetingRecordingUrl && (
                            <>
                              {s.meetLink && <span>·</span>}
                              <a href={s.meetingRecordingUrl} target="_blank" rel="noreferrer"
                                title={`Session ${i + 1} recording`}
                                className="text-emerald-600 hover:underline">Rec</a>
                            </>
                          )}
                          {!s.meetLink && !s.meetingRecordingUrl && <span className="text-gray-300">—</span>}
                        </span>
                      ))}
                    </div>
                  )}
                </td>
                <td className="px-4 py-3">
                  <Badge value={iv.status} />
                  {/* Set by attemptReassignment (src/utils/interviewReassignment.js)
                     when an interviewer/admin cancellation got rescued by
                     swapping in a different available interviewer at the
                     same slot instead of actually cancelling — status stays
                     "scheduled" throughout, so without this badge there'd
                     be no visible sign anything happened at all. Full detail
                     (who/when/why) is in this interview's own History. */}
                  {iv.reassignedCount > 0 && (
                    <p className="text-[11px] text-teal-600 mt-1 font-medium max-w-[180px] truncate"
                      title={`Reassigned from ${iv.lastReassignedFromName} to ${iv.lastReassignedToName} — ${iv.lastReassignReason}`}>
                      Reassigned{iv.reassignedCount > 1 ? ` ×${iv.reassignedCount}` : ""}: {iv.lastReassignedToName}
                    </p>
                  )}
                  {/* Still "scheduled" past its own feedback deadline (see
                     Settings → General → Feedback Deadline) — the thing an
                     admin currently has to spot by manually checking
                     yesterday's date every morning. */}
                  {isFeedbackOverdue(iv, feedbackDeadlineSettings) && (
                    <p className="text-[11px] text-red-600 mt-1 font-bold">
                      Feedback Overdue
                    </p>
                  )}
                  {/* Feedback WAS submitted, just after its own deadline —
                     distinct from Feedback Overdue above (still unsubmitted).
                     What this actually pays (the "Completed (Late Feedback)"
                     outcome in Settings → Pay Rates) already accounts for
                     this; this is just the visible sign an admin can see it
                     without opening the interview's own history. */}
                  {isFeedbackLate(iv, feedbackDeadlineSettings) && (
                    <p className="text-[11px] text-amber-600 mt-1 font-bold" title="Feedback was submitted after its own deadline — priced as Completed (Late Feedback) in Pay Rates.">
                      Feedback Submitted Late
                    </p>
                  )}
                  {(iv.status === "completed" || iv.status === "partially_completed") && iv.resumedFromPartial && (
                    <p className="text-[11px] text-sky-600 mt-1 font-medium" title="Continues an earlier Partially Completed interview — not a full interview for payment purposes">
                      Resumed session
                    </p>
                  )}
                  {iv.status === "partially_completed" && iv.partialCompletionReason && (
                    <p className="text-[11px] text-amber-600 mt-1 max-w-[160px] truncate" title={iv.partialCompletionReason}>
                      {iv.partialCompletionReason}
                    </p>
                  )}
                  {iv.status === "declined" && iv.declineReason && (
                    <p className="text-[11px] text-red-500 mt-1 max-w-[160px] truncate" title={iv.declineReason}>
                      {iv.declineReason}
                    </p>
                  )}
                  {iv.status === "cancelled" && iv.cancelReason && (
                    <p className="text-[11px] text-red-500 mt-1 max-w-[160px] truncate"
                      title={`Cancelled by ${iv.cancelledBy === "interviewer" ? "interviewer" : iv.cancelledBy === "candidate" ? "candidate" : "admin"}: ${iv.cancelReason}`}>
                      {iv.cancelledBy === "interviewer" ? "By interviewer: " : iv.cancelledBy === "candidate" ? "By candidate: " : ""}{iv.cancelReason}
                    </p>
                  )}
                  {/* Set by linkRescheduledInterview once the candidate
                     actually books their new slot — best-effort resolve,
                     same pattern as reassignedTo/resumedAsInterviewId
                     below. No reverse link on the new interview itself:
                     it never happened, nothing to reference back to. */}
                  {iv.rescheduledTo && (() => {
                    const newIv = interviews.find(x => x.id === iv.rescheduledTo);
                    return (
                      <p className="text-[11px] text-gray-400 mt-1">
                        → Rescheduled to {newIv ? `${formatDate(newIv.scheduledDate)}` : "a new interview"}
                      </p>
                    );
                  })()}
                  {iv.status === "declined" && iv.reassignedTo && (() => {
                    // Best-effort — only resolves a name if the new interview
                    // also falls within the currently-loaded date range.
                    const reassignedIv = interviews.find(x => x.id === iv.reassignedTo);
                    return (
                      <p className="text-[11px] text-gray-400 mt-1">
                        → Reassigned to {reassignedIv?.interviewerName || "another interviewer"}
                      </p>
                    );
                  })()}
                  {/* Partially Completed and later resumed — this row is left
                     completely untouched (its own permanent record of what
                     this panelist actually did), cross-linked to whichever
                     new record picked up the rest. Best-effort resolve, same
                     as the declined/reassignedTo case above. */}
                  {iv.status === "partially_completed" && iv.resumedAsInterviewId && (() => {
                    const resumedIv = interviews.find(x => x.id === iv.resumedAsInterviewId);
                    return (
                      <p className="text-[11px] text-gray-400 mt-1">
                        → Resumed by {resumedIv?.interviewerName || "another interviewer"}
                      </p>
                    );
                  })()}
                  {iv.resumedFromInterviewId && (() => {
                    const priorIv = interviews.find(x => x.id === iv.resumedFromInterviewId);
                    return (
                      <p className="text-[11px] text-gray-400 mt-1">
                        ← Continues {priorIv?.interviewerName ? `${priorIv.interviewerName}'s` : "an earlier"} session
                      </p>
                    );
                  })()}
                </td>
                <td className="px-4 py-3 text-xs">
                  {/* Computed once at completion time from whichever Scoring
                     Rule version was active for this template that day
                     (Templates → Lifecycle → Final Score & Status) — never
                     recomputed later even if that template's rules change
                     afterward. Blank whenever no rule existed yet, or this
                     template was never configured for normalization. */}
                  {iv.normalizedScore != null
                    ? <span className="font-semibold text-gray-700">{iv.normalizedScore}</span>
                    : <span className="text-gray-300">—</span>}
                </td>
                <td className="px-4 py-3 text-xs">
                  {iv.finalStatus
                    ? <span className="font-semibold text-teal-700 bg-teal-50 border border-teal-200 rounded-full px-2 py-0.5 whitespace-nowrap">{iv.finalStatus}</span>
                    : <span className="text-gray-300">—</span>}
                </td>
                <td className="px-4 py-3 w-12">
                  <KebabMenu actions={[
                    { label: "Edit", onClick: () => openEdit(iv) },
                    {
                      label: "Reassign Interviewer",
                      onClick: () => openReassign(iv),
                      show: iv.status === "declined",
                      highlight: true,
                    },
                    {
                      label: "Fix: Correct Name",
                      onClick: () => handleFixName(iv),
                      show: isUUID(iv.candidateName),
                      highlight: true,
                    },
                    {
                      label: (inviting[iv.id] || isScheduleInFlight(iv))
                        ? "Creating invite…"
                        : iv.meetLink
                          ? "✓ Invite Sent"
                          : iv.eventId
                            ? "Invite created — link pending"
                            : sendInviteFailed[iv.id] ? "Retry Send Invite" : "Send Invite",
                      onClick: () => {
                        if (iv.eventId || iv.meetLink || inviting[iv.id] || isScheduleInFlight(iv)) return;
                        if (sendInviteFailed[iv.id] && !confirm(
                          "The last attempt for this interview couldn't confirm it worked, but the Calendar event/Meet may have already been created. " +
                          "Please check the interview in Google Calendar first. Send again anyway? This may create a duplicate Meet link."
                        )) return;
                        sendInvite(iv);
                      },
                      // Not offered while still awaiting the interviewer's
                      // Accept — accepting is what creates the invite now.
                      show: iv.status !== "cancelled" && !isDoneStatus(iv.status) && iv.status !== "no_show"
                        && iv.status !== "dropped_off"
                        && iv.status !== "pending_acceptance" && iv.status !== "declined",
                    },
                    {
                      label: "Refresh Meet Link",
                      onClick: () => handleRefreshMeetLink(iv),
                      show: iv.status !== "cancelled" && !isDoneStatus(iv.status) && iv.status !== "no_show"
                        && iv.status !== "dropped_off"
                        && iv.status !== "pending_acceptance" && iv.status !== "declined"
                        && !!iv.eventId && !iv.meetLink,
                      highlight: true,
                    },
                    {
                      // Also offered after completion now — an interview can
                      // reach "Completed" with feedback submitted but no
                      // meetLink ever recorded (the event was never created,
                      // or its id never got saved), and with no meetLink/
                      // eventId at all, the recording/transcript lookup
                      // later has nothing to search against, ever. Adding
                      // the Meet link here at least lets the transcript
                      // resolve via its Meet-API fallback (keyed off the
                      // link itself, not the Calendar event) — the
                      // recording lookup still needs the real eventId,
                      // which isn't recoverable from the link alone.
                      label: iv.meetLink ? "Edit Meet Link" : "Add Meet Link Manually",
                      onClick: () => handleManualMeetLink(iv),
                      show: iv.status !== "cancelled" && iv.status !== "no_show" && iv.status !== "dropped_off"
                        && iv.status !== "pending_acceptance" && iv.status !== "declined",
                    },
                    {
                      label: iv.assignmentLinks?.length ? `Assignment Links (${iv.assignmentLinks.length})` : "Assignment Links",
                      onClick: () => openAssignmentLinks(iv),
                      show: iv.status !== "cancelled",
                    },
                    { label: "View History", onClick: () => openHistory(iv) },
                    {
                      label: "Correct Status (Audit)",
                      onClick: () => openCorrectStatus(iv),
                      show: isDoneStatus(iv.status) || iv.status === "pending_acceptance" || iv.status === "dropped_off",
                    },
                    {
                      label: "Mark No-show",
                      onClick: () => handleMarkNoShow(iv),
                      show: iv.status === "scheduled" || iv.status === "pending_acceptance",
                    },
                    {
                      label: "Mark Candidate Drop-Off",
                      onClick: () => handleMarkDroppedOff(iv),
                      show: iv.status === "scheduled",
                    },
                    {
                      label: "Reopen (Candidate Joined Late)",
                      onClick: () => handleReopenNoShow(iv),
                      show: iv.status === "no_show",
                      highlight: true,
                    },
                    {
                      label: "Reopen (Cancelled Before Feedback)",
                      onClick: () => handleReopenCancelled(iv),
                      show: iv.status === "cancelled",
                      highlight: true,
                    },
                    {
                      label: "Reopen (Candidate Drop-Off)",
                      onClick: () => handleReopenDroppedOff(iv),
                      show: iv.status === "dropped_off",
                      highlight: true,
                    },
                    {
                      label: "Schedule a Meet",
                      onClick: () => openScheduleFreshMeet(iv),
                      show: iv.status === "partially_completed",
                      highlight: true,
                    },
                    {
                      label: "View Feedback",
                      onClick: () => openFeedback(iv),
                      // A Candidate Drop-Off can now optionally carry
                      // feedback for however much happened (see
                      // markInterviewDroppedOff's own comment) — shown here
                      // whenever it's actually present, same as Completed/
                      // Partially Completed.
                      show: (isDoneStatus(iv.status) || iv.status === "dropped_off") && !!iv.feedback,
                      highlight: true,
                    },
                    {
                      label: "Download Feedback",
                      onClick: () => handleDownloadSingleFeedback(iv),
                      show: (isDoneStatus(iv.status) || iv.status === "dropped_off") && !!iv.feedback,
                    },
                    {
                      label: iv.feedback?.overallRecommendation ? "Edit Feedback" : "Add Feedback",
                      onClick: () => openFeedbackEdit(iv),
                      show: iv.status !== "cancelled" && iv.status !== "no_show" && iv.status !== "dropped_off",
                    },
                    {
                      label: recordingLoading[iv.id] ? "Opening Recording…" : "Meet Recording",
                      onClick: () => { if (!recordingLoading[iv.id]) handleViewRecording(iv); },
                      show: isDoneStatus(iv.status),
                      copyValue: iv.meetingRecordingUrl || undefined,
                      copyResolve: (!iv.meetingRecordingUrl && (iv.eventId || iv.meetLink)) ? () => resolveRecordingUrl_(iv) : undefined,
                    },
                    {
                      label: transcriptLoading[iv.id] ? "Opening Transcript…" : "Transcript",
                      onClick: () => { if (!transcriptLoading[iv.id]) handleViewTranscript(iv); },
                      show: isDoneStatus(iv.status),
                      copyValue: iv.transcriptUrl || undefined,
                      copyResolve: (!iv.transcriptUrl && (iv.eventId || iv.meetLink)) ? () => resolveTranscriptUrl_(iv) : undefined,
                    },
                    {
                      label: "AI Report",
                      onClick: () => handleViewAiReport(iv),
                      show: isDoneStatus(iv.status),
                      highlight: true,
                    },
                    {
                      label: iv.panelistAudit ? "Panelist Audit" : "Panelist Audit (not yet generated)",
                      onClick: () => setPanelistAuditTarget(iv),
                      // Only offered once a template actually has a rubric
                      // assigned (Templates → Lifecycle) — nothing to audit
                      // against otherwise. Generation itself normally
                      // already happened automatically (the nightly sweep);
                      // this just opens the viewer, which offers a manual
                      // "Generate Now" safety-net button when it's missing.
                      show: isDoneStatus(iv.status) && !!templates.find(t => t.id === iv.templateId)?.auditRubricKey,
                      highlight: true,
                      // Shareable link straight to this interview's audit —
                      // another admin just needs to be logged in and open
                      // it (see the panelistAudit deep-link effect above).
                      // Only offered once the audit actually exists, since
                      // there's nothing to open yet otherwise.
                      copyValue: iv.panelistAudit ? `${window.location.origin}/admin/interviews?panelistAudit=${iv.id}` : undefined,
                    },
                    {
                      label: "Archive",
                      onClick: () => handleArchive(iv),
                      show: iv.archived !== true && (isDoneStatus(iv.status) || iv.status === "cancelled" || iv.status === "no_show" || iv.status === "dropped_off"),
                    },
                    {
                      label: "Unarchive",
                      onClick: () => handleUnarchive(iv),
                      show: iv.archived === true,
                    },
                    {
                      label: "Cancel",
                      onClick: () => openCancelModal(iv),
                      show: iv.status !== "cancelled" && !isDoneStatus(iv.status) && iv.status !== "no_show" && iv.status !== "dropped_off",
                      danger: true,
                    },
                    { label: "Delete", onClick: () => handleDelete(iv), danger: true },
                  ]} />
                </td>
              </motion.tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination page={ivrPage} totalPages={ivrTotalPages} total={ivrTotal} pageSize={ivrPageSize} onPageChange={setIvrPage} />
      </motion.div>

      <ScheduleInterviewModal
        open={showModal} onClose={() => { setShowModal(false); setReassignFromId(null); }}
        editTarget={editTarget} form={form} setField={setField}
        handleSave={handleSave} saving={saving}
        candidates={candidates} interviewers={interviewers} templates={templates}
        programs={programs}
        availDates={availDates} availTimes={availTimes}
        rounds={rounds} DURATIONS={DURATIONS}
        blockedDates={blockedDates}
        reassignMode={!!reassignFromId}
      />

      <FeedbackViewModal
        feedbackModal={feedbackModal}
        onClose={() => setFeedbackModal(null)}
      />

      <ImportModal
        open={showImport} onClose={() => setShowImport(false)}
        csvText={csvText} setCsvText={setCsvText}
        parsedRows={parsedRows} setParsedRows={setParsedRows}
        dlTemplateId={dlTemplateId} setDlTemplateId={setDlTemplateId}
        templates={templates}
        handleParseCSV={handleParseCSV} handleImport={handleImport} importing={importing}
        downloadImportTemplate={downloadImportTemplate}
      />

      <BulkScheduleModal
        open={showBulkSchedule} onClose={() => setShowBulkSchedule(false)}
        csvText={bulkScheduleCsvText} setCsvText={setBulkScheduleCsvText}
        parsedRows={bulkScheduleParsedRows} setParsedRows={setBulkScheduleParsedRows}
        interviewers={interviewers} templates={templates} rounds={rounds} DURATIONS={DURATIONS}
        handleParseCSV={handleParseBulkScheduleCSV} handleBulkSchedule={handleBulkSchedule}
        scheduling={bulkScheduling} progress={bulkScheduleProgress} result={bulkScheduleResult}
        downloadBulkScheduleTemplate={downloadBulkScheduleTemplate}
      />

      <UploadLinksModal
        open={showUploadLinks} onClose={() => setShowUploadLinks(false)}
        csvText={linksCsvText} setCsvText={setLinksCsvText}
        parsedRows={linksParsedRows} setParsedRows={setLinksParsedRows}
        handleParseCSV={handleParseLinksCSV} handleImport={handleImportLinks} importing={linksImporting}
      />

      <FeedbackEditModal
        feedbackEditModal={feedbackEditModal}
        onClose={() => setFeedbackEditModal(null)}
        feedbackEditForm={feedbackEditForm}
        setFeedbackEditForm={setFeedbackEditForm}
        handleSaveFeedbackEdit={handleSaveFeedbackEdit}
        feedbackEditSaving={feedbackEditSaving}
      />

      <AssignmentLinksModal
        assignmentLinksModal={assignmentLinksModal}
        onClose={() => setAssignmentLinksModal(null)}
        assignmentLinksForm={assignmentLinksForm}
        setAssignmentLinksForm={setAssignmentLinksForm}
        handleSaveAssignmentLinks={handleSaveAssignmentLinks}
        assignmentLinksSaving={assignmentLinksSaving}
      />

      <CorrectStatusModal
        correctStatusModal={correctStatusModal}
        onClose={() => setCorrectStatusModal(null)}
        newStatus={correctStatusNew} setNewStatus={setCorrectStatusNew}
        reason={correctStatusReason} setReason={setCorrectStatusReason}
        handleCorrectStatus={handleCorrectStatus}
        correcting={correctingStatus}
      />

      <CancelInterviewModal
        cancelTarget={cancelTarget}
        onClose={() => setCancelTarget(null)}
        cause={cancelCause} setCause={setCancelCause}
        reason={cancelReasonText} setReason={setCancelReasonText}
        handleConfirmCancel={handleConfirmCancel}
        cancelling={cancelling}
      />

      <InterviewHistoryModal
        historyModal={historyModal}
        onClose={() => setHistoryModal(null)}
        entries={historyEntries}
        loading={historyLoading}
      />

      <AiReportModal
        interview={aiReportTarget}
        loading={aiReportLoading}
        status={aiReportStatus}
        onClose={() => setAiReportTarget(null)}
        onRegenerate={handleRegenerateAiReport}
        onRetry={handleRetryAiReport}
        onGenerateWithClaude={() => handleGenerateWithClaude(aiReportTarget)}
      />

      <PanelistAuditModal
        audience="admin"
        interview={panelistAuditTarget}
        loading={panelistAuditLoading}
        onClose={() => setPanelistAuditTarget(null)}
        onGenerate={() => handleGeneratePanelistAudit(panelistAuditTarget)}
      />

      {toast && <Toast message={toast.message} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  );
}
