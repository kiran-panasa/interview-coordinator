import { useState, useEffect, useMemo } from "react";
import { motion } from "framer-motion";
import { ChevronDown, ChevronRight, Loader2, CalendarDays } from "lucide-react";
import { getCandidates, getInterviewsForTemplates } from "../../api/firestore";
import { usePrograms, useTemplates } from "../../hooks/queries";
import { candidateHasProgram, getCandidateProgramIds } from "../../utils/candidatePrograms";
import { computeLatestStatusByPair, statusesFromBulkPairMap } from "../../utils/candidateTemplateStatus";
import { STYLES as STATUS_STYLES, LABELS as STATUS_LABELS } from "../../components/Badge";
import { formatDate } from "../../utils/dates";
import SkillsSelect from "../../components/SkillsSelect";

const fadeUp = {
  hidden:  { opacity: 0, y: 12 },
  visible: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: i * 0.05, duration: 0.3, ease: "easeOut" } }),
};

// Local calendar date (not toISOString, which is UTC and can shift a
// late-evening IST add back to the previous day) — same reasoning as every
// other date-bucketing helper in this app. createdAt is a full timestamp
// (new Date().toISOString() at creation, see createCandidate in
// api/candidates.ts), so "which day was this candidate added" means the
// LOCAL calendar date of that moment, not a slice of the raw string.
function localDateKey(isoTimestamp) {
  const d = new Date(isoTimestamp);
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// There's no separate "import batch" concept anywhere in this app — a
// bulk CSV upload and a one-by-one Add Candidate both just stamp
// createdAt. Grouping by its calendar date is the closest real proxy for
// "upload batch" without inventing new data: a CSV import's rows all land
// within the same minute or two, so they always fall on one date; a
// handful of one-off adds across the same day intentionally show up
// together too — which is what "on this date, this many got added" means.
function groupByUploadDate(candidates) {
  const byDate = new Map();
  candidates.forEach(c => {
    if (!c.createdAt) return;
    const key = localDateKey(c.createdAt);
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(c);
  });
  return [...byDate.entries()]
    .sort(([a], [b]) => b.localeCompare(a)) // newest date first
    .map(([date, list]) => ({ date, candidates: list }));
}

// Same idea, bucketed by calendar month instead of exact day — for
// scanning a longer upload history at a glance without scrolling through
// every single day.
function monthKey(isoTimestamp) {
  const d = new Date(isoTimestamp);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(key) {
  const [y, m] = key.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function groupByUploadMonth(candidates) {
  const byMonth = new Map();
  candidates.forEach(c => {
    if (!c.createdAt) return;
    const key = monthKey(c.createdAt);
    if (!byMonth.has(key)) byMonth.set(key, []);
    byMonth.get(key).push(c);
  });
  return [...byMonth.entries()]
    .sort(([a], [b]) => b.localeCompare(a)) // newest month first
    .map(([date, list]) => ({ date, candidates: list }));
}

// Fixed display order so the breakdown reads the same way on every date —
// Cancelled/No Show show as an explicit "0" rather than silently
// disappearing on a good day, same reasoning as the Candidates page's own
// Status filter counts. Any other status that shows up (declined,
// dropped_off, partially_completed, pending_acceptance — all real but
// rare) is appended after, still only when it actually occurred.
const BREAKDOWN_ORDER = ["scheduled", "completed", "cancelled", "no_show", "not_started"];

// Same color family as the Candidates page's own Status legend
// (STATUS_DOT_COLORS there) — reused here as text/header colors instead of
// a dot, so the By Template table's numbers read at a glance instead of as
// a wall of plain black digits.
const STATUS_TEXT_COLORS = {
  not_started:          "text-gray-400",
  pending_acceptance:   "text-amber-600",
  scheduled:            "text-blue-600",
  completed:            "text-emerald-600",
  partially_completed:  "text-amber-600",
  cancelled:            "text-gray-500",
  declined:             "text-red-600",
  no_show:              "text-orange-600",
  dropped_off:          "text-rose-600",
};

// A sub-tab of the Candidates page (same pattern as Templates' Lifecycle/
// Audit Rubrics tabs — one page, a pill switcher, not a separate sidebar
// nav item or route) rather than a modal — its own Program-tab selector,
// same as Candidates' own tabs, instead of silently inheriting whatever
// tab Candidates happened to be on when it was opened.
export default function UploadsTab() {
  const { data: programs  = [] } = usePrograms();
  const { data: templates = [] } = useTemplates();
  const templatesById = new Map(templates.map(t => [t.id, t]));

  const [activeProgram, setActiveProgram] = useState("all");
  const [granularity, setGranularity] = useState("month"); // "day" | "month"
  // Which templates to show — when set, narrows which candidates get
  // grouped in at all (only those assigned to at least one selected
  // template) AND which of THEIR OWN template rows/badges actually
  // render below, so e.g. a template with hundreds of candidates doesn't
  // drown out the one you actually came here to check.
  const [filterTemplateIds, setFilterTemplateIds] = useState([]);
  // Same scoping as the main Candidates page's own Template filter —
  // picking a Program tab (e.g. Edge 2.0) should only ever offer THAT
  // program's templates, not NIAT/Academy ones that could never match
  // anyone on this tab anyway. "All"/"Unassigned" keep seeing everything.
  // Archived templates are excluded too — this is a "narrow the list by
  // one of these" filter, not the Templates management page, so a retired
  // template is just clutter here.
  const templateOptionsForTab = useMemo(() => {
    const active = templates.filter(t => t.status !== "archived");
    if (activeProgram === "all" || activeProgram === "unassigned") return active;
    return active.filter(t => t.program === activeProgram);
  }, [templates, activeProgram]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [groups, setGroups] = useState([]);
  const [expanded, setExpanded] = useState(null); // one date/month key at a time
  // The Candidates list itself is a separate, explicit reveal (a "View
  // Students" button) inside an expanded group — not shown the instant
  // you expand a month, since By Template alone is often all that's
  // needed and a long candidate list just pushes it off-screen. Always
  // reset to hidden whenever a DIFFERENT group gets expanded (toggleExpand
  // below), so switching months never carries the previous month's list
  // open into the new one.
  const [studentsVisibleFor, setStudentsVisibleFor] = useState(null);
  const [statusByDate, setStatusByDate] = useState({}); // key -> Map(candidateId -> statuses[])
  const [statusLoadingDate, setStatusLoadingDate] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setExpanded(null);
    setStatusByDate({});
    getCandidates()
      .then(all => {
        if (cancelled) return;
        // Same Program-tab scoping rule as the main Candidates table —
        // "unassigned" means no program at all, a specific program id
        // means that exact match, "all" means everyone.
        const scoped = all.filter(c => {
          if (c.archived === true) return false;
          if (activeProgram === "unassigned") return getCandidateProgramIds(c).length === 0;
          if (activeProgram !== "all") return candidateHasProgram(c, activeProgram);
          return true;
        }).filter(c => filterTemplateIds.length === 0 || (c.templateIds || []).some(tid => filterTemplateIds.includes(tid)));
        setGroups(granularity === "month" ? groupByUploadMonth(scoped) : groupByUploadDate(scoped));
      })
      .catch(e => { if (!cancelled) setError(e.message || "Couldn't load upload history."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeProgram, granularity, filterTemplateIds]);

  // Fetched lazily, once per date, the moment it's actually expanded — a
  // bulk sweep (computeLatestStatusByPair/statusesFromBulkPairMap, same
  // approach the main Candidates table uses for its own bulk views) across
  // just that date's own assigned templates, never one Firestore read per
  // candidate.
  const toggleExpand = async (dateKey, candidates) => {
    if (expanded === dateKey) { setExpanded(null); setStudentsVisibleFor(null); return; }
    setExpanded(dateKey);
    setStudentsVisibleFor(null);
    if (statusByDate[dateKey]) return;
    setStatusLoadingDate(dateKey);
    try {
      const templateIds = [...new Set(candidates.flatMap(c => c.templateIds || []))];
      const interviews = templateIds.length ? await getInterviewsForTemplates(templateIds) : [];
      const pairMap = computeLatestStatusByPair(interviews);
      const m = new Map(candidates.map(c => [c.id, statusesFromBulkPairMap(c, templatesById, pairMap)]));
      setStatusByDate(prev => ({ ...prev, [dateKey]: m }));
    } catch {
      setStatusByDate(prev => ({ ...prev, [dateKey]: new Map() }));
    }
    setStatusLoadingDate(null);
  };

  // A quick per-date breakdown — how many (candidate, template) assignments
  // currently sit in each status. Counts every template assignment
  // separately (not deduped per candidate) so this always equals the sum
  // of the By Template table's own columns below — a candidate "Scheduled"
  // on two different templates adds 2 here, matching 1 in each of their
  // two template rows. Never computed until that date's statuses have
  // actually loaded.
  const breakdownFor = (dateKey) => {
    const m = statusByDate[dateKey];
    if (!m) return null;
    const counts = {};
    m.forEach(statuses => {
      statuses.forEach(s => {
        if (filterTemplateIds.length && !filterTemplateIds.includes(s.templateId)) return;
        counts[s.status] = (counts[s.status] || 0) + 1;
      });
    });
    // Fixed order first (Cancelled/No Show always shown, even as 0, so a
    // clean day and a bad day read on the same scale), then anything else
    // that actually occurred.
    const ordered = BREAKDOWN_ORDER.map(status => [status, counts[status] || 0]);
    const extra = Object.entries(counts).filter(([status]) => !BREAKDOWN_ORDER.includes(status));
    return [...ordered, ...extra];
  };

  // Same breakdown, but split out per template instead of collapsed across
  // all of a candidate's assigned templates — a candidate assigned to two
  // templates contributes one count to EACH template's own row here (no
  // "seen once" collapsing needed, since within one template a candidate
  // only ever has one current status). Lets an admin see, e.g., "this
  // month's AIML candidates: 12 Scheduled, 3 No Show" instead of only the
  // combined-across-templates row above.
  //
  // Returned as a table shape ({columns, rows}) rather than a per-template
  // chip list — a fixed, shared column order so every row lines up, with
  // any extra/rare status (declined, dropped_off, partially_completed)
  // appended only if it actually occurs for at least one template.
  //
  // Note on what these counts MEAN: this is each candidate's CURRENT
  // status for that template — e.g. "Scheduled" means they have an
  // upcoming interview right now, whenever it's actually dated, not that
  // the interview itself falls inside this upload month. That's a
  // different question from the Interviews page's own date-range filter
  // (which counts by the INTERVIEW's scheduled date) — the two are
  // expected to disagree, since one is scoped by "when was this candidate
  // added" and the other by "when is/was this interview happening."
  const templateBreakdownFor = (dateKey) => {
    const m = statusByDate[dateKey];
    if (!m) return null;
    const byTemplate = new Map(); // templateId -> { templateName, counts }
    const extraStatuses = new Set();
    m.forEach(statuses => {
      statuses.forEach(s => {
        if (filterTemplateIds.length && !filterTemplateIds.includes(s.templateId)) return;
        if (!byTemplate.has(s.templateId)) byTemplate.set(s.templateId, { templateName: s.templateName, counts: {} });
        const entry = byTemplate.get(s.templateId);
        entry.counts[s.status] = (entry.counts[s.status] || 0) + 1;
        if (!BREAKDOWN_ORDER.includes(s.status)) extraStatuses.add(s.status);
      });
    });
    if (byTemplate.size === 0) return null;
    const columns = [...BREAKDOWN_ORDER, ...extraStatuses];
    const rows = [...byTemplate.entries()]
      .sort(([, a], [, b]) => a.templateName.localeCompare(b.templateName))
      .map(([templateId, { templateName, counts }]) => ({
        templateId, templateName,
        values: columns.map(status => counts[status] || 0),
      }));
    return { columns, rows };
  };

  return (
    <div className="space-y-5">
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <div>
        <h2 className="text-sm font-bold text-gray-900">Uploads</h2>
        <p className="text-xs text-gray-500 mt-1">
          Candidates grouped by the date they were added — a single Add Candidate or a bulk CSV import alike.
        </p>
      </div>

      {programs.length > 0 && (
        <motion.div initial="hidden" animate="visible" variants={fadeUp} custom={1} className="flex border-b border-gray-200 mb-5 overflow-x-auto scrollbar-thin">
          {[
            { id: "all", label: "All" },
            ...programs.map(p => ({ id: p.id, label: p.name })),
            { id: "unassigned", label: "Unassigned" },
          ].map(tab => (
            <button key={tab.id} onClick={() => setActiveProgram(tab.id)}
              className={`px-4 py-2.5 text-sm font-semibold border-b-2 -mb-px whitespace-nowrap flex-shrink-0 transition-colors ${
                activeProgram === tab.id
                  ? "border-brand-600 text-brand-600"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}>
              {tab.label}
            </button>
          ))}
        </motion.div>
      )}

      <motion.div initial="hidden" animate="visible" variants={fadeUp} custom={1.5} className="flex items-center gap-3 mb-5 flex-wrap">
        <div className="flex items-center gap-1 bg-gray-100 rounded-full p-1 w-fit flex-shrink-0">
          {[{ id: "day", label: "Day wise" }, { id: "month", label: "Month wise" }].map(opt => (
            <button key={opt.id} onClick={() => setGranularity(opt.id)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-full transition-colors ${
                granularity === opt.id ? "bg-white text-brand-600 shadow-sm" : "text-gray-500 hover:text-gray-700"
              }`}>
              {opt.label}
            </button>
          ))}
        </div>
        {/* Narrows everything below — which candidates get grouped in at
           all, the status-bar/By Template counts, and each candidate's own
           badge list — to just the selected template(s), instead of every
           template a busy program has drowning out the one you came to
           check (e.g. Frontend Development's 762 burying a 6-candidate
           template in the same table). */}
        <div className="w-56 flex-shrink-0">
          <SkillsSelect
            skills={templateOptionsForTab.map(t => ({ id: t.id, name: t.name }))}
            value={filterTemplateIds}
            onChange={setFilterTemplateIds}
            placeholder="All Templates"
            searchPlaceholder="Search templates…"
          />
        </div>
        {filterTemplateIds.length > 0 && (
          <button onClick={() => setFilterTemplateIds([])}
            className="text-sm text-gray-500 hover:text-gray-800 px-2 transition-colors flex-shrink-0">
            Clear
          </button>
        )}
      </motion.div>
      </div>
      {/* ── end sticky header ── */}

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="w-5 h-5 text-brand-500 animate-spin" />
        </div>
      ) : error ? (
        <p className="text-sm text-rose-600 text-center py-10">{error}</p>
      ) : groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-20 bg-white rounded-[1.75rem] border border-gray-100 shadow-soft">
          <CalendarDays className="w-8 h-8 text-gray-200" />
          <p className="text-sm text-gray-400">No candidates found for this tab yet.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {groups.map(({ date, candidates }) => {
            const isOpen = expanded === date;
            const breakdown = breakdownFor(date);
            return (
              <div key={date} className="bg-white border border-gray-100 rounded-2xl overflow-hidden shadow-soft">
                <button
                  onClick={() => toggleExpand(date, candidates)}
                  className="w-full flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-gray-50 transition-colors text-left"
                >
                  <span className="flex items-center gap-3 flex-shrink-0">
                    {isOpen ? <ChevronDown className="w-4 h-4 text-gray-400 flex-shrink-0" /> : <ChevronRight className="w-4 h-4 text-gray-400 flex-shrink-0" />}
                    <CalendarDays className="w-4 h-4 text-brand-400 flex-shrink-0" />
                    <span className="font-semibold text-gray-800 text-sm whitespace-nowrap">
                      {granularity === "month" ? formatMonthLabel(date) : formatDate(date)}
                    </span>
                    <span className="text-xs text-gray-400 whitespace-nowrap">
                      {candidates.length} candidate{candidates.length === 1 ? "" : "s"} added
                    </span>
                  </span>
                  {/* Compact status bar — only renders once this date's
                     statuses have actually been fetched (first expand), so
                     collapsing and reopening it again is instant. Wraps to
                     its own line on narrow/mobile screens instead of
                     overflowing the row. */}
                  {breakdown && (
                    <span className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto sm:ml-auto">
                      {breakdown.map(([status, count]) => (
                        <span key={status}
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${STATUS_STYLES[status] || "bg-gray-50 text-gray-500 ring-gray-200"}`}>
                          {STATUS_LABELS[status] || status} · {count}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
                {isOpen && (
                  <div className="border-t border-gray-100 bg-gray-50/60 px-4 py-3">
                    {statusLoadingDate === date ? (
                      <div className="flex items-center justify-center py-6">
                        <Loader2 className="w-4 h-4 text-brand-400 animate-spin" />
                      </div>
                    ) : (
                      <>
                      {/* Template-wise stats — the header bar above only
                         shows the combined-across-templates breakdown (a
                         candidate counted once per distinct status, so it
                         can't be summed per template); this is the same
                         counts split out per template instead, as a table
                         so every template's row lines up under the same
                         status columns. Counts are each candidate's CURRENT
                         status, not filtered by when the interview itself
                         is/was dated — see templateBreakdownFor's comment. */}
                      {(() => {
                        const tb = templateBreakdownFor(date);
                        return tb && (
                          <div className="mb-3">
                            <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide mb-2">By Template</p>
                            <div className="bg-white rounded-xl border border-gray-100 overflow-x-auto">
                              <table className="w-full text-xs">
                                <thead>
                                  <tr className="border-b-2 border-gray-100">
                                    <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Template</th>
                                    {tb.columns.map(status => (
                                      <th key={status} className={`text-right font-bold uppercase tracking-wide px-3 py-2 whitespace-nowrap ${STATUS_TEXT_COLORS[status] || "text-gray-400"}`}>
                                        {STATUS_LABELS[status] || status}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-50">
                                  {tb.rows.map(row => (
                                    <tr key={row.templateId} className="hover:bg-brand-50/60 transition-colors">
                                      <td className="px-3 py-2 font-semibold text-gray-700 whitespace-nowrap">{row.templateName}</td>
                                      {row.values.map((count, i) => (
                                        <td key={tb.columns[i]}
                                          className={`px-3 py-2 text-right font-semibold ${count > 0 ? (STATUS_TEXT_COLORS[tb.columns[i]] || "text-gray-700") : "text-gray-300"}`}>
                                          {count}
                                        </td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })()}
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-wide">
                          Candidates ({candidates.length})
                        </p>
                        <button onClick={() => setStudentsVisibleFor(v => v === date ? null : date)}
                          className="text-xs font-semibold text-brand-600 hover:text-brand-700 transition-colors">
                          {studentsVisibleFor === date ? "Hide Students" : "View Students"}
                        </button>
                      </div>
                      {studentsVisibleFor === date && (
                      <div className="space-y-2 max-h-96 overflow-y-auto">
                        {candidates.map(c => {
                          const allStatuses = statusByDate[date]?.get(c.id) || [];
                          const statuses = filterTemplateIds.length
                            ? allStatuses.filter(s => filterTemplateIds.includes(s.templateId))
                            : allStatuses;
                          return (
                            <div key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-white rounded-xl px-3 py-2 border border-gray-100">
                              <div className="min-w-[160px]">
                                <p className="text-sm font-semibold text-gray-800 truncate">{c.name}</p>
                                <p className="text-[11px] text-gray-400 truncate">{c.email || c.uid || "—"}</p>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {statuses.length === 0 ? (
                                  <span className="text-[11px] text-gray-300">No templates assigned</span>
                                ) : statuses.map(s => (
                                  <span key={s.templateId}
                                    className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${STATUS_STYLES[s.status] || "bg-gray-50 text-gray-500 ring-gray-200"}`}
                                    title={s.templateName}>
                                    {s.templateName}: {STATUS_LABELS[s.status] || s.status}
                                    {/* The status shown is only the LATEST attempt — e.g.
                                       "Scheduled" for a 2nd attempt hides that attempt 1
                                       was already Completed. This surfaces that instead of
                                       leaving it to a candidate's full History. */}
                                    {s.attemptsUsed > 0 && s.status !== "completed" && (
                                      // Plain gray instead of opacity-70 on the
                                      // inherited status color — faded orange/
                                      // red text on an already-light orange/red
                                      // pill background was unreadable.
                                      <span className="font-normal text-gray-500">· {s.attemptsUsed} completed</span>
                                    )}
                                    {s.blocked && <span className="text-rose-600">· Blocked</span>}
                                  </span>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
