import { useState, useEffect, useRef, useLayoutEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Users, UserPlus, CalendarClock, LayoutGrid, BarChart3 } from "lucide-react";
import { useAuth } from "../../AuthContext";
import { getSlotsForInterviewers, subscribeToSlotsForInterviewers, subscribeToBlockedDates } from "../../api/firestore";
import { useUserNotifications, useScheduleInvites, useInterviews, usePendingScheduleInvites } from "../../hooks/subscriptions";
import { useSkills, useRounds, useTemplates, useUsers, useCandidates, usePrograms } from "../../hooks/queries";
import Toast from "../../components/Toast";
import InterviewerNudgeTab from "../../features/nudge/InterviewerNudgeTab";
import CandidateSchedulingTab from "../../features/nudge/CandidateSchedulingTab";
import SlotOverviewTab from "../../features/nudge/SlotOverviewTab";
import NudgeAnalyticsTab from "../../features/nudge/NudgeAnalyticsTab";

const TABS = [
  { id: "interviewers", label: "Interviewers",  icon: Users },
  { id: "pending",      label: "Pending Nudge", icon: UserPlus },
  { id: "candidates",   label: "Candidates",    icon: CalendarClock },
  { id: "slots",        label: "Slot Overview", icon: LayoutGrid },
  { id: "analytics",    label: "Analytics",     icon: BarChart3 },
];

