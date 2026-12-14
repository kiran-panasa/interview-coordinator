import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { signOut } from "firebase/auth";
import { auth } from "../../firebase";
import { useAuth } from "../../AuthContext";
import { useCompanyProfile } from "../../hooks/queries";
import {
  LayoutGrid, Users, CalendarRange, LogOut, Loader2, Building2, Search, Trophy, Download, RefreshCw, Menu, X, IndianRupee,
} from "lucide-react";
import { formatDate, formatDateOrdinal, formatDateLong, formatTimeLabel } from "../../utils/dates";
import { getVendor, getVendorInterviewers, getInterviewersWithoutVendor } from "../../api/vendors";
import { getInterviewsForVendor, getInterviewsForInterviewers } from "../../api/interviews";
import { getSlotsForInterviewers } from "../../api/availability";
import { getSkills } from "../../api/skills";
import { getPrograms } from "../../api/programs";
import { getTemplates } from "../../api/templates";
import { getPayRates } from "../../api/payRates";
import { getFeedbackDeadlineSettings } from "../../api/feedbackDeadlineSettings";
import { isFeedbackOverdue } from "../../utils/feedbackDeadline";
import { getInvoicesForVendor, getInvoicesForInterviewers, confirmInvoice } from "../../api/invoices";
import { downloadInvoicePdf } from "../../utils/invoicePdf";
import InvoiceBreakdown from "../../features/interviews/InvoiceBreakdown";
import SignatureUpload from "../../features/interviews/SignatureUpload";
import { exportInterviewerStats } from "../../utils/interviewerStatsExport";
import { countsAsCompletedWork } from "../../utils/interviewCompletionStats";
import DatePicker from "../../components/DatePicker";
import Modal from "../../components/Modal";
import SkillsSelect from "../../components/SkillsSelect";
import { LABELS as STATUS_LABELS } from "../../components/Badge";
import { PAYABLE_OUTCOMES } from "../../types";
import { resolveCurrentPayRates } from "../../utils/payRateHistory";
import { RowHistoryButton } from "../../features/settings/PayRatesTab";

const NAV = [
  { id: "panelists",   label: "Panelists",       icon: Users },
  { id: "slots",       label: "Slot Overview",   icon: CalendarRange },
  { id: "stats",       label: "Interview Stats", icon: LayoutGrid },
  { id: "leaderboard", label: "Leaderboard",     icon: Trophy },
];
// Always shown (not just for "invoiced" vendors) — the Rate Card and, for
// an "individual"-billing vendor, a read-only view of its panelists' own
// invoices (each panelist invoices THEMSELVES, from their own portal) are
// both useful regardless of billingType.
const INVOICE_NAV_ITEM = { id: "invoice", label: "Invoice", icon: IndianRupee };

function Card({ children, className = "" }) {
  return <div className={`bg-white rounded-[1.75rem] border border-gray-100 shadow-soft ${className}`}>{children}</div>;
}

