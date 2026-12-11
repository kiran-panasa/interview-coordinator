import { useMemo, useState, useEffect } from "react";
import { motion } from "framer-motion";
import {
  PieChart, Users, CalendarClock, CheckCircle2, Hourglass, RefreshCw,
  XCircle, UserX, UserMinus, AlertTriangle, Download, X, ArrowUpDown, Lock, CalendarDays, LogOut,
  LineChart as LineChartIcon, Table2,
} from "lucide-react";
import { DaySnapshotChart, SeriesTrendChart } from "../../features/analytics/TrendChart";
import { useAuth } from "../../AuthContext";
import { useInterviewsInDateRange } from "../../hooks/subscriptions";
import { useTemplates, usePrograms, useUsers, useVendors } from "../../hooks/queries";
import { usePagination } from "../../hooks/usePagination";
import { isSupersededPartial } from "../../utils/interviewCompletionStats";
import { subscribeToFeedbackDeadlineSettings } from "../../api/feedbackDeadlineSettings";
import { isFeedbackOverdue, isFeedbackLate } from "../../utils/feedbackDeadline";
import { exportVendorAnalytics } from "../../utils/vendorAnalyticsExport";
import { getSlotsForInterviewers, getBusyWindowsForInterviewers } from "../../api/firestore";
import { collapseSlotsByDurationGrouped } from "../../utils/slotAvailability";
import SkillsSelect from "../../components/SkillsSelect";
import DatePicker from "../../components/DatePicker";
import Pagination from "../../components/Pagination";