export default function NudgePage() {
  const { currentUser, userProfile } = useAuth();
  const [activeTab, setActiveTab] = useState("interviewers");
  const [toast,     setToast]     = useState(null);

  const { data: templates  = [] } = useTemplates();
  const { data: usersAll   = [] } = useUsers();
  const { data: skills     = [] } = useSkills();
  const { data: rounds     = [] } = useRounds();
  const { data: programs   = [] } = usePrograms();
  const { data: candidates = [] } = useCandidates();
  const responses = useUserNotifications(currentUser.uid);
  // The full (unscoped, whole-collection) live listeners are expensive, so
  // they're only actually subscribed while a tab that needs them is active
  // — reads the entire scheduleInvites/interviews collections only when an
  // admin is genuinely on Pending/Candidates/Analytics, not on every visit
  // to Nudge regardless of tab. The tab badges below use the already-scoped
  // usePendingScheduleInvites() instead, so they stay accurate either way.
  const needsInvites   = activeTab === "pending" || activeTab === "candidates" || activeTab === "analytics";
  const needsInterviews = activeTab === "analytics";
  const invites   = useScheduleInvites(needsInvites);
  const interviews = useInterviews(needsInterviews);
  const pendingInvites = usePendingScheduleInvites();

  const activeInterviewers = usersAll.filter(
    u => u.role === "interviewer" && u.status === "active"
  );

  const [ivrSlots,     setIvrSlots]     = useState({});
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [blockedDates, setBlockedDates] = useState([]);

  useEffect(() => subscribeToBlockedDates(setBlockedDates), []);

  // Manual refresh still available for the button in each tab
  const fetchSlots = async (ids) => {
    if (!ids.length) return;
    setSlotsLoading(true);
    try { setIvrSlots(await getSlotsForInterviewers(ids)); }
    finally { setSlotsLoading(false); }
  };

  // Real-time subscription — auto-updates when any interviewer adds/removes a slot
  const ivrIdsKey = activeInterviewers.map(u => u.id).join(",");
  useEffect(() => {
    if (!activeInterviewers.length) return;
    setSlotsLoading(true);
    return subscribeToSlotsForInterviewers(
      activeInterviewers.map(u => u.id),
      (slots) => { setIvrSlots(slots); setSlotsLoading(false); }
    );
  }, [ivrIdsKey]); // eslint-disable-line

  const unreadResponses  = responses.filter(n => n.type === "response" && n.status === "unread").length;
  const pendingBookings  = pendingInvites.length;
  const pendingNudgeCount = candidates.filter(c => c.nudgeStatus === "pending_nudge").length;

  const badgeFor = (id) => id === "interviewers" ? unreadResponses : id === "candidates" ? pendingBookings : id === "pending" ? pendingNudgeCount : 0;

  // Each tab's own campaign/filter card docks itself right below this
  // header as ITS OWN sticky element (see the --nudge-header-h custom
  // property below) — rather than hardcoding a pixel offset that would
  // silently drift out of sync whenever this title+tabs block's own
  // height changes (e.g. the tab pills wrapping onto two lines on a
  // narrow screen).
  const rootRef = useRef(null);
  const headerRef = useRef(null);
  useLayoutEffect(() => {
    const headerEl = headerRef.current, rootEl = rootRef.current;
    if (!headerEl || !rootEl) return;
    const setVar = () => rootEl.style.setProperty("--nudge-header-h", `${headerEl.offsetHeight}px`);
    setVar();
    const ro = new ResizeObserver(setVar);
    ro.observe(headerEl);
    return () => ro.disconnect();
  }, []);

  return (
    <div ref={rootRef} className="p-4 sm:p-6 md:p-8">
      {/* Sticky title + tab switcher — stays reachable while scrolling
         whichever tab's own content below. top-14 clears AdminLayout's
         fixed mobile top bar, md:top-0 on desktop. */}
      <div ref={headerRef} className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-6"
      >
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight">Nudge</h1>
        <p className="text-sm text-gray-500 mt-1">Collect interviewer slots, then invite candidates to schedule</p>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}
        className="flex gap-1 bg-gray-100 p-1.5 rounded-full w-fit max-w-full mb-8 overflow-x-auto scrollbar-thin"
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          const badge = badgeFor(id);
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`relative px-5 py-2.5 text-sm font-semibold rounded-full whitespace-nowrap flex-shrink-0 transition-colors flex items-center gap-2 ${
                isActive
                  ? "text-brand-700"
                  : badge > 0
                    ? "text-red-600 hover:text-red-700"
                    : "text-gray-500 hover:text-gray-800"
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId="nudgeTabIndicator"
                  className="absolute inset-0 bg-white rounded-full shadow-sm border border-gray-200"
                  transition={{ type: "spring", stiffness: 500, damping: 35 }}
                />
              )}
              <span className="relative flex items-center gap-2">
                <Icon className="w-3.5 h-3.5" />
                {label}
                {badge > 0 && (
                  <span className="text-[10px] font-bold bg-red-500 text-white px-1.5 py-0.5 rounded-full">{badge}</span>
                )}
              </span>
            </button>
          );
        })}
      </motion.div>
      </div>
      {/* ── end sticky header ── */}

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          // No y-translate here (opacity only) — each tab now has its own
          // sticky Config card inside it, and a `transform` on this
          // wrapper (even the identity transform framer-motion leaves
          // behind at rest) can make position:sticky descendants stick
          // relative to this wrapper instead of the real scroll
          // container, in some browsers.
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
        >
          {activeTab === "interviewers" && (
            <InterviewerNudgeTab
              currentUser={currentUser} userProfile={userProfile}
              programs={programs} templates={templates} skills={skills} users={usersAll} activeInterviewers={activeInterviewers}
              responses={responses}
              ivrSlots={ivrSlots} slotsLoading={slotsLoading} fetchSlots={fetchSlots}
              setToast={setToast}
              blockedDates={blockedDates}
            />
          )}

          {activeTab === "slots" && (
            <SlotOverviewTab
              programs={programs} templates={templates} skills={skills} activeInterviewers={activeInterviewers}
              ivrSlots={ivrSlots} slotsLoading={slotsLoading} fetchSlots={fetchSlots}
              blockedDates={blockedDates}
            />
          )}

          {activeTab === "pending" && (
            <CandidateSchedulingTab
              currentUser={currentUser}
              templates={templates} programs={programs} candidates={candidates}
              users={usersAll} activeInterviewers={activeInterviewers} rounds={rounds}
              invites={invites} ivrSlots={ivrSlots}
              setToast={setToast}
              blockedDates={blockedDates}
              pendingOnly
            />
          )}

          {activeTab === "candidates" && (
            <CandidateSchedulingTab
              currentUser={currentUser}
              templates={templates} programs={programs} candidates={candidates}
              users={usersAll} activeInterviewers={activeInterviewers} rounds={rounds}
              invites={invites} ivrSlots={ivrSlots}
              setToast={setToast}
              blockedDates={blockedDates}
            />
          )}

          {activeTab === "analytics" && (
            <NudgeAnalyticsTab
              invites={invites} interviews={interviews}
              templates={templates} programs={programs} users={usersAll}
              blockedDates={blockedDates}
              setToast={setToast}
            />
          )}
        </motion.div>
      </AnimatePresence>

      {toast && <Toast message={toast.message} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  );
}
