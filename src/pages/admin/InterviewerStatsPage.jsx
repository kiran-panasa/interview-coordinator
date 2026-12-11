import { useState, useMemo, useEffect } from "react";
import { motion } from "framer-motion";
import { Download, X, BarChart3, Trophy } from "lucide-react";
import { useInterviewsInDateRange } from "../../hooks/subscriptions";
import { useTemplates, usePrograms, useUsers, useVendors } from "../../hooks/queries";
import { exportInterviewerStats } from "../../utils/interviewerStatsExport";
import { countsAsCompletedWork } from "../../utils/interviewCompletionStats";
import { subscribeToFeedbackDeadlineSettings } from "../../api/feedbackDeadlineSettings";
import { isFeedbackOverdue, isFeedbackLate } from "../../utils/feedbackDeadline";
import SkillsSelect from "../../components/SkillsSelect";

// Defaults the report to the current month instead of reading the entire
// interviews collection on every visit — same "scope by default" pattern as
// the admin Interviews page. Widen the Start/End Date fields for a longer
// report; clearing them snaps back to this default rather than going
// unbounded.
function todayIso() { return new Date().toISOString().slice(0, 10); }
function firstOfMonthIso() { const d = new Date(); d.setDate(1); return d.toISOString().slice(0, 10); }
// This ISO week (Monday–Sunday) and this calendar month, both containing
// "today" — used by the Leaderboard view's Weekly/Monthly toggle, same
// pattern as the vendor dashboard's own leaderboard.
function thisWeekRange() {
  const now = new Date();
  const day = now.getDay(); // 0 = Sunday .. 6 = Saturday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now); monday.setDate(now.getDate() + diffToMonday);
  const sunday = new Date(monday); sunday.setDate(monday.getDate() + 6);
  const iso = d => d.toISOString().slice(0, 10);
  return { from: iso(monday), to: iso(sunday) };
}
function thisMonthRange() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last  = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const iso = d => d.toISOString().slice(0, 10);
  return { from: iso(first), to: iso(last) };
}
// "Overall" — a wide fixed range rather than a separate unscoped query, same
// pattern as the vendor dashboard's own leaderboard.
function allTimeRange() {
  return { from: "2000-01-01", to: "2099-12-31" };
}
// First name kept, everything after it masked — e.g. "Kopal Rastogi" ->
// "Kopal *****" — so the leaderboard (visible dashboard-wide, not just to
// the interviewer's own vendor) doesn't expose full interviewer identities.
function maskName(fullName) {
  if (!fullName) return fullName;
  const parts = fullName.trim().split(/\s+/);
  return parts.length <= 1 ? parts[0] : `${parts[0]} *****`;
}

// The only statuses this report counts — a candidate's still-pending/
// scheduled interviews aren't meaningful here, so they're excluded from
// the stats entirely (not just hidden behind an empty filter). "declined"
// IS counted (unlike pending/scheduled) since it's a real interviewer
// action worth tracking per-interviewer, same as the other outcomes here.
const STATUS_OPTIONS = [
  { id: "completed",           name: "Completed" },
  { id: "partially_completed", name: "Partially Completed" },
  { id: "cancelled",           name: "Cancelled" },
  { id: "no_show",             name: "Student No-show" },
  { id: "dropped_off",         name: "Candidate Drop-Off" },
  { id: "declined",            name: "Declined" },
];
const RELEVANT_STATUSES = STATUS_OPTIONS.map(s => s.id);

// A real, selectable bucket for "this interview's template has no Program
// set (or the template itself no longer exists)" — not silently invisible.
// Every program-scoped filter below treats this as every other program id:
// an interview falls into exactly one bucket, real or this one, so summing
// every program's total (including this one) always reconstructs the
// unfiltered total exactly. Before this existed, such an interview simply
// vanished the moment ANY Program filter was active (it matched neither
// Academy nor Edge nor anything else), which is what made "Academy total +
// Edge total" come out lower than the Vendor Dashboard's own unfiltered
// total for the same vendor — not a vendor-scoping bug, a silently-dropped
// third bucket.
const UNASSIGNED_PROGRAM_ID = "__unassigned__";

