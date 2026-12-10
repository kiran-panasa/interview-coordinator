import { useState, useEffect, useMemo, useRef } from "react";
import { formatDate, formatDateShort, parseInterviewStart, addMinutesToTimeLabel, formatTimeLabel } from "../../utils/dates";
import { useParams, Link } from "react-router-dom";
import { motion } from "framer-motion";
import {
  ArrowLeft, Calendar, Video, FileText, CheckCircle2, XCircle,
  AlertTriangle, HelpCircle, ArrowUpRight, ClipboardList, Loader2, LogOut, MessageSquare,
} from "lucide-react";
import {
  subscribeToInterview, updateInterview, markInterviewCompleted, markInterviewPartiallyCompleted, markInterviewDroppedOff, saveFeedbackDraft,
  saveFeedbackAutoDraft, clearFeedbackAutoDraft,
  freeSlotsForInterview, markCandidateAttendance,
  DEFAULT_FEEDBACK_QUESTIONS, getTemplate,
  getActiveAdmins, getCandidate, getInterview, createNotification,
} from "../../api/firestore";
import { scheduleInterviewMeet, markInterviewCancelled, refreshMeetLink } from "../../api/interviews";
import PanelistAuditModal from "../../features/interviews/PanelistAuditModal";
import { getUnratedVerdictDomains } from "../../utils/templateEngine";
import { callAppsScript } from "../../lib/appsScript";
import { resolveActionAdminRecipients } from "../../utils/adminNotify";
import { attemptReassignment, attemptDeclineReassignment } from "../../utils/interviewReassignment";

const APPS_SCRIPT_URL    = import.meta.env.VITE_APPS_SCRIPT_URL;
const APPS_SCRIPT_SECRET = import.meta.env.VITE_APPS_SCRIPT_SECRET;
import Badge from "../../components/Badge";
import CopyButton from "../../components/CopyButton";
import Toast from "../../components/Toast";
import Modal from "../../components/Modal";
import JoinFromLaptopModal from "../../components/JoinFromLaptopModal";
import { isMobileDevice } from "../../utils/device";
import AutosaveIndicator from "../../components/AutosaveIndicator";
import { Skeleton } from "../../components/Skeleton";
import { useAutosaveDraft } from "../../hooks/useAutosaveDraft";
import {
  RatingInput, RatingDisplay,
  StructuredFeedbackForm, StructuredFeedbackDisplay,
} from "../../components/StructuredFeedbackForm";
import DynamicFeedbackForm, { DynamicFeedbackDisplay } from "../../components/DynamicFeedbackForm";

const fadeUp = {
  hidden:  { opacity: 0, y: 12 },
  visible: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: i * 0.06, duration: 0.3, ease: "easeOut" } }),
};

// Common reasons an interviewer can pick from when marking an interview
// Partially Completed — "Other" always requires typing a free-text reason.
// "Candidate left early" here means enough still happened first to submit a
// real (if incomplete) evaluation — the "left before I could evaluate
// anything" case below is the distinct Candidate Drop-Off status instead.
const PARTIAL_COMPLETION_REASONS = [
  "Technical/connectivity issues",
  "Candidate left early",
  "Ran out of time",
  "Interview stopped for integrity concerns",
  "Other",
];

// Candidate Drop-Off — distinct from Partially Completed above (there's no
// evaluation to submit here at all) and from No-Show (the candidate DID
// join). "Other" always requires typing a free-text reason.
const DROP_OFF_REASONS = [
  "Left within the first few minutes",
  "Connection dropped and never rejoined",
  "Candidate ended the call abruptly",
  "Other",
];

// Same preset+free-text pattern for declining an assignment — shown to
// admins so a decline isn't just a silent status flip with no context.
const DECLINE_REASONS = [
  "Schedule conflict",
  "Not familiar with this template/round",
  "Personal/health reason",
  "Assigned by mistake",
  "Other",
];

// Same preset+free-text pattern, for an already-accepted/scheduled interview
// the interviewer now needs to cancel outright — see openCancelModal.
const CANCEL_REASONS = [
  "Personal/health emergency",
  "Schedule conflict came up",
  "Candidate asked to reschedule",
  "Other",
];