// Read-only Duration × Outcome grid for the "Rate Card" view below — only
// shows the durations/outcomes this specific set of rates actually uses
// (unlike the admin's own editable grid in Settings → Pay Rates, which
// always offers every PAYABLE_OUTCOMES column so there's something to
// click), since nothing here is ever edited from this page.
// panelists is null for an "invoiced" vendor's one flat grid; the full
// panelist list for an "individual" vendor's merged grid (one Panelist
// column, every panelist's rows together — same shape as the editable
// grid in Settings → Pay Rates, just read-only here). `rates` is this
// vendor's FULL revision history — only the CURRENT one per cell is shown
// here, with its own history list (same component the admin's own grid
// uses) when a cell has been revised before.
function ReadOnlyRateGrid({ vendorId, rates, panelists }) {
  const currentRates = resolveCurrentPayRates(rates);
  if (!currentRates.length) return <p className="text-xs text-gray-400">No rates set yet.</p>;
  const outcomes = PAYABLE_OUTCOMES.filter(o => currentRates.some(r => r.outcome === o));
  // Program is denormalized straight onto the rate doc (programIds/
  // programNames), so this needs no separate Programs fetch of its own —
  // only shown at all once the admin's opted a duration into it via
  // "+ Add Program" (see PayRatesTab.jsx). Several programs can
  // deliberately share one price (one "group"), so this groups by the same
  // sorted-id key PayRatesTab.jsx's own grid uses, not one program at a
  // time — and independently PER DURATION (one duration can be split by
  // program while another isn't), so rows are built straight from which
  // (panelist, duration, group) combos actually have rates, never a blind
  // cross product that would show a program split for a duration that was
  // never actually priced differently per program.
  const sameIdSet = (a, b) => a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");
  const hasPrograms = currentRates.some(r => r.programIds && r.programIds.length);
  const rateFor = (d, o, ivrId, groupIds) => currentRates.find(r => r.duration === d && r.outcome === o
    && (ivrId == null || r.interviewerId === ivrId)
    && (groupIds == null ? !(r.programIds && r.programIds.length) : sameIdSet(r.programIds || [], groupIds)));
  const panelistList = panelists ? panelists.filter(p => currentRates.some(r => r.interviewerId === p.id)) : [null];
  const rows = [];
  panelistList.forEach(panelist => {
    const ivrId = panelist?.id;
    const scopedRates = currentRates.filter(r => (ivrId == null ? !r.interviewerId : r.interviewerId === ivrId));
    const durationsForScope = [...new Set(scopedRates.map(r => r.duration))].sort((a, b) => a - b);
    durationsForScope.forEach(duration => {
      const groupsByKey = new Map();
      scopedRates.filter(r => r.duration === duration).forEach(r => {
        const key = r.programIds && r.programIds.length ? [...r.programIds].sort().join(",") : "any";
        if (!groupsByKey.has(key)) {
          groupsByKey.set(key, r.programIds && r.programIds.length
            ? r.programIds.map((id, i) => ({ id, name: r.programNames?.[i] || id }))
            : null);
        }
      });
      [...groupsByKey.values()].forEach(group => rows.push({ panelist, group, duration }));
    });
  });
  return (
    <div className="overflow-x-auto">
      <table className="text-xs">
        <thead>
          <tr>
            {panelists && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Panelist</th>}
            {hasPrograms && <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Program</th>}
            <th className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">Duration</th>
            {outcomes.map(o => (
              <th key={o} className="text-right font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">
                {STATUS_LABELS[o] || o}
              </th>
            ))}
            <th className="text-center font-semibold text-gray-400 uppercase tracking-wide px-3 py-2 whitespace-nowrap">History</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {rows.map(({ panelist, group, duration: d }, rowIdx) => {
            const ivrId = panelist?.id;
            const groupIds = group ? group.map(p => p.id) : null;
            const groupKeyStr = groupIds ? groupIds.slice().sort().join(",") : "any";
            const prevRow = rows[rowIdx - 1];
            const isNewPanelistBlock = rowIdx === 0 || prevRow.panelist?.id !== ivrId;
            const prevGroupKeyStr = prevRow ? (prevRow.group ? prevRow.group.map(p => p.id).slice().sort().join(",") : "any") : null;
            const isNewProgramBlock = isNewPanelistBlock || prevGroupKeyStr !== groupKeyStr;
            return (
              <tr key={`${ivrId || "flat"}-${groupKeyStr}-${d}`}>
                {panelists && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {isNewPanelistBlock ? (panelist.displayName || panelist.email) : ""}
                  </td>
                )}
                {hasPrograms && (
                  <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">
                    {isNewProgramBlock ? group.map(p => p.name).join(", ") : ""}
                  </td>
                )}
                <td className="px-3 py-1.5 font-semibold text-gray-700 whitespace-nowrap">{d} min</td>
                {outcomes.map(o => {
                  const r = rateFor(d, o, ivrId, groupIds);
                  return (
                    <td key={o} className="px-3 py-1.5 text-right font-bold text-gray-800 whitespace-nowrap">
                      {r ? `₹${r.amount.toLocaleString("en-IN")}${r.percentOfCompleted != null ? ` (${r.percentOfCompleted}%)` : ""}` : <span className="text-gray-300 font-normal">—</span>}
                    </td>
                  );
                })}
                <td className="px-3 py-1.5 text-center">
                  <RowHistoryButton payRates={rates} duration={d}
                    groupLabel={group ? group.map(p => p.name).join(", ") : null}
                    groupIds={groupIds} outcomes={outcomes} interviewerId={ivrId ?? null} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Same bucket, same reasoning, as the admin Interviewer Statistics page
// (src/pages/admin/InterviewerStatsPage.jsx) — an interview whose template
// has no Program set (or whose template no longer exists) is its own real,
// selectable bucket rather than silently invisible the moment ANY Program
// filter is active. Without this, this page's own Program filter and the
// admin page's per-program totals would each drop a different set of
// "uncategorized" interviews, so the two could never be reconciled by
// summing programs.
const UNASSIGNED_PROGRAM_ID = "__unassigned__";

// Reserved pseudo-vendor-id for "every active interviewer with no vendor
// set at all" — opened from VendorDirectoryPage's own "No Vendor" card at
// /admin/vendor-view/__none__, admin-browsing only (never a real vendor
// contact's own vendorContactFor, which is always a real vendors/{id}).
const NO_VENDOR_ID = "__none__";

function todayIso() { return new Date().toISOString().slice(0, 10); }
function inDays(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}
// The full previous calendar month, recomputed from "now" every time this
// runs (not a fixed date) — so the default window itself rolls forward
// automatically each month (Sep 1–30 in October, Oct 1–31 in November, …)
// rather than ever needing a manual update.
function previousMonthRange() {
  const now = new Date();
  const firstOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastOfPrevMonth  = new Date(firstOfThisMonth.getTime() - 24 * 60 * 60 * 1000);
  const firstOfPrevMonth = new Date(lastOfPrevMonth.getFullYear(), lastOfPrevMonth.getMonth(), 1);
  const iso = d => d.toISOString().slice(0, 10);
  return { from: iso(firstOfPrevMonth), to: iso(lastOfPrevMonth) };
}
// This ISO week (Monday–Sunday) and this calendar month, both containing
// "today" — used by the Leaderboard's Weekly/Monthly toggle.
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
// "Overall" — a wide fixed range rather than a separate unscoped query;
// `interviews` is already the vendor's full history (getInterviewsForVendor
// isn't itself date-scoped), so this just stops the client-side filter
// below from excluding anything.
function allTimeRange() {
  return { from: "2000-01-01", to: "2099-12-31" };
}

// Self-contained like StudentDashboardPage.jsx — its own inline sidebar
// instead of a separate layout component, since this is currently 3 small
// scoped views. Every read here is scoped to the viewer's own vendor (via
// vendorId on interviews/vendorId on interviewer users) — enforced by
// firestore.rules server-side too, not just by what this page happens to
// query, so there's no path by which another vendor's data could leak in
// even via direct Firestore access.
export default function VendorDashboardPage() {
  const { currentUser, userProfile } = useAuth();
  const { data: companyProfile } = useCompanyProfile();
  const [tab, setTab] = useState("panelists");
  // Sidebar is a fixed 240px column, fine on desktop but it was permanently
  // eating most of a phone screen's width — below md it's now an off-canvas
  // drawer, toggled by the hamburger in the mobile top bar below.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [vendor, setVendor] = useState(null);
  const [interviewers, setInterviewers] = useState([]);
  const [interviews, setInterviews] = useState([]);
  const [slotsByInterviewer, setSlotsByInterviewer] = useState({});
  const [skills, setSkills] = useState([]);
  const [programs, setPrograms] = useState([]);
  const [templates, setTemplates] = useState([]);

  // Shared by Panelists (interview counts) and Interview Stats — both are
  // "how much activity happened" views over the same historical window.
  const defaultRange = previousMonthRange();
  const [statsDateFrom, setStatsDateFrom] = useState(defaultRange.from);
  const [statsDateTo,   setStatsDateTo]   = useState(defaultRange.to);
  // Separate, future-facing window for Slot Overview (open/booked
  // availability) — defaults to the next week, same as the self-book flow
  // elsewhere in the app, rather than the backward-looking stats default.
  const [slotDateFrom, setSlotDateFrom] = useState(todayIso());
  const [slotDateTo,   setSlotDateTo]   = useState(inDays(7));
  const [slotSearch,   setSlotSearch]   = useState("");
  const [statsSearch,  setStatsSearch]  = useState("");
  const [statsDurations, setStatsDurations] = useState([]);
  const [statsProgramIds, setStatsProgramIds] = useState([]);
  const [panelistSearch, setPanelistSearch] = useState("");
  // Weekly/Monthly toggle for the Leaderboard tab — its own period concept,
  // distinct from the Panelists/Stats date-range filter above.
  const [leaderboardPeriod, setLeaderboardPeriod] = useState("week");

  const [payRates,       setPayRates]       = useState([]);
  const [feedbackDeadlineSettings, setFeedbackDeadlineSettings] = useState(null);
  // This vendor's past saved invoices (Invoice tab) — generation itself only
  // happens centrally from Admin → Invoices now, never from this page, so
  // there's nothing to preview/save here, just what's already been issued.
  const [pastInvoices,   setPastInvoices]   = useState([]);
  // This vendor's panelists' own individual invoices (only relevant for an
  // "individual"-billingType vendor — each panelist invoices THEMSELVES,
  // see MyInvoicesPage.jsx, but the vendor contact can still see them all
  // here read-only; firestore.rules' matching invoices read clause allows
  // this via a live vendorId lookup on each invoice's own interviewerId).
  const [panelistInvoices, setPanelistInvoices] = useState([]);
  const [expandedInvoiceId, setExpandedInvoiceId] = useState(null);
  const expandedInvoice = pastInvoices.find(inv => inv.id === expandedInvoiceId)
    || panelistInvoices.find(inv => inv.id === expandedInvoiceId) || null;
  // Keyed by invoice id, same reasoning as MyInvoicesPage.jsx's own copy of
  // this — gates confirming on having uploaded a signature first.
  const [invoiceSignatures, setInvoiceSignatures] = useState({});
  // billedByRecord for an individual-scope invoice is THAT panelist's own
  // record (billingAddress/billingPan live there) — never the vendor's,
  // unlike a vendor-scope invoice (see vendorBillingDetails's own comment
  // in utils/invoiceBilling.js on why scope picks which record to read).
  const expandedInvoiceBilledByRecord = expandedInvoice?.scope === "individual"
    ? interviewers.find(i => i.id === expandedInvoice.interviewerId) || null
    : vendor;

  // Normal path (a vendor contact's own account, real vendor role or an
  // admin/interviewer also designated one) always uses their OWN
  // vendorContactFor — never something a URL could override, which is what
  // keeps "another vendor's data could leak in" impossible to begin with
  // (see the comment above). The one exception: an admin BROWSING another
  // vendor's dashboard on demand (Admin → Vendor Dashboards, opens this
  // same page in a new tab at /admin/vendor-view/:vendorId) — gated to
  // role === "admin" specifically so this param is inert for every other
  // viewer, vendorContactFor admins included, who should still only ever
  // see their own.
  const { vendorId: vendorIdParam } = useParams();
  const isAdminBrowsing = userProfile?.role === "admin" && !!vendorIdParam;
  const vendorId = isAdminBrowsing ? vendorIdParam : userProfile?.vendorContactFor;
  const [refreshing, setRefreshing] = useState(false);

  // Everything here is a one-time fetch into plain state, not a live
  // onSnapshot listener (unlike the admin pages) — deliberately, to keep
  // this page cheap for a vendor contact who might leave the tab open all
  // day. The tradeoff: an interview an admin edits/recategorizes (status
  // correction, reassignment, reschedule) AFTER this last ran stays stale
  // here until something re-triggers it — which is exactly what made this
  // page's Interview Stats disagree with the admin page for the SAME
  // filters even after the vendorId-scoping fix (both were reading the
  // same underlying data, just at different moments in time). Re-run on
  // mount, on an explicit Refresh click, and whenever the tab regains focus
  // or visibility — cheap enough for how rarely a vendor contact actually
  // triggers it, and removes the "did I just leave this open too long"
  // guesswork from a count mismatch.
  const isNoVendor = vendorId === NO_VENDOR_ID;
  const loadData = async () => {
    if (!vendorId) { setLoading(false); return; }
    // "No Vendor" has no real vendors/{id} doc and no vendorId to query
    // interviews by directly — getInterviewersWithoutVendor finds the
    // roster first (small collection, cheap), then
    // getInterviewsForInterviewers fetches their interviews by interviewerId
    // instead of by vendorId. See both functions' own comments.
    const [v, ivrs, sk, progs, tmpls, rates, fbDeadline] = await Promise.all([
      isNoVendor ? Promise.resolve({ id: NO_VENDOR_ID, name: "No Vendor" }) : getVendor(vendorId),
      isNoVendor ? getInterviewersWithoutVendor() : getVendorInterviewers(vendorId),
      getSkills().catch(() => []),
      getPrograms().catch(() => []),
      getTemplates().catch(() => []),
      getPayRates().catch(() => []),
      getFeedbackDeadlineSettings().catch(() => null),
    ]);
    const ivs = isNoVendor ? await getInterviewsForInterviewers(ivrs.map(i => i.id)) : await getInterviewsForVendor(vendorId);
    // "No Vendor" is never invoiced (there's no real company to bill) —
    // only fetched for a genuinely "invoiced"-billingType vendor.
    if (!isNoVendor && v?.billingType === "invoiced") {
      getInvoicesForVendor(vendorId).then(setPastInvoices).catch(() => {});
    }
    // An "individual"-billingType vendor's panelists invoice themselves
    // instead of the vendor getting one lump invoice — fetched here too so
    // the vendor contact isn't left with only the Rate Card and no visible
    // invoice history at all, which is what "individual" always showed before.
    if (!isNoVendor && v?.billingType !== "invoiced") {
      getInvoicesForInterviewers(ivrs.map(i => i.id)).then(setPanelistInvoices).catch(() => {});
    }
    setPayRates(rates);
    setFeedbackDeadlineSettings(fbDeadline);
    setVendor(v);
    setInterviewers(ivrs);
    setInterviews(ivs);
    setSkills(sk);
    setPrograms(progs);
    setTemplates(tmpls);
    const slots = await getSlotsForInterviewers(ivrs.map(i => i.id)).catch(() => ({}));
    setSlotsByInterviewer(slots);
  };

  useEffect(() => {
    if (!vendorId) { setLoading(false); return; }
    setLoading(true);
    loadData().finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId]);

  useEffect(() => {
    if (!vendorId) return;
    const onFocusOrVisible = () => {
      if (document.visibilityState && document.visibilityState !== "visible") return;
      loadData();
    };
    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);
    return () => {
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vendorId]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    await loadData();
    setRefreshing(false);
  };

  const initials = (userProfile?.displayName || userProfile?.email || "?").trim().charAt(0).toUpperCase();
  // Shown for every vendor, "No Vendor" included — its rates are filed
  // under the same reserved NO_VENDOR_ID (see Settings → Pay Rates'
  // NO_VENDOR_PSEUDO), so there's a real Rate Card to show even though
  // there's no actual vendors/{id} doc behind it. Never invoiced (there's
  // no company behind it to ever bill), so it only ever shows the
  // read-only per-panelist Rate Card below, same as any other Individual
  // vendor — no invoice generation/history section.
  const visibleNav = [...NAV, INVOICE_NAV_ITEM];
  const isInvoicedVendor = !isNoVendor && vendor?.billingType === "invoiced";
  // Every rate filed under this vendor — a flat set (invoiced) or one row
  // per panelist (individual), see the PayRate type's own comment.
  const thisVendorRates = payRates.filter(r => r.vendorId === vendorId);

  // The REAL vendor contact confirming their own invoice's interview/
  // payment counts are accurate (see the Invoice type's own status
  // comment) — never shown to an admin just browsing this dashboard, since
  // it's the vendor's own confirmation to give, not admin's to fake on
  // their behalf.
  const handleConfirmInvoice = async (inv) => {
    const signature = invoiceSignatures[inv.id];
    if (!signature) return;
    const name = userProfile?.displayName || currentUser.email;
    await confirmInvoice(inv.id, currentUser.uid, name, signature);
    setPastInvoices(cur => cur.map(x => x.id === inv.id
      ? { ...x, status: "confirmed", confirmedAt: new Date().toISOString(), confirmedBy: currentUser.uid, confirmedByName: name, confirmationSignature: signature }
      : x));
    setInvoiceSignatures(cur => { const n = { ...cur }; delete n[inv.id]; return n; });
  };

  if (!vendorId) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <Card className="p-8 text-center max-w-sm">
          <Building2 className="w-8 h-8 text-gray-200 mx-auto mb-3" />
          <p className="text-sm text-gray-500">
            You're not currently set as a vendor contact for any vendor — ask an admin to assign this
            under Settings → User Management.
          </p>
        </Card>
      </div>
    );
  }

  const statsInterviews = interviews.filter(iv => iv.scheduledDate >= statsDateFrom && iv.scheduledDate <= statsDateTo);
  const byInterviewer = interviewers.map(ivr => ({
    interviewer: ivr,
    interviews: statsInterviews.filter(iv => iv.interviewerId === ivr.id),
  }));
  // Only skill IDs that actually resolve to a name from the skills
  // collection — an interviewer's skills array can carry a stale id
  // (skill since renamed/deleted elsewhere) that would otherwise render as
  // a raw, meaningless id string instead of just being left out.
  const skillNameById = new Map(skills.map(s => [s.id, s.name]));
  const resolvedSkillNames = (ivr) => (ivr.skills || []).map(id => skillNameById.get(id)).filter(Boolean);

  // Distinct durations actually scheduled in this vendor's own interviews —
  // same "derive, don't hardcode" pattern as the admin Interviewer
  // Statistics page, so a new duration shows up the moment it's used.
  const statsDurationOptions = [...new Set(statsInterviews.map(iv => iv.duration || 60))]
    .sort((a, b) => a - b)
    .map(d => ({ id: String(d), name: `${d} mins` }));
  // Program -> every template under it (any duration) — selecting a Program
  // is never narrower than Duration; the two filters combine (AND), they
  // don't override each other, so picking a Program still shows both its
  // 60m and 90m templates unless Duration is ALSO explicitly narrowed.
  const templateProgramById = new Map(templates.map(t => [t.id, t.program || UNASSIGNED_PROGRAM_ID]));
  const effectiveProgramOf = (templateId) => templateProgramById.get(templateId) || UNASSIGNED_PROGRAM_ID;
  // Only programs this vendor's own interviews (in the current date range)
  // actually have at least one of — not every program that exists platform-
  // wide. Not offered as its own selectable option (keeps the dropdown to
  // real programs only) — but effectiveProgramOf/UNASSIGNED_PROGRAM_ID
  // still back the counts below, so an interview with no resolvable program
  // still shows up correctly whenever NO program filter is active.
  const usedProgramIds = new Set(
    statsInterviews.map(iv => effectiveProgramOf(iv.templateId)).filter(id => id !== UNASSIGNED_PROGRAM_ID)
  );
  const programOptions = programs.filter(p => usedProgramIds.has(p.id)).map(p => ({ id: p.id, name: p.name }));
  const statsDurationFiltered = statsInterviews
    .filter(iv => !statsDurations.length || statsDurations.includes(String(iv.duration || 60)))
    .filter(iv => !statsProgramIds.length || statsProgramIds.includes(effectiveProgramOf(iv.templateId)));

  // Detailed per-panelist breakdown, same shape/columns as the admin
  // Interviewer Statistics page (src/pages/admin/InterviewerStatsPage.jsx)
  // so exportInterviewerStats can be reused as-is. Simplified from that
  // page in one way: it doesn't credit a resumed interview's earlier
  // session(s) back to whichever interviewer originally ran them if the
  // interview has since been reassigned to someone else — a rare edge
  // case, left for a future pass if it turns out to matter here too.
  const COUNT_FIELDS = ["completed", "completedResumed", "partiallyCompleted", "cancelled", "noShow", "droppedOff", "declined", "overdueFeedback"];
  // "60m: 2, 90m: 4" always shows which duration(s) the count is made up of
  // — previously collapsed to a bare number ("1") whenever a panelist's
  // count for this column only spanned one duration, which left it
  // ambiguous whether that single interview was 60 or 90 minutes.
  const formatBreakdownCell = (count, byDuration) => {
    const entries = Object.entries(byDuration).filter(([, n]) => n > 0).sort(([a], [b]) => Number(a) - Number(b));
    if (entries.length === 0) return String(count);
    return entries.map(([mins, n]) => `${mins}m: ${n}`).join(", ");
  };
  // Rows are derived from the interviews themselves (every interviewerId
  // actually present in statsDurationFiltered), not just from the vendor's
  // CURRENT live roster (getVendorInterviewers) — a panelist's interview
  // keeps THIS vendor's id snapshotted on it forever once run (see
  // withVendorId, api/interviews.ts), but if they've since been reassigned
  // to a different vendor or removed, they drop out of the live roster.
  // Iterating just `interviewers` silently hid that panelist's entire row
  // here while the admin Interviewer Statistics page (which groups by
  // whatever's on the interview record, not by current vendor assignment)
  // still showed them — the counts looked like they disagreed when really
  // this page was just dropping rows the other wasn't. Still seeded with
  // every CURRENT roster member first so an active panelist with zero
  // activity this period still shows a 0 row.
  const interviewerById = new Map(interviewers.map(ivr => [ivr.id, ivr]));
  const statsRowsMap = new Map();
  const ensureStatsRow = (id, name, email) => {
    if (!statsRowsMap.has(id)) {
      const row = { email, name };
      COUNT_FIELDS.forEach(f => { row[f] = 0; row[`${f}ByDuration`] = {}; });
      statsRowsMap.set(id, row);
    }
    return statsRowsMap.get(id);
  };
  interviewers.forEach(ivr => ensureStatsRow(ivr.id, ivr.displayName || ivr.email, ivr.email));
  statsDurationFiltered.forEach(iv => {
    if (!iv.interviewerId) return;
    const known = interviewerById.get(iv.interviewerId);
    const row = ensureStatsRow(
      iv.interviewerId,
      known?.displayName || iv.interviewerName || known?.email || iv.interviewerEmail || "(unknown)",
      known?.email || iv.interviewerEmail || ""
    );
    const bump = (field, duration) => {
      row[field]++;
      const d = duration || 60;
      row[`${field}ByDuration`][d] = (row[`${field}ByDuration`][d] || 0) + 1;
    };
    if (iv.status === "completed") {
      if (iv.resumedFromPartial) bump("completedResumed", iv.duration);
      else bump("completed", iv.duration);
    }
    // A partial that's since been resumed (resumedAsInterviewId set) no
    // longer counts here at all — the resumed session is a separate doc
    // already counted above under completed/completedResumed. Without
    // this, every resumed interview was billed as both a partial AND a
    // completed session.
    else if (iv.status === "partially_completed" && !iv.resumedAsInterviewId) bump("partiallyCompleted", iv.duration);
    else if (iv.status === "cancelled") bump("cancelled", iv.duration);
    else if (iv.status === "no_show") bump("noShow", iv.duration);
    else if (iv.status === "dropped_off") bump("droppedOff", iv.duration);
    else if (iv.status === "declined") bump("declined", iv.duration);
    else if (iv.status === "scheduled" && isFeedbackOverdue(iv, feedbackDeadlineSettings)) bump("overdueFeedback", iv.duration);
  });
  const detailedStats = [...statsRowsMap.values()]
    .filter(row => !statsSearch.trim() || (row.name || row.email || "").toLowerCase().includes(statsSearch.trim().toLowerCase()))
    .map(row => {
      const out = { ...row };
      COUNT_FIELDS.forEach(f => { out[`${f}Display`] = formatBreakdownCell(row[f], row[`${f}ByDuration`]); });
      return out;
    })
    .sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  const detailedTotals = (() => {
    const acc = { email: "", name: "" };
    COUNT_FIELDS.forEach(f => { acc[f] = 0; acc[`${f}ByDuration`] = {}; });
    detailedStats.forEach(r => {
      COUNT_FIELDS.forEach(f => {
        acc[f] += r[f];
        Object.entries(r[`${f}ByDuration`]).forEach(([d, n]) => { acc[`${f}ByDuration`][d] = (acc[`${f}ByDuration`][d] || 0) + n; });
      });
    });
    COUNT_FIELDS.forEach(f => { acc[`${f}Display`] = formatBreakdownCell(acc[f], acc[`${f}ByDuration`]); });
    return acc;
  })();

  const DateFilterBar = ({ from, to, setFrom, setTo }) => (
    <div className="flex items-center gap-2">
      <DatePicker value={from} onChange={e => setFrom(e.target.value)}
        className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-400" />
      <span className="text-gray-400 text-sm">–</span>
      <DatePicker value={to} min={from || undefined} onChange={e => setTo(e.target.value)}
        className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-400" />
    </div>
  );

  return (
    <div className="flex min-h-screen bg-gray-50">
      {/* Mobile-only top bar — the only way to open the sidebar below md. */}
      <div className="md:hidden fixed top-0 inset-x-0 z-30 h-14 bg-white border-b border-gray-100 flex items-center gap-3 px-4">
        <button onClick={() => setMobileNavOpen(true)} className="p-1.5 -ml-1.5 text-gray-500 hover:text-gray-700">
          <Menu className="w-5 h-5" />
        </button>
        <img src="/nxtwave-logo-circle.png" alt="NxtWave" className="w-9 h-9 rounded-full object-contain flex-shrink-0" />
        <p className="text-sm font-bold text-gray-900 tracking-tight truncate">{vendor?.name || "Vendor"}</p>
      </div>

      {/* Backdrop for the mobile drawer — tap to dismiss. */}
      {mobileNavOpen && (
        <div className="md:hidden fixed inset-0 bg-black/30 z-40" onClick={() => setMobileNavOpen(false)} />
      )}

      <aside className={`w-60 bg-white border-r border-gray-100 flex flex-col fixed inset-y-0 left-0 top-0 z-50
        transition-transform duration-200 ease-out md:translate-x-0
        ${mobileNavOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex items-center justify-between gap-2 px-5 py-5">
          <div className="flex items-center gap-2 min-w-0">
            <img src="/nxtwave-logo-circle.png" alt="NxtWave" className="w-11 h-11 rounded-full object-contain flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-gray-900 tracking-tight leading-tight truncate">{vendor?.name || "Vendor"}</p>
              <p className="text-xs text-orange-600 font-semibold leading-tight">Vendor Dashboard</p>
            </div>
          </div>
          <button onClick={() => setMobileNavOpen(false)} className="md:hidden p-1 text-gray-400 hover:text-gray-600 flex-shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 pb-3">
          {/* Nothing here is live-updating (see loadData's comment) — this
             re-pulls everything so a count an admin just corrected/
             reassigned doesn't sit stale just because this tab's been open
             a while. Also runs automatically on window focus/tab visibility. */}
          <button onClick={handleManualRefresh} disabled={refreshing}
            className="flex items-center gap-1.5 text-xs font-semibold text-gray-400 hover:text-orange-600 disabled:opacity-50 transition-colors">
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing…" : "Refresh data"}
          </button>
        </div>
        <div className="px-3 space-y-1 flex-1">
          {visibleNav.map(item => {
            const Icon = item.icon;
            const isActive = tab === item.id;
            return (
              <button key={item.id} onClick={() => { setTab(item.id); setMobileNavOpen(false); }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-full text-sm transition-all duration-150 ${
                  isActive ? "bg-orange-500 text-white font-semibold shadow-card" : "text-gray-600 font-medium hover:bg-gray-50 hover:text-gray-900"
                }`}>
                <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={2} />
                <span className="flex-1 text-left">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="px-3 pb-5 pt-3 border-t border-gray-100 mt-3">
          <div className="flex items-center gap-2.5 px-2.5 py-2 mb-1">
            <div className="w-7 h-7 rounded-full bg-orange-100 text-orange-700 flex items-center justify-center text-xs font-bold flex-shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-gray-800 truncate">{userProfile?.displayName || userProfile?.email}</p>
              <p className="text-[11px] text-gray-400 truncate">{currentUser?.email}</p>
            </div>
          </div>
          {/* An admin browsing this vendor from Admin -> Vendor Dashboards
             (opened in a new tab) is still signed in as themselves — real
             Sign Out here would end that same Firebase session in every
             other tab too, including their own admin one. Close the tab
             instead; a real vendor-contact viewer (this is genuinely their
             own account) keeps the real sign-out. */}
          {isAdminBrowsing ? (
            <button onClick={() => window.close()}
              className="flex items-center gap-2 w-full px-2.5 py-2 text-xs font-semibold text-gray-400 hover:text-gray-600 hover:bg-gray-50 rounded-lg transition-colors">
              <X className="w-3.5 h-3.5" /> Close tab
            </button>
          ) : (
            <button onClick={() => signOut(auth)}
              className="flex items-center gap-2 w-full px-2.5 py-2 text-xs font-semibold text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-lg transition-colors">
              <LogOut className="w-3.5 h-3.5" /> Sign out
            </button>
          )}
        </div>
      </aside>

      <div className="flex-1 min-w-0 md:ml-60 pt-14 md:pt-0">
        <div className="px-4 sm:px-6 md:px-8 py-6 md:py-8">
          {loading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-6 h-6 text-orange-500 animate-spin" />
            </div>
          ) : (
            <>
              {tab === "panelists" && (
                <div className="space-y-5">
                  {/* Sticky so the search/date filters stay reachable while
                     scrolling a long panelist table — same treatment as
                     Admin's Candidates page. top-14 clears this page's own
                     fixed mobile top bar; md:top-0 since nothing else
                     competes on desktop. */}
                  <div className="sticky top-14 md:top-0 z-20 bg-gray-50 flex items-center justify-between gap-3 flex-wrap pb-2">
                    <div>
                      <h1 className="text-xl font-bold text-gray-900 tracking-tight">Panelists</h1>
                      <p className="text-sm text-gray-500 mt-0.5">
                        {interviewers.length} panelist{interviewers.length !== 1 ? "s" : ""} under {vendor?.name}
                        {" "}<span className="text-gray-400">— interviews {formatDate(statsDateFrom)} to {formatDate(statsDateTo)}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input type="text" value={panelistSearch} onChange={e => setPanelistSearch(e.target.value)}
                          placeholder="Search panelist…"
                          className="border border-gray-200 rounded-full pl-8 pr-3 py-1.5 text-sm text-gray-700 w-44 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-400" />
                      </div>
                      <DateFilterBar from={statsDateFrom} to={statsDateTo} setFrom={setStatsDateFrom} setTo={setStatsDateTo} />
                    </div>
                  </div>
                  {interviewers.length === 0 ? (
                    <Card className="flex flex-col items-center justify-center py-14">
                      <Users className="w-8 h-8 text-gray-200 mb-2" />
                      <p className="text-sm text-gray-400">No panelists assigned to this vendor yet.</p>
                    </Card>
                  ) : (
                    <Card className="overflow-hidden">
                      <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-100">
                            {["Name", "Email", "Phone", "Skills", "Interviews"].map(h => (
                              <th key={h} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-50">
                          {byInterviewer
                            .filter(({ interviewer }) =>
                              !panelistSearch.trim() || (interviewer.displayName || interviewer.email || "").toLowerCase().includes(panelistSearch.trim().toLowerCase())
                            )
                            .map(({ interviewer, interviews: ivrInterviews }) => {
                            const skillNames = resolvedSkillNames(interviewer);
                            return (
                            <tr key={interviewer.id} className="hover:bg-gray-50/70 transition-colors">
                              <td className="px-4 py-3 font-semibold text-gray-900">{interviewer.displayName || "—"}</td>
                              <td className="px-4 py-3 text-gray-500 font-mono text-xs">{interviewer.email}</td>
                              <td className="px-4 py-3 text-gray-500 font-mono text-xs">{interviewer.phone || "—"}</td>
                              <td className="px-4 py-3">
                                {skillNames.length === 0 ? (
                                  <span className="text-xs text-gray-300">—</span>
                                ) : (
                                  <div className="flex flex-wrap gap-1 max-w-[320px]">
                                    {skillNames.map(name => (
                                      <span key={name} className="text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200 px-1.5 py-0.5 rounded-full">
                                        {name}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 text-gray-600">{ivrInterviews.length}</td>
                            </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      </div>
                    </Card>
                  )}
                </div>
              )}

              {tab === "stats" && (
                <div className="space-y-5">
                  {/* Sticky header (title + filters) — title/export button
                     and the filter row stay reachable while scrolling the
                     stat tiles/table below, same treatment as Panelists. */}
                  <div className="sticky top-14 md:top-0 z-20 bg-gray-50 space-y-5 pb-2">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <h1 className="text-xl font-bold text-gray-900 tracking-tight">Interview Statistics</h1>
                    <button onClick={() => exportInterviewerStats(detailedStats, detailedTotals, `${vendor?.name || "vendor"}_interview_statistics`)}
                      disabled={detailedStats.length === 0}
                      className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-full border border-gray-200 text-gray-600 hover:bg-gray-50 hover:border-gray-300 disabled:opacity-50 disabled:cursor-not-allowed transition-colors">
                      <Download className="w-3.5 h-3.5" /> Download
                    </button>
                  </div>

                  <div className="flex items-end gap-3 flex-wrap bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-4">
                    <div className="relative">
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Panelist</label>
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-[34px] pointer-events-none" />
                      <input type="text" value={statsSearch} onChange={e => setStatsSearch(e.target.value)}
                        placeholder="Search panelist…"
                        className="border border-gray-200 rounded-full pl-8 pr-3 py-2 text-sm text-gray-700 w-44 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-400" />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Date Range</label>
                      <DateFilterBar from={statsDateFrom} to={statsDateTo} setFrom={setStatsDateFrom} setTo={setStatsDateTo} />
                    </div>
                    <div className="w-full sm:w-52">
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Program</label>
                      <SkillsSelect skills={programOptions} value={statsProgramIds} onChange={setStatsProgramIds}
                        placeholder="All Programs" searchPlaceholder="Search programs…" />
                    </div>
                    <div className="w-full sm:w-44">
                      <label className="block text-xs font-semibold text-gray-500 mb-1">Duration</label>
                      <SkillsSelect skills={statsDurationOptions} value={statsDurations} onChange={setStatsDurations}
                        placeholder="All Durations" searchPlaceholder="Search durations…" />
                    </div>
                  </div>
                  </div>

                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                    {[
                      { label: "Total",     value: statsDurationFiltered.length,                 style: "text-gray-900" },
                      { label: "Scheduled", value: statsDurationFiltered.filter(iv => iv.status === "scheduled").length, style: "text-blue-600" },
                      { label: "Completed", value: detailedTotals.completed + detailedTotals.completedResumed + detailedTotals.partiallyCompleted, style: "text-emerald-600" },
                      { label: "No Show",   value: detailedTotals.noShow,              style: "text-orange-600" },
                      { label: "Candidate Drop-Off", value: detailedTotals.droppedOff, style: "text-rose-600" },
                    ].map(s => (
                      <Card key={s.label} className="p-5">
                        <p className={`text-2xl font-bold ${s.style}`}>{s.value}</p>
                        <p className="text-xs text-gray-400 font-medium mt-0.5">{s.label}</p>
                      </Card>
                    ))}
                  </div>

                  <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mt-6">By Panelist</p>
                  {detailedStats.length === 0 ? (
                    <Card className="flex flex-col items-center justify-center py-14">
                      <LayoutGrid className="w-8 h-8 text-gray-200 mb-2" />
                      <p className="text-sm text-gray-400">No panelists match the current filters.</p>
                    </Card>
                  ) : (
                    <Card className="overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-gray-100">
                              {["Panelist", "Completed", "Completed (Resumed)", "Partially Completed", "Cancelled", "Student No-show", "Candidate Drop-Off", "Declined", "Feedback Overdue"].map((h, i) => (
                                <th key={h} className={`text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3 whitespace-nowrap ${i === 0 ? "text-left" : "text-right"}`}>
                                  {h}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-50">
                            {detailedStats.map(r => (
                              <tr key={r.email} className="hover:bg-gray-50/70 transition-colors">
                                <td className="px-4 py-3 font-semibold text-gray-900 whitespace-nowrap">{r.name}</td>
                                <td className="px-4 py-3 text-right text-emerald-700 font-semibold whitespace-nowrap">{r.completedDisplay}</td>
                                <td className="px-4 py-3 text-right text-sky-700 font-semibold whitespace-nowrap" title="Finished off a Partially Completed interview — kept separate from a full interview">{r.completedResumedDisplay}</td>
                                <td className="px-4 py-3 text-right text-amber-700 font-semibold whitespace-nowrap">{r.partiallyCompletedDisplay}</td>
                                <td className="px-4 py-3 text-right text-gray-500 whitespace-nowrap">{r.cancelledDisplay}</td>
                                <td className="px-4 py-3 text-right text-orange-600 whitespace-nowrap">{r.noShowDisplay}</td>
                                <td className="px-4 py-3 text-right text-rose-600 whitespace-nowrap">{r.droppedOffDisplay}</td>
                                <td className="px-4 py-3 text-right text-red-600 whitespace-nowrap">{r.declinedDisplay}</td>
                                <td className="px-4 py-3 text-right text-red-700 font-bold whitespace-nowrap" title="Still sitting in Scheduled past its own feedback deadline">{r.overdueFeedbackDisplay}</td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="border-t-2 border-gray-200 bg-gray-50/60">
                              <td className="px-4 py-3 font-bold text-gray-900 whitespace-nowrap">Total</td>
                              <td className="px-4 py-3 text-right font-bold text-emerald-700 whitespace-nowrap">{detailedTotals.completedDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-sky-700 whitespace-nowrap">{detailedTotals.completedResumedDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-amber-700 whitespace-nowrap">{detailedTotals.partiallyCompletedDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-gray-500 whitespace-nowrap">{detailedTotals.cancelledDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-orange-600 whitespace-nowrap">{detailedTotals.noShowDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-rose-600 whitespace-nowrap">{detailedTotals.droppedOffDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-red-600 whitespace-nowrap">{detailedTotals.declinedDisplay}</td>
                              <td className="px-4 py-3 text-right font-bold text-red-700 whitespace-nowrap">{detailedTotals.overdueFeedbackDisplay}</td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </Card>
                  )}
                </div>
              )}

              {tab === "slots" && (() => {
                const filteredSlotInterviewers = interviewers.filter(ivr =>
                  !slotSearch.trim() || (ivr.displayName || ivr.email || "").toLowerCase().includes(slotSearch.trim().toLowerCase())
                );
                return (
                <div className="space-y-5">
                  <div className="sticky top-14 md:top-0 z-20 bg-gray-50 flex items-center justify-between gap-3 flex-wrap pb-2">
                    <div>
                      <h1 className="text-xl font-bold text-gray-900 tracking-tight">Slot Overview</h1>
                      <p className="text-sm text-gray-500 mt-0.5">
                        {formatDate(slotDateFrom)} to {formatDate(slotDateTo)}, across {filteredSlotInterviewers.length} panelist{filteredSlotInterviewers.length !== 1 ? "s" : ""}
                        {slotSearch.trim() ? ` matching "${slotSearch.trim()}"` : ""}.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input type="text" value={slotSearch} onChange={e => setSlotSearch(e.target.value)}
                          placeholder="Search panelist…"
                          className="border border-gray-200 rounded-full pl-8 pr-3 py-1.5 text-sm text-gray-700 w-44 focus:outline-none focus:ring-2 focus:ring-orange-400 focus:border-orange-400" />
                      </div>
                      <DateFilterBar from={slotDateFrom} to={slotDateTo} setFrom={setSlotDateFrom} setTo={setSlotDateTo} />
                    </div>
                  </div>
                  {filteredSlotInterviewers.length === 0 ? (
                    <Card className="flex flex-col items-center justify-center py-14">
                      <CalendarRange className="w-8 h-8 text-gray-200 mb-2" />
                      <p className="text-sm text-gray-400">
                        {interviewers.length === 0 ? "No panelists assigned to this vendor yet." : "No panelist matches that search."}
                      </p>
                    </Card>
                  ) : (
                    <div className="space-y-4">
                      {filteredSlotInterviewers.map(ivr => {
                        const slots = (slotsByInterviewer[ivr.id] || [])
                          .filter(s => s.date >= slotDateFrom && s.date <= slotDateTo)
                          .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
                        const open   = slots.filter(s => !s.isBooked).length;
                        const booked = slots.filter(s => s.isBooked).length;
                        // Grouped date-by-date so a panelist's slots read as
                        // distinct days instead of one long mixed-date strip.
                        const byDate = [];
                        slots.forEach(s => {
                          const group = byDate.find(g => g.date === s.date);
                          if (group) group.slots.push(s);
                          else byDate.push({ date: s.date, slots: [s] });
                        });
                        return (
                          <Card key={ivr.id} className="p-5">
                            <div className="flex items-center justify-between gap-3 mb-3">
                              <p className="font-bold text-gray-900">{ivr.displayName || ivr.email}</p>
                              <div className="flex gap-2 flex-shrink-0">
                                <span className="text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full">{open} open</span>
                                <span className="text-[11px] font-semibold bg-gray-100 text-gray-500 border border-gray-200 px-2 py-0.5 rounded-full">{booked} booked</span>
                              </div>
                            </div>
                            {byDate.length === 0 ? (
                              <p className="text-xs text-gray-400">No availability submitted in this window.</p>
                            ) : (
                              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                                {byDate.map(g => (
                                  <div key={g.date}>
                                    <p className="inline-block text-xs font-bold text-orange-800 bg-orange-50 border border-orange-200 rounded-full px-2.5 py-1 uppercase tracking-wide mb-2">{formatDateLong(g.date)}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {g.slots.map(s => (
                                        <span key={s.id}
                                          title={s.isBooked ? "Already booked" : "Open"}
                                          className={`text-[11px] font-semibold px-2 py-1 rounded-full border ${
                                            s.isBooked ? "bg-gray-50 text-gray-300 border-gray-100 cursor-not-allowed" : "bg-white text-gray-700 border-gray-200"
                                          }`}>
                                          {formatTimeLabel(s.time)}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </div>
                );
              })()}

              {tab === "leaderboard" && (() => {
                const range = leaderboardPeriod === "week" ? thisWeekRange() : leaderboardPeriod === "month" ? thisMonthRange() : allTimeRange();
                const periodInterviews = interviews.filter(iv => iv.scheduledDate >= range.from && iv.scheduledDate <= range.to);
                // Sorted by completed count, but nothing in the UI below
                // labels that as a ranking — no numbering, no medals — this
                // is a view of the team's effort, not a competition.
                const ranked = interviewers
                  .map(ivr => {
                    const ivrInterviews = periodInterviews.filter(iv => iv.interviewerId === ivr.id);
                    const completed = ivrInterviews.filter(countsAsCompletedWork).length;
                    return { interviewer: ivr, completed, total: ivrInterviews.length };
                  })
                  .sort((a, b) => b.completed - a.completed || b.total - a.total);

                return (
                // Constrained + centered rather than stretched to the full
                // page width — at full width the rank/name sat far on the
                // left and the count way out on the right with a huge empty
                // gap between them; a leaderboard reads better as a single
                // focused column than a stretched-out table-like row.
                <div className="max-w-2xl mx-auto space-y-5">
                  <div className="text-center">
                    <h1 className="text-xl font-bold text-gray-900 tracking-tight flex items-center justify-center gap-2">
                      <Trophy className="w-5 h-5 text-amber-500" /> Leaderboard
                    </h1>
                    <p className="text-sm text-gray-500 mt-0.5">
                      {leaderboardPeriod === "overall" ? "Completed interviews, till date." : `Completed interviews, ${formatDate(range.from)} to ${formatDate(range.to)}.`}
                    </p>
                    <div className="flex items-center justify-center gap-1 bg-gray-100 rounded-full p-1.5 mt-4 w-fit mx-auto">
                      {[["week", "Weekly"], ["month", "Monthly"], ["overall", "Overall"]].map(([id, label]) => (
                        <button key={id} onClick={() => setLeaderboardPeriod(id)}
                          className={`px-4 py-1.5 rounded-full text-sm font-semibold transition-colors ${
                            leaderboardPeriod === id ? "bg-white text-orange-700 shadow-card" : "text-gray-500 hover:text-gray-700"
                          }`}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {ranked.length === 0 ? (
                    <Card className="flex flex-col items-center justify-center py-14">
                      <Trophy className="w-8 h-8 text-gray-200 mb-2" />
                      <p className="text-sm text-gray-400">No panelists assigned to this vendor yet.</p>
                    </Card>
                  ) : (
                    <div className="space-y-2.5">
                      {ranked.map(row => (
                        <Card key={row.interviewer.id} className="p-4 flex items-center gap-4">
                          <div className="w-9 h-9 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
                            <Trophy className="w-4 h-4" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold text-gray-900 truncate">{row.interviewer.displayName || row.interviewer.email}</p>
                          </div>
                          <div className="text-center flex-shrink-0 w-16">
                            <p className="text-xl font-bold text-emerald-600">{row.completed}</p>
                            <p className="text-[10px] text-gray-400 uppercase tracking-wide font-semibold">Completed</p>
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
                </div>
                );
              })()}

              {tab === "invoice" && (
                <div className="max-w-3xl mx-auto space-y-5">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <h1 className="text-xl font-bold text-gray-900 tracking-tight">Invoice</h1>
                  </div>

                  {/* Read-only — rates themselves are only ever edited in
                     Settings → Pay Rates (admin-only route to begin with).
                     Shown to both admin-browsing and the real vendor
                     contact, for both billing types — this vendor's own
                     flat rate (invoiced) or its panelists' own individual
                     rates (individual), so either side can see exactly
                     what's being paid without needing to ask. */}
                  <Card className="p-5">
                    <p className="text-sm font-bold text-gray-800 mb-3">Rate Card</p>
                    <ReadOnlyRateGrid vendorId={vendorId} rates={thisVendorRates} panelists={isInvoicedVendor ? null : interviewers} />
                  </Card>

                  {isInvoicedVendor && (
                  <div>
                    <p className="text-sm font-bold text-gray-800 mb-3">Past invoices</p>
                    <p className="text-xs text-gray-400 mb-3">
                      {isAdminBrowsing
                        ? "Generated centrally from Admin → Invoices, not from here. Click an invoice to see its full breakdown."
                        : "Click an invoice to see its full breakdown and confirm it's accurate."}
                    </p>
                    {pastInvoices.length === 0 ? (
                      <Card className="p-8 text-center">
                        <p className="text-sm text-gray-400">No invoices generated yet.</p>
                      </Card>
                    ) : (
                      <div className="space-y-2.5">
                        {pastInvoices.map(inv => {
                          const status = inv.status || "pending_confirmation";
                          return (
                          <Card key={inv.id} className="overflow-hidden">
                            <div role="button" tabIndex={0}
                              onClick={() => setExpandedInvoiceId(inv.id)}
                              onKeyDown={e => { if (e.key === "Enter") setExpandedInvoiceId(inv.id); }}
                              className="p-4 flex items-center justify-between gap-3 flex-wrap cursor-pointer hover:bg-gray-50/60 transition-colors">
                              <div>
                                <p className="text-sm font-bold text-gray-800">{formatDateOrdinal(inv.periodStart)} – {formatDateOrdinal(inv.periodEnd)}</p>
                                <p className="text-xs text-gray-400 mt-0.5">Generated {formatDateOrdinal(inv.generatedAt.slice(0, 10))} by {inv.generatedByName}</p>
                                <span className={`inline-block mt-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
                                  status === "processed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                                    : status === "confirmed" ? "bg-brand-50 text-brand-700 ring-brand-200"
                                    : "bg-amber-50 text-amber-700 ring-amber-200"
                                }`}>
                                  {status === "processed" ? "Processed" : status === "confirmed" ? "Confirmed" : "Pending your confirmation"}
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                <p className="text-base font-bold text-gray-900">₹{inv.total.toLocaleString("en-IN")}</p>
                                <button onClick={e => { e.stopPropagation(); downloadInvoicePdf(inv, vendor); }}
                                  className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
                                  <Download className="w-3.5 h-3.5" /> Download PDF
                                </button>
                              </div>
                            </div>
                          </Card>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  )}

                  {/* The other half: an "individual"-billingType vendor's
                     panelists each invoice THEMSELVES (see MyInvoicesPage.jsx)
                     rather than the vendor getting one lump invoice above —
                     previously this page showed nothing at all for these
                     vendors beyond the Rate Card, leaving the vendor contact
                     with no visibility into invoices that had actually been
                     generated for their own panelists. Read-only here same as
                     the vendor-scope list — only the panelist themselves can
                     confirm their own invoice (see the Modal below). */}
                  {!isNoVendor && !isInvoicedVendor && (
                  <div>
                    <p className="text-sm font-bold text-gray-800 mb-3">Panelist invoices</p>
                    <p className="text-xs text-gray-400 mb-3">
                      Each panelist's own individual invoice, generated centrally from Admin → Invoices.
                      Click one to see its full breakdown.
                    </p>
                    {panelistInvoices.length === 0 ? (
                      <Card className="p-8 text-center">
                        <p className="text-sm text-gray-400">No invoices generated yet.</p>
                      </Card>
                    ) : (
                      <div className="space-y-2.5">
                        {panelistInvoices.map(inv => {
                          const status = inv.status || "pending_confirmation";
                          return (
                          <Card key={inv.id} className="overflow-hidden">
                            <div role="button" tabIndex={0}
                              onClick={() => setExpandedInvoiceId(inv.id)}
                              onKeyDown={e => { if (e.key === "Enter") setExpandedInvoiceId(inv.id); }}
                              className="p-4 flex items-center justify-between gap-3 flex-wrap cursor-pointer hover:bg-gray-50/60 transition-colors">
                              <div>
                                <p className="text-sm font-bold text-gray-800">{inv.interviewerName} — {formatDateOrdinal(inv.periodStart)} – {formatDateOrdinal(inv.periodEnd)}</p>
                                <p className="text-xs text-gray-400 mt-0.5">Generated {formatDateOrdinal(inv.generatedAt.slice(0, 10))} by {inv.generatedByName}</p>
                                <span className={`inline-block mt-1.5 text-[10px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${
                                  status === "processed" ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                                    : status === "confirmed" ? "bg-brand-50 text-brand-700 ring-brand-200"
                                    : "bg-amber-50 text-amber-700 ring-amber-200"
                                }`}>
                                  {status === "processed" ? "Processed" : status === "confirmed" ? "Confirmed" : "Pending panelist's confirmation"}
                                </span>
                              </div>
                              <div className="flex items-center gap-3">
                                <p className="text-base font-bold text-gray-900">₹{inv.total.toLocaleString("en-IN")}</p>
                                <button onClick={e => { e.stopPropagation(); downloadInvoicePdf(inv, interviewers.find(i => i.id === inv.interviewerId)); }}
                                  className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
                                  <Download className="w-3.5 h-3.5" /> Download PDF
                                </button>
                              </div>
                            </div>
                          </Card>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  )}

                  <Modal open={!!expandedInvoiceId} onClose={() => setExpandedInvoiceId(null)}
                    title={expandedInvoice
                      ? `${expandedInvoice.scope === "individual" ? `${expandedInvoice.interviewerName} — ` : ""}${formatDateOrdinal(expandedInvoice.periodStart)} – ${formatDateOrdinal(expandedInvoice.periodEnd)}`
                      : ""} wide>
                    {expandedInvoice && (
                      <div className="space-y-3">
                        {/* Same Download PDF action as each list row above —
                           repeated here too so it's reachable without closing
                           this modal first. */}
                        <div className="flex justify-end">
                          <button onClick={() => downloadInvoicePdf(expandedInvoice, expandedInvoiceBilledByRecord)}
                            className="flex items-center gap-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-full px-3 py-1.5 hover:bg-gray-50 transition-colors">
                            <Download className="w-3.5 h-3.5" /> Download PDF
                          </button>
                        </div>
                        <InvoiceBreakdown lineItems={expandedInvoice.lineItems} panelists={expandedInvoice.panelists} total={expandedInvoice.total} showPanelists={false}
                          invoice={expandedInvoice} billedByRecord={expandedInvoiceBilledByRecord} companyProfile={companyProfile} />
                        {/* A panelist's own individual invoice can only be
                           confirmed by that panelist themselves (see
                           MyInvoicesPage.jsx and firestore.rules' matching
                           update clause) — the vendor contact viewing it here
                           is read-only, same as admin-browsing is for a
                           vendor-scope invoice right below. */}
                        {!isAdminBrowsing && expandedInvoice.scope === "vendor" && (expandedInvoice.status || "pending_confirmation") === "pending_confirmation" && (
                          <div className="space-y-2.5 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                            <p className="text-xs text-amber-800">
                              I confirm the interview counts and payment amount above are accurate.
                            </p>
                            <SignatureUpload
                              value={invoiceSignatures[expandedInvoice.id] || null}
                              onChange={sig => setInvoiceSignatures(cur => sig
                                ? { ...cur, [expandedInvoice.id]: sig }
                                : (() => { const n = { ...cur }; delete n[expandedInvoice.id]; return n; })())}
                            />
                            <div className="flex justify-end">
                              <button onClick={() => handleConfirmInvoice(expandedInvoice)}
                                disabled={!invoiceSignatures[expandedInvoice.id]}
                                title={invoiceSignatures[expandedInvoice.id] ? "" : "Upload your signature first"}
                                className="flex-shrink-0 text-xs font-semibold text-white bg-brand-600 rounded-full px-4 py-1.5 hover:bg-brand-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                                Confirm &amp; Proceed
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </Modal>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