// ── Date-range helpers — same shape as InterviewerStatsPage's own, kept
// local rather than shared since each page's "previous period" math differs
// (this page needs one, that page doesn't). ──────────────────────────────
// Local calendar date, not toISOString() — that converts to UTC first,
// which silently shifts the date backward by a day for any positive UTC
// offset (e.g. IST, UTC+5:30: local midnight Nov 1 is 18:30 UTC on Oct 31).
// scheduledDate strings elsewhere in this app are plain local calendar
// dates, not UTC timestamps, so this has to match that or every period
// boundary (and the header's own date range) comes out one day early.
function iso(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function todayIso() { return iso(new Date()); }
function addDays(d, n) { const copy = new Date(d); copy.setDate(copy.getDate() + n); return copy; }
// offset in whole days — 0 = today, -1 = yesterday, 1 = tomorrow.
function dayRange(offset = 0) {
  const d = iso(addDays(new Date(), offset));
  return { from: d, to: d };
}
// offset in whole weeks — 0 = this week, -1 = previous week, 1 = next week.
function weekRange(offset = 0) {
  const now = addDays(new Date(), offset * 7);
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now); monday.setDate(now.getDate() + diffToMonday);
  const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
  return { from: iso(monday), to: iso(sunday) };
}
// offset in whole months — 0 = this month, -1 = previous month, 1 = next month.
function monthRange(offset = 0) {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  const last  = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0);
  return { from: iso(first), to: iso(last) };
}
function allTimeRange() { return { from: "2000-01-01", to: "2099-12-31" }; }
function parseLocalIso(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function enumerateDates(fromIso, toIso) {
  const out = [];
  let d = parseLocalIso(fromIso);
  const end = parseLocalIso(toIso);
  while (d <= end) { out.push(iso(d)); d = addDays(d, 1); }
  return out;
}
// Chunks a sequential run of date strings into Monday-start calendar weeks —
// used for Month view's "per week" granularity. A month's first/last chunk
// is naturally partial (the month rarely starts/ends on a Monday); that's
// fine, each chunk is just labeled by whatever dates it actually covers.
function chunkIntoWeeks(dates) {
  const weeks = [];
  let current = [];
  dates.forEach(d => {
    if (parseLocalIso(d).getDay() === 1 && current.length) { weeks.push(current); current = []; }
    current.push(d);
  });
  if (current.length) weeks.push(current);
  return weeks;
}
// "16 Nov 2026" — a compact, readable form for the header's date range,
// parsed as a local date (not `new Date(isoStr)`, which some browsers
// read as UTC midnight and can again print one day early/late depending
// on the viewer's own timezone).
function formatRangeDate(isoStr) {
  const [y, m, d] = isoStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
// Quick-pick sub-options shown under the Day/Weekly/Monthly tabs — [offset,
// label] pairs, 0 always being "the current one". "Overall" has no concept
// of an offset, so it isn't listed here at all.
const DAY_QUICK_PICKS   = [[-1, "Yesterday"], [0, "Today"], [1, "Tomorrow"]];
const WEEK_QUICK_PICKS  = [[-1, "Previous Week"], [0, "This Week"], [1, "Next Week"]];
const MONTH_QUICK_PICKS = [[-1, "Previous Month"], [0, "This Month"], [1, "Next Month"]];

const UNASSIGNED_PROGRAM_ID = "__unassigned__";
const NO_VENDOR_ID = "__no_vendor__";

// One color per column category, reused for that column's header border +
// label AND its body cells further down — Completed is emerald everywhere
// on this page, Cancelled is amber everywhere, etc., same idea as Linear's
// issue tables or Notion's database columns color-coding by category
// instead of leaving every header the same uniform gray.
const ACCENT = {
  identity:   { border: "border-brand-300",   text: "text-brand-700" },
  panelists:  { border: "border-indigo-300",  text: "text-indigo-700" },
  slots:      { border: "border-cyan-300",    text: "text-cyan-700" },
  scheduled:  { border: "border-blue-300",    text: "text-blue-700" },
  completed:  { border: "border-emerald-300", text: "text-emerald-700" },
  partial:    { border: "border-sky-300",     text: "text-sky-700" },
  rescheduled:{ border: "border-violet-300",  text: "text-violet-700" },
  cancelled:  { border: "border-amber-300",   text: "text-amber-700" },
  noShow:     { border: "border-red-300",     text: "text-red-700" },
  droppedOff: { border: "border-rose-300",    text: "text-rose-700" },
  overdueFeedback: { border: "border-orange-300", text: "text-orange-700" },
  lateFeedback:    { border: "border-amber-300",  text: "text-amber-700" },
};

// A colored initial avatar per vendor/panelist row — same deterministic
// hash-based pattern already used for interviewer avatars in
// InterviewersPage.jsx, so every vendor gets its own consistent color at a
// glance (what the user meant by "colorful companywise") instead of every
// row looking identical.
const AVATAR_COLORS = [
  "bg-brand-100 text-brand-700",
  "bg-emerald-100 text-emerald-700",
  "bg-violet-100 text-violet-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-cyan-100 text-cyan-700",
];
function avatarColor(key) {
  let n = 0;
  for (const ch of (key || "")) n += ch.charCodeAt(0);
  return AVATAR_COLORS[n % AVATAR_COLORS.length];
}
function initials(name) {
  return (name || "?").split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2);
}

const SORT_OPTIONS = [
  { id: "scheduled",        name: "Scheduled" },
  { id: "completed",        name: "Completed" },
  { id: "panelists",        name: "Total Interviewers" },
  { id: "panelistsScheduled", name: "Interviewers with Interviews" },
  { id: "slotsReceived",    name: "Slots Received" },
  { id: "unutilizedSlots",  name: "Unutilized Slots" },
  { id: "completionRate",   name: "Completion Rate" },
  { id: "cancellationRate", name: "Cancellation Rate" },
  { id: "noShowRate",       name: "No-Show Rate" },
  { id: "droppedOff",       name: "Candidate Drop-Off" },
  { id: "overdueFeedback",  name: "Feedback Overdue" },
  { id: "lateFeedback",     name: "Feedback Submitted Late" },
];

function emptyCounts() {
  return {
    scheduled: 0, completed: 0, partiallyCompleted: 0, rescheduled: 0,
    cancelledAdmin: 0, cancelledStudent: 0, cancelledInterviewer: 0,
    noShow: 0, droppedOff: 0, declined: 0, overdueFeedback: 0, lateFeedback: 0,
  };
}

// feedbackDeadlineSettings backs two cross-cutting payment-impact flags,
// independent of every other bucket below (each also still counts toward
// Scheduled/Completed as usual): Overdue is a "scheduled" interview past
// its own feedback deadline (see isFeedbackOverdue's own comment) — not
// payable yet at all; Late is a "completed" interview whose feedback came
// in after that same deadline (isFeedbackLate) — already payable, but at
// whatever reduced Completed (Late Feedback) rate Pay Rates has configured.
function bumpCounts(row, iv, feedbackDeadlineSettings) {
  row.scheduled++;
  if (isFeedbackOverdue(iv, feedbackDeadlineSettings)) row.overdueFeedback++;
  if (iv.status === "completed") {
    row.completed++;
    if (isFeedbackLate(iv, feedbackDeadlineSettings)) row.lateFeedback++;
  }
  else if (iv.status === "partially_completed" && !isSupersededPartial(iv)) row.partiallyCompleted++;
  else if (iv.status === "no_show") row.noShow++;
  else if (iv.status === "dropped_off") row.droppedOff++;
  else if (iv.status === "declined") row.declined++;
  else if (iv.status === "cancelled") {
    // Independent of WHO cancelled it — a cancelled interview that was
    // then rebooked is both "cancelled by X" and "rescheduled" at once,
    // two different questions about the same record, not a double-count
    // of "scheduled" (the rebooked slot is its own separate document that
    // gets counted on its own whenever its own date falls in range).
    if (iv.rescheduledTo) row.rescheduled++;
    // An admin cancellation marked cancelCause:"candidate_issue" (the Cause
    // picker in InterviewsPage.jsx's cancel modal) is bucketed as a student
    // cancellation here, not admin — it's the candidate's own cancellation
    // just performed on their behalf, same reasoning as counting it toward
    // their cancel limit (see isCandidateCausedCancel). cancelledBy itself
    // stays "admin" on the record for who-actually-clicked audit purposes.
    if (iv.cancelledBy === "admin" && iv.cancelCause === "candidate_issue") row.cancelledStudent++;
    else if (iv.cancelledBy === "admin") row.cancelledAdmin++;
    else if (iv.cancelledBy === "candidate") row.cancelledStudent++;
    else if (iv.cancelledBy === "interviewer") row.cancelledInterviewer++;
  }
}

function withRates(row) {
  const cancelled = row.cancelledAdmin + row.cancelledStudent + row.cancelledInterviewer;
  return {
    ...row,
    cancelled,
    completionRate:   row.scheduled ? (row.completed / row.scheduled) * 100 : 0,
    cancellationRate: row.scheduled ? (cancelled / row.scheduled) * 100 : 0,
    noShowRate:       row.scheduled ? (row.noShow / row.scheduled) * 100 : 0,
  };
}

const pct = (n) => `${n.toFixed(0)}%`;

export default function VendorAnalyticsPage() {
  const { userProfile } = useAuth();

  // A live subscription (not a one-time fetch) — same reasoning as Settings
  // -> Pay Rates' own fix: settings an admin edits in a different tab/device
  // should show up here without a manual reload.
  const [feedbackDeadlineSettings, setFeedbackDeadlineSettings] = useState(null);
  useEffect(() => subscribeToFeedbackDeadlineSettings(setFeedbackDeadlineSettings), []);

  const [period,     setPeriod]     = useState("day"); // day | week | month | overall
  const [compareBy,  setCompareBy]  = useState("vendor"); // vendor | panelist
  // Which quick-pick is active within the current period tab — independent
  // per tab, so switching tabs and back remembers each one's own choice
  // instead of resetting. Only period "overall" has no offset at all.
  // Defaults to Yesterday (-1), not Today (0) — a full day's numbers are
  // final by the time anyone opens this page the next morning, where
  // "Today" is still mid-day and incomplete.
  const [dayOffset,   setDayOffset]   = useState(-1);
  const [weekOffset,  setWeekOffset]  = useState(0);
  const [monthOffset, setMonthOffset] = useState(0);

  const [vendorIds,   setVendorIds]   = useState([]);
  const [programIds,  setProgramIds]  = useState([]);
  const [templateIds, setTemplateIds] = useState([]);
  // A specific date (or range) filter, separate from the Weekly/Monthly/
  // Overall period toggle above — set either one and it overrides the
  // period entirely, same as the Vendor/Program/Template filters next to
  // it; empty (the default) just falls back to whatever period is active.
  const [dateFilterFrom, setDateFilterFrom] = useState("");
  const [dateFilterTo,   setDateFilterTo]   = useState("");
  const [search,      setSearch]      = useState("");
  const [sortBy,      setSortBy]      = useState("completed");
  const [sortDir,     setSortDir]     = useState("desc");
  // monthGranularity only matters while period === "month" and showGraph.
  // Graph and Table are independent, each visible by default the moment
  // the page loads — no click needed to see either one first.
  const [showGraph, setShowGraph] = useState(true);
  const [showTable, setShowTable] = useState(true);
  const [monthGranularity, setMonthGranularity]  = useState("week"); // week | day
  const [overallGranularity, setOverallGranularity] = useState("quarter"); // year | quarter | month
  const [overallYear, setOverallYear] = useState(() => new Date().getFullYear());
  const periodRange = period === "day" ? dayRange(dayOffset)
    : period === "week" ? weekRange(weekOffset)
    : period === "month" ? monthRange(monthOffset)
    : allTimeRange();
  const range = dateFilterFrom
    ? { from: dateFilterFrom, to: dateFilterTo || dateFilterFrom }
    : periodRange;

  // The REAL window the KPI cards/table/graph/date-banner should all be
  // scoped to and labeled with — identical to `range` for Day/Week/Month
  // (which already IS a sensible, narrow window), but for Overall this is
  // NEVER the wide 2000-2099 fetch sentinel `range` holds. `range` stays
  // wide there on purpose (fetched once, so switching Yearly/Quarterly/
  // Monthly or the Year dropdown is instant client-side re-bucketing, not a
  // fresh network round-trip) — `displayRange` is the actual granularity-
  // scoped window (one calendar year, or the last 6 quarters/months ending
  // today) everything downstream narrows to.
  const displayRange = useMemo(() => {
    if (period !== "overall") return range;
    if (overallGranularity === "year") return { from: `${overallYear}-01-01`, to: `${overallYear}-12-31` };
    const today = new Date();
    if (overallGranularity === "quarter") {
      const curQuarterIndex = today.getFullYear() * 4 + Math.floor(today.getMonth() / 3);
      const startIdx = curQuarterIndex - 5; // last 6 quarters, this one included
      const startYear = Math.floor(startIdx / 4), startQ = startIdx % 4;
      return { from: iso(new Date(startYear, startQ * 3, 1)), to: todayIso() };
    }
    // month — last 6 months, this one included
    return { from: iso(new Date(today.getFullYear(), today.getMonth() - 5, 1)), to: todayIso() };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, range, overallGranularity, overallYear]);

  // `interviewsLoading` is true from the instant the period/quick-pick
  // changes until the NEW range's data actually lands — `interviews` itself
  // deliberately keeps showing the previous range's rows that whole time
  // (see useInterviewsInDateRange), so this is what lets the KPI cards,
  // chart and table all visibly dim together while they're stale, rather
  // than silently looking like settled, correct numbers for the period
  // that's now selected — the dataviz skill's "refetch keeps the frame: old
  // render at reduced opacity" pattern, not a flash to empty and not a
  // skeleton either.
  const { interviews, loading: interviewsLoading } = useInterviewsInDateRange(range.from, range.to);

  const { data: templates = [] } = useTemplates();
  const { data: programs  = [] } = usePrograms();
  const { data: usersAll  = [] } = useUsers();
  const { data: vendors   = [] } = useVendors();

  const templateProgramById = useMemo(
    () => new Map(templates.map(t => [t.id, t.program || UNASSIGNED_PROGRAM_ID])),
    [templates]
  );
  const effectiveProgramOf = (templateId) => templateProgramById.get(templateId) || UNASSIGNED_PROGRAM_ID;
  const usersByEmail = useMemo(() => new Map(usersAll.map(u => [u.email, u])), [usersAll]);
  const vendorsById   = useMemo(() => new Map(vendors.map(v => [v.id, v.name])), [vendors]);
  const vendorNameOf  = (vendorId) => vendorId ? (vendorsById.get(vendorId) || "Unknown Vendor") : "No Vendor";

  const vendorOptions   = useMemo(() => vendors.map(v => ({ id: v.id, name: v.name })), [vendors]);
  const programOptions  = useMemo(() => programs.map(p => ({ id: p.id, name: p.name })), [programs]);
  const templateOptions = useMemo(
    () => templates
      .filter(t => !programIds.length || programIds.includes(t.program || UNASSIGNED_PROGRAM_ID))
      .map(t => ({ id: t.id, name: t.name })),
    [templates, programIds]
  );
  const passesCommonFilters = (iv) => {
    if (programIds.length && !programIds.includes(effectiveProgramOf(iv.templateId))) return false;
    if (templateIds.length && !templateIds.includes(iv.templateId)) return false;
    if (vendorIds.length && !vendorIds.includes(iv.vendorId)) return false;
    return true;
  };

  const filtered = useMemo(() => interviews.filter(passesCommonFilters),
    [interviews, programIds, templateIds, vendorIds, templateProgramById]); // eslint-disable-line

  // Same `filtered` (vendor/program/template already applied), narrowed
  // further to `displayRange` ONLY for Overall — Day/Week/Month's own
  // `filtered` is already exactly that scope via the real fetch, so this is
  // a no-op for them. Every KPI card, the vendor/panelist table, and Slots
  // Received/Unutilized all read from this (not the wider `filtered`) so
  // picking Quarterly vs Monthly vs a specific Year changes every number on
  // the page together, not just the chart.
  const statsFiltered = useMemo(() => {
    if (period !== "overall") return filtered;
    return filtered.filter(iv => iv.scheduledDate && iv.scheduledDate >= displayRange.from && iv.scheduledDate <= displayRange.to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, filtered, displayRange]);

  // Active interviewers, optionally narrowed to the selected vendors — the
  // denominator for "Total Panelists" and each vendor row's own count.
  // Counted from the users collection, not from who happened to have an
  // interview in range, so a panelist with zero interviews this week still
  // shows up as available capacity rather than silently vanishing.
  const activeInterviewers = useMemo(
    () => usersAll.filter(u => u.role === "interviewer" && u.status === "active"),
    [usersAll]
  );
  const panelistsByVendor = useMemo(() => {
    const m = new Map();
    activeInterviewers.forEach(u => {
      const k = u.vendorId || NO_VENDOR_ID;
      m.set(k, (m.get(k) || 0) + 1);
    });
    return m;
  }, [activeInterviewers]);
  const totalPanelists = useMemo(
    () => vendorIds.length
      ? activeInterviewers.filter(u => u.vendorId && vendorIds.includes(u.vendorId)).length
      : activeInterviewers.length,
    [activeInterviewers, vendorIds]
  );

  // ── Slot Overview — how many bookable interview slots this vendor's
  // interviewers actually offered ("received") vs. how many of those never
  // got booked ("unutilized"), for the active date range. Collapsed by
  // duration first (collapseSlotsByDurationGrouped) — the SAME step
  // Nudge's own Slot Overview tab applies before counting Free/Booked —
  // since raw availability docs are usually submitted in 30-min increments
  // and two of those back-to-back are only ONE bookable 60-min interview
  // slot, not two; counting the raw docs directly would roughly double
  // these numbers against what Slot Overview shows for the same range.
  // Duration comes from the selected Template filter when exactly one is
  // picked, else the same 60-minute default Slot Overview itself falls
  // back to with no template chosen.
  const effectiveSlotDuration = templateIds.length === 1
    ? (templates.find(t => t.id === templateIds[0])?.durationMinutes || 60)
    : 60;
  const slotInterviewers = useMemo(
    () => vendorIds.length
      ? activeInterviewers.filter(u => u.vendorId && vendorIds.includes(u.vendorId))
      : activeInterviewers,
    [activeInterviewers, vendorIds]
  );
  const [ivrSlots, setIvrSlots] = useState({});
  const [busyWindowsByInterviewer, setBusyWindowsByInterviewer] = useState({});
  const [slotsLoading, setSlotsLoading] = useState(false);
  const slotIvrIdsKey = slotInterviewers.map(u => u.id).sort().join(",");
  // One-time reads (getSlotsForInterviewers / getBusyWindowsForInterviewers),
  // NOT live listeners — this page can be looking at the entire company's
  // active interviewer roster at once (no vendor filter), and a persistent
  // onSnapshot PER interviewer at that scale was starving the page's other,
  // more important live interviews subscription of connection bandwidth,
  // making Total Scheduled etc. sit at 0 for minutes after changing the
  // date filter. A report page doesn't need millisecond-fresh slot data —
  // this refetches whenever the interviewer set or date range changes,
  // which is fresh enough.
  useEffect(() => {
    if (!slotIvrIdsKey) { setIvrSlots({}); return; }
    let cancelled = false;
    setSlotsLoading(true);
    getSlotsForInterviewers(slotIvrIdsKey.split(","))
      .then(slots => { if (!cancelled) setIvrSlots(slots); })
      .catch(() => { if (!cancelled) setIvrSlots({}); })
      .finally(() => { if (!cancelled) setSlotsLoading(false); });
    return () => { cancelled = true; };
  }, [slotIvrIdsKey]);
  useEffect(() => {
    if (!slotIvrIdsKey) { setBusyWindowsByInterviewer({}); return; }
    let cancelled = false;
    getBusyWindowsForInterviewers(slotIvrIdsKey.split(","), range.from, range.to)
      .then(map => { if (!cancelled) setBusyWindowsByInterviewer(Object.fromEntries(map)); })
      .catch(() => { if (!cancelled) setBusyWindowsByInterviewer({}); });
    return () => { cancelled = true; };
  }, [slotIvrIdsKey, range.from, range.to]);

  const slotCountsByVendor = useMemo(() => {
    const vendorOfInterviewer = new Map(slotInterviewers.map(u => [u.id, u.vendorId || NO_VENDOR_ID]));
    const rawInRange = slotInterviewers.flatMap(u =>
      (ivrSlots[u.id] || [])
        .filter(s => s.date >= displayRange.from && s.date <= displayRange.to)
        .map(s => ({ ...s, interviewerId: u.id }))
    );
    const collapsed = collapseSlotsByDurationGrouped(rawInRange, effectiveSlotDuration, busyWindowsByInterviewer);

    const m = new Map();
    collapsed.forEach(s => {
      const key = vendorOfInterviewer.get(s.interviewerId) || NO_VENDOR_ID;
      if (!m.has(key)) m.set(key, { received: 0, unutilized: 0 });
      const bucket = m.get(key);
      bucket.received++;
      if (!s.isBooked) bucket.unutilized++;
    });
    return m;
  }, [slotInterviewers, ivrSlots, busyWindowsByInterviewer, displayRange.from, displayRange.to, effectiveSlotDuration]);
  const totalSlotsReceived = useMemo(
    () => [...slotCountsByVendor.values()].reduce((a, b) => a + b.received, 0),
    [slotCountsByVendor]
  );
  const totalUnutilizedSlots = useMemo(
    () => [...slotCountsByVendor.values()].reduce((a, b) => a + b.unutilized, 0),
    [slotCountsByVendor]
  );

  // ── Aggregation — one pass builds the overall KPI totals, a second
  // groups the SAME filtered interviews by vendor or by panelist for the
  // comparison table. Both read from `filtered`, so the table's own totals
  // always reconcile exactly with the KPI cards above it. ──────────────
  const aggregateTotals = (list) => {
    const acc = emptyCounts();
    list.forEach(iv => bumpCounts(acc, iv, feedbackDeadlineSettings));
    return withRates(acc);
  };
  const totals = useMemo(() => aggregateTotals(statsFiltered), [statsFiltered, feedbackDeadlineSettings]);

  // ── Trend chart data — reuses the exact same `filtered` list and the
  // exact same bumpCounts/withRates math as the KPI cards/table above, just
  // re-bucketed by date instead of by vendor/panelist, so the chart can
  // never disagree with the rest of the page. Only the active period's
  // bucketing actually runs (the other two stay cheap no-ops). ──────────
  const interviewsByDate = useMemo(() => {
    const m = new Map();
    // Only Week/Month's charts actually read this — Day uses `totals`
    // directly and Overall builds its own year/quarter/month grouping
    // below, so skip this pass entirely for those (a real, if small, saving
    // when `filtered` is Overall's full multi-thousand-row history).
    if (period !== "week" && period !== "month") return m;
    filtered.forEach(iv => {
      if (!iv.scheduledDate) return;
      if (!m.has(iv.scheduledDate)) m.set(iv.scheduledDate, []);
      m.get(iv.scheduledDate).push(iv);
    });
    return m;
  }, [period, filtered]);
  const bucketLabel = (list, fallbackLabel) => {
    const t = aggregateTotals(list);
    return { label: fallbackLabel, completed: t.completed, cancelled: t.cancelled, rescheduled: t.rescheduled, noShow: t.noShow };
  };
  const weekChartData = useMemo(() => {
    if (period !== "week") return [];
    return enumerateDates(range.from, range.to).map(d => {
      const dt = parseLocalIso(d);
      const label = `${dt.toLocaleDateString("en-GB", { weekday: "short" })} ${dt.getDate()}`;
      return bucketLabel(interviewsByDate.get(d) || [], label);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, range.from, range.to, interviewsByDate]);
  const monthChartData = useMemo(() => {
    if (period !== "month") return [];
    const dates = enumerateDates(range.from, range.to);
    if (monthGranularity === "day") {
      return dates.map(d => bucketLabel(interviewsByDate.get(d) || [], String(parseLocalIso(d).getDate())));
    }
    return chunkIntoWeeks(dates).map(chunk => {
      const start = parseLocalIso(chunk[0]), end = parseLocalIso(chunk[chunk.length - 1]);
      const label = chunk.length > 1
        ? `${start.getDate()}–${end.getDate()} ${end.toLocaleDateString("en-GB", { month: "short" })}`
        : `${start.getDate()} ${start.toLocaleDateString("en-GB", { month: "short" })}`;
      return bucketLabel(chunk.flatMap(d => interviewsByDate.get(d) || []), label);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, range.from, range.to, monthGranularity, interviewsByDate]);
  // Overall has no fixed date range the way Week/Month do — these build
  // their OWN bounded, CONTINUOUS sequence of buckets (no skipped periods,
  // even where a period has zero interviews) that always ends at the
  // current year/quarter/month, never beyond it. That cap matters: a few
  // interviews dated years into the future (test data, a placeholder date,
  // whatever the cause) would otherwise show up as near-empty bars way out
  // past "now", stretching the whole chart to a mostly-blank timeline — so
  // those get left out of this trend view entirely (the KPI cards/table
  // above are unscoped and still count them in the real totals; only this
  // chart trims to a sane recent window).
  const QUARTER_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const overallChartData = useMemo(() => {
    if (period !== "overall") return [];
    const today = new Date();

    if (overallGranularity === "year") {
      // One YEAR at a time (picked from the dropdown next to this toggle),
      // broken down by its own 12 months — rather than ever cramming
      // multiple years into one comparison chart, which only gets more
      // cluttered as more years accumulate. Mirrors Monthly's own "pick a
      // specific one, see it broken down further" shape.
      const months = [];
      for (let m = 0; m < 12; m++) months.push(new Date(overallYear, m, 1));
      const keyOf = (d) => `${d.getFullYear()}-${d.getMonth()}`;
      const labelOf = (d) => d.toLocaleDateString("en-GB", { month: "short" });
      const buckets = new Map(months.map(d => [keyOf(d), []]));
      statsFiltered.forEach(iv => {
        if (!iv.scheduledDate) return;
        const d = parseLocalIso(iv.scheduledDate);
        const key = keyOf(d);
        if (buckets.has(key)) buckets.get(key).push(iv);
      });
      return months.map(d => bucketLabel(buckets.get(keyOf(d)), labelOf(d)));
    }

    if (overallGranularity === "quarter") {
      const WINDOW = 6; // last 6 quarters (1.5 years), ending at the current one
      const curQuarterIndex = today.getFullYear() * 4 + Math.floor(today.getMonth() / 3);
      const quarters = [];
      for (let i = WINDOW - 1; i >= 0; i--) {
        const idx = curQuarterIndex - i;
        quarters.push({ year: Math.floor(idx / 4), q: (idx % 4) + 1 });
      }
      const keyOf = (q) => `${q.year}-${q.q}`;
      // Month names, not "Q1"/"Q2" — e.g. "Jan–Mar 2026".
      const labelOf = (q) => {
        const startMonth = (q.q - 1) * 3;
        return `${QUARTER_MONTH_NAMES[startMonth]}–${QUARTER_MONTH_NAMES[startMonth + 2]} ${q.year}`;
      };
      const buckets = new Map(quarters.map(q => [keyOf(q), []]));
      statsFiltered.forEach(iv => {
        if (!iv.scheduledDate) return;
        const d = parseLocalIso(iv.scheduledDate);
        const key = `${d.getFullYear()}-${Math.floor(d.getMonth() / 3) + 1}`;
        if (buckets.has(key)) buckets.get(key).push(iv);
      });
      return quarters.map(q => bucketLabel(buckets.get(keyOf(q)), labelOf(q)));
    }

    // month
    const WINDOW = 6; // last 6 months, ending at the current one
    const months = [];
    for (let i = WINDOW - 1; i >= 0; i--) months.push(new Date(today.getFullYear(), today.getMonth() - i, 1));
    const keyOf = (d) => `${d.getFullYear()}-${d.getMonth()}`;
    const labelOf = (d) => d.toLocaleDateString("en-GB", { month: "short", year: "2-digit" });
    const buckets = new Map(months.map(d => [keyOf(d), []]));
    statsFiltered.forEach(iv => {
      if (!iv.scheduledDate) return;
      const d = parseLocalIso(iv.scheduledDate);
      const key = keyOf(d);
      if (buckets.has(key)) buckets.get(key).push(iv);
    });
    return months.map(d => bucketLabel(buckets.get(keyOf(d)), labelOf(d)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, overallGranularity, overallYear, statsFiltered]);

  // Dropdown options for Yearly — every year that actually has data, plus
  // the current year always included (so the dropdown is never empty
  // before any data exists for it), newest first.
  const availableOverallYears = useMemo(() => {
    const years = new Set(
      filtered.map(iv => (iv.scheduledDate ? parseLocalIso(iv.scheduledDate).getFullYear() : null)).filter(Boolean)
    );
    years.add(new Date().getFullYear());
    return [...years].sort((a, b) => b - a);
  }, [filtered]);

  // Distinct interviewers who actually had at least one interview in range
  // — "capacity" (Total Panelists, from the users collection) vs. "who
  // actually got used this period." Company-wide, for the Total row.
  const totalPanelistsScheduled = useMemo(
    () => new Set(statsFiltered.map(iv => iv.interviewerEmail).filter(Boolean)).size,
    [statsFiltered]
  );

  const groupRows = (list, keyOf, nameOf, extra) => {
    const map = new Map();
    const ivrSets = new Map(); // key -> Set of interviewerEmail, for panelistsScheduled below
    list.forEach(iv => {
      const key = keyOf(iv);
      if (!map.has(key)) { map.set(key, { key, name: nameOf(iv, key), ...emptyCounts() }); ivrSets.set(key, new Set()); }
      bumpCounts(map.get(key), iv, feedbackDeadlineSettings);
      if (iv.interviewerEmail) ivrSets.get(key).add(iv.interviewerEmail);
    });
    return [...map.values()].map(r => ({
      ...withRates(r),
      panelistsScheduled: ivrSets.get(r.key).size,
      ...(extra ? extra(r) : {}),
    }));
  };

  const vendorRows = useMemo(() => groupRows(
    statsFiltered,
    iv => iv.vendorId || NO_VENDOR_ID,
    (iv, key) => vendorNameOf(key === NO_VENDOR_ID ? null : key),
    (r) => ({
      panelists: panelistsByVendor.get(r.key) || 0,
      slotsReceived: slotCountsByVendor.get(r.key)?.received || 0,
      unutilizedSlots: slotCountsByVendor.get(r.key)?.unutilized || 0,
    })
  ), [statsFiltered, panelistsByVendor, slotCountsByVendor, vendorsById, feedbackDeadlineSettings]); // eslint-disable-line

  const panelistRows = useMemo(() => groupRows(
    statsFiltered,
    iv => iv.interviewerEmail || "(unknown)",
    (iv, key) => iv.interviewerName || usersByEmail.get(key)?.displayName || key,
    (r) => ({ vendorName: vendorNameOf(usersByEmail.get(r.key)?.vendorId) })
  ), [statsFiltered, usersByEmail, vendorsById, feedbackDeadlineSettings]); // eslint-disable-line

  const allRows = compareBy === "vendor" ? vendorRows : panelistRows;

  const searchedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allRows;
    return allRows.filter(r => r.name.toLowerCase().includes(q));
  }, [allRows, search]);

  const sortedRows = useMemo(() => {
    const dir = sortDir === "asc" ? 1 : -1;
    return [...searchedRows].sort((a, b) => {
      const av = a[sortBy] ?? 0;
      const bv = b[sortBy] ?? 0;
      return (av - bv) * dir;
    });
  }, [searchedRows, sortBy, sortDir]);

  const rowsPagination = usePagination(sortedRows, 10);

  const toggleSort = (field) => {
    if (sortBy === field) setSortDir(d => d === "desc" ? "asc" : "desc");
    else { setSortBy(field); setSortDir("desc"); }
  };

  const handleExport = () => {
    const base = ["Scheduled", "Completed", "Completion Rate", "Partially Completed", "Rescheduled", "Cancelled by Admin", "Cancelled by Student", "Cancelled by Interviewer (incl. Declined)", "Cancellation Rate", "No-Show", "No-Show Rate", "Candidate Drop-Off", "Feedback Overdue", "Feedback Submitted Late"];
    const headers = compareBy === "vendor" ? ["Vendor", "Total Interviewers", "Interviewers with Interviews", "Slots Received", "Unutilized Slots", ...base] : ["Panelist", "Vendor", ...base];
    const toRow = (r) => [
      r.name, ...(compareBy === "vendor" ? [r.panelists, r.panelistsScheduled, r.slotsReceived, r.unutilizedSlots] : [r.vendorName]),
      r.scheduled, r.completed, `${r.completionRate.toFixed(1)}%`, r.partiallyCompleted, r.rescheduled,
      r.cancelledAdmin, r.cancelledStudent, r.cancelledInterviewer + r.declined, `${r.cancellationRate.toFixed(1)}%`,
      r.noShow, `${r.noShowRate.toFixed(1)}%`, r.droppedOff, r.overdueFeedback, r.lateFeedback,
    ];
    const rows = sortedRows.map(toRow);
    rows.push(["Total", ...(compareBy === "vendor" ? [totalPanelists, totalPanelistsScheduled, totalSlotsReceived, totalUnutilizedSlots] : ["—"]),
      totals.scheduled, totals.completed, `${totals.completionRate.toFixed(1)}%`, totals.partiallyCompleted, totals.rescheduled,
      totals.cancelledAdmin, totals.cancelledStudent, totals.cancelledInterviewer + totals.declined, `${totals.cancellationRate.toFixed(1)}%`,
      totals.noShow, `${totals.noShowRate.toFixed(1)}%`, totals.droppedOff, totals.overdueFeedback, totals.lateFeedback]);
    exportVendorAnalytics(headers, rows, `vendor_analytics_${compareBy}`);
  };

  const hasFilters = vendorIds.length || programIds.length || templateIds.length || search || dateFilterFrom;
  const clearFilters = () => { setVendorIds([]); setProgramIds([]); setTemplateIds([]); setSearch(""); setDateFilterFrom(""); setDateFilterTo(""); };

  // Only "admin" — not content_team, who DOES get the rest of the admin
  // area via ADMIN_ROLES — sees this consolidated
  // cross-vendor view. Checked here, not just by hiding the sidebar link,
  // since the route itself is reachable by anyone AdminGuard lets into
  // /admin/* at all.
  if (userProfile?.role !== "admin") {
    return (
      <div className="p-4 sm:p-6 md:p-8 flex flex-col items-center justify-center min-h-[60vh] text-center">
        <Lock className="w-8 h-8 text-gray-300 mb-3" />
        <p className="text-sm font-semibold text-gray-600">Admins only</p>
        <p className="text-xs text-gray-400 mt-1">Analytics isn't available for your role.</p>
      </div>
    );
  }

  const KPI_CARDS = [
    { key: "scheduled",            label: "Total Scheduled",      icon: CalendarClock, color: "text-gray-900",    iconBg: "bg-gray-100",    value: totals.scheduled },
    // Combines two different payment-impact flags in one card: Overdue (a
    // "scheduled" interview past its own feedback deadline — not payable
    // yet at all) and Late (a "completed" interview whose feedback came in
    // after that same deadline — already payable, but at the reduced
    // Completed (Late Feedback) rate from Pay Rates). Each keeps its own
    // color so the two numbers are never mistaken for one total.
    { key: "overdueFeedback",      label: "Feedback Overdue | Feedback Submitted Late", icon: AlertTriangle, color: "text-orange-600", iconBg: "bg-orange-50",
      value: (
        <span className="inline-flex items-baseline gap-1.5">
          <span className="text-orange-600" title="Feedback Overdue — still Scheduled past its own deadline, not payable yet">{totals.overdueFeedback}</span>
          <span className="text-gray-300 font-normal">|</span>
          <span className="text-amber-600" title="Feedback Submitted Late — already paid, but at the reduced Completed (Late Feedback) rate">{totals.lateFeedback}</span>
        </span>
      ) },
    { key: "completed",            label: "Completed",            icon: CheckCircle2,  color: "text-emerald-600", iconBg: "bg-emerald-50",  value: totals.completed },
    { key: "partiallyCompleted",   label: "Partially Completed",  icon: Hourglass,     color: "text-sky-600",     iconBg: "bg-sky-50",      value: totals.partiallyCompleted },
    { key: "rescheduled",          label: "Rescheduled by Student", icon: RefreshCw,   color: "text-violet-600",  iconBg: "bg-violet-50",   value: totals.rescheduled },
    { key: "cancelledAdmin",       label: "Cancelled by Admin",   icon: XCircle,       color: "text-amber-600",   iconBg: "bg-amber-50",    value: totals.cancelledAdmin },
    { key: "cancelledStudent",     label: "Cancelled by Student", icon: UserMinus,     color: "text-amber-600",   iconBg: "bg-amber-50",    value: totals.cancelledStudent },
    // Declining an invite and cancelling as the assigned interviewer are
    // both panelist-side actions, so they're folded into one card here —
    // the table/export below still break them out as separate columns.
    { key: "cancelledInterviewer", label: "Cancelled / Declined by Panelist", icon: UserX, color: "text-amber-600", iconBg: "bg-amber-50", value: totals.cancelledInterviewer + totals.declined },
    { key: "noShow",               label: "No-Show by Students",  icon: AlertTriangle, color: "text-red-600",     iconBg: "bg-red-50",      value: totals.noShow },
    // Distinct from No-Show (never joined) and Partially Completed (there's
    // a real, if incomplete, evaluation) — the candidate joined, then left
    // before there was anything meaningful to assess.
    { key: "droppedOff",           label: "Candidate Drop-Off",   icon: LogOut,        color: "text-rose-600",    iconBg: "bg-rose-50",     value: totals.droppedOff },
    { key: "slotsReceived",        label: `Slots Received (${effectiveSlotDuration}-min)`,   icon: CalendarDays, color: "text-cyan-600", iconBg: "bg-cyan-50", value: slotsLoading ? "…" : totalSlotsReceived },
    { key: "unutilizedSlots",      label: `Unutilized Slots (${effectiveSlotDuration}-min)`, icon: CalendarDays, color: "text-cyan-600", iconBg: "bg-cyan-50", value: slotsLoading ? "…" : totalUnutilizedSlots },
  ];

  const sortLabel = SORT_OPTIONS.find(s => s.id === sortBy)?.name || sortBy;

  return (
    <div className="p-4 sm:p-6 md:p-8">
      {/* Sticky title + filter card — stays reachable while scrolling the
         period toggle/KPI cards/chart/table below. top-14 clears
         AdminLayout's fixed mobile top bar, md:top-0 on desktop. */}
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="mb-6">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight flex items-center gap-2">
          <PieChart className="w-5 h-5 text-brand-500" /> Analytics
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Compare every vendor's interview performance from one screen.
        </p>
      </motion.div>

      {/* ── Filters ── */}
      <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-4 mb-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full sm:w-52">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              Vendor {compareBy === "panelist" && <span className="text-brand-500 normal-case font-normal">— narrows panelists below to this vendor</span>}
            </label>
            <SkillsSelect skills={vendorOptions} value={vendorIds} onChange={setVendorIds} placeholder="All Vendors" searchPlaceholder="Search vendors…" />
          </div>
          <div className="w-full sm:w-48">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Program</label>
            <SkillsSelect skills={programOptions} value={programIds} onChange={setProgramIds} placeholder="All Programs" searchPlaceholder="Search programs…" />
          </div>
          <div className="w-full sm:w-48">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Template</label>
            <SkillsSelect skills={templateOptions} value={templateIds} onChange={setTemplateIds} placeholder="All Templates" searchPlaceholder="Search templates…" />
          </div>
          <div className="w-full sm:w-auto">
            <label className="block text-xs font-semibold text-gray-500 mb-1">
              Date {dateFilterFrom && <span className="text-violet-500 normal-case font-normal">— overrides period below</span>}
            </label>
            <div className="flex items-center gap-1.5">
              <DatePicker value={dateFilterFrom} max={todayIso()} onChange={e => setDateFilterFrom(e.target.value)}
                className="w-full sm:w-auto border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500" />
              <span className="text-gray-400 text-sm">–</span>
              <DatePicker value={dateFilterTo} min={dateFilterFrom} max={todayIso()} disabled={!dateFilterFrom}
                onChange={e => setDateFilterTo(e.target.value)}
                className="w-full sm:w-auto border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500 disabled:bg-gray-50 disabled:text-gray-400" />
            </div>
          </div>
          {hasFilters && (
            <button onClick={clearFilters} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 px-2 py-2 transition-colors">
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
          <button onClick={handleExport}
            className="ml-auto flex items-center gap-1.5 text-sm px-3 py-2 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 hover:border-gray-300 transition-colors">
            <Download className="w-3.5 h-3.5" /> Export
          </button>
        </div>
      </div>
      </div>
      {/* ── end sticky header ── */}

      {/* ── Period toggle ── */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="flex items-center gap-1 bg-gray-100 p-1.5 rounded-full w-fit max-w-full overflow-x-auto scrollbar-thin">
          {[["day", "Day"], ["week", "Weekly"], ["month", "Monthly"], ["overall", "Overall"]].map(([id, label]) => (
            <button key={id} onClick={() => setPeriod(id)}
              disabled={!!dateFilterFrom}
              className={`px-4 py-2 text-sm font-semibold rounded-full whitespace-nowrap flex-shrink-0 transition-colors ${
                dateFilterFrom ? "text-gray-300 cursor-not-allowed"
                  : period === id ? "bg-white text-brand-600 shadow-card" : "text-gray-500 hover:text-gray-700"
              }`}>
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Quick-pick sub-row — which specific day/week/month within the
          active tab, each labeled with its own actual date range so there's
          no need to mentally compute "which week is 'next week'". Hidden
          whenever the manual Date filter overrides the period entirely,
          same as the tabs above. */}
      {!dateFilterFrom && period !== "overall" && (
        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          {(period === "day" ? DAY_QUICK_PICKS : period === "week" ? WEEK_QUICK_PICKS : MONTH_QUICK_PICKS).map(([offset, label]) => {
            const active = (period === "day" ? dayOffset : period === "week" ? weekOffset : monthOffset) === offset;
            const r = period === "day" ? dayRange(offset) : period === "week" ? weekRange(offset) : monthRange(offset);
            const onPick = () => {
              if (period === "day") setDayOffset(offset);
              else if (period === "week") setWeekOffset(offset);
              else setMonthOffset(offset);
            };
            return (
              <button key={offset} onClick={onPick}
                className={`flex flex-col items-start px-3 py-1.5 rounded-xl border whitespace-nowrap transition-colors ${
                  active ? "bg-brand-50 border-brand-200 text-brand-700" : "bg-white border-gray-200 text-gray-500 hover:bg-gray-50"
                }`}>
                <span className="text-xs font-semibold">{label}</span>
                <span className="text-[10px] opacity-75">
                  {r.from === r.to ? formatRangeDate(r.from) : `${formatRangeDate(r.from)} – ${formatRangeDate(r.to)}`}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Overall's own quick-pick — always visible here (not tucked inside
          the collapsible Graph card), same spot Day/Week/Month's own
          quick-picks occupy, since it drives the KPI cards/table/Slots
          numbers below too, not just the chart (see statsFiltered/
          displayRange above). The Year dropdown only matters once Yearly
          is the active granularity. */}
      {!dateFilterFrom && period === "overall" && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <div className="flex items-center gap-1 bg-gray-100 p-1.5 rounded-full w-fit">
            {[["year", "Yearly"], ["quarter", "Quarterly"], ["month", "Monthly"]].map(([id, label]) => (
              <button key={id} onClick={() => setOverallGranularity(id)}
                className={`px-4 py-2 text-sm font-semibold rounded-full whitespace-nowrap transition-colors ${
                  overallGranularity === id ? "bg-white text-brand-600 shadow-card" : "text-gray-500 hover:text-gray-700"
                }`}>
                {label}
              </button>
            ))}
          </div>
          {overallGranularity === "year" && (
            <select value={overallYear} onChange={e => setOverallYear(Number(e.target.value))}
              className="text-sm font-semibold rounded-full px-4 py-2 border border-gray-200 bg-white text-gray-600 cursor-pointer focus:outline-none focus:ring-1 focus:ring-brand-400">
              {availableOverallYears.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
        </div>
      )}

      {/* Active date range — kept clearly visible right under the period
          toggle (rather than buried in the header) since it's what the KPI
          cards and table below are actually scoped to. */}
      <div className="flex items-center gap-2 mb-6 px-4 py-2.5 bg-brand-50 border border-brand-100 rounded-xl w-fit max-w-full">
        <CalendarClock className="w-4 h-4 text-brand-500 flex-shrink-0" />
        <span className="text-sm font-semibold text-brand-700">
          {dateFilterFrom ? "Date Filter"
            : period === "day" ? (DAY_QUICK_PICKS.find(([o]) => o === dayOffset)?.[1] || "Day")
            : period === "week" ? (WEEK_QUICK_PICKS.find(([o]) => o === weekOffset)?.[1] || "Week")
            : period === "month" ? (MONTH_QUICK_PICKS.find(([o]) => o === monthOffset)?.[1] || "Month")
            : overallGranularity === "year" ? String(overallYear)
            : overallGranularity === "quarter" ? "Last 6 Quarters"
            : "Last 6 Months"}
        </span>
        <span className="text-brand-300">·</span>
        <span className="text-sm font-semibold text-gray-700">
          {(() => {
            const r = displayRange;
            return r.from === r.to ? formatRangeDate(r.from) : `${formatRangeDate(r.from)} – ${formatRangeDate(r.to)}`;
          })()}
        </span>
      </div>

      {/* Dims the KPI cards, chart and table TOGETHER while the just-picked
         period's data is still in flight — one shared flag so all three
         always move in lockstep, never one looking "updated" while the
         others still show the previous period's numbers. */}
      <div className={`transition-opacity duration-200 ${interviewsLoading ? "opacity-40" : "opacity-100"}`}>
      {/* ── KPI cards ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-6">
        {KPI_CARDS.map((c, i) => (
          <motion.div key={c.key} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}
            className="bg-white rounded-2xl border border-gray-100 shadow-soft p-4">
            <div className="flex items-start justify-between gap-2">
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide leading-tight">{c.label}</p>
              <div className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 ${c.iconBg}`}>
                <c.icon className={`w-4 h-4 ${c.color}`} strokeWidth={2} />
              </div>
            </div>
            <p className={`text-2xl font-bold mt-1.5 ${c.color}`}>{c.value}</p>
          </motion.div>
        ))}
      </div>

      {/* ── Graph toggle — its own button, independent of Table's (which
         sits right above the table itself, further down), so either
         section can be shown/hidden on its own instead of one switch
         forcing them to trade places. ── */}
      <button onClick={() => setShowGraph(s => !s)}
        className={`flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-full whitespace-nowrap transition-colors border mb-3 ${
          showGraph ? "bg-brand-50 border-brand-200 text-brand-600" : "bg-white border-gray-200 text-gray-500 hover:bg-gray-50"
        }`}>
        <LineChartIcon className="w-3.5 h-3.5" /> Graph
      </button>

      {/* ── Trend chart — shown ABOVE the table, not instead of it, when
         toggled on. Reads the exact same period/sub-period selection
         (Day/Weekly/Monthly/Overall + Previous/This/Next Week etc.) as the
         KPI cards above, so it's never a separate thing to configure. ── */}
      {showGraph && (
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5 mb-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                {period === "day" ? "Today's breakdown"
                  : period === "week" ? "This period, by day"
                  : period === "month" ? "This period, by " + (monthGranularity === "week" ? "week" : "day")
                  : overallGranularity === "year" ? `${overallYear}, by month`
                  : "All time, by " + overallGranularity}
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">Completed, Cancelled, Rescheduled and No-Show — same totals as the KPI cards above, just plotted {period === "day" ? "side by side" : "over time"}.</p>
            </div>
            {period === "month" && (
              <div className="flex items-center gap-1 bg-gray-100 p-1 rounded-full w-fit flex-shrink-0">
                {[["week", "Per Week"], ["day", "Per Day"]].map(([id, label]) => (
                  <button key={id} onClick={() => setMonthGranularity(id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap transition-colors ${
                      monthGranularity === id ? "bg-white text-brand-600 shadow-card" : "text-gray-500 hover:text-gray-700"
                    }`}>
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>
          {period === "day" ? (
            <DaySnapshotChart totals={totals} />
          ) : (
            <SeriesTrendChart data={period === "week" ? weekChartData : period === "month" ? monthChartData : overallChartData} />
          )}
        </div>
      )}

      {/* ── Table toggle — see the Graph toggle's own comment above. ── */}
      <button onClick={() => setShowTable(s => !s)}
        className={`flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-full whitespace-nowrap transition-colors border mb-3 ${
          showTable ? "bg-brand-50 border-brand-200 text-brand-600" : "bg-white border-gray-200 text-gray-500 hover:bg-gray-50"
        }`}>
        <Table2 className="w-3.5 h-3.5" /> Table
      </button>

      {showTable && (
      <>
      {/* ── Compare-by toggle + search + sort ── */}
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <div className="flex items-center gap-1 bg-gray-100 p-1.5 rounded-full w-fit">
          {[["vendor", "Compare by Vendor"], ["panelist", "Compare by Panelist"]].map(([id, label]) => (
            <button key={id} onClick={() => setCompareBy(id)}
              className={`px-4 py-2 text-sm font-semibold rounded-full whitespace-nowrap transition-colors ${
                compareBy === id ? "bg-white text-brand-600 shadow-card" : "text-gray-500 hover:text-gray-700"
              }`}>
              {label}
            </button>
          ))}
        </div>
        <input type="text" value={search} onChange={e => setSearch(e.target.value)}
          placeholder={compareBy === "vendor" ? "Search vendor…" : "Search panelist…"}
          className="border border-gray-200 rounded-full px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 w-full sm:w-52" />
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs font-semibold text-gray-400 uppercase tracking-wide whitespace-nowrap">Sort by</span>
          <div className="w-40">
            <SkillsSelect skills={SORT_OPTIONS} value={sortBy ? [sortBy] : []}
              onChange={(ids) => setSortBy(ids[ids.length - 1] || "completed")}
              placeholder={sortLabel} />
          </div>
          <button onClick={() => setSortDir(d => d === "desc" ? "asc" : "desc")}
            className="flex items-center gap-1.5 text-sm font-semibold px-3 py-2 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 transition-colors flex-shrink-0 whitespace-nowrap">
            <ArrowUpDown className="w-3.5 h-3.5" /> {sortDir === "desc" ? "High → Low" : "Low → High"}
          </button>
        </div>
      </div>

      {/* ── Comparison table ── */}
      <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden">
        {rowsPagination.paged.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <PieChart className="w-10 h-10 text-gray-200" strokeWidth={1.5} />
            <p className="text-sm text-gray-400">
              {search ? `No ${compareBy === "vendor" ? "vendor" : "panelist"} matches "${search}".` : "No interviews match the current filters."}
            </p>
          </div>
        ) : (
          // Horizontal-only overflow — this used to also be vertically
          // bounded (max-h-[65vh]) with a sticky top-0 header, but that gave
          // the table its own internal down-scroll on top of the page's own,
          // which felt like scrolling got "stuck" inside the table before it
          // would let the page itself keep scrolling (worse the shorter the
          // browser window is). Safe to drop now that rowsPagination already
          // caps this at 10 rows a page — the table's natural height no
          // longer realistically exceeds the viewport, so there's nothing
          // left needing its own scroll region; the page's own scroll is the
          // only one now. Only the identity/vendor columns stay sticky
          // (left-0/left-56) — that's horizontal stickiness, unaffected by
          // removing the vertical bound.
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                {/* Colored bottom border + tinted label per column, each
                   matching that metric's color everywhere else on this page
                   (same emerald for Completed here as the KPI card and the
                   body cells below) — the same "color-code the category,
                   not just the active state" pattern dashboards like
                   Linear's issue tables or Notion's databases use on their
                   own column headers, so the row reads at a glance instead
                   of as a wall of uniform gray text. */}
                <tr className="border-b-2 border-gray-100">
                  {/* Fixed width (not auto/content-measured) is deliberate —
                     a sticky table cell's width has to be known up front,
                     not derived from its own content, for the SECOND sticky
                     column (Panelist tab's "Vendor") to reliably align right
                     after it. An auto-sized first column left Chrome's table
                     layout and this header cell's sticky box disagreeing on
                     where that second column actually started, visibly
                     overlapping the two header labels. w-56 ALONE wasn't
                     enough to prevent that, though — table-layout:auto only
                     treats a cell's declared width as a hint it's free to
                     shrink below if the table's own width (w-full) is
                     tighter than every column's combined natural width,
                     which happens here since there are 13+ columns. Once
                     shrunk, "left-56" on Vendor no longer matched this
                     column's ACTUAL rendered width, letting a sliver of
                     whatever non-sticky column currently scrolled underneath
                     show through between the two sticky columns instead of
                     staying fully hidden behind them. min-w-56 (same again
                     on Vendor's own left-56/w-44 below) makes that width a
                     hard floor instead — the table grows past w-full to fit
                     everything else around it instead, same as it already
                     had to for every whitespace-nowrap column further
                     right. */}
                  <th className={`sticky left-0 w-56 min-w-56 bg-white text-left text-xs font-bold uppercase tracking-wide px-4 py-3 z-30 border-b-2 ${ACCENT.identity.border} ${ACCENT.identity.text}`}>
                    {compareBy === "vendor" ? "Vendor" : "Panelist"}
                  </th>
                  {compareBy === "vendor" ? (
                    <>
                      <SortableHeader field="panelists" label="Total Interviewers" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.panelists}
                        title="This vendor's current roster of interviewers." />
                      <SortableHeader field="panelistsScheduled" label="Interviewers with Interviews" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.panelists} wrap
                        title="How many of this vendor's interviewers actually had at least one interview in this period — the rest may have submitted slots that simply weren't used." />
                      <SortableHeader field="slotsReceived" label="Slots Received" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.slots}
                        title={`Bookable ${effectiveSlotDuration}-min interview slots this vendor's interviewers offered in this period.`} />
                      <SortableHeader field="unutilizedSlots" label="Unutilized Slots" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.slots}
                        title="Of those, how many never got booked into an interview." />
                    </>
                  ) : (
                    // Sticky alongside the Panelist column (not just the
                    // header's own top-stickiness) — left-56 matches the
                    // Panelist column's own fixed w-56 exactly, so this one
                    // sticks right up against it instead of overlapping or
                    // leaving a gap.
                    <th className={`sticky left-56 w-44 min-w-44 bg-white text-left text-xs font-bold uppercase tracking-wide px-4 py-3 z-20 border-b-2 ${ACCENT.panelists.border} ${ACCENT.panelists.text}`}>Vendor</th>
                  )}
                  <SortableHeader field="scheduled" label="Scheduled" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.scheduled} />
                  <SortableHeader field="completed" label="Completed" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.completed} />
                  <SortableHeader field="completionRate" label="Completion" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} align="right" accent={ACCENT.completed} />
                  <th className={`z-20 bg-white text-right text-xs font-bold uppercase tracking-wide px-4 py-3 whitespace-nowrap border-b-2 ${ACCENT.partial.border} ${ACCENT.partial.text}`}>Partial</th>
                  <th className={`z-20 bg-white text-right text-xs font-bold uppercase tracking-wide px-4 py-3 whitespace-nowrap border-b-2 ${ACCENT.rescheduled.border} ${ACCENT.rescheduled.text}`}>Rescheduled</th>
                  <th className={`z-20 bg-white text-right text-xs font-bold uppercase tracking-wide px-4 py-3 whitespace-nowrap border-b-2 ${ACCENT.cancelled.border} ${ACCENT.cancelled.text}`}
                    title="Admin / Student / Interviewer — the Interviewer count also includes declined invites.">Cancelled (A/S/I)</th>
                  <SortableHeader field="cancellationRate" label="Cancel Rate" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} align="right" accent={ACCENT.cancelled} />
                  <SortableHeader field="noShow" label="No-Show" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.noShow} />
                  <SortableHeader field="noShowRate" label="No-Show Rate" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} align="right" accent={ACCENT.noShow} />
                  <SortableHeader field="droppedOff" label="Drop-Off" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.droppedOff}
                    title="Candidate joined, then left before there was enough to evaluate." />
                  <SortableHeader field="overdueFeedback" label="Feedback Overdue" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.overdueFeedback}
                    title="Still sitting in Scheduled past its own feedback deadline (Settings -> General -> Feedback Deadline)." />
                  <SortableHeader field="lateFeedback" label="Feedback Submitted Late" sortBy={sortBy} sortDir={sortDir} onSort={toggleSort} accent={ACCENT.lateFeedback} wrap
                    title="Completed, but feedback was submitted after its own deadline — paid at the reduced Completed (Late Feedback) rate from Pay Rates, not the full Completed rate." />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {rowsPagination.paged.map((r, idx) => {
                  return (
                    <tr key={r.key}
                      // Solid colors, not the translucent bg-gray-50/40 +
                      // hover:bg-gray-100/60 this used to be — the sticky
                      // identity column(s) below use bg-inherit to pick up
                      // this exact color, and a translucent background lets
                      // whatever's scrolled underneath (every OTHER column,
                      // none of which are sticky) show through as a visible
                      // ghost behind the panelist/vendor name while scrolling.
                      className={`transition-colors ${idx % 2 === 1 ? "bg-gray-50" : "bg-white"} hover:bg-gray-100`}>
                      <td className="sticky left-0 z-10 w-56 min-w-56 bg-inherit px-4 py-3 font-semibold text-gray-900">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={`w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0 ${avatarColor(r.key)}`}>
                            {initials(r.name)}
                          </span>
                          <span className="truncate" title={r.name}>{r.name}</span>
                        </div>
                      </td>
                      {compareBy === "vendor" ? (
                        <>
                          <td className="px-4 py-3 text-right text-gray-700">{r.panelists}</td>
                          <td className="px-4 py-3 text-right text-gray-700">{r.panelistsScheduled}</td>
                          <td className="px-4 py-3 text-right text-cyan-700">{r.slotsReceived}</td>
                          <td className="px-4 py-3 text-right text-cyan-700">{r.unutilizedSlots}</td>
                        </>
                      ) : (
                        <td className="sticky left-56 z-10 w-44 min-w-44 bg-inherit px-4 py-3 text-gray-600 truncate" title={r.vendorName}>{r.vendorName}</td>
                      )}
                      <td className="px-4 py-3 text-right font-semibold text-blue-700">{r.scheduled}</td>
                      <td className="px-4 py-3 text-right font-semibold text-emerald-600">{r.completed}</td>
                      <td className="px-4 py-3 text-right font-semibold text-gray-900">{pct(r.completionRate)}</td>
                      <td className="px-4 py-3 text-right text-sky-600">{r.partiallyCompleted}</td>
                      <td className="px-4 py-3 text-right text-violet-600">{r.rescheduled}</td>
                      <td className="px-4 py-3 text-right text-amber-600 whitespace-nowrap">{r.cancelledAdmin}/{r.cancelledStudent}/{r.cancelledInterviewer + r.declined}</td>
                      <td className="px-4 py-3 text-right text-amber-700">{pct(r.cancellationRate)}</td>
                      <td className="px-4 py-3 text-right text-red-500">{r.noShow}</td>
                      <td className="px-4 py-3 text-right text-red-600">{pct(r.noShowRate)}</td>
                      <td className="px-4 py-3 text-right text-rose-600">{r.droppedOff}</td>
                      <td className="px-4 py-3 text-right text-orange-600 font-semibold">{r.overdueFeedback}</td>
                      <td className="px-4 py-3 text-right text-amber-700 font-semibold">{r.lateFeedback}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-200 bg-gray-50/80 font-bold">
                  <td className="sticky left-0 z-10 w-56 min-w-56 bg-gray-50 px-4 py-3 text-gray-900">Total</td>
                  {compareBy === "vendor" ? (
                    <>
                      <td className="px-4 py-3 text-right text-gray-700">{totalPanelists}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{totalPanelistsScheduled}</td>
                      <td className="px-4 py-3 text-right text-cyan-700">{totalSlotsReceived}</td>
                      <td className="px-4 py-3 text-right text-cyan-700">{totalUnutilizedSlots}</td>
                    </>
                  ) : (
                    <td className="sticky left-56 z-10 w-44 min-w-44 bg-gray-50 px-4 py-3 text-right text-gray-400">—</td>
                  )}
                  <td className="px-4 py-3 text-right text-blue-700">{totals.scheduled}</td>
                  <td className="px-4 py-3 text-right text-emerald-600">{totals.completed}</td>
                  <td className="px-4 py-3 text-right text-gray-900">{pct(totals.completionRate)}</td>
                  <td className="px-4 py-3 text-right text-sky-600">{totals.partiallyCompleted}</td>
                  <td className="px-4 py-3 text-right text-violet-600">{totals.rescheduled}</td>
                  <td className="px-4 py-3 text-right text-amber-600 whitespace-nowrap">{totals.cancelledAdmin}/{totals.cancelledStudent}/{totals.cancelledInterviewer + totals.declined}</td>
                  <td className="px-4 py-3 text-right text-amber-700">{pct(totals.cancellationRate)}</td>
                  <td className="px-4 py-3 text-right text-red-500">{totals.noShow}</td>
                  <td className="px-4 py-3 text-right text-red-600">{pct(totals.noShowRate)}</td>
                  <td className="px-4 py-3 text-right text-rose-600">{totals.droppedOff}</td>
                  <td className="px-4 py-3 text-right text-orange-600">{totals.overdueFeedback}</td>
                  <td className="px-4 py-3 text-right text-amber-700">{totals.lateFeedback}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
        <Pagination page={rowsPagination.page} totalPages={rowsPagination.totalPages} total={rowsPagination.total} pageSize={rowsPagination.pageSize} onPageChange={rowsPagination.setPage} />
      </div>
      </>
      )}
      </div>
    </div>
  );
}

function SortableHeader({ field, label, sortBy, sortDir, onSort, align = "right", title, accent = ACCENT.scheduled, wrap = false }) {
  const active = sortBy === field;
  return (
    <th className={`z-20 bg-white px-4 py-3 ${align === "right" ? "text-right" : "text-left"} border-b-2 ${accent.border} ${wrap ? "max-w-[110px]" : ""}`} title={title}>
      <button onClick={() => onSort(field)}
        className={`flex items-center gap-1 text-xs font-bold uppercase tracking-wide transition-colors ${
          wrap ? "whitespace-normal leading-tight text-left" : "whitespace-nowrap"} ${
          align === "right" ? "ml-auto" : ""} ${active ? "text-brand-600" : `${accent.text} hover:opacity-70`}`}>
        {label}
        <ArrowUpDown className="w-3 h-3 flex-shrink-0" />
        {active && <span className="text-[10px]">{sortDir === "desc" ? "↓" : "↑"}</span>}
      </button>
    </th>
  );
}
