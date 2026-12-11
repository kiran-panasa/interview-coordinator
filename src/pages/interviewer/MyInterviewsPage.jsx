import { useRef, useState, useEffect } from "react";
import { formatDate, parseInterviewStart, formatTimeLabel } from "../../utils/dates";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { CalendarClock, MessageSquare } from "lucide-react";
import { useAuth } from "../../AuthContext";
import { useInterviewerInterviews } from "../../hooks/subscriptions";
import { refreshMeetLink } from "../../api/interviews";
import { subscribeToFeedbackDeadlineSettings } from "../../api/feedbackDeadlineSettings";
import { isFeedbackOverdue, isFeedbackLate } from "../../utils/feedbackDeadline";
import Badge from "../../components/Badge";
import Pagination from "../../components/Pagination";
import JoinFromLaptopModal from "../../components/JoinFromLaptopModal";
import PanelistAuditModal from "../../features/interviews/PanelistAuditModal";
import { isMobileDevice } from "../../utils/device";
import { usePagination } from "../../hooks/usePagination";
import { SkeletonRows } from "../../components/Skeleton";

const TABS = ["Upcoming", "Past", "All"];

// Who actually cancelled it matters — "You cancelled" reads very
// differently from "Cancelled by admin" or "Cancelled by candidate", and
// legacy records from before cancelledBy existed have neither.
function cancelledByLabel(cancelledBy) {
  if (cancelledBy === "interviewer") return "You cancelled";
  if (cancelledBy === "admin")       return "Cancelled by admin";
  if (cancelledBy === "candidate")   return "Cancelled by candidate";
  return "Cancelled";
}

const fadeUp = {
  hidden:  { opacity: 0, y: 12 },
  visible: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: i * 0.05, duration: 0.3, ease: "easeOut" } }),
};