export default function InterviewDetail() {
  const { id } = useParams();
  const [interview, setInterview] = useState(null);
  const [template,  setTemplate]  = useState(null);
  const [candidate, setCandidate] = useState(null);
  const [loading,   setLoading]   = useState(true);
  const [saving,    setSaving]    = useState(false);
  const [toast,     setToast]     = useState(null);
  // Interviews should be conducted from a laptop — on a phone/tablet
  // browser, this blocks the Join Meet link and shows a polite nudge
  // instead of opening the meeting.
  const [showLaptopGate, setShowLaptopGate] = useState(false);
  const handleJoinMeet = (e) => {
    if (isMobileDevice()) { e.preventDefault(); setShowLaptopGate(true); }
  };
  const [answers,        setAnswers]        = useState({});
  const [comments,       setComments]       = useState("");
  const [now,            setNow]            = useState(new Date());
  const [partialModalOpen,   setPartialModalOpen]   = useState(false);
  const [partialReasonPreset, setPartialReasonPreset] = useState("");
  const [partialReasonText,  setPartialReasonText]  = useState("");
  // Feedback computed by the form's lenient "Save as Partially Completed"
  // path (see handleSubmitPartialFeedback) — held here until a reason is
  // picked in the modal below, since that save never went through the
  // strict Submit Evaluation flow that normally lands feedback on
  // interview.feedback first.
  const [pendingPartialFeedback, setPendingPartialFeedback] = useState(null);
  // Same idea, for the form's lenient "Save as Candidate Drop-Off" path
  // (see handleSubmitDropOffFeedback) — optional, so this stays null for
  // the ordinary "nothing to evaluate" drop-off reached without ever
  // opening the feedback form at all.
  const [pendingDropOffFeedback, setPendingDropOffFeedback] = useState(null);
  const [panelistFeedbackOpen, setPanelistFeedbackOpen] = useState(false);
  const [dropOffModalOpen,   setDropOffModalOpen]   = useState(false);
  const [dropOffReasonPreset, setDropOffReasonPreset] = useState("");
  const [dropOffReasonText,  setDropOffReasonText]  = useState("");
  const [declineModalOpen,   setDeclineModalOpen]   = useState(false);
  const [declineReasonPreset, setDeclineReasonPreset] = useState("");
  const [declineReasonText,  setDeclineReasonText]  = useState("");
  const [cancelModalOpen,   setCancelModalOpen]   = useState(false);
  const [cancelReasonPreset, setCancelReasonPreset] = useState("");
  const [cancelReasonText,  setCancelReasonText]  = useState("");

  // tick every minute so the "Mark as Completed" gate re-evaluates when time passes
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(t);
  }, []);

  // Auto-heals this interview if it's stuck with an eventId but no
  // meetLink yet — same gap as Admin -> Interviews' own retry (and
  // MyInterviewsPage's), which only fire from someone ELSE's browser tab.
  // This is the page the panelist is most likely to have open right before
  // they need to actually join, so it gets its own retry too, once per
  // mount. See the admin page's matching comment for why this happens at
  // all (Google sometimes creates the Meet room well after the Calendar
  // event itself).
  const meetLinkRetriedRef = useRef(false);
  useEffect(() => {
    if (!interview || meetLinkRetriedRef.current) return;
    if (interview.eventId && !interview.meetLink && interview.status !== "cancelled" && interview.status !== "declined") {
      meetLinkRetriedRef.current = true;
      refreshMeetLink(interview.id, interview.eventId).catch(e => console.error(`Background Meet link retry failed for ${interview.id}:`, e));
    }
  }, [interview]);

  // Resume now creates a separate interview record per session (the
  // original Partially Completed record is left untouched) rather than
  // archiving history onto this same doc — so "Previous Sessions" below
  // walks the resumedFromInterviewId chain backward to fetch each earlier
  // record directly, instead of reading an embedded array. Capped at 20
  // hops purely as a runaway-loop guard; a real chain is never that long.
  const [linkedPriorSessions, setLinkedPriorSessions] = useState([]);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const chain = [];
      let cursor = interview?.resumedFromInterviewId;
      let hops = 0;
      while (cursor && hops < 20) {
        const prior = await getInterview(cursor).catch(() => null);
        if (!prior) break;
        chain.push(prior);
        cursor = prior.resumedFromInterviewId;
        hops++;
      }
      if (!cancelled) setLinkedPriorSessions(chain.reverse().map(prior => ({
        interviewerId:           prior.interviewerId,
        interviewerName:         prior.interviewerName,
        interviewerEmail:        prior.interviewerEmail,
        scheduledDate:           prior.scheduledDate,
        scheduledTime:           prior.scheduledTime,
        meetLink:                prior.meetLink,
        meetingRecordingUrl:     prior.meetingRecordingUrl,
        transcriptUrl:           prior.transcriptUrl,
        partialCompletionReason: prior.partialCompletionReason,
      })));
    })();
    return () => { cancelled = true; };
  }, [interview?.resumedFromInterviewId]);

  // Live subscription — so an admin edit (reschedule, panelist swap, new
  // Meet/assignment links, etc.) shows up here immediately instead of only
  // on the next page load. Also supersedes the old window-focus refresh
  // that only kept questionsAsked in sync; the live snapshot covers that
  // and everything else in one place now.
  useEffect(() => {
    let cancelled = false;
    let seeded = false;
    let loadedTemplateId = null;
    let loadedCandidateId = null;

    const unsubscribe = subscribeToInterview(id, iv => {
      if (cancelled) return;
      setInterview(iv);

      if (iv?.templateId && iv.templateId !== loadedTemplateId) {
        loadedTemplateId = iv.templateId;
        getTemplate(iv.templateId).then(tmpl => { if (!cancelled) setTemplate(tmpl); });
      }
      // Live candidate lookup — so a resume link (or any other candidate
      // detail) added/edited after this interview was scheduled shows up
      // here immediately, instead of the stale snapshot taken at scheduling
      // time. Falls back to that snapshot below if there's no resolvable
      // candidate (legacy/imported interviews).
      if (iv?.candidateId && iv.candidateId !== loadedCandidateId) {
        loadedCandidateId = iv.candidateId;
        getCandidate(iv.candidateId).then(c => { if (!cancelled) setCandidate(c); }).catch(() => {});
      }

      // Seed the evaluation form from the last-saved draft/feedback once, on
      // first load only — later snapshots (e.g. an admin reschedule while
      // this page is open) must never clobber what the panelist is actively
      // typing.
      if (!seeded) {
        seeded = true;
        const legacySource = iv?.feedbackDraft || iv?.feedback;
        if (legacySource) {
          setAnswers(legacySource.answers || {});
          setComments(legacySource.comments || "");
        }
      }

      setLoading(false);
    });

    return () => { cancelled = true; unsubscribe(); };
  }, [id]);

  const setAnswer = (qid, val) => setAnswers(a => ({ ...a, [qid]: val }));

  // `iv` may carry autoScheduled/autoScheduleFailed flags (see handleAccept)
  // so this one email reflects whichever of the three outcomes actually
  // happened, instead of always telling the admin "please send the invite"
  // even on the now-common case where nothing is left for them to do.
  const notifyAdminsInterviewAccepted = async (iv) => {
    try {
      const activeAdmins = await getActiveAdmins();
      const admins = resolveActionAdminRecipients(activeAdmins, iv.createdBy);
      if (!admins.length || !APPS_SCRIPT_URL) return;
      const round = iv.round || iv.templateName || "Interview";
      const subject = `${iv.interviewerName || "Interviewer"} accepted the interview with ${iv.candidateName}`;
      const actionLine = iv.autoScheduleFailed
        ? `⚠ The Meet link couldn't be created automatically (${iv.autoScheduleError || "unknown error"}) — please send the invite manually from the Interviews page:\n${window.location.origin}/admin/interviews\n\n`
        : iv.autoScheduled
          ? `✓ The Meet link was created automatically and sent to the candidate and interviewer — no action needed.\n\n`
          : `Please send the interview invitation to the candidate now, if you haven't already:\n${window.location.origin}/admin/interviews\n\n`;
      const body =
        "Hi {{name}},\n\n" +
        `${iv.interviewerName || "The interviewer"} has accepted the interview with ${iv.candidateName} — it's now confirmed on their end:\n\n` +
        `• Candidate:   ${iv.candidateName}\n` +
        `• Round:       ${round}\n` +
        `• Date:        ${formatDate(iv.scheduledDate)}\n` +
        `• Time:        ${formatTimeLabel(iv.scheduledTime)}\n\n` +
        actionLine +
        "— NxtWave Interview Coordinator";
      await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
        action: "sendEmail", subject, body,
        recipients: admins.map(a => ({ email: a.email, name: a.displayName || "" })),
      });
    } catch (e) {
      console.error("Failed to notify admins of interview acceptance:", e);
    }
  };

  // Reason is shown here too (not just persisted onto the interview doc as
  // declineReason, see handleDecline) so an admin can act right from their
  // inbox — the persisted field is what shows up on the Interviews page
  // itself for anyone reviewing it later.
  const notifyAdminsInterviewDeclined = async (iv, reason) => {
    try {
      const activeAdmins = await getActiveAdmins();
      const admins = resolveActionAdminRecipients(activeAdmins, iv.createdBy);
      if (!admins.length || !APPS_SCRIPT_URL) return;
      const round = iv.round || iv.templateName || "Interview";
      const subject = `${iv.interviewerName || "Interviewer"} declined the interview with ${iv.candidateName}`;
      const body =
        "Hi {{name}},\n\n" +
        `${iv.interviewerName || "The interviewer"} has declined the interview with ${iv.candidateName}:\n\n` +
        `• Candidate:   ${iv.candidateName}\n` +
        `• Round:       ${round}\n` +
        `• Date:        ${formatDate(iv.scheduledDate)}\n` +
        `• Time:        ${formatTimeLabel(iv.scheduledTime)}\n` +
        `• Reason:      ${reason}\n\n` +
        `Reassign a different interviewer for this candidate from the Interviews page (kebab menu → "Reassign Interviewer"):\n${window.location.origin}/admin/interviews\n\n` +
        "— NxtWave Interview Coordinator";
      await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
        action: "sendEmail", subject, body,
        recipients: admins.map(a => ({ email: a.email, name: a.displayName || "" })),
      });
    } catch (e) {
      console.error("Failed to notify admins of interview decline:", e);
    }
  };

  const handleAccept = async () => {
    setSaving(true);
    await updateInterview(id, { status: "scheduled" });
    setInterview(iv => ({ ...iv, status: "scheduled" }));

    // Auto-create the Calendar event/Meet link the moment the interviewer
    // accepts. scheduleInterviewMeet takes a lock first, so this can never
    // create a second Calendar event for the same interview (e.g. alongside
    // an admin retry), and Apps Script saves the link onto the interview
    // itself — the live listener on this page then shows it.
    if (!interview.eventId && !interview.meetLink) {
      try {
        const result = await scheduleInterviewMeet(id);
        if (result.inProgress) {
          setToast({ message: "Interview accepted — the Meet link is being created and will appear here shortly." });
          notifyAdminsInterviewAccepted({ ...interview, autoScheduled: true });
        } else if (!result.meetLink) {
          setToast({ message: "Interview accepted — the calendar invite was sent and the Meet link will appear here shortly." });
          notifyAdminsInterviewAccepted({ ...interview, autoScheduled: true });
        } else {
          setInterview(iv => ({ ...iv, meetLink: result.meetLink, eventId: result.eventId }));
          setToast({ message: "Interview accepted — Meet link created and sent to the candidate." });
          notifyAdminsInterviewAccepted({ ...interview, autoScheduled: true });
        }
      } catch (e) {
        console.error("Auto-schedule on accept failed:", e);
        setToast({
          message: `Interview accepted, but the Meet link couldn't be created automatically (${e.message}) — an admin will need to send it from the Interviews page.`,
          type: "error",
        });
        notifyAdminsInterviewAccepted({ ...interview, autoScheduleFailed: true, autoScheduleError: e.message });
      }
    } else {
      setToast({ message: "Interview accepted. It's now scheduled." });
      notifyAdminsInterviewAccepted(interview);
    }
    setSaving(false);
  };

  const openDeclineModal = () => {
    setDeclineReasonPreset("");
    setDeclineReasonText("");
    setDeclineModalOpen(true);
  };

  const declineReason = declineReasonPreset === "Other" ? declineReasonText.trim() : declineReasonPreset;

  const handleDecline = async () => {
    if (!declineReason) return; // Confirm button is disabled without one, but guard anyway
    setSaving(true);
    await updateInterview(id, { status: "declined", declineReason });
    await freeSlotsForInterview(interview.interviewerId, interview.scheduledDate, interview.scheduledTime, interview.duration).catch(() => {});
    setInterview(iv => ({ ...iv, status: "declined", declineReason }));
    setDeclineModalOpen(false);
    notifyAdminsInterviewDeclined(interview, declineReason);

    // Best-effort follow-up, after the decline itself is already fully
    // recorded — never blocks or changes the decline above. Mirrors the
    // existing MANUAL "Reassign Interviewer" admin action (a brand-new
    // linked interview, "pending_acceptance" for the new interviewer, same
    // as any fresh assignment) rather than the silent in-place swap a
    // cancellation gets — see attemptDeclineReassignment's own comment for
    // why those two cases are handled differently.
    const reassignment = await attemptDeclineReassignment(interview, template, { reason: declineReason }).catch(() => null);
    setToast({ message: reassignment
      ? `Declined — automatically reassigned to ${reassignment.interviewerName}, who's been notified to accept.`
      : "Interview declined." });
    setSaving(false);
  };

  // Reason shown here too, same as notifyAdminsInterviewDeclined above, so an
  // admin can see why right from their inbox even though the cancellation
  // already happened — the persisted cancelReason is what shows up on the
  // Interviews page for anyone reviewing it later. Also fans out an in-app
  // notification, same "interview_cancelled" type/shape admin-initiated
  // cancellations use (see notifyAdmins in InterviewsPage.jsx), so this shows
  // up the same way in an admin's notification list regardless of who
  // cancelled it.
  const notifyAdminsInterviewCancelled = async (iv, reason) => {
    try {
      const activeAdmins = await getActiveAdmins();
      activeAdmins.forEach(a => {
        createNotification({
          type: "interview_cancelled",
          recipientId: a.id,
          recipientEmail: a.email,
          interviewId: iv.id,
          candidateName: iv.candidateName,
          message: `${iv.interviewerName || "The interviewer"} cancelled the interview with ${iv.candidateName} on ${formatDate(iv.scheduledDate)}: ${reason}`,
          status: "unread",
        }).catch(() => {});
      });
      const admins = resolveActionAdminRecipients(activeAdmins, iv.createdBy);
      if (!admins.length || !APPS_SCRIPT_URL) return;
      const round = iv.round || iv.templateName || "Interview";
      const subject = `${iv.interviewerName || "Interviewer"} cancelled the interview with ${iv.candidateName}`;
      const body =
        "Hi {{name}},\n\n" +
        `${iv.interviewerName || "The interviewer"} has cancelled the interview with ${iv.candidateName}:\n\n` +
        `• Candidate:   ${iv.candidateName}\n` +
        `• Round:       ${round}\n` +
        `• Date:        ${formatDate(iv.scheduledDate)}\n` +
        `• Time:        ${formatTimeLabel(iv.scheduledTime)}\n` +
        `• Reason:      ${reason}\n\n` +
        `The candidate has been notified. Reassign a different interviewer from the Interviews page if this round still needs to happen:\n${window.location.origin}/admin/interviews\n\n` +
        "— NxtWave Interview Coordinator";
      await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
        action: "sendEmail", subject, body,
        recipients: admins.map(a => ({ email: a.email, name: a.displayName || "" })),
      });
    } catch (e) {
      console.error("Failed to notify admins of interview cancellation:", e);
    }
  };

  const openCancelModal = () => {
    setCancelReasonPreset("");
    setCancelReasonText("");
    setCancelModalOpen(true);
  };

  const cancelReasonValue = cancelReasonPreset === "Other" ? cancelReasonText.trim() : cancelReasonPreset;

  // Direct cancellation, same end state as an admin cancelling from the
  // Interviews page (markInterviewCancelled) — status flips to "cancelled"
  // immediately rather than just flagging a request for an admin to action,
  // so it shows correctly on both this page and the admin's right away.
  //
  // Before any of that: try to keep the interview alive by swapping in a
  // different interviewer at this exact same slot (see
  // attemptReassignment) — a candidate whose panelist cancels on them
  // shouldn't have to go pick a whole new time if someone else is simply
  // free right then. Only falls through to a real cancellation if nobody
  // eligible is available.
  const handleCancelInterview = async () => {
    if (!cancelReasonValue) return; // Confirm button is disabled without one, but guard anyway
    setSaving(true);
    try {
      const reassigned = await attemptReassignment(interview, template, {
        reason: cancelReasonValue, cause: "interviewer_cancel",
        actorUid: interview.interviewerId, actorName: interview.interviewerName || interview.interviewerEmail,
      }).catch(() => null);
      if (reassigned) {
        setInterview(iv => ({ ...iv, interviewerId: reassigned.id, interviewerName: reassigned.name, interviewerEmail: reassigned.email }));
        setToast({ message: `This slot was reassigned to ${reassigned.name} instead — the candidate's booking stays as-is.` });
        setCancelModalOpen(false);
        setSaving(false);
        return;
      }
      if (interview.eventId) {
        await callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, { action: "cancel", eventId: interview.eventId }).catch(() => {});
      }
      await markInterviewCancelled(id, { reason: cancelReasonValue, cancelledBy: "interviewer" });
      await freeSlotsForInterview(interview.interviewerId, interview.scheduledDate, interview.scheduledTime, interview.duration).catch(() => {});

      // Candidate is told the team will follow up — same wording as an
      // admin-initiated cancellation (see handleCancel in InterviewsPage.jsx)
      // — no separate email to the interviewer since they're the one who
      // just cancelled it.
      if (APPS_SCRIPT_URL && interview.candidateEmail) {
        callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action:  "sendEmail",
          subject: `Interview Cancelled: ${interview.round || interview.templateName || "Interview"}`,
          body:
            `Hi {{name}},\n\nThe following interview has been cancelled:\n\n` +
            `Round: ${interview.round || interview.templateName || "Interview"}\n` +
            `Date: ${formatDate(interview.scheduledDate)}\nTime: ${formatTimeLabel(interview.scheduledTime)}\n\n` +
            `Our team will connect with you again shortly.\n\n— NxtWave Team`,
          recipients: [{ email: interview.candidateEmail, name: interview.candidateName || "Candidate" }],
        }).catch(() => {});
      }

      setInterview(iv => ({ ...iv, status: "cancelled", cancelReason: cancelReasonValue, cancelledBy: "interviewer", eventId: null, meetLink: "" }));
      setToast({ message: "Interview cancelled. The candidate has been notified." });
      setCancelModalOpen(false);
      notifyAdminsInterviewCancelled(interview, cancelReasonValue);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setSaving(false);
  };

  const handleCandidateJoined = async () => {
    setSaving(true);
    await markCandidateAttendance(id, true);
    setInterview(iv => ({ ...iv, candidateJoined: true }));
    setToast({ message: "Attendance marked. You can now submit feedback." });
    setSaving(false);
  };

  // The evaluation form is reachable before the attendance gate even
  // appears (showEvaluation is true whenever the interview's scheduled
  // time hasn't passed yet) — so an interviewer can genuinely have
  // pre-filled/autosaved some scores here before ever confirming whether
  // the candidate actually joined. If that happened, say so explicitly
  // instead of the same generic confirm every time, so clicking No-show
  // isn't a surprise data loss.
  const handleCandidateNoShow = async () => {
    const hasScoring = !!(interview.feedback || interview.feedbackDraft);
    const message = hasScoring
      ? "You've already entered some evaluation scores for this interview.\n\nMarking the candidate as a no-show will permanently discard everything entered so far — a no-show can't carry a score.\n\nContinue?"
      : "Mark this candidate as a no-show?\n\nThis will set the interview status to no-show and no feedback is required.";
    if (!confirm(message)) return;
    setSaving(true);
    await markCandidateAttendance(id, false);
    setInterview(iv => ({ ...iv, candidateJoined: false, status: "no_show", feedback: undefined, feedbackDraft: undefined }));
    setToast({ message: "Marked as no-show." });
    setSaving(false);
  };

  // Undo path for "Candidate Joined" clicked in error, or the candidate
  // joined briefly then left before anything actually happened — reachable
  // any time up to Mark as Completed / Mark as Partially Completed, even
  // after starting (or fully submitting) the evaluation. Whatever was
  // entered is discarded — markCandidateAttendance clears both feedback and
  // feedbackDraft server-side; a no-show has nothing to evaluate.
  const handleUndoToNoShow = async () => {
    const hasScoring = !!(interview.feedback || interview.feedbackDraft);
    if (!confirm(
      hasScoring
        ? "Mark this candidate as a no-show instead?\n\nThe evaluation scores you've already entered (or submitted) for this interview will be permanently discarded — a no-show has no feedback.\n\nContinue?"
        : "Mark this candidate as a no-show instead?"
    )) return;
    setSaving(true);
    try {
      await markCandidateAttendance(id, false);
      setInterview(iv => ({ ...iv, candidateJoined: false, status: "no_show", feedback: undefined, feedbackDraft: undefined }));
      setToast({ message: "Changed to no-show — the evaluation was discarded." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setSaving(false);
  };

  const handleMarkCompleted = async () => {
    if (!confirm("Mark this interview as completed?")) return;
    setSaving(true);
    await markInterviewCompleted(id);
    setInterview(iv => ({ ...iv, status: "completed" }));
    setToast({ message: "Interview marked as completed." });
    setSaving(false);
  };

  const openPartialCompletionModal = () => {
    setPartialReasonPreset("");
    setPartialReasonText("");
    setPartialModalOpen(true);
  };

  const partialCompletionReason = partialReasonPreset === "Other" ? partialReasonText.trim() : partialReasonPreset;

  // Reached exclusively via the feedback form's own "Save as Partially
  // Completed" button now (validatePartialRatings in DynamicFeedbackForm) —
  // it already computed scoreIncomplete/missingSections/finalVerdict itself,
  // so this just opens the reason modal on top of it.
  const handleSubmitPartialFeedback = (feedbackData, errorMsg) => {
    if (errorMsg) return setToast({ message: errorMsg, type: "error" });
    setPendingPartialFeedback(feedbackData);
    openPartialCompletionModal();
  };

  const handleMarkPartiallyCompleted = async () => {
    if (!partialCompletionReason) return; // Save button is disabled without one, but guard anyway
    setSaving(true);
    try {
      const extraFields = {};
      if (pendingPartialFeedback) {
        // Came from the form's lenient "Save as Partially Completed" path —
        // this is the first time it's actually being persisted, and it
        // already has scoreIncomplete/missingSections/finalVerdict baked in.
        extraFields.feedback = pendingPartialFeedback;
      } else if (interview.feedback && template) {
        // A full Submit Evaluation already landed interview.feedback earlier
        // in this same session — just check whether it should now show as
        // Incomplete instead of a plain weighted average (e.g. one perfect
        // 25%-weighted section alone reading the same as a fully-scored
        // interview). Same scoreIncomplete/missingSections handling as an
        // incomplete sheet import (see import.service.js).
        const unrated = getUnratedVerdictDomains(template, interview.feedback);
        if (unrated.length) {
          extraFields.feedback = {
            ...interview.feedback,
            finalVerdict: null,
            scoreIncomplete: true,
            missingSections: unrated.map(d => d.label || d.id),
          };
        }
      }
      await markInterviewPartiallyCompleted(id, partialCompletionReason, extraFields);
      setInterview(iv => ({ ...iv, status: "partially_completed", partialCompletionReason, ...extraFields }));
      setToast({ message: "Interview marked as partially completed." });
      setPartialModalOpen(false);
      setPendingPartialFeedback(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setSaving(false);
  };

  const openDropOffModal = () => {
    setDropOffReasonPreset("");
    setDropOffReasonText("");
    setPendingDropOffFeedback(null);
    setDropOffModalOpen(true);
  };

  // Reached via the feedback form's own "Save as Candidate Drop-Off"
  // button — same lenient save handleSubmitPartialFeedback uses, just
  // opening this reason modal instead of the Partially Completed one.
  const handleSubmitDropOffFeedback = (feedbackData, errorMsg) => {
    if (errorMsg) return setToast({ message: errorMsg, type: "error" });
    setDropOffReasonPreset("");
    setDropOffReasonText("");
    setPendingDropOffFeedback(feedbackData);
    setDropOffModalOpen(true);
  };

  const dropOffReason = dropOffReasonPreset === "Other" ? dropOffReasonText.trim() : dropOffReasonPreset;

  // Distinct from both No-Show (candidate never joined) and Partially
  // Completed (there's a real, if incomplete, evaluation) — the candidate
  // joined, then left before there was enough to call it a real
  // evaluation. Feedback is optional here (unlike Partially Completed,
  // which always carries one): reached through the standalone button below
  // with nothing pending, any already-entered scores are discarded (with
  // a confirm) same as before; reached through the form's own "Save as
  // Candidate Drop-Off" button, pendingDropOffFeedback carries whatever was
  // filled in across instead.
  const handleMarkDroppedOff = async () => {
    if (!dropOffReason) return; // Save button is disabled without one, but guard anyway
    const hasScoring = !!(interview.feedback || interview.feedbackDraft);
    if (hasScoring && !pendingDropOffFeedback && !confirm(
      "The evaluation scores you've already entered (or submitted) for this interview will be permanently discarded — continue?"
    )) return;
    setSaving(true);
    try {
      const extraFields = pendingDropOffFeedback ? { feedback: pendingDropOffFeedback } : {};
      await markInterviewDroppedOff(id, dropOffReason, extraFields);
      setInterview(iv => ({ ...iv, status: "dropped_off", dropOffReason, feedback: pendingDropOffFeedback || undefined, feedbackDraft: undefined }));
      setToast({ message: "Interview marked as candidate drop-off." });
      setDropOffModalOpen(false);
      setPendingDropOffFeedback(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setSaving(false);
  };

  // Saves feedback WITHOUT marking completed — called from all form types while scheduled
  const handleSaveFeedback = async (feedbackData, errorMsg) => {
    if (errorMsg) return setToast({ message: errorMsg, type: "error" });
    setSaving(true);
    try {
      await saveFeedbackDraft(id, feedbackData);
      await clearFeedbackAutoDraft(id).catch(() => {});
      const saved = { ...feedbackData, submittedAt: new Date().toISOString() };
      setInterview(iv => ({ ...iv, feedback: saved, feedbackDraft: null }));
      setToast({ message: "Evaluation saved. Mark as Completed when the interview is done." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setSaving(false);
  };

  // Legacy generic form submit
  const handleLegacySubmit = async () => {
    const missingRatings = DEFAULT_FEEDBACK_QUESTIONS.filter(q => q.type === "rating" && !answers[q.id]);
    if (missingRatings.length > 0)
      return setToast({ message: `Please fill in: ${missingRatings.map(q => q.label).join(", ")}`, type: "error" });
    const recQuestion = DEFAULT_FEEDBACK_QUESTIONS.find(q => q.type === "select");
    if (recQuestion && !answers[recQuestion.id])
      return setToast({ message: "Please select an overall recommendation.", type: "error" });
    const overallRecommendation = recQuestion ? (answers[recQuestion.id] || "") : "";
    await handleSaveFeedback({ answers, overallRecommendation, comments }, null);
  };

  // Legacy form (no template) autosave — Dynamic/Structured forms manage their own.
  const legacyAutosaveEnabled = !!interview?.id && !template && !loading && !interview?.feedback?.submittedAt;
  const legacyDraftData = useMemo(() => ({ answers, comments }), [answers, comments]);
  const { status: legacyDraftStatus, lastSavedAt: legacyDraftSavedAt } = useAutosaveDraft(
    legacyDraftData,
    (data) => saveFeedbackAutoDraft(interview.id, data),
    { enabled: legacyAutosaveEnabled }
  );

  if (loading) return (
    <div className="p-4 sm:p-6 md:p-8 max-w-3xl">
      <Skeleton className="h-4 w-40 mb-6" />
      <div className="flex items-start justify-between mb-6">
        <div className="space-y-2.5">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-4 w-32" />
        </div>
        <Skeleton className="h-6 w-24 rounded-full" />
      </div>
      <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 space-y-4">
        <Skeleton className="h-3 w-32" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="space-y-1.5">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-4 w-28" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
  if (!interview) return (
    <div className="p-4 sm:p-6 md:p-8 max-w-3xl">
      <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-10 text-center">
        <AlertTriangle className="w-8 h-8 text-gray-300 mx-auto mb-3" />
        <p className="text-sm text-gray-400">Interview not found.</p>
      </div>
    </div>
  );

  const isPending    = interview.status === "pending_acceptance";
  const isScheduled  = interview.status === "scheduled";
  const isCompleted  = interview.status === "completed" || interview.status === "partially_completed";
  const hasFeedback  = !!interview.feedback?.submittedAt;
  // A Candidate Drop-Off CAN optionally carry feedback now (see
  // markInterviewDroppedOff's own comment) — kept separate from
  // isCompleted itself (that name means "a real evaluation was expected"
  // elsewhere in this file) so this only affects whether the read-only
  // display below shows up, never anything payment/completion-related.
  const isDroppedOffWithFeedback = interview.status === "dropped_off" && hasFeedback;
  const isDynamic    = !!(template?.domains);
  const isStructured = !!template && !isDynamic;

  const interviewStart    = parseInterviewStart(interview.scheduledDate, interview.scheduledTime);
  const pastTime          = !!interviewStart && now.getTime() >= interviewStart.getTime();
  const attended          = interview.candidateJoined ?? null; // null | true | false
  const showAttendanceGate = isScheduled && pastTime && attended === null;
  const isNoShow          = attended === false;
  const showEvaluation    = isCompleted || isDroppedOffWithFeedback || (isScheduled && !showAttendanceGate && !isNoShow);
  const canComplete       = hasFeedback && pastTime && attended === true;
  const canCancelInterview = isScheduled && !pastTime;

  const totalQuestions = template?.questionIds?.length || 0;
  const askedCount      = interview.questionsAsked?.length || 0;
  // Prefer the resumedFromInterviewId chain (current behavior); an embedded
  // priorSessions array only exists on interviews resumed before that
  // change, so it's still read as a fallback for those older records.
  const priorSessions   = linkedPriorSessions.length ? linkedPriorSessions : (interview.priorSessions || []);

  // Live candidate value wins when available — see the candidateId fetch
  // above. Falls back to the interview's own snapshot for legacy/imported
  // interviews with no resolvable candidate record.
  const resumeLink = candidate?.resumeLink || interview.resumeLink || "";
  const assignmentLinks = interview.assignmentLinks || [];

  const inputCls = "w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 transition-colors bg-white";
  const labelCls = "block text-sm font-semibold text-gray-700 mb-2";

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-3xl">
      <Link to="/interviewer/interviews"
        className="inline-flex items-center gap-1.5 text-sm text-gray-400 hover:text-emerald-600 transition-colors mb-6">
        <ArrowLeft className="w-3.5 h-3.5" /> Back to My Interviews
      </Link>

      {/* Header */}
      <motion.div initial="hidden" animate="visible" custom={0} variants={fadeUp}
        className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">{interview.candidateName}</h1>
          <p className="text-sm text-gray-500 mt-1">{interview.roleAppliedFor}</p>
          {template && (
            <span className="inline-block mt-2 text-xs bg-emerald-50 text-emerald-700 font-semibold px-2 py-0.5 rounded-full">
              {template.name}
            </span>
          )}
        </div>
        <div className="flex flex-col items-end gap-2">
          <Badge value={interview.status} />
          {/* "Beside complete" — the panelist's own view of their conduct
             feedback for this interview, once it's ready. Shows only the
             drafted coaching message (PanelistAuditModal's "panelist"
             audience), never the internal critical-findings detail. */}
          {interview.panelistAudit && (
            <button
              type="button"
              onClick={() => setPanelistFeedbackOpen(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-3 py-1.5 rounded-full hover:bg-brand-100 transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5" /> View My Feedback
            </button>
          )}
        </div>
      </motion.div>

      <PanelistAuditModal
        audience="panelist"
        interview={panelistFeedbackOpen ? interview : null}
        loading={false}
        onClose={() => setPanelistFeedbackOpen(false)}
      />

      {/* Details card */}
      <motion.div initial="hidden" animate="visible" custom={1} variants={fadeUp}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 mb-5">
        <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2 mb-4">
          <Calendar className="w-4 h-4 text-gray-400" /> Interview Details
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <p className="text-xs text-gray-400 mb-0.5">Date</p>
            <p className="text-sm font-semibold text-gray-800">{formatDate(interview.scheduledDate)}</p>
          </div>
          <div>
            <p className="text-xs text-gray-400 mb-0.5">Time</p>
            <p className="text-sm font-semibold text-gray-800">
              {formatTimeLabel(interview.scheduledTime)}
              {interview.scheduledTime && ` – ${formatTimeLabel(addMinutesToTimeLabel(interview.scheduledTime, interview.duration || 60))}`}
            </p>
          </div>
          <div>
            <p className="text-xs text-gray-400 mb-0.5">Duration</p>
            <p className="text-sm font-semibold text-gray-800">{interview.duration || 60} minutes</p>
          </div>
          <div>
            <p className="text-xs text-gray-400 mb-0.5">Round</p>
            <p className="text-sm font-semibold text-gray-800">{interview.round || "—"}</p>
          </div>
          <div>
            <p className="text-xs text-gray-400 mb-0.5">Candidate Email</p>
            <p className="text-sm font-semibold text-gray-800 break-all">{interview.candidateEmail || "—"}</p>
          </div>
          {interview.meetLink && (
            <div className="col-span-2">
              <p className="text-xs text-gray-400 mb-0.5">Meet Link</p>
              <div className="inline-flex items-center gap-1">
                <a href={interview.meetLink} target="_blank" rel="noreferrer" onClick={handleJoinMeet}
                  className="inline-flex items-center gap-1.5 text-sm text-emerald-600 font-medium hover:underline break-all">
                  <Video className="w-3.5 h-3.5 flex-shrink-0" /> {interview.meetLink} <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
                </a>
                <CopyButton value={interview.meetLink} />
              </div>
            </div>
          )}
          {resumeLink && (
            <div className="col-span-2">
              <p className="text-xs text-gray-400 mb-0.5">Resume</p>
              <a href={resumeLink} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-emerald-600 font-medium hover:underline">
                <FileText className="w-3.5 h-3.5 flex-shrink-0" /> View Resume <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
              </a>
            </div>
          )}
          {assignmentLinks.map((url, i) => (
            <div className="col-span-2" key={i}>
              <p className="text-xs text-gray-400 mb-0.5">Assignment {i + 1}</p>
              <a href={url} target="_blank" rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-emerald-600 font-medium hover:underline break-all">
                <FileText className="w-3.5 h-3.5 flex-shrink-0" /> {url} <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
              </a>
            </div>
          ))}
        </div>
      </motion.div>

      {/* Previous sessions — this interview was partially completed at least
         once and later resumed (see Reschedule & Resume, admin side). Each
         prior session's own Meet/recording stays reachable here, alongside
         whichever domains it already answered (shown read-only below). */}
      {priorSessions.length > 0 && (
        <motion.div initial="hidden" animate="visible" custom={1.5} variants={fadeUp}
          className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 mb-5">
          <p className="text-xs font-bold text-gray-400 uppercase tracking-wide mb-3">
            Previous Session{priorSessions.length > 1 ? "s" : ""}
          </p>
          <div className="space-y-3">
            {priorSessions.map((s, i) => (
              <div key={i} className="border border-gray-100 rounded-xl px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 mb-1.5">
                  <span className="font-semibold text-gray-700">Session {i + 1}</span>
                  <span>{s.interviewerName || s.interviewerEmail || "Unknown panelist"}</span>
                  {s.scheduledDate && <span>{formatDate(s.scheduledDate)}{s.scheduledTime ? ` · ${formatTimeLabel(s.scheduledTime)}` : ""}</span>}
                </div>
                {s.partialCompletionReason && (
                  <p className="text-xs text-amber-600 mb-1.5">Stopped: {s.partialCompletionReason}</p>
                )}
                <div className="flex flex-wrap gap-3">
                  {s.meetLink && (
                    <a href={s.meetLink} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium hover:underline">
                      <Video className="w-3 h-3" /> Meet <ArrowUpRight className="w-3 h-3" />
                    </a>
                  )}
                  {s.meetingRecordingUrl && (
                    <a href={s.meetingRecordingUrl} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium hover:underline">
                      <Video className="w-3 h-3" /> Recording <ArrowUpRight className="w-3 h-3" />
                    </a>
                  )}
                  {s.transcriptUrl && (
                    <a href={s.transcriptUrl} target="_blank" rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium hover:underline">
                      <FileText className="w-3 h-3" /> Transcript <ArrowUpRight className="w-3 h-3" />
                    </a>
                  )}
                  {!s.meetLink && !s.meetingRecordingUrl && !s.transcriptUrl && (
                    <span className="text-xs text-gray-300">No links saved for this session</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      )}

      {/* Accept / Decline */}
      {isPending && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-amber-50 border border-amber-200 rounded-[1.75rem] p-5 mb-5">
          <p className="text-sm font-semibold text-amber-800 mb-1">Awaiting your response</p>
          <p className="text-xs text-amber-600 mb-4">
            {formatDate(interview.scheduledDate)} at {formatTimeLabel(interview.scheduledTime)} · {interview.round}
          </p>
          <div className="flex gap-3">
            <button onClick={handleAccept} disabled={saving}
              className="inline-flex items-center gap-1.5 bg-emerald-600 text-white px-5 py-2 rounded-full text-sm font-semibold shadow-soft hover:bg-emerald-700 disabled:opacity-60 transition-colors">
              <CheckCircle2 className="w-4 h-4" /> Accept
            </button>
            <button onClick={openDeclineModal} disabled={saving}
              className="inline-flex items-center gap-1.5 bg-white border border-red-300 text-red-600 px-5 py-2 rounded-full text-sm font-semibold hover:bg-red-50 disabled:opacity-60 transition-colors">
              <XCircle className="w-4 h-4" /> Decline
            </button>
          </div>
        </motion.div>
      )}

      {/* ── Cancel Interview — for an already-scheduled interview, before it starts ── */}
      {canCancelInterview && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-white border border-gray-100 rounded-[1.75rem] p-5 mb-5 flex items-center justify-between gap-3">
          <p className="text-xs text-gray-400">Need to cancel this interview?</p>
          <button onClick={openCancelModal} disabled={saving}
            className="inline-flex items-center gap-1.5 bg-white border border-red-300 text-red-600 px-4 py-1.5 rounded-full text-xs font-semibold hover:bg-red-50 disabled:opacity-60 transition-colors flex-shrink-0">
            <XCircle className="w-3.5 h-3.5" /> Cancel Interview
          </button>
        </motion.div>
      )}

      {/* ── Attendance gate — appears once interview time has passed ── */}
      {showAttendanceGate && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-amber-50 border border-amber-200 rounded-[1.75rem] p-5 mb-5">
          <p className="text-sm font-bold text-amber-800 mb-1">Did the candidate join?</p>
          <p className="text-xs text-amber-600 mb-4">
            Scheduled for {formatTimeLabel(interview.scheduledTime)} · {formatDate(interview.scheduledDate)}
          </p>
          <div className="flex gap-3">
            <button onClick={handleCandidateJoined} disabled={saving}
              className="inline-flex items-center gap-1.5 bg-emerald-600 text-white px-5 py-2 rounded-full text-sm font-semibold shadow-soft hover:bg-emerald-700 disabled:opacity-60 transition-colors">
              <CheckCircle2 className="w-4 h-4" /> Candidate Joined
            </button>
            <button onClick={handleCandidateNoShow} disabled={saving}
              className="inline-flex items-center gap-1.5 bg-white border border-red-300 text-red-600 px-5 py-2 rounded-full text-sm font-semibold hover:bg-red-50 disabled:opacity-60 transition-colors">
              <XCircle className="w-4 h-4" /> Candidate Didn't Join
            </button>
          </div>
        </motion.div>
      )}

      {/* ── No-show confirmation ── */}
      {isNoShow && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-red-50 border border-red-200 rounded-[1.75rem] p-5 mb-5 flex items-center gap-3">
          <XCircle className="w-5 h-5 text-red-400 flex-shrink-0" />
          <div>
            <p className="text-sm font-semibold text-red-700">Candidate did not join</p>
            <p className="text-xs text-red-400 mt-0.5">Marked as no-show. No feedback required.</p>
          </div>
        </motion.div>
      )}

      {/* ── Partially Completed notice ── */}
      {interview.status === "partially_completed" && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-amber-50 border border-amber-200 rounded-[1.75rem] p-5 mb-5 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-amber-700">Marked as Partially Completed</p>
            <p className="text-xs text-amber-600 mt-0.5">
              Reason: {interview.partialCompletionReason || "—"}
            </p>
          </div>
        </motion.div>
      )}

      {/* ── Cancelled notice ── */}
      {interview.status === "cancelled" && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-red-50 border border-red-200 rounded-[1.75rem] p-5 mb-5 flex items-start gap-3">
          <XCircle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-red-700">Interview Cancelled</p>
            <p className="text-xs text-red-400 mt-0.5">
              Reason: {interview.cancelReason || "—"}
            </p>
          </div>
        </motion.div>
      )}

      {/* ── Candidate Drop-Off notice ── */}
      {interview.status === "dropped_off" && (
        <motion.div initial="hidden" animate="visible" custom={2} variants={fadeUp}
          className="bg-rose-50 border border-rose-200 rounded-[1.75rem] p-5 mb-5 flex items-start gap-3">
          <LogOut className="w-5 h-5 text-rose-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-rose-700">Marked as Candidate Drop-Off</p>
            <p className="text-xs text-rose-600 mt-0.5">
              Reason: {interview.dropOffReason || "—"}
            </p>
          </div>
        </motion.div>
      )}

      {/* ── Interview Guidelines / Format — template-specific, always live (never
          snapshotted onto the interview), so editing/removing it on the
          template applies immediately here too. ── */}
      {template?.guidelinesDocUrl && (
        <motion.div initial="hidden" animate="visible" custom={2.5} variants={fadeUp}
          className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-gray-400" /> Interview Guidelines / Format
            </h2>
            <p className="text-xs text-gray-400 mt-1">{template.guidelinesDocLabel || template.name}</p>
          </div>
          <a
            href={template.guidelinesDocUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-full shadow-soft hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            View Document
            <ArrowUpRight className="w-3.5 h-3.5" />
          </a>
        </motion.div>
      )}

      {/* ── Questions Asked — opens in a separate tab so the evaluation form isn't lost ── */}
      {showEvaluation && totalQuestions > 0 && (
        <motion.div initial="hidden" animate="visible" custom={3} variants={fadeUp}
          className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-gray-400" /> Questions Asked
            </h2>
            <p className="text-xs text-gray-400 mt-1">{askedCount} / {totalQuestions} marked</p>
          </div>
          <Link
            to={`/interviewer/interviews/${id}/questions`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 bg-emerald-600 text-white text-sm font-semibold rounded-full shadow-soft hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            View/Select Questions to be Asked
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </motion.div>
      )}

      {/* ── Evaluation section (scheduled or completed) ── */}
      {showEvaluation && (
        <motion.div initial="hidden" animate="visible" custom={4} variants={fadeUp}
          className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 mb-5">
          <div className="flex items-center justify-between mb-5">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-gray-400" /> Evaluation
            </h2>
            {hasFeedback && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Submitted {formatDateShort(interview.feedback.submittedAt)}
              </span>
            )}
          </div>

          {/* Feedback form — dynamic v2, editable while scheduled */}
          {isScheduled && isDynamic && (
            <DynamicFeedbackForm
              template={template}
              interview={interview}
              onSubmit={handleSaveFeedback}
              onSubmitPartial={handleSubmitPartialFeedback}
              onSubmitDropOff={handleSubmitDropOffFeedback}
              onMarkNoShow={handleUndoToNoShow}
              canMarkPartial={pastTime && attended === true}
              saving={saving}
              lockedDomainIds={interview.feedbackLockedDomains || []}
            />
          )}

          {/* Feedback form — structured v1, editable while scheduled */}
          {isScheduled && isStructured && (
            <StructuredFeedbackForm
              interview={interview} template={template}
              onSubmit={handleSaveFeedback} saving={saving}
            />
          )}

          {/* Feedback form — legacy (no template), editable while scheduled */}
          {isScheduled && !isDynamic && !isStructured && (
            <div className="space-y-5">
              {DEFAULT_FEEDBACK_QUESTIONS.map(q => (
                <div key={q.id}>
                  <label className={labelCls}>{q.label}{q.type === "rating" && <span className="text-red-500"> *</span>}</label>
                  {q.type === "rating" && (
                    <RatingInput value={answers[q.id] || 0} onChange={v => setAnswer(q.id, v)} />
                  )}
                  {q.type === "text" && (
                    <textarea rows={3} value={answers[q.id] || ""}
                      onChange={e => setAnswer(q.id, e.target.value)}
                      className={`${inputCls} resize-none`} />
                  )}
                  {q.type === "select" && (
                    <select value={answers[q.id] || ""} onChange={e => setAnswer(q.id, e.target.value)} className={inputCls}>
                      <option value="">— Select —</option>
                      {q.options.map(o => <option key={o} value={o}>{o}</option>)}
                    </select>
                  )}
                </div>
              ))}
              <div>
                <label className={labelCls}>Additional Comments</label>
                <textarea rows={3} value={comments} onChange={e => setComments(e.target.value)}
                  placeholder="Any additional observations…" className={`${inputCls} resize-none`} />
              </div>
              {legacyAutosaveEnabled && (
                <div className="flex justify-end">
                  <AutosaveIndicator status={legacyDraftStatus} lastSavedAt={legacyDraftSavedAt} />
                </div>
              )}
              <button onClick={handleLegacySubmit} disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 bg-emerald-600 text-white rounded-full py-2.5 text-sm font-semibold shadow-soft hover:bg-emerald-700 disabled:opacity-60 transition-colors">
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {saving ? "Saving…" : hasFeedback ? "Update Evaluation" : "Save Evaluation"}
              </button>
            </div>
          )}

          {/* Read-only feedback display — dynamic v2, only after completed
             (or a Candidate Drop-Off that had feedback attached). */}
          {(isCompleted || isDroppedOffWithFeedback) && hasFeedback && isDynamic && (
            <DynamicFeedbackDisplay template={template} feedbackData={interview.feedback} />
          )}

          {/* Read-only feedback display — structured v1, only after completed
             (or a Candidate Drop-Off that had feedback attached). */}
          {(isCompleted || isDroppedOffWithFeedback) && hasFeedback && isStructured && (
            <StructuredFeedbackDisplay
              interview={interview} template={template} feedback={interview.feedback}
            />
          )}

          {/* Read-only feedback display — legacy, only after completed
             (or a Candidate Drop-Off that had feedback attached). */}
          {(isCompleted || isDroppedOffWithFeedback) && hasFeedback && !isDynamic && !isStructured && (
            <div className="space-y-4">
              {DEFAULT_FEEDBACK_QUESTIONS.map(q => {
                const val = interview.feedback.answers?.[q.id];
                if (!val && val !== 0) return null;
                return (
                  <div key={q.id}>
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{q.label}</p>
                    {q.type === "rating" ? <RatingDisplay value={val} /> : <p className="text-sm text-gray-700 mt-1">{val}</p>}
                  </div>
                );
              })}
              {interview.feedback.comments && (
                <div>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Additional Comments</p>
                  <p className="text-sm text-gray-700 mt-1">{interview.feedback.comments}</p>
                </div>
              )}
            </div>
          )}

          {/* Mark as Completed — only when scheduled. "Mark as Partially
             Completed" used to live here too, gated on this same
             hasFeedback flag — which meant an interview cut short before
             every mandatory field across the whole template was filled
             could never reach it. That's now the form's own "Save as
             Partially Completed" button above, which only requires
             whatever sections were actually started to be complete. */}
          {isScheduled && (
            <div className="mt-6 pt-5 border-t border-gray-100">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-gray-700">Mark as Completed</p>
                  <p className="text-xs text-gray-400 mt-0.5">
                    {!hasFeedback && "Submit the evaluation above first."}
                    {hasFeedback && !pastTime && `Available after interview start time (${formatTimeLabel(interview.scheduledTime)}).`}
                    {canComplete && "Ready — interview time has passed and evaluation is submitted."}
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={handleMarkCompleted}
                    disabled={!canComplete || saving}
                    className={`inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-colors whitespace-nowrap ${
                      canComplete
                        ? "bg-emerald-600 text-white shadow-soft hover:bg-emerald-700"
                        : "bg-gray-100 text-gray-400 cursor-not-allowed"
                    }`}
                  >
                    {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                    {saving ? "Saving…" : "Mark as Completed"}
                  </button>
                </div>
              </div>
              {/* Undo/correction paths — for "Candidate Joined" clicked by
                 mistake, or the candidate left before/during the interview.
                 Reachable any time up to Mark as Completed/Partially
                 Completed, even after starting (or fully submitting) the
                 evaluation — whatever was entered gets discarded either way.
                 Only for !isDynamic now — the dynamic v2 form has its own
                 equivalent "Mark as No-show"/"Save as Candidate Drop-Off"
                 buttons right in the form itself (DynamicFeedbackForm), so
                 this would just be a duplicate there; the legacy
                 structured v1 form (and any interview with no feedback form
                 at all) has no such buttons of its own, so this stays its
                 only way to reach either outcome. */}
              {attended === true && !isDynamic && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleUndoToNoShow}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 bg-white border border-gray-200 px-3 py-1.5 rounded-full hover:bg-gray-50 hover:text-red-600 hover:border-red-200 disabled:opacity-50 transition-colors"
                  >
                    Candidate didn't show up? Mark as No-show
                  </button>
                  <button
                    type="button"
                    onClick={openDropOffModal}
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 bg-white border border-gray-200 px-3 py-1.5 rounded-full hover:bg-gray-50 hover:text-rose-600 hover:border-rose-200 disabled:opacity-50 transition-colors"
                  >
                    <LogOut className="w-3 h-3" /> Candidate left early? Mark as Drop-Off
                  </button>
                </div>
              )}
            </div>
          )}
        </motion.div>
      )}

      {/* Partially Completed — reason is mandatory, either a preset pick or free text under "Other" */}
      <Modal open={partialModalOpen} onClose={() => { setPartialModalOpen(false); setPendingPartialFeedback(null); }} title="Mark as Partially Completed">
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            This interview will be marked <span className="font-semibold text-amber-700">Partially Completed</span>.
            A reason is required — it's shown to admins for payment reconciliation and kept as part of the audit trail.
          </p>
          <div>
            <label className={labelCls}>Reason <span className="text-red-500">*</span></label>
            <select
              value={partialReasonPreset}
              onChange={e => setPartialReasonPreset(e.target.value)}
              className={inputCls}
            >
              <option value="" disabled>Select a reason…</option>
              {PARTIAL_COMPLETION_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {partialReasonPreset === "Other" && (
            <div>
              <label className={labelCls}>Please specify <span className="text-red-500">*</span></label>
              <textarea
                value={partialReasonText}
                onChange={e => setPartialReasonText(e.target.value)}
                rows={3}
                placeholder="Describe why the interview was only partially completed…"
                className={inputCls}
              />
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => { setPartialModalOpen(false); setPendingPartialFeedback(null); }}
              className="px-4 py-2 rounded-full text-sm font-semibold text-gray-600 hover:bg-gray-100 transition-colors">
              Cancel
            </button>
            <button
              onClick={handleMarkPartiallyCompleted}
              disabled={!partialCompletionReason || saving}
              className={`inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-colors ${
                partialCompletionReason
                  ? "bg-amber-600 text-white shadow-soft hover:bg-amber-700"
                  : "bg-gray-100 text-gray-400 cursor-not-allowed"
              }`}
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? "Saving…" : "Confirm Partially Completed"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Candidate Drop-Off — reason is mandatory, either a preset pick or
         free text under "Other". Unlike Partially Completed, no feedback is
         expected or carried through — a drop-off has nothing to evaluate. */}
      <Modal open={dropOffModalOpen} onClose={() => setDropOffModalOpen(false)} title="Mark as Candidate Drop-Off">
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            This interview will be marked <span className="font-semibold text-rose-700">Candidate Drop-Off</span> — the
            candidate joined, then left before there was anything meaningful to evaluate. A reason is required — it's
            shown to admins and kept as part of the audit trail.
          </p>
          <div>
            <label className={labelCls}>Reason <span className="text-red-500">*</span></label>
            <select
              value={dropOffReasonPreset}
              onChange={e => setDropOffReasonPreset(e.target.value)}
              className={inputCls}
            >
              <option value="" disabled>Select a reason…</option>
              {DROP_OFF_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {dropOffReasonPreset === "Other" && (
            <div>
              <label className={labelCls}>Please specify <span className="text-red-500">*</span></label>
              <textarea
                value={dropOffReasonText}
                onChange={e => setDropOffReasonText(e.target.value)}
                rows={3}
                placeholder="Describe what happened…"
                className={inputCls}
              />
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => setDropOffModalOpen(false)}
              className="px-4 py-2 rounded-full text-sm font-semibold text-gray-600 hover:bg-gray-100 transition-colors">
              Cancel
            </button>
            <button
              onClick={handleMarkDroppedOff}
              disabled={!dropOffReason || saving}
              className={`inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-colors ${
                dropOffReason
                  ? "bg-rose-600 text-white shadow-soft hover:bg-rose-700"
                  : "bg-gray-100 text-gray-400 cursor-not-allowed"
              }`}
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? "Saving…" : "Confirm Drop-Off"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Decline — reason is mandatory, either a preset pick or free text under "Other" */}
      <Modal open={declineModalOpen} onClose={() => setDeclineModalOpen(false)} title="Decline Interview">
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            This interview will be marked <span className="font-semibold text-red-700">Declined</span>.
            A reason is required — it's shown to the admin so they can reassign a different interviewer for this candidate.
          </p>
          <div>
            <label className={labelCls}>Reason <span className="text-red-500">*</span></label>
            <select
              value={declineReasonPreset}
              onChange={e => setDeclineReasonPreset(e.target.value)}
              className={inputCls}
            >
              <option value="" disabled>Select a reason…</option>
              {DECLINE_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {declineReasonPreset === "Other" && (
            <div>
              <label className={labelCls}>Please specify <span className="text-red-500">*</span></label>
              <textarea
                value={declineReasonText}
                onChange={e => setDeclineReasonText(e.target.value)}
                rows={3}
                placeholder="Describe why you're declining this interview…"
                className={inputCls}
              />
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => setDeclineModalOpen(false)}
              className="px-4 py-2 rounded-full text-sm font-semibold text-gray-600 hover:bg-gray-100 transition-colors">
              Cancel
            </button>
            <button
              onClick={handleDecline}
              disabled={!declineReason || saving}
              className={`inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-colors ${
                declineReason
                  ? "bg-red-600 text-white shadow-soft hover:bg-red-700"
                  : "bg-gray-100 text-gray-400 cursor-not-allowed"
              }`}
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? "Declining…" : "Confirm Decline"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Cancel Interview — reason is mandatory, either a preset pick or free text under "Other" */}
      <Modal open={cancelModalOpen} onClose={() => setCancelModalOpen(false)} title="Cancel Interview">
        <div className="space-y-4">
          <p className="text-sm text-gray-500">
            This interview will be marked <span className="font-semibold text-red-700">Cancelled</span> immediately — the calendar
            event will be removed and the candidate will be notified that the team will follow up to reschedule.
          </p>
          <div>
            <label className={labelCls}>Reason <span className="text-red-500">*</span></label>
            <select
              value={cancelReasonPreset}
              onChange={e => setCancelReasonPreset(e.target.value)}
              className={inputCls}
            >
              <option value="" disabled>Select a reason…</option>
              {CANCEL_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          {cancelReasonPreset === "Other" && (
            <div>
              <label className={labelCls}>Please specify <span className="text-red-500">*</span></label>
              <textarea
                value={cancelReasonText}
                onChange={e => setCancelReasonText(e.target.value)}
                rows={3}
                placeholder="Describe why this interview needs to be cancelled…"
                className={inputCls}
              />
            </div>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => setCancelModalOpen(false)}
              className="px-4 py-2 rounded-full text-sm font-semibold text-gray-600 hover:bg-gray-100 transition-colors">
              Back
            </button>
            <button
              onClick={handleCancelInterview}
              disabled={!cancelReasonValue || saving}
              className={`inline-flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold transition-colors ${
                cancelReasonValue
                  ? "bg-red-600 text-white shadow-soft hover:bg-red-700"
                  : "bg-gray-100 text-gray-400 cursor-not-allowed"
              }`}
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? "Cancelling…" : "Confirm Cancel"}
            </button>
          </div>
        </div>
      </Modal>

      {toast && <Toast message={toast.message} type={toast.type} onDone={() => setToast(null)} />}
      <JoinFromLaptopModal open={showLaptopGate} onClose={() => setShowLaptopGate(false)} />
    </div>
  );
}
