import { useState, useEffect, useRef, useCallback } from "react";
import * as XLSX from "xlsx";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Search, Download, ChevronDown, FileSpreadsheet, FileText,
  RotateCcw, Users, AlertTriangle, ExternalLink, Upload,
} from "lucide-react";
import { getInterviewerAvailability, updateUser, getInterviewersPage, getAllUsers, getSkills, createSkill, bulkUpdateUserSkills } from "../../api/firestore";
import { compareTimeLabels, formatTimeLabel } from "../../utils/dates";
import { useSkills, useUsers, useInterviewerCounts, useVendors, QK } from "../../hooks/queries";
import { useAuth } from "../../AuthContext";
import { BOOTSTRAP_EMAIL } from "../../constants/roles";
import Modal from "../../components/Modal";
import Toast from "../../components/Toast";
import Button from "../../components/Button";
import SkillsSelect from "../../components/SkillsSelect";
import KebabMenu from "../../components/KebabMenu";
import Pagination from "../../components/Pagination";
import CursorPagination from "../../components/CursorPagination";
import { useCursorPagination } from "../../hooks/useCursorPagination";
import { SkeletonRows } from "../../components/Skeleton";
import { usePagination } from "../../hooks/usePagination";
import ImportSkillsModal from "../../features/interviewers/ImportSkillsModal";
import { parseSkillsImportCSV } from "../../utils/skillsImportCSV";
import { isProfileFormComplete } from "../../utils/profileForm";

const SEL = "border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 bg-white";

function initials(name, email) {
  return (name || email || "?").split(" ").map(w => w[0]).join("").toUpperCase().slice(0, 2);
}

const AVATAR_COLORS = [
  "bg-brand-100 text-brand-700",
  "bg-emerald-100 text-emerald-700",
  "bg-violet-100 text-violet-700",
  "bg-amber-100 text-amber-700",
  "bg-rose-100 text-rose-700",
  "bg-cyan-100 text-cyan-700",
];

function avatarColor(id) {
  let n = 0;
  for (const ch of (id || "")) n += ch.charCodeAt(0);
  return AVATAR_COLORS[n % AVATAR_COLORS.length];
}