export default function MyInterviewsPage() {
  const { userProfile } = useAuth();
  const interviews = useInterviewerInterviews(userProfile?.email, userProfile?.id);
  const [feedbackDeadlineSettings, setFeedbackDeadlineSettings] = useState(null);
  useEffect(() => subscribeToFeedbackDeadlineSettings(setFeedbackDeadlineSettings), []);

  // Auto-heals a row stuck with an eventId but no meetLink yet — Google
  // sometimes creates the Meet room noticeably later than the Calendar
  // event, later than the couple of retries scheduleInterviewMeet/
  // getMeetLink already do right when it's first scheduled. Previously the
  // only thing that ever retried this again later was the SAME effect on
  // Admin -> Interviews, which only fires for rows within whatever date
  // range an admin happens to have that page open to — this interviewer's
  // own upcoming interviews are a far more reliable place to catch it
  // before they actually need to join. See that page's own comment.
  const meetLinkRetried = useRef(new Set());
  useEffect(() => {
    const stuck = interviews.filter(iv =>
      iv.eventId && !iv.meetLink && iv.status !== "cancelled" && iv.status !== "declined"
      && !meetLinkRetried.current.has(iv.id)
    );
    stuck.forEach((iv, i) => {
      meetLinkRetried.current.add(iv.id);
      setTimeout(() => {
        refreshMeetLink(iv.id, iv.eventId).catch(err => console.error(`Background Meet link retry failed for ${iv.id}:`, err));
      }, i * 4000);
    });
  }, [interviews]);
  const [searchParams] = useSearchParams();
  const highlightId = searchParams.get("highlight");
  // A notification click can point at a cancelled/old interview that the
  // default Upcoming/All-status view would filter out — force both open
  // so the target row is guaranteed to actually be on screen.
  const [tab, setTab] = useState(highlightId ? "All" : "Upcoming");
  const [filterStatus, setFilterStatus] = useState("All");
  const [highlightedRow, setHighlightedRow] = useState(highlightId || null);
  // Lets a panelist answer "how many interviews did I take between these
  // dates" directly, on top of whichever tab/status is already selected —
  // scheduledDate is already a "YYYY-MM-DD" string everywhere else in this
  // file (see isPastStart/the Upcoming/Past tab filters above), same format
  // a native date input produces, so plain string comparison just works.
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Interviews should be conducted from a laptop — on a phone/tablet
  // browser, this blocks the Join Meet link and shows a polite nudge
  // instead of opening the meeting.
  const [showLaptopGate, setShowLaptopGate] = useState(false);
  const handleJoinMeet = (e, link) => {
    if (isMobileDevice()) { e.preventDefault(); setShowLaptopGate(true); }
  };

  // Same drafted coaching message InterviewDetail.jsx's "View My Feedback"
  // shows (PanelistAuditModal's "panelist" audience) — surfaced right here
  // in the list too, so an interviewer doesn't have to open each interview
  // just to see whether their own feedback is ready.
  const [panelistFeedbackTarget, setPanelistFeedbackTarget] = useState(null);

  // interviews starts out as the hook's initial [] and is replaced with a new
  // array reference the moment the first Firestore snapshot arrives — compare
  // against that initial reference to know when real data has loaded.
  const initialInterviewsRef = useRef(interviews);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (interviews !== initialInterviewsRef.current) setLoaded(true);
  }, [interviews]);

  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  function isPastStart(scheduledDate, scheduledTime) {
    if (!scheduledDate) return false;
    const start = parseInterviewStart(scheduledDate, scheduledTime);
    return start ? start < now : scheduledDate < today;
  }

  let filtered = interviews;
  if (tab === "Upcoming") {
    filtered = interviews.filter(i =>
      i.scheduledDate >= today && i.status !== "cancelled" && i.status !== "declined"
    );
  } else if (tab === "Past") {
    filtered = interviews.filter(i =>
      i.scheduledDate < today ||
      i.status === "completed" || i.status === "cancelled" ||
      i.status === "declined" || i.status === "no_show" || i.status === "dropped_off"
    );
  }
  if (filterStatus !== "All") filtered = filtered.filter(i => i.status === filterStatus);
  if (fromDate) filtered = filtered.filter(i => i.scheduledDate >= fromDate);
  if (toDate) filtered = filtered.filter(i => i.scheduledDate <= toDate);

  const uniqueStatuses = [...new Set(interviews.map(i => i.status))].filter(Boolean).sort();

  const { paged, page, setPage, totalPages, total, pageSize } = usePagination(filtered);

  // Jump to whichever page the highlighted interview actually lands on,
  // then scroll to it and fade the ring out — a notification only tells
  // you the interview exists, not which page of the list it's on.
  useEffect(() => {
    if (!highlightId || !loaded) return;
    const idx = filtered.findIndex(i => i.id === highlightId);
    if (idx === -1) return;
    const targetPage = Math.floor(idx / pageSize) + 1;
    if (targetPage !== page) {
      setPage(targetPage);
      return;
    }
    const t1 = setTimeout(() => {
      document.getElementById(`myiv-row-${highlightId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 50);
    const t2 = setTimeout(() => setHighlightedRow(null), 2500);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [highlightId, loaded, filtered, pageSize, page, setPage]);

  return (
    <div className="p-4 sm:p-6 md:p-8">
      {/* Sticky header: title + tabs + status/date filters stay reachable
         while scrolling a long interview list. top-14 clears
         InterviewerLayout's fixed mobile top bar, md:top-0 on desktop. */}
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div initial="hidden" animate="visible" variants={fadeUp} className="mb-6 md:mb-8">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight">My Interviews</h1>
        <p className="text-sm text-gray-500 mt-1">{interviews.length} total</p>
      </motion.div>

      <div className="flex gap-1 mb-5 border-b border-gray-200 overflow-x-auto scrollbar-thin">
        {TABS.map(t => (
          <button key={t} onClick={() => { setTab(t); setFilterStatus("All"); }}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px whitespace-nowrap transition-colors ${
              tab === t
                ? "border-emerald-600 text-emerald-600"
                : "border-transparent text-gray-500 hover:text-gray-700"
            }`}>
            {t}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-2">
        <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
          className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500">
          <option value="All">All Statuses</option>
          {uniqueStatuses.map(s => (
            <option key={s} value={s}>{s.replace(/_/g, " ")}</option>
          ))}
        </select>
        <div className="flex items-center gap-1.5 text-sm text-gray-500">
          <span>From</span>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)}
            className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
        </div>
        <div className="flex items-center gap-1.5 text-sm text-gray-500">
          <span>To</span>
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)}
            className="border border-gray-300 rounded-lg px-2.5 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
        </div>
        {(fromDate || toDate) && (
          <button type="button" onClick={() => { setFromDate(""); setToDate(""); }}
            className="text-xs text-gray-400 hover:text-gray-600 font-medium">
            Clear dates
          </button>
        )}
      </div>

      {/* Visible count of whatever's actually matching right now (tab +
         status + date range together) — the header above only ever shows
         the grand total, which isn't what a panelist filtering by date
         wants to know. */}
      <p className="text-sm text-gray-500 mb-5">
        {(fromDate || toDate) ? (
          <>Showing <span className="font-semibold text-gray-700">{total}</span> interview{total === 1 ? "" : "s"}{fromDate ? ` from ${formatDate(fromDate)}` : ""}{toDate ? ` to ${formatDate(toDate)}` : ""}</>
        ) : (
          <>Showing <span className="font-semibold text-gray-700">{total}</span> interview{total === 1 ? "" : "s"}</>
        )}
      </p>
      </div>
      {/* ── end sticky header ── */}

      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1, duration: 0.3 }}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden"
      >
        {!loaded ? (
          <div className="p-4"><SkeletonRows count={6} /></div>
        ) : filtered.length === 0 ? (
          <div className="text-center text-gray-400 py-14">
            <div className="flex flex-col items-center gap-2">
              <CalendarClock className="w-6 h-6 text-gray-300" />
              No interviews found
            </div>
          </div>
        ) : (
          <>
            {/* Mobile: one card per interview, no sideways scrolling to read
               a cramped table on a phone — same list, just stacked. */}
            <div className="md:hidden divide-y divide-gray-50">
              {paged.map((i, idx) => (
                <motion.div
                  key={i.id}
                  id={`myiv-row-${i.id}`}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.03 }}
                  className={`p-4 ${highlightedRow === i.id ? "bg-emerald-50 ring-2 ring-emerald-400" : idx % 2 === 1 ? "bg-gray-50/40" : ""}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-gray-900 min-w-0 truncate">{i.candidateName}</p>
                    <Badge value={i.status} />
                  </div>
                  <p className="text-sm text-gray-600 mt-0.5">{i.round || i.roleAppliedFor || "—"}</p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 mt-2">
                    <span>{formatDate(i.scheduledDate)}</span>
                    <span>{formatTimeLabel(i.scheduledTime)}</span>
                    <span>{i.duration || 60} min</span>
                  </div>
                  {i.status === "scheduled" && isPastStart(i.scheduledDate, i.scheduledTime) && i.candidateJoined == null && (
                    <span className="inline-block mt-2 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full">
                      Mark attendance
                    </span>
                  )}
                  {isFeedbackOverdue(i, feedbackDeadlineSettings) && (
                    <p className="text-[11px] text-red-600 mt-1 font-bold">Feedback Overdue</p>
                  )}
                  {isFeedbackLate(i, feedbackDeadlineSettings) && (
                    <p className="text-[11px] text-amber-600 mt-1 font-bold">Feedback Submitted Late</p>
                  )}
                  <div className="mt-2.5 flex items-center gap-3">
                    {i.meetLink && i.status === "scheduled" && (
                      <a href={i.meetLink} target="_blank" rel="noreferrer" onClick={(e) => handleJoinMeet(e, i.meetLink)}
                        className="text-xs text-emerald-700 font-semibold hover:text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full whitespace-nowrap">
                        Join Meet
                      </a>
                    )}
                    {i.status === "cancelled" ? (
                      <p className="text-xs text-gray-500" title={i.cancelReason || ""}>
                        {cancelledByLabel(i.cancelledBy)}
                        {i.cancelReason ? `: ${i.cancelReason}` : " (no reason given)"}
                      </p>
                    ) : i.status === "declined" ? (
                      <p className="text-xs text-gray-500" title={i.declineReason || ""}>
                        {i.declineReason ? `Reason: ${i.declineReason}` : "No reason given"}
                      </p>
                    ) : (
                      <Link to={`/interviewer/interviews/${i.id}`}
                        className="text-xs text-emerald-600 font-semibold hover:text-emerald-700 whitespace-nowrap">View</Link>
                    )}
                    {i.panelistAudit && (
                      <button type="button" onClick={() => setPanelistFeedbackTarget(i)}
                        className="inline-flex items-center gap-1 text-xs text-brand-700 font-semibold hover:text-brand-800 bg-brand-50 border border-brand-200 px-2 py-0.5 rounded-full whitespace-nowrap">
                        <MessageSquare className="w-3 h-3" /> View My Feedback
                      </button>
                    )}
                  </div>
                </motion.div>
              ))}
            </div>

            {/* Desktop: unchanged table. */}
            <table className="hidden md:table w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100">
                  {["Candidate", "Role", "Round", "Date", "Time", "Duration", "Status", ""].map(h => (
                    <th key={h} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {paged.map((i, idx) => (
                  <motion.tr
                    key={i.id}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.03 }}
                    className={`transition-colors ${highlightedRow === i.id ? "bg-emerald-50 ring-2 ring-emerald-400" : idx % 2 === 1 ? "bg-gray-50/40 hover:bg-gray-50/70" : "bg-white hover:bg-gray-50/70"}`}
                  >
                    <td className="px-4 py-3 font-semibold text-gray-900">{i.candidateName}</td>
                    <td className="px-4 py-3 text-gray-600">{i.roleAppliedFor || "—"}</td>
                    <td className="px-4 py-3 text-gray-600">{i.round || "—"}</td>
                    <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{formatDate(i.scheduledDate)}</td>
                    <td className="px-4 py-3 text-gray-600">{formatTimeLabel(i.scheduledTime)}</td>
                    <td className="px-4 py-3 text-gray-600">{i.duration || 60} min</td>
                    <td className="px-4 py-3">
                      <Badge value={i.status} />
                      {i.status === "scheduled" && isPastStart(i.scheduledDate, i.scheduledTime) && i.candidateJoined == null && (
                        <span className="ml-1.5 text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded-full whitespace-nowrap">
                          Mark attendance
                        </span>
                      )}
                      {isFeedbackOverdue(i, feedbackDeadlineSettings) && (
                        <p className="text-[11px] text-red-600 mt-1 font-bold">Feedback Overdue</p>
                      )}
                      {isFeedbackLate(i, feedbackDeadlineSettings) && (
                        <p className="text-[11px] text-amber-600 mt-1 font-bold">Feedback Submitted Late</p>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-[18rem]">
                      {i.meetLink && i.status === "scheduled" && (
                        <a href={i.meetLink} target="_blank" rel="noreferrer" onClick={(e) => handleJoinMeet(e, i.meetLink)}
                          className="text-xs text-emerald-700 font-semibold hover:text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full mr-3 whitespace-nowrap">
                          Join Meet
                        </a>
                      )}
                      {/* The reason itself, right here — no need to open
                         View just to find out why a cancelled/declined
                         interview says what it says. */}
                      {i.status === "cancelled" ? (
                        <p className="text-xs text-gray-500 truncate" title={i.cancelReason || ""}>
                          {cancelledByLabel(i.cancelledBy)}
                          {i.cancelReason ? `: ${i.cancelReason}` : " (no reason given)"}
                        </p>
                      ) : i.status === "declined" ? (
                        <p className="text-xs text-gray-500 truncate" title={i.declineReason || ""}>
                          {i.declineReason ? `Reason: ${i.declineReason}` : "No reason given"}
                        </p>
                      ) : (
                        <Link to={`/interviewer/interviews/${i.id}`}
                          className="text-xs text-emerald-600 font-semibold hover:text-emerald-700 whitespace-nowrap">View</Link>
                      )}
                      {i.panelistAudit && (
                        <button type="button" onClick={() => setPanelistFeedbackTarget(i)}
                          className="inline-flex items-center gap-1 ml-3 text-xs text-brand-700 font-semibold hover:text-brand-800 bg-brand-50 border border-brand-200 px-2 py-0.5 rounded-full whitespace-nowrap">
                          <MessageSquare className="w-3 h-3" /> View My Feedback
                        </button>
                      )}
                    </td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
            <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} />
          </>
        )}
      </motion.div>

      <JoinFromLaptopModal open={showLaptopGate} onClose={() => setShowLaptopGate(false)} />

      <PanelistAuditModal
        audience="panelist"
        interview={panelistFeedbackTarget}
        loading={false}
        onClose={() => setPanelistFeedbackTarget(null)}
      />
    </div>
  );
}