const inputCls = "border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500";

export default function InterviewerStatsPage() {
  const [view, setView] = useState("stats");
  const [dateFrom,     setDateFrom]     = useState(firstOfMonthIso());
  const [dateTo,       setDateTo]       = useState(todayIso());
  const { interviews }   = useInterviewsInDateRange(dateFrom, dateTo);
  const [feedbackDeadlineSettings, setFeedbackDeadlineSettings] = useState(null);
  useEffect(() => subscribeToFeedbackDeadlineSettings(setFeedbackDeadlineSettings), []);
  const { data: templates = [] } = useTemplates();
  const { data: programs  = [] } = usePrograms();
  const { data: usersAll  = [] } = useUsers();
  const { data: vendors   = [] } = useVendors();

  // Leaderboard — its own Weekly/Monthly/Overall window, independent of the
  // Stats tab's date filter above. Ranks every active interviewer, scoped
  // down by its own Vendor/Program filters below when set.
  const [leaderboardPeriod, setLeaderboardPeriod] = useState("week");
  const [leaderboardVendorIds,  setLeaderboardVendorIds]  = useState([]);
  const [leaderboardProgramIds, setLeaderboardProgramIds] = useState([]);
  const leaderboardRange = leaderboardPeriod === "week" ? thisWeekRange()
    : leaderboardPeriod === "month" ? thisMonthRange() : allTimeRange();
  const { interviews: leaderboardInterviews } = useInterviewsInDateRange(leaderboardRange.from, leaderboardRange.to);

  const [programIds,   setProgramIds]   = useState([]);
  const [statuses,     setStatuses]     = useState([]);
  const [templateIds,  setTemplateIds]  = useState([]);
  const [interviewerEmails, setInterviewerEmails] = useState([]);
  const [vendorIds,    setVendorIds]    = useState([]);
  const [durations,    setDurations]    = useState([]);

  const templateProgramById = useMemo(
    () => new Map(templates.map(t => [t.id, t.program || UNASSIGNED_PROGRAM_ID])),
    [templates]
  );
  // Falls back to UNASSIGNED_PROGRAM_ID for a templateId the map has no
  // entry for too (a deleted/missing template), not just a blank .program.
  const effectiveProgramOf = (templateId) => templateProgramById.get(templateId) || UNASSIGNED_PROGRAM_ID;
  const usersByEmail = useMemo(() => new Map(usersAll.map(u => [u.email, u])), [usersAll]);

  // Not offered as its own selectable option (keeps the dropdown to real
  // programs only) — but effectiveProgramOf/UNASSIGNED_PROGRAM_ID still
  // back every program-scoped count below, so an interview with no
  // resolvable program still shows up correctly whenever NO program filter
  // is active (the "All" view), it just can't be isolated on its own here.
  const programOptions = useMemo(
    () => programs.map(p => ({ id: p.id, name: p.name })),
    [programs]
  );
  // Every template that's actually had an interview run against it in the
  // current date range (any RELEVANT_STATUSES outcome) — not every template
  // that merely exists. A program can accumulate templates nobody's used in
  // months (drafts, retired rounds, ones for a different cohort); listing
  // all of them here just makes the admin scroll past dozens of empty
  // options to find one that was actually held. Scoped by date range and
  // Program only, not by the OTHER filters below (Vendor/Interviewer/
  // Duration/Status) — narrowing by who ran it shouldn't also shrink which
  // templates show up to pick from.
  const usedTemplateIds = useMemo(() => {
    const set = new Set();
    interviews.forEach(iv => {
      if (!iv.templateId || !RELEVANT_STATUSES.includes(iv.status)) return;
      if (programIds.length && !programIds.includes(effectiveProgramOf(iv.templateId))) return;
      set.add(iv.templateId);
    });
    return set;
  }, [interviews, programIds, templateProgramById]);
  const templateOptions = useMemo(
    () => templates
      .filter(t => !programIds.length || programIds.includes(t.program || UNASSIGNED_PROGRAM_ID))
      .filter(t => usedTemplateIds.has(t.id))
      .map(t => ({ id: t.id, name: t.name })),
    [templates, programIds, usedTemplateIds]
  );
  // Clear any selected template that no longer applies once the Program
  // filter narrows (mirrors the Add Candidate form's Program->Template reset).
  useEffect(() => {
    setTemplateIds(prev => prev.filter(tid => templateOptions.some(t => t.id === tid)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [programIds]);
  const interviewerOptions = useMemo(
    () => usersAll
      .filter(u => u.role === "interviewer" && u.status === "active")
      .map(u => ({ id: u.email, name: u.displayName || u.email }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [usersAll]
  );
  const vendorOptions = useMemo(
    () => vendors.map(v => ({ id: v.id, name: v.name })),
    [vendors]
  );
  // Distinct durations actually scheduled — not hardcoded, so a new
  // duration (e.g. 45m) shows up here the moment it's used anywhere.
  // Interviews without a duration fall back to 60 (matches every other
  // read site's "iv.duration || 60" convention).
  const durationOptions = useMemo(() => {
    const set = new Set(interviews.map(iv => iv.duration || 60));
    return [...set].sort((a, b) => a - b).map(d => ({ id: String(d), name: `${d} mins` }));
  }, [interviews]);

  // The main Vendor filter matches the interview's OWN snapshotted vendorId
  // (see withVendorId, api/interviews.ts) — the exact same thing the Vendor
  // Dashboard itself is scoped by (getInterviewsForVendor queries this same
  // field, and Firestore security rules gate a vendor contact's interview
  // reads on it too). Previously this instead did a live lookup of the
  // interviewer's CURRENT vendorId by email, which is a genuinely different
  // question ("who do they work for now" vs "whose vendor was this
  // interview billed to") and silently diverged from the Vendor Dashboard's
  // own counts whenever the two disagreed — a reassigned interviewer, or
  // simply an email that didn't case-match the live users lookup, dropped
  // interviews here that the Vendor Dashboard still counted.
  const interviewBelongsToVendor = (iv) => !vendorIds.length || vendorIds.includes(iv.vendorId);
  // priorSessions (a resumed interview's earlier session(s), see below)
  // never went through withVendorId individually — they're nested inside
  // the parent interview doc, not their own Firestore document — so there's
  // no snapshot to check for them; this live by-email lookup is the only
  // option available there specifically.
  const emailBelongsToVendor = (email) => {
    if (!vendorIds.length) return true;
    const vId = usersByEmail.get(email)?.vendorId;
    return !!vId && vendorIds.includes(vId);
  };

  const filtered = useMemo(() => {
    const effectiveStatuses = statuses.length ? statuses : RELEVANT_STATUSES;
    return interviews.filter(iv => {
      if (!effectiveStatuses.includes(iv.status)) return false;
      if (dateFrom && iv.scheduledDate < dateFrom) return false;
      if (dateTo   && iv.scheduledDate > dateTo)   return false;
      if (programIds.length && !programIds.includes(effectiveProgramOf(iv.templateId))) return false;
      if (templateIds.length && !templateIds.includes(iv.templateId)) return false;
      if (interviewerEmails.length && !interviewerEmails.includes(iv.interviewerEmail)) return false;
      if (!interviewBelongsToVendor(iv)) return false;
      if (durations.length && !durations.includes(String(iv.duration || 60))) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interviews, dateFrom, dateTo, programIds, statuses, templateIds, interviewerEmails, vendorIds, durations, templateProgramById, usersByEmail]);

  // Same filters as `filtered` above, minus the status multi-select (which
  // excludes "scheduled" entirely) — "Feedback Overdue" is a cross-cutting
  // flag on still-scheduled interviews, not one of the selectable outcome
  // statuses, so it stays visible regardless of what's ticked there.
  const overdueFiltered = useMemo(() => {
    if (!feedbackDeadlineSettings) return [];
    return interviews.filter(iv => {
      if (!isFeedbackOverdue(iv, feedbackDeadlineSettings)) return false;
      if (dateFrom && iv.scheduledDate < dateFrom) return false;
      if (dateTo   && iv.scheduledDate > dateTo)   return false;
      if (programIds.length && !programIds.includes(effectiveProgramOf(iv.templateId))) return false;
      if (templateIds.length && !templateIds.includes(iv.templateId)) return false;
      if (interviewerEmails.length && !interviewerEmails.includes(iv.interviewerEmail)) return false;
      if (!interviewBelongsToVendor(iv)) return false;
      if (durations.length && !durations.includes(String(iv.duration || 60))) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interviews, feedbackDeadlineSettings, dateFrom, dateTo, programIds, templateIds, interviewerEmails, vendorIds, durations, templateProgramById, usersByEmail]);

  // Every count column gets its own per-duration breakdown, keyed by
  // minutes (e.g. { 60: 2, 90: 4 }) — Completed and Completed (Resumed)
  // are tracked separately since they're already separate payment buckets.
  const COUNT_FIELDS = ["completed", "completedResumed", "partiallyCompleted", "cancelled", "noShow", "droppedOff", "declined", "overdueFeedback", "lateFeedback"];

  // Both are payment-impact flags, not just status counts — Overdue means
  // this interview can't be invoiced at all yet (still unpaid, blocked on
  // feedback); Late means it WAS invoiced, but at whatever reduced
  // Completed (Late Feedback) rate the admin configured in Pay Rates
  // (Settings -> Pay Rates), not the full Completed rate. The trailing
  // "(-)" is a deliberately plain, scope-agnostic marker that something was
  // (or will be) deducted here — so this reads the same way to a vendor or
  // panelist who's never seen the Pay Rate Card as it does to an admin.
  const DEDUCTION_FIELDS = ["overdueFeedback", "lateFeedback"];

  const getRow = (map, email, name) => {
    if (!map.has(email)) {
      const row = { email, name };
      COUNT_FIELDS.forEach(f => { row[f] = 0; row[`${f}ByDuration`] = {}; });
      map.set(email, row);
    }
    return map.get(email);
  };

  const bump = (row, field, duration) => {
    row[field]++;
    const d = duration || 60;
    const byDur = row[`${field}ByDuration`];
    byDur[d] = (byDur[d] || 0) + 1;
  };

  // "60m: 2, 90m: 4" always shows which duration(s) the count is made up of
  // — previously collapsed to a bare number ("1") whenever a panelist's
  // count for this column only spanned one duration, which left it
  // ambiguous whether that single interview was 60 or 90 minutes.
  const formatBreakdownCell = (count, byDuration) => {
    const entries = Object.entries(byDuration).filter(([, n]) => n > 0).sort(([a], [b]) => Number(a) - Number(b));
    if (entries.length === 0) return String(count);
    return entries.map(([mins, n]) => `${mins}m: ${n}`).join(", ");
  };

  const withDisplays = (row) => {
    const out = { ...row };
    COUNT_FIELDS.forEach(f => {
      const base = formatBreakdownCell(row[f], row[`${f}ByDuration`]);
      out[`${f}Display`] = DEDUCTION_FIELDS.includes(f) && row[f] > 0 ? `${base} (-)` : base;
    });
    return out;
  };

  const interviewerStats = useMemo(() => {
    const map = new Map();
    const effectiveStatuses = statuses.length ? statuses : RELEVANT_STATUSES;

    filtered.forEach(iv => {
      const key = iv.interviewerEmail || "(unknown)";
      const userRec = usersByEmail.get(iv.interviewerEmail);
      const row = getRow(map, key, iv.interviewerName || userRec?.displayName || key);
      if (iv.status === "completed") {
        // resumedFromPartial marks a Completed interview that was finished
        // off after at least one earlier Partially Completed session —
        // kept out of the plain Completed count so it's never mistaken for
        // a full interview at payment time (see Panelist Interview Count).
        if (iv.resumedFromPartial) bump(row, "completedResumed", iv.duration);
        else bump(row, "completed", iv.duration);
        // Overlaps with completed/completedResumed above (it's a flag on a
        // Completed interview, not a separate outcome) — this is what
        // actually got invoiced at the reduced rate, as opposed to
        // "overdueFeedback" below which never got invoiced at all yet.
        if (isFeedbackLate(iv, feedbackDeadlineSettings)) bump(row, "lateFeedback", iv.duration);
      }
      // A partial that's since been resumed (resumedAsInterviewId set) no
      // longer counts here at all — the resumed session is a separate doc
      // already counted above under completed/completedResumed. Without
      // this, every resumed interview was counted as both a partial AND a
      // completed session, inflating the Vendor invoice count by one.
      else if (iv.status === "partially_completed" && !iv.resumedAsInterviewId) bump(row, "partiallyCompleted", iv.duration);
      else if (iv.status === "cancelled") bump(row, "cancelled", iv.duration);
      else if (iv.status === "no_show") bump(row, "noShow", iv.duration);
      else if (iv.status === "dropped_off") bump(row, "droppedOff", iv.duration);
      else if (iv.status === "declined") bump(row, "declined", iv.duration);
    });

    // A resumed interview's earlier session(s) live only in priorSessions,
    // under whichever interviewer ran them — which can differ from the
    // interview's CURRENT (top-level) interviewer once reassigned. Without
    // this, that panelist's partial-completion work would simply vanish
    // from the stats the moment the interview moves on to someone else.
    if (effectiveStatuses.includes("partially_completed")) {
      interviews.forEach(iv => {
        (iv.priorSessions || []).forEach(s => {
          if (!s.scheduledDate) return;
          if (dateFrom && s.scheduledDate < dateFrom) return;
          if (dateTo   && s.scheduledDate > dateTo)   return;
          if (programIds.length && !programIds.includes(effectiveProgramOf(iv.templateId))) return;
          if (templateIds.length && !templateIds.includes(iv.templateId)) return;
          if (interviewerEmails.length && !interviewerEmails.includes(s.interviewerEmail)) return;
          if (!emailBelongsToVendor(s.interviewerEmail)) return;
          if (durations.length && !durations.includes(String(s.duration || 60))) return;
          const key = s.interviewerEmail || "(unknown)";
          const userRec = usersByEmail.get(s.interviewerEmail);
          const row = getRow(map, key, s.interviewerName || userRec?.displayName || key);
          bump(row, "partiallyCompleted", s.duration);
        });
      });
    }

    // Merged in from a different source set (overdueFiltered, scheduled-only)
    // than the rest of these columns (filtered, which excludes "scheduled"
    // entirely) — getRow still creates a fresh row for an interviewer who
    // has an overdue interview but nothing else in range.
    overdueFiltered.forEach(iv => {
      const key = iv.interviewerEmail || "(unknown)";
      const userRec = usersByEmail.get(iv.interviewerEmail);
      const row = getRow(map, key, iv.interviewerName || userRec?.displayName || key);
      bump(row, "overdueFeedback", iv.duration);
    });

    return [...map.values()]
      .map(withDisplays)
      .sort((a, b) => a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, overdueFiltered, interviews, usersByEmail, statuses, dateFrom, dateTo, programIds, templateIds, interviewerEmails, vendorIds, durations, templateProgramById, feedbackDeadlineSettings]);

  const totals = useMemo(() => {
    const acc = { email: "", name: "" };
    COUNT_FIELDS.forEach(f => { acc[f] = 0; acc[`${f}ByDuration`] = {}; });
    interviewerStats.forEach(r => {
      COUNT_FIELDS.forEach(f => {
        acc[f] += r[f];
        Object.entries(r[`${f}ByDuration`]).forEach(([d, n]) => {
          acc[`${f}ByDuration`][d] = (acc[`${f}ByDuration`][d] || 0) + n;
        });
      });
    });
    return withDisplays(acc);
  }, [interviewerStats]);

  // Ranked by COMPLETED interviews (actual work done) in the period — total
  // (every status) shown alongside as secondary context, not the ranking
  // metric itself, so a panelist with a lot of no-shows/cancellations
  // doesn't outrank one who actually completed more interviews. Same
  // ranking rule as the vendor dashboard's own leaderboard.
  const leaderboardRanked = useMemo(() => {
    // Vendor narrows WHO shows up (current vendor membership — same "who's
    // on this team now" read the Vendor filter dropdown itself is built
    // from), Program narrows WHICH of their interviews count.
    const activeInterviewers = usersAll
      .filter(u => u.role === "interviewer" && u.status === "active")
      .filter(u => !leaderboardVendorIds.length || leaderboardVendorIds.includes(u.vendorId));
    return activeInterviewers
      .map(ivr => {
        const ivrInterviews = leaderboardInterviews
          .filter(iv => iv.interviewerEmail === ivr.email)
          .filter(iv => !leaderboardProgramIds.length || leaderboardProgramIds.includes(effectiveProgramOf(iv.templateId)));
        const completed = ivrInterviews.filter(countsAsCompletedWork).length;
        return { interviewer: ivr, completed, total: ivrInterviews.length };
      })
      .sort((a, b) => b.completed - a.completed || b.total - a.total);
  }, [usersAll, leaderboardInterviews, leaderboardVendorIds, leaderboardProgramIds, templateProgramById]);

  const hasFilters = dateFrom !== firstOfMonthIso() || dateTo !== todayIso() ||
    programIds.length || statuses.length || templateIds.length || interviewerEmails.length || vendorIds.length || durations.length;
  const clearFilters = () => {
    setDateFrom(firstOfMonthIso()); setDateTo(todayIso());
    setProgramIds([]); setStatuses([]); setTemplateIds([]); setInterviewerEmails([]); setVendorIds([]); setDurations([]);
  };

  return (
    <div className="p-4 sm:p-6 md:p-8">
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="flex items-center justify-between mb-6 flex-wrap gap-4">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight">Interviewer Statistics</h1>
          {view === "stats" && (
            <p className="text-sm text-gray-500 mt-1">
              Interviewer-wise interview counts by status ({dateFrom} – {dateTo}) — widen the date range below for a longer report
            </p>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 bg-gray-100 rounded-full p-1.5">
            {[["stats", "Stats", BarChart3], ["leaderboard", "Leaderboard", Trophy]].map(([id, label, Icon]) => (
              <button key={id} onClick={() => setView(id)}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-sm font-semibold transition-colors ${
                  view === id ? "bg-white text-brand-700 shadow-soft" : "text-gray-500 hover:text-gray-700"
                }`}>
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>
          {view === "stats" && (
            <button onClick={() => exportInterviewerStats(interviewerStats, totals)} disabled={interviewerStats.length === 0}
              className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 hover:border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
              <Download className="w-3.5 h-3.5" /> Download
            </button>
          )}
        </div>
      </motion.div>
      </div>
      {/* ── end sticky header ── */}

      {view === "leaderboard" ? (() => {
        // Same "effort, not competition" treatment as the vendor dashboard's
        // own Leaderboard tab — no rank numbering, no medal badges, no "X
        // total interviews this week" subtext under the name. Just who did
        // how much, sorted but not scored against each other visually.
        const leaderboardHasFilters = leaderboardVendorIds.length > 0 || leaderboardProgramIds.length > 0;
        return (
          <div className="max-w-2xl mx-auto space-y-5">
            <div className="text-center">
              <div className="flex items-center justify-center gap-1 bg-gray-100 rounded-full p-1.5 w-fit mx-auto">
                {[["week", "Weekly"], ["month", "Monthly"], ["overall", "Overall"]].map(([id, label]) => (
                  <button key={id} onClick={() => setLeaderboardPeriod(id)}
                    className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-colors ${
                      leaderboardPeriod === id ? "bg-white text-orange-700 shadow-soft" : "text-gray-500 hover:text-gray-700"
                    }`}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="text-xs text-gray-400 mt-3">
                {leaderboardPeriod === "overall" ? "All time" : `${leaderboardRange.from} – ${leaderboardRange.to}`}
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 flex-wrap">
              <div className="w-full sm:w-52">
                <SkillsSelect skills={vendorOptions} value={leaderboardVendorIds} onChange={setLeaderboardVendorIds}
                  placeholder="All Vendors" searchPlaceholder="Search vendors…" />
              </div>
              <div className="w-full sm:w-52">
                <SkillsSelect skills={programOptions} value={leaderboardProgramIds} onChange={setLeaderboardProgramIds}
                  placeholder="All Programs" searchPlaceholder="Search programs…" />
              </div>
              {leaderboardHasFilters && (
                <button onClick={() => { setLeaderboardVendorIds([]); setLeaderboardProgramIds([]); }}
                  className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 px-2 transition-colors">
                  <X className="w-3.5 h-3.5" /> Clear
                </button>
              )}
            </div>

            {leaderboardRanked.length === 0 ? (
              <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft flex flex-col items-center justify-center py-14">
                <Trophy className="w-8 h-8 text-gray-200 mb-2" />
                <p className="text-sm text-gray-400">No active interviewers yet.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {leaderboardRanked.map(row => (
                  <div key={row.interviewer.id} className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-4 flex items-center gap-4">
                    <div className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
                      <Trophy className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-gray-900 truncate">{maskName(row.interviewer.displayName) || row.interviewer.email}</p>
                    </div>
                    <div className="text-center flex-shrink-0 w-16">
                      <p className="text-xl font-bold text-emerald-600">{row.completed}</p>
                      <p className="text-[10px] text-gray-400 uppercase tracking-wide font-semibold">Completed</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })() : (
      <>
      {/* Filters */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-4 mb-5">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">Start Date</label>
            <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value || firstOfMonthIso())} className={inputCls} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 mb-1">End Date</label>
            <input type="date" value={dateTo} min={dateFrom || undefined} onChange={e => setDateTo(e.target.value || todayIso())} className={inputCls} />
          </div>
          <div className="w-full sm:w-56">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Program</label>
            <SkillsSelect skills={programOptions} value={programIds} onChange={setProgramIds} placeholder="All Programs" searchPlaceholder="Search programs…" />
          </div>
          <div className="w-full sm:w-56">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Template</label>
            <SkillsSelect skills={templateOptions} value={templateIds} onChange={setTemplateIds} placeholder="All Templates" searchPlaceholder="Search templates…" />
          </div>
          <div className="w-full sm:w-56">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Interviewer</label>
            <SkillsSelect skills={interviewerOptions} value={interviewerEmails} onChange={setInterviewerEmails} placeholder="All Interviewers" searchPlaceholder="Search interviewers…" />
          </div>
          <div className="w-full sm:w-56">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Vendor</label>
            <SkillsSelect skills={vendorOptions} value={vendorIds} onChange={setVendorIds} placeholder="All Vendors" searchPlaceholder="Search vendors…" />
          </div>
          <div className="w-full sm:w-56">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Interviewer Status</label>
            <SkillsSelect skills={STATUS_OPTIONS} value={statuses} onChange={setStatuses} placeholder="All (Completed, Partially Completed, Cancelled, No-show)" searchPlaceholder="Search statuses…" />
          </div>
          <div className="w-full sm:w-44">
            <label className="block text-xs font-semibold text-gray-500 mb-1">Duration</label>
            <SkillsSelect skills={durationOptions} value={durations} onChange={setDurations} placeholder="All Durations" searchPlaceholder="Search durations…" />
          </div>
          {hasFilters && (
            <button onClick={clearFilters}
              className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 px-2 py-2 transition-colors">
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>
      </motion.div>

      {/* Stats table */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.1 }}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden">
        {interviewerStats.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <BarChart3 className="w-10 h-10 text-gray-200" strokeWidth={1.5} />
            <p className="text-sm text-gray-400">No interviews match the current filters.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100">
                {["Interviewer", "Completed", "Completed (Resumed)", "Partially Completed", "Cancelled", "Student No-show", "Candidate Drop-Off", "Declined", "Feedback Overdue", "Feedback Submitted Late"].map((h, i) => (
                  <th key={i} className={`text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3 ${i === 0 ? "text-left" : "text-right"}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {interviewerStats.map(r => (
                <tr key={r.email} className="odd:bg-white even:bg-gray-50/40 hover:bg-gray-50/70 transition-colors">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-gray-900">{r.name}</p>
                    <p className="text-xs text-gray-400">{r.email}</p>
                  </td>
                  <td className="px-4 py-3 text-right text-emerald-700 font-semibold whitespace-nowrap">{r.completedDisplay}</td>
                  <td className="px-4 py-3 text-right text-sky-700 font-semibold whitespace-nowrap" title="Finished off a Partially Completed interview — not a full interview, kept separate for payment purposes">{r.completedResumedDisplay}</td>
                  <td className="px-4 py-3 text-right text-amber-700 font-semibold whitespace-nowrap">{r.partiallyCompletedDisplay}</td>
                  <td className="px-4 py-3 text-right text-gray-500 whitespace-nowrap">{r.cancelledDisplay}</td>
                  <td className="px-4 py-3 text-right text-orange-600 whitespace-nowrap">{r.noShowDisplay}</td>
                  <td className="px-4 py-3 text-right text-rose-600 whitespace-nowrap">{r.droppedOffDisplay}</td>
                  <td className="px-4 py-3 text-right text-red-600 whitespace-nowrap">{r.declinedDisplay}</td>
                  <td className="px-4 py-3 text-right text-red-700 font-bold whitespace-nowrap" title="Still sitting in Scheduled past its own feedback deadline — the (-) marks that this interview can't be invoiced at all until feedback is actually submitted.">{r.overdueFeedbackDisplay}</td>
                  <td className="px-4 py-3 text-right text-amber-700 font-bold whitespace-nowrap" title="Feedback was submitted after its own deadline — the (-) marks that this was invoiced at the reduced Completed (Late Feedback) rate from Pay Rates, not the full Completed rate.">{r.lateFeedbackDisplay}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-200 bg-gray-50/60">
                <td className="px-4 py-3 font-bold text-gray-900">Total</td>
                <td className="px-4 py-3 text-right font-bold text-emerald-700 whitespace-nowrap">{totals.completedDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-sky-700 whitespace-nowrap">{totals.completedResumedDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-amber-700 whitespace-nowrap">{totals.partiallyCompletedDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-gray-500 whitespace-nowrap">{totals.cancelledDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-orange-600 whitespace-nowrap">{totals.noShowDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-rose-600 whitespace-nowrap">{totals.droppedOffDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-red-600 whitespace-nowrap">{totals.declinedDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-red-700 whitespace-nowrap">{totals.overdueFeedbackDisplay}</td>
                <td className="px-4 py-3 text-right font-bold text-amber-700 whitespace-nowrap">{totals.lateFeedbackDisplay}</td>
              </tr>
            </tfoot>
          </table>
          </div>
        )}
      </motion.div>
      </>
      )}
    </div>
  );
}