export default function InterviewersPage() {
  const queryClient = useQueryClient();
  const { currentUser } = useAuth();
  const canDelete = currentUser?.email?.toLowerCase() === BOOTSTRAP_EMAIL.toLowerCase();
  const [showArchived, setShowArchived] = useState(false);
  const [search,         setSearch]         = useState("");
  const [filterSkill,    setFilterSkill]    = useState("");
  const [filterVendor,   setFilterVendor]   = useState("");
  const [filterProfileForm, setFilterProfileForm] = useState("");
  const [showExport,     setShowExport]     = useState(false);

  // The default view only ever reads the 10 most recent interviewers for
  // the active/archived tab instead of the whole users collection. Search,
  // any of the filter dropdowns, and opening the Export menu (which needs
  // the complete active roster) all genuinely need the full list — see
  // getInterviewersPage / the pageItems state below.
  const needsFullList = search.trim() !== "" || !!filterSkill || !!filterVendor || !!filterProfileForm || showExport;
  const { data: usersAll = [], isLoading } = useUsers(needsFullList);
  const { data: counts } = useInterviewerCounts();
  const interviewers = usersAll.filter(u =>
    u.role === "interviewer" && u.status === "active"
  );
  const archivedInterviewers = usersAll.filter(u =>
    u.role === "interviewer" && u.status === "archived"
  );

  // Server-scoped "fresh 10" page, with real page-number navigation (see
  // useCursorPagination) instead of an ever-growing "Load more" list —
  // honors the same index-building fallback the old effect did (full
  // fetch, filtered client-side, page 1 only) when the (role + status +
  // createdAt) composite index isn't ready yet.
  const fetchInterviewersPage = useCallback(async (cursor) => {
    if (needsFullList) return { items: [], cursor: null, done: true };
    const status = showArchived ? "archived" : "active";
    try {
      return await getInterviewersPage(status, cursor, 10);
    } catch (err) {
      const isIndexError = /index/i.test(err?.message || "");
      if (isIndexError && !cursor) {
        const all = await getAllUsers();
        const scoped = all.filter(u => u.role === "interviewer" && u.status === status);
        return { items: scoped.slice(0, 10), cursor: null, done: true };
      }
      throw err;
    }
  }, [needsFullList, showArchived]);
  const interviewersPager = useCursorPagination(fetchInterviewersPage, `${needsFullList}|${showArchived}`, 10);
  const pageItems   = interviewersPager.items;
  const pageLoading = interviewersPager.loading;
  const pageError   = interviewersPager.error;

  // Any archive/restore/edit needs to refresh whichever data is actually
  // driving the current view, plus the (cheap, aggregation-based) tab counts.
  const refreshAfterMutation = () => {
    queryClient.invalidateQueries({ queryKey: QK.users });
    queryClient.invalidateQueries({ queryKey: QK.interviewerCounts });
    if (!needsFullList) interviewersPager.reload();
  };

  // Currently-visible tab's interviewer objects — the full-fetched+filtered
  // list once search/filters/Export pulled everything in, the scoped page
  // otherwise. Used for resolving
  // which full objects correspond to selected row ids.
  const currentTabPool = needsFullList ? (showArchived ? archivedInterviewers : interviewers) : pageItems;

  const { data: skills    = [] } = useSkills();
  const { data: vendors   = [] } = useVendors();
  const vendorNameById = new Map(vendors.map(v => [v.id, v.name]));
  const [viewAvail,    setViewAvail]    = useState(null);
  const [editModal,    setEditModal]    = useState(null); // { user, draftSkills }
  const [saving,       setSaving]       = useState(false);
  const [toast,          setToast]          = useState(null);
  const exportRef = useRef(null);
  const [selectedIds,         setSelectedIds]         = useState(new Set());

  // Bulk "Import Skills" — parses independently of the page's own scoped/
  // filtered interviewer list, since matching needs the full active roster
  // regardless of whatever's currently loaded for the table.
  const [showImportSkills, setShowImportSkills] = useState(false);
  const [skillsCsvText,    setSkillsCsvText]    = useState("");
  const [skillsParseResult, setSkillsParseResult] = useState(null);
  const [skillsImporting,  setSkillsImporting]  = useState(false);

  useEffect(() => {
    const close = (e) => { if (exportRef.current && !exportRef.current.contains(e.target)) setShowExport(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);


  const openEdit = (u) => setEditModal({
    user: u,
    draftSkills: u.skills || [],
  });

  const handleSave = async () => {
    if (!editModal) return;
    setSaving(true);
    try {
      await updateUser(editModal.user.id, {
        skills: editModal.draftSkills,
      });
      refreshAfterMutation();
      setToast({ message: "Interviewer updated." });
      setEditModal(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setSaving(false);
  };

  // Own one-off full fetch of active interviewers — matching needs the
  // complete roster regardless of the page's own scoped/filtered view.
  const handleParseSkillsCSV = async () => {
    const all = await getAllUsers().catch(err => {
      setToast({ message: "Couldn't load interviewers: " + err.message, type: "error" });
      return null;
    });
    if (!all) return;
    const pool = all.filter(u => u.role === "interviewer" && u.status === "active");
    const result = parseSkillsImportCSV(skillsCsvText, pool, skills);
    setSkillsParseResult(result);
  };

  const handleImportSkills = async () => {
    if (!skillsParseResult || skillsParseResult.globalError) return;
    const { rows, skillCols } = skillsParseResult;
    const validRows = rows.filter(r => !r.error && r.interviewer);
    if (!validRows.length) return;
    setSkillsImporting(true);
    try {
      // Re-read Settings → Skills from the server instead of trusting the
      // cached list, so a skill another admin just added (or an earlier import
      // created) is matched rather than duplicated.
      const liveSkills = await getSkills();
      const nameToId = new Map(liveSkills.map(s => [s.name.trim().toLowerCase(), s.id]));
      // Auto-create any skill column names not yet in Settings → Skills.
      for (const name of skillCols) {
        const key = name.trim().toLowerCase();
        if (!nameToId.has(key)) nameToId.set(key, await createSkill(name));
      }
      const skillColIdsSet = new Set(skillCols.map(name => nameToId.get(name.trim().toLowerCase())));
      const updates = validRows.map(row => {
        // Preserve any skill the interviewer already has that isn't one of
        // this sheet's columns — only the columns actually present get synced.
        const retained = (row.interviewer.skills || []).filter(id => !skillColIdsSet.has(id));
        const added = row.checkedSkillNames.map(name => nameToId.get(name.trim().toLowerCase())).filter(Boolean);
        return { id: row.interviewer.id, skills: [...new Set([...retained, ...added])] };
      });
      await bulkUpdateUserSkills(updates);
      queryClient.invalidateQueries({ queryKey: QK.skills });
      refreshAfterMutation();
      setToast({ message: `Updated skills for ${updates.length} interviewer${updates.length !== 1 ? "s" : ""}.` });
      setShowImportSkills(false); setSkillsCsvText(""); setSkillsParseResult(null);
    } catch (e) {
      setToast({ message: "Import failed: " + e.message, type: "error" });
    }
    setSkillsImporting(false);
  };

  const viewAvailability = async (u) => {
    const slots = await getInterviewerAvailability(u.id);
    setViewAvail({ user: u, slots });
  };

  const handleDelete = async (u) => {
    const name = u.displayName || u.email;
    if (!confirm(`Archive interviewer "${name}"?\n\nThey will be hidden from the platform and lose access. All their data (past interviews, availability, profile) is preserved and can be restored anytime.`)) return;
    try {
      await updateUser(u.id, { status: "archived", archivedAt: new Date().toISOString() });
      refreshAfterMutation();
      setToast({ message: `${name} archived.` });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleRestore = async (u) => {
    const name = u.displayName || u.email;
    try {
      await updateUser(u.id, { status: "active", archivedAt: null });
      refreshAfterMutation();
      setToast({ message: `${name} restored.` });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleBulkRestore = async () => {
    try {
      await Promise.all([...selectedIds].map(id => updateUser(id, { status: "active", archivedAt: null })));
      refreshAfterMutation();
      setToast({ message: `${selectedIds.size} interviewer${selectedIds.size !== 1 ? "s" : ""} restored.` });
      setSelectedIds(new Set());
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleToggleProfileFormRequired = async (u) => {
    const next = !u.profileFormRequired;
    try {
      await updateUser(u.id, { profileFormRequired: next });
      refreshAfterMutation();
      setToast({ message: next ? `Mandatory profile form required for ${u.displayName || u.email}.` : `Mandatory profile form no longer required for ${u.displayName || u.email}.` });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleBulkRequireProfileForm = async () => {
    try {
      // Anyone with profileFormRequired already true gets skipped — whether
      // their form is Complete (setting the flag again is a pure no-op,
      // see InterviewerLayout.jsx's needsProfileForm) or still Pending
      // (they're already going to be forced to fill it in next time they
      // open the app; re-setting the same flag changes nothing for them
      // either). Only people who weren't required before actually need
      // this write.
      const selected = [...selectedIds].map(id => filtered.find(u => u.id === id)).filter(Boolean);
      const toRequire = selected.filter(u => !u.profileFormRequired);
      const alreadyRequired = selected.length - toRequire.length;
      if (toRequire.length > 0) {
        await Promise.all(toRequire.map(u => updateUser(u.id, { profileFormRequired: true })));
        refreshAfterMutation();
      }
      const base = toRequire.length > 0
        ? `Mandatory profile form required for ${toRequire.length} interviewer${toRequire.length !== 1 ? "s" : ""}.`
        : "Everyone selected already has the form required.";
      setToast({ message: alreadyRequired > 0 ? `${base} ${alreadyRequired} already required, skipped.` : base });
      setSelectedIds(new Set());
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const allPageSelected = paged => paged.length > 0 && paged.every(u => selectedIds.has(u.id));
  const somePageSelected = paged => paged.some(u => selectedIds.has(u.id));

  const toggleSelectAll = (paged) => {
    if (allPageSelected(paged)) {
      setSelectedIds(prev => { const next = new Set(prev); paged.forEach(u => next.delete(u.id)); return next; });
    } else {
      setSelectedIds(prev => { const next = new Set(prev); paged.forEach(u => next.add(u.id)); return next; });
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });
  };

  const buildExportRows = () =>
    interviewers.map(u => ({
      name:        u.displayName || "",
      email:       u.email || "",
      phone:       u.phone || "",
      role:        u.role || "",
      company:     u.company || "",
      title:       u.companyRole || "",
      experience:  u.experience != null ? u.experience : "",
      linkedin:    u.linkedin || "",
      skills:      (u.skills || []).map(sid => skills.find(s => s.id === sid)?.name || sid).join(" | "),
    }));

  const downloadCSV = () => {
    const cols = ["name", "email", "phone", "role", "company", "title", "experience", "linkedin", "skills"];
    const header = cols.join(",");
    const rows = buildExportRows().map(r =>
      cols.map(c => {
        const v = String(r[c] ?? "");
        return v.includes(",") || v.includes('"') || v.includes("\n") ? `"${v.replace(/"/g, '""')}"` : v;
      }).join(",")
    );
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "interviewers.csv" });
    a.click();
    setShowExport(false);
  };

  const downloadExcel = () => {
    const cols = ["name", "email", "phone", "role", "company", "title", "experience", "linkedin", "skills"];
    const ws = XLSX.utils.json_to_sheet(buildExportRows(), { header: cols });
    ws["!cols"] = [{ wch: 22 }, { wch: 28 }, { wch: 16 }, { wch: 20 }, { wch: 20 }, { wch: 22 }, { wch: 10 }, { wch: 30 }, { wch: 30 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Interviewers");
    XLSX.writeFile(wb, "interviewers.xlsx");
    setShowExport(false);
  };

  const today = new Date().toISOString().slice(0, 10);

  // Companies filter dropdown is populated from whatever's currently
  // loaded — best-effort in the default scoped view (fills in fully once
  // search/a filter/Export has triggered a full fetch this session).

  const filtered = currentTabPool.filter(u => {
    if (filterSkill    && !(u.skills      || []).includes(filterSkill))    return false;
    if (filterVendor === "__none__" && u.vendorId) return false;
    if (filterVendor && filterVendor !== "__none__" && u.vendorId !== filterVendor) return false;
    if (filterProfileForm === "pending"      && !(u.profileFormRequired && !isProfileFormComplete(u))) return false;
    if (filterProfileForm === "complete"     && !(u.profileFormRequired && isProfileFormComplete(u)))  return false;
    if (filterProfileForm === "not_required" && u.profileFormRequired) return false;
    const q = search.toLowerCase();
    return !q ||
      u.displayName?.toLowerCase().includes(q) ||
      u.email?.toLowerCase().includes(q) ||
      u.company?.toLowerCase().includes(q) ||
      u.companyRole?.toLowerCase().includes(q);
  });

  const hasFilters = search || filterSkill || filterVendor || filterProfileForm;
  const clearFilters = () => { setSearch(""); setFilterSkill(""); setFilterVendor(""); setFilterProfileForm(""); };

  const { paged, page, setPage, totalPages, total, pageSize } = usePagination(filtered);

  // Which list actually drives the table: the fully-loaded+filtered list
  // once search/a filter/Export pulled everything in, or the scoped
  // "fresh 10" page otherwise.
  const rows = needsFullList ? paged : pageItems;

  return (
    <div className="p-4 sm:p-6 md:p-8">
      {/* Sticky header: title/actions + Active/Archived toggle + the
         filter row stay reachable while scrolling a long roster. top-14
         clears AdminLayout's fixed mobile top bar, md:top-0 on desktop. */}
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="flex items-center justify-between mb-6 flex-wrap gap-4"
      >
        <div>
          <h1 className="text-2xl font-bold text-gray-900 tracking-tight">Interviewers</h1>
          <p className="text-sm text-gray-500 mt-1">Manage interviewer profiles and skills</p>
          <div className="flex items-center gap-1 mt-3 bg-gray-100 rounded-lg p-0.5 w-fit">
            <button
              onClick={() => { setShowArchived(false); setSelectedIds(new Set()); }}
              className={`text-xs font-semibold px-3 py-1 rounded-md transition-colors ${
                !showArchived ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
              }`}>
              Active{counts ? ` · ${counts.active}` : ""}
            </button>
            <button
              onClick={() => { setShowArchived(true); setSelectedIds(new Set()); }}
              className={`text-xs font-semibold px-3 py-1 rounded-md transition-colors ${
                showArchived ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
              }`}>
              Archived{counts && counts.archived > 0 ? ` · ${counts.archived}` : ""}
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" icon={Upload} onClick={() => setShowImportSkills(true)}>
            Import Skills
          </Button>
          {/* Export dropdown */}
          <div className="relative" ref={exportRef}>
            <Button
              variant="secondary"
              icon={Download}
              onClick={() => setShowExport(v => !v)}
              disabled={counts?.active === 0}
            >
              Export
              <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
            </Button>
            {showExport && (
              <div className="absolute right-0 mt-1 w-52 bg-white border border-gray-100 rounded-xl shadow-popover z-20 overflow-hidden animate-scale-in origin-top-right">
                {isLoading && (
                  <p className="px-4 py-2.5 text-xs text-gray-400">Loading full roster…</p>
                )}
                <button onClick={downloadExcel} disabled={isLoading}
                  className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  Download Excel (.xlsx)
                </button>
                <button onClick={downloadCSV} disabled={isLoading}
                  className="flex items-center gap-2.5 w-full px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 border-t border-gray-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
                  <FileText className="w-4 h-4 text-brand-500" />
                  Download CSV
                </button>
              </div>
            )}
          </div>

        </div>
      </motion.div>

      {/* Bulk action bar */}
      {selectedIds.size > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}
          className="flex items-center gap-3 mb-4 px-4 py-2.5 bg-brand-50 border border-brand-200 rounded-xl"
        >
          <span className="text-sm font-semibold text-brand-700">
            {selectedIds.size} interviewer{selectedIds.size !== 1 ? "s" : ""} selected
          </span>
          {showArchived && (
            <Button variant="primary" size="sm" icon={RotateCcw} onClick={handleBulkRestore}
              className="!bg-emerald-600 hover:!bg-emerald-700">
              Restore Selected
            </Button>
          )}
          {!showArchived && (
            <Button variant="primary" size="sm" onClick={handleBulkRequireProfileForm}>
              Require Profile Form
            </Button>
          )}
          <button onClick={() => setSelectedIds(new Set())}
            className="text-sm text-brand-500 hover:text-brand-700 transition-colors">
            Clear selection
          </button>
        </motion.div>
      )}

      {/* Filters */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}
        className="flex flex-wrap gap-3 mb-5"
      >
        <div className="relative">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="text" placeholder="Search by name, email, company…" value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-56 border border-gray-200 rounded-full pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
        </div>
        <select value={filterSkill} onChange={e => setFilterSkill(e.target.value)} className={SEL}>
          <option value="">All Skills</option>
          {skills.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <select value={filterVendor} onChange={e => setFilterVendor(e.target.value)} className={SEL}>
          <option value="">All Vendors</option>
          <option value="__none__">No Vendor</option>
          {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <select value={filterProfileForm} onChange={e => setFilterProfileForm(e.target.value)} className={SEL}>
          <option value="">All Form Status</option>
          <option value="pending">Form Pending</option>
          <option value="complete">Form Complete</option>
          <option value="not_required">Not Required</option>
        </select>
        {hasFilters && (
          <button onClick={clearFilters} className="text-sm text-gray-500 hover:text-gray-800 px-2 transition-colors">
            Clear
          </button>
        )}
      </motion.div>
      </div>
      {/* ── end sticky header ── */}

      {!needsFullList && (
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-xs text-gray-400 mb-2">
          Page {interviewersPager.page} of {showArchived ? "archived" : "active"} interviewers — search or use a filter to find anyone else.
        </motion.p>
      )}

      {!needsFullList && pageError && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mb-4 px-4 py-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          <p className="font-semibold">Couldn't load interviewers for this tab.</p>
          <p className="text-xs text-red-600 mt-1 break-all">{pageError}</p>
        </motion.div>
      )}

      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.1 }}
        className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden"
      >
        {(needsFullList ? isLoading : pageLoading) ? (
          <div className="p-4"><SkeletonRows count={6} /></div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 gap-2">
            <Users className="w-10 h-10 text-gray-200" strokeWidth={1.5} />
            <p className="text-sm text-gray-400">{needsFullList && currentTabPool.length > 0 ? "No results match your search." : showArchived ? "No archived interviewers." : "No interviewers yet."}</p>
          </div>
        ) : (
          <>
          {/* Mobile: one card per interviewer instead of a table clipped to
             just the Interviewer/Company columns on a phone screen. */}
          <div className="md:hidden divide-y divide-gray-50">
            {rows.map((u, idx) => (
              <div key={u.id} className={`p-4 ${selectedIds.has(u.id) ? "bg-brand-50/40" : idx % 2 === 1 ? "bg-gray-50/40" : ""}`}>
                <div className="flex items-start gap-3">
                  <input type="checkbox" checked={selectedIds.has(u.id)} onChange={() => toggleSelect(u.id)}
                    className="w-4 h-4 accent-brand-600 cursor-pointer mt-1 flex-shrink-0" />
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs flex-shrink-0 ${avatarColor(u.id)}`}>
                    {initials(u.displayName, u.email)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-gray-900 leading-tight truncate">{u.displayName || "—"}</p>
                      <KebabMenu actions={[
                        ...(!showArchived ? [
                          { label: "View Availability", onClick: () => viewAvailability(u) },
                          { label: "Edit",              onClick: () => openEdit(u) },
                          { label: u.profileFormRequired ? "Don't Require Profile Form" : "Require Profile Form", onClick: () => handleToggleProfileFormRequired(u) },
                          ...(canDelete ? [{ label: "Archive", onClick: () => handleDelete(u), danger: true }] : []),
                        ] : [
                          ...(canDelete ? [{ label: "Restore", onClick: () => handleRestore(u) }] : []),
                        ]),
                      ]} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-1">
                      <span className="inline-flex items-center text-[10px] font-semibold text-teal-700 bg-teal-50 ring-1 ring-inset ring-teal-200 px-1.5 py-0.5 rounded-full">
                        Interviewer
                      </span>
                      {u.profileFormRequired && (
                        <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ${
                          isProfileFormComplete(u) ? "text-emerald-700 bg-emerald-50 ring-emerald-200" : "text-amber-700 bg-amber-50 ring-amber-200"
                        }`}>
                          {isProfileFormComplete(u) ? "Form Complete" : "Form Pending"}
                        </span>
                      )}
                    </div>
                    {showArchived && u.archivedAt && (
                      <p className="text-[10px] text-amber-600 mt-1">
                        Archived {new Date(u.archivedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                      </p>
                    )}
                    <p className="text-xs text-gray-600 font-mono mt-1.5 truncate">{u.email}</p>
                    {u.phone && <p className="text-xs text-gray-400 mt-0.5">{u.phone}</p>}
                    {(u.company || u.companyRole) && (
                      <p className="text-xs text-gray-500 mt-0.5">{u.companyRole}{u.companyRole && u.company ? " at " : ""}{u.company}</p>
                    )}
                    {(u.skills || []).length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {(u.skills || []).map(sid => {
                          const sk = skills.find(s => s.id === sid);
                          return sk ? (
                            <span key={sid} className="text-[10px] font-semibold bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200 px-1.5 py-0.5 rounded-full">
                              {sk.name}
                            </span>
                          ) : null;
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop: unchanged table. */}
          <table className="hidden md:table w-full text-sm">
            <thead>
              <tr className="border-b border-gray-100">
                <th className="px-4 py-3 w-10">
                  <input
                    type="checkbox"
                    ref={el => { if (el) el.indeterminate = somePageSelected(rows) && !allPageSelected(rows); }}
                    checked={allPageSelected(rows)}
                    onChange={() => toggleSelectAll(rows)}
                    className="w-4 h-4 accent-brand-600 cursor-pointer"
                  />
                </th>
                {["Interviewer", "Company", "Contact", "Skills", ""].map((h, i) => (
                  <th key={i} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {rows.map((u, idx) => (
                <motion.tr
                  key={u.id}
                  initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: idx * 0.02, duration: 0.2 }}
                  className={`transition-colors ${selectedIds.has(u.id) ? "bg-brand-50/40" : idx % 2 === 1 ? "bg-gray-50/40 hover:bg-gray-50/70" : "bg-white hover:bg-gray-50/70"}`}
                >

                  {/* Checkbox */}
                  <td className="px-4 py-3 w-10">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(u.id)}
                      onChange={() => toggleSelect(u.id)}
                      className="w-4 h-4 accent-brand-600 cursor-pointer"
                    />
                  </td>

                  {/* Name + role */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs flex-shrink-0 ${avatarColor(u.id)}`}>
                        {initials(u.displayName, u.email)}
                      </div>
                      <div>
                        <p className="font-semibold text-gray-900 leading-tight">{u.displayName || "—"}</p>
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="inline-flex items-center text-[10px] font-semibold text-teal-700 bg-teal-50 ring-1 ring-inset ring-teal-200 px-1.5 py-0.5 rounded-full">
                            Interviewer
                          </span>
                          {u.profileFormRequired && (
                            <span className={`inline-flex items-center text-[10px] font-semibold px-1.5 py-0.5 rounded-full ring-1 ring-inset ${
                              isProfileFormComplete(u) ? "text-emerald-700 bg-emerald-50 ring-emerald-200" : "text-amber-700 bg-amber-50 ring-amber-200"
                            }`}>
                              {isProfileFormComplete(u) ? "Form Complete" : "Form Pending"}
                            </span>
                          )}
                        </div>
                        {showArchived && u.archivedAt && (
                          <p className="text-[10px] text-amber-600 mt-0.5">
                            Archived {new Date(u.archivedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
                          </p>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* Company */}
                  <td className="px-4 py-3">
                    {u.company || u.companyRole ? (
                      <>
                        <p className="text-gray-800 text-xs font-medium">{u.companyRole || "—"}</p>
                        <p className="text-gray-400 text-xs">{u.company}</p>
                      </>
                    ) : (
                      <span className="text-gray-300 text-xs">—</span>
                    )}
                    {u.experience && (
                      <p className="text-gray-400 text-xs mt-0.5">{u.experience} yr{u.experience != 1 ? "s" : ""} exp</p>
                    )}
                  </td>

                  {/* Contact */}
                  <td className="px-4 py-3">
                    <p className="text-xs text-gray-600 font-mono">{u.email}</p>
                    {u.phone && <p className="text-xs text-gray-400 mt-0.5">{u.phone}</p>}
                    {u.linkedin && (
                      <a href={u.linkedin.startsWith("http") ? u.linkedin : `https://${u.linkedin}`}
                        target="_blank" rel="noreferrer"
                        className="text-xs text-brand-600 hover:underline mt-0.5 inline-flex items-center gap-1">
                        LinkedIn <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </td>

                  {/* Skills */}
                  <td className="px-4 py-3">
                    {(u.skills || []).length === 0 ? (
                      <span className="text-xs text-gray-300">Not set</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {(u.skills || []).map(sid => {
                          const sk = skills.find(s => s.id === sid);
                          return sk ? (
                            <span key={sid} className="text-[10px] font-semibold bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-200 px-1.5 py-0.5 rounded-full">
                              {sk.name}
                            </span>
                          ) : null;
                        })}
                      </div>
                    )}
                  </td>

                  {/* Actions */}
                  <td className="px-4 py-3 w-12">
                    <KebabMenu actions={[
                      ...(!showArchived ? [
                        { label: "View Availability", onClick: () => viewAvailability(u) },
                        { label: "Edit",              onClick: () => openEdit(u) },
                        { label: u.profileFormRequired ? "Don't Require Profile Form" : "Require Profile Form", onClick: () => handleToggleProfileFormRequired(u) },
                        ...(canDelete ? [{ label: "Archive", onClick: () => handleDelete(u), danger: true }] : []),
                      ] : [
                        ...(canDelete ? [{ label: "Restore", onClick: () => handleRestore(u) }] : []),
                      ]),
                    ]} />
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
          {needsFullList ? (
            <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={setPage} />
          ) : (
            <CursorPagination
              page={interviewersPager.page}
              maxReachedPage={interviewersPager.maxReachedPage}
              done={interviewersPager.done}
              total={counts ? (showArchived ? counts.archived : counts.active) : null}
              pageSize={10}
              loading={interviewersPager.loading}
              onPageChange={interviewersPager.goToPage}
            />
          )}
          </>
        )}
      </motion.div>

      {/* Edit modal — Skills */}
      <Modal open={!!editModal} onClose={() => setEditModal(null)}
        title={`Edit — ${editModal?.user?.displayName || editModal?.user?.email || ""}`} wide>
        {editModal && (
          <div className="space-y-6">

            {/* Skills section */}
            <div>
              <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-2">Skills</p>
              <SkillsSelect
                skills={skills}
                value={editModal.draftSkills}
                onChange={v => setEditModal(m => ({ ...m, draftSkills: v }))}
                placeholder="Select skills…"
              />
            </div>

            <div className="flex gap-3 pt-1">
              <Button variant="primary" size="lg" onClick={handleSave} disabled={saving} className="flex-1">
                {saving ? "Saving…" : "Save Changes"}
              </Button>
              <Button variant="secondary" size="lg" onClick={() => setEditModal(null)} className="px-5">
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Availability modal */}
      <Modal open={!!viewAvail} onClose={() => setViewAvail(null)}
        title={viewAvail ? `${viewAvail.user.displayName || viewAvail.user.email} — Availability` : ""} wide>
        {viewAvail && (() => {
          const upcoming = viewAvail.slots
            .filter(s => s.date >= today)
            .sort((a, b) => a.date.localeCompare(b.date) || compareTimeLabels(a.time, b.time));
          const flaggedSlots = upcoming.filter(s => s.flagged);
          const byDate = {};
          upcoming.forEach(s => { if (!byDate[s.date]) byDate[s.date] = []; byDate[s.date].push(s); });
          return (
            <div className="space-y-4">
              {/* Flagged conflict banner */}
              {flaggedSlots.length > 0 && (
                <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-3">
                  <AlertTriangle className="w-4 h-4 text-red-500 mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-red-700">
                      {flaggedSlots.length} conflict{flaggedSlots.length !== 1 ? "s" : ""} flagged by interviewer
                    </p>
                    <p className="text-xs text-red-500 mt-0.5">
                      {flaggedSlots.map(s => `${s.date} at ${formatTimeLabel(s.time)}`).join(" · ")}
                    </p>
                    <p className="text-xs text-red-400 mt-1">Please reassign or cancel the affected interview(s).</p>
                  </div>
                </div>
              )}

              {Object.keys(byDate).length === 0 ? (
                <p className="text-sm text-gray-400 text-center py-8">No upcoming availability set.</p>
              ) : (
                Object.entries(byDate).map(([date, daySlots]) => {
                  const [y, m, d] = date.split("-");
                  return (
                    <div key={date}>
                      <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">{`${d}/${m}/${y}`}</p>
                      <div className="flex flex-wrap gap-2">
                        {daySlots.map(s => (
                          <span key={s.id}
                            className={`px-3 py-1 rounded-full text-xs font-medium border ${
                              s.flagged
                                ? "bg-red-100 text-red-700 border-red-300"
                                : s.isBooked
                                  ? "bg-orange-100 text-orange-700 border-orange-200"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200"
                            }`}>
                            {s.flagged && "⚑ "}{formatTimeLabel(s.time)} · {s.flagged ? "Conflict" : s.isBooked ? "Booked" : "Free"}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          );
        })()}
      </Modal>

      <ImportSkillsModal
        open={showImportSkills} onClose={() => setShowImportSkills(false)}
        csvText={skillsCsvText} setCsvText={setSkillsCsvText}
        parseResult={skillsParseResult} setParseResult={setSkillsParseResult}
        handleParseCSV={handleParseSkillsCSV} handleImport={handleImportSkills} importing={skillsImporting}
        skills={skills}
      />

      {toast && <Toast message={toast.message} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  );
}
