import { useState, useEffect, useMemo } from "react";
import { Search } from "lucide-react";
import Pagination from "../../components/Pagination";
import DatePicker from "../../components/DatePicker";
import SkillsSelect from "../../components/SkillsSelect";
import { usePagination } from "../../hooks/usePagination";
import { useVendors } from "../../hooks/queries";
import { compareTimeLabels, addMinutesToTimeLabel, formatTimeLabel } from "../../utils/dates";
import { getBusyWindowsForInterviewers } from "../../api/firestore";
import { collapseSlotsByDuration } from "../../utils/slotAvailability";


function today() { return new Date().toISOString().slice(0, 10); }
function inDays(n) {
  const d = new Date(); d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

export default function SlotOverviewTab({ programs, templates, skills = [], activeInterviewers, ivrSlots, slotsLoading, fetchSlots, blockedDates = [] }) {
  const [selectedProgramId,  setSelectedProgramId]  = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [selectedSkillIds,   setSelectedSkillIds]   = useState([]);
  const [selectedVendorIds,  setSelectedVendorIds]  = useState([]);
  const [ivrSearch,          setIvrSearch]          = useState("");
  const [fromDate, setFromDate] = useState(today());
  const [toDate,   setToDate]   = useState(inDays(7));

  const { data: vendors = [] } = useVendors();
  const vendorOptions = useMemo(() => vendors.map(v => ({ id: v.id, name: v.name })), [vendors]);

  const programTemplates = selectedProgramId
    ? templates.filter(t => t.program === selectedProgramId)
    : templates;

  // Reset template when program changes and current template no longer fits
  useEffect(() => {
    if (selectedTemplateId && selectedProgramId) {
      const stillValid = templates.some(t => t.id === selectedTemplateId && t.program === selectedProgramId);
      if (!stillValid) setSelectedTemplateId("");
    }
  }, [selectedProgramId]); // eslint-disable-line

  const templateInterviewers = useMemo(() => {
    let base = selectedTemplateId
      ? activeInterviewers.filter(u => (u.templateIds || []).includes(selectedTemplateId))
      : selectedProgramId
        ? activeInterviewers.filter(u => (u.templateIds || []).some(tid => programTemplates.map(t => t.id).includes(tid)))
        : activeInterviewers;
    if (selectedSkillIds.length) {
      base = base.filter(u => selectedSkillIds.every(id => (u.skills || []).includes(id)));
    }
    if (selectedVendorIds.length) {
      base = base.filter(u => u.vendorId && selectedVendorIds.includes(u.vendorId));
    }
    if (ivrSearch.trim()) {
      const q = ivrSearch.trim().toLowerCase();
      base = base.filter(u => (u.displayName || "").toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q));
    }
    return base;
  }, [activeInterviewers, selectedTemplateId, selectedProgramId, programTemplates, selectedSkillIds, selectedVendorIds, ivrSearch]);

  const datesSelected = !!(fromDate && toDate);

  // The interviewers' REAL interviews (manually scheduled, a confirmed
  // nudge booking, import — any source) for the selected range, so a
  // manually-scheduled interview shows here as booked even when no
  // availability slot doc matches it at all — which is the common case.
  // Own effect (not the parent's always-on ivrSlots subscription) since
  // this only needs to run for whatever's actually in view here.
  const [busyWindowsByInterviewer, setBusyWindowsByInterviewer] = useState({});
  const interviewerIdsKey = templateInterviewers.map(u => u.id).sort().join(",");
  useEffect(() => {
    if (!datesSelected || !templateInterviewers.length) { setBusyWindowsByInterviewer({}); return; }
    let cancelled = false;
    getBusyWindowsForInterviewers(templateInterviewers.map(u => u.id), fromDate, toDate)
      .then(map => { if (!cancelled) setBusyWindowsByInterviewer(Object.fromEntries(map)); })
      .catch(() => { if (!cancelled) setBusyWindowsByInterviewer({}); });
    return () => { cancelled = true; };
  }, [interviewerIdsKey, fromDate, toDate, datesSelected]);

  // date → [{ ivrId, ivrName, slots[] }] — includes booked slots too (not
  // just free ones), so a filled slot stays visible instead of silently
  // disappearing once someone books it.
  const byDate = useMemo(() => {
    if (!datesSelected) return [];
    const map = {};
    for (const ivr of templateInterviewers) {
      const slots = (ivrSlots[ivr.id] || [])
        .filter(s => s.date >= fromDate && s.date <= toDate)
        .map(s => ({ ...s, interviewerId: ivr.id }));
      for (const slot of slots) {
        if (!map[slot.date]) map[slot.date] = {};
        if (!map[slot.date][ivr.id])
          map[slot.date][ivr.id] = { ivrId: ivr.id, ivrName: ivr.displayName || ivr.email, slots: [] };
        map[slot.date][ivr.id].slots.push(slot);
      }
    }
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, byIvr]) => ({
        date,
        entries: Object.values(byIvr).sort((a, b) => a.ivrName.localeCompare(b.ivrName)),
      }));
  }, [templateInterviewers, ivrSlots, fromDate, toDate]);

  // Raw slots are stored at whatever granularity an interviewer submitted
  // (often 30-minute increments), so counting them 1-for-1 overstates real
  // interview capacity — two 30-min slots back to back are only ONE bookable
  // 1-hour interview, not two. Collapsed here per (interviewer, date) by the
  // selected template's own duration (or 60 minutes when no template is
  // picked), the same logic InlineSlotPicker/SchedulePage already use to
  // decide which raw slots are valid interview start times.
  const effectiveDuration = templates.find(t => t.id === selectedTemplateId)?.durationMinutes || 60;
  const collapsedByDate = useMemo(() => byDate.map(({ date, entries }) => ({
    date,
    entries: entries.map(e => ({ ...e, slots: collapseSlotsByDuration(e.slots, effectiveDuration, busyWindowsByInterviewer) })),
  })), [byDate, effectiveDuration, busyWindowsByInterviewer]);

  const totalFreeSlots      = useMemo(() => collapsedByDate.reduce((a, d) => a + d.entries.reduce((b, e) => b + e.slots.filter(s => !s.isBooked).length, 0), 0), [collapsedByDate]);
  const totalBookedSlots    = useMemo(() => collapsedByDate.reduce((a, d) => a + d.entries.reduce((b, e) => b + e.slots.filter(s => s.isBooked).length, 0), 0), [collapsedByDate]);
  const interviewersWithSlots = useMemo(() => { const s = new Set(); collapsedByDate.forEach(d => d.entries.forEach(e => s.add(e.ivrId))); return s.size; }, [collapsedByDate]);

  const datePagination = usePagination(collapsedByDate);
  // Reset to page 1 when filters change
  useEffect(() => { datePagination.setPage(1); }, [selectedProgramId, selectedTemplateId, selectedSkillIds, selectedVendorIds, ivrSearch, fromDate, toDate]); // eslint-disable-line

  return (
    <div className="space-y-6">
      {/* Filters + summary — sticky, docked right below NudgePage's own
         sticky title+tabs header via --nudge-header-h (set there). */}
      <div className="sticky z-10 bg-white rounded-xl border border-gray-200 px-6 py-5"
        style={{ top: "var(--nudge-header-h, 3.5rem)" }}>
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest mb-4">Slot Overview</p>
        <div className="relative mb-4 max-w-sm">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input type="text" value={ivrSearch} onChange={e => setIvrSearch(e.target.value)}
            placeholder="Search interviewer by name or email…"
            className="w-full border border-gray-300 rounded-full pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Program</label>
            <select value={selectedProgramId} onChange={e => setSelectedProgramId(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500">
              <option value="">All Programs</option>
              {programs.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Template</label>
            <select value={selectedTemplateId} onChange={e => setSelectedTemplateId(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
              <option value="">All Templates</option>
              {programTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Skill</label>
            <SkillsSelect
              skills={skills}
              value={selectedSkillIds}
              onChange={setSelectedSkillIds}
              placeholder="All Skills"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">Vendor</label>
            <SkillsSelect
              skills={vendorOptions}
              value={selectedVendorIds}
              onChange={setSelectedVendorIds}
              placeholder="All Vendors"
              searchPlaceholder="Search vendors…"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">From</label>
            <DatePicker value={fromDate} onChange={e => setFromDate(e.target.value)} blockedDates={blockedDates}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 mb-1">To</label>
            <DatePicker value={toDate} min={fromDate} onChange={e => setToDate(e.target.value)} blockedDates={blockedDates}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
        </div>

        <div className={`flex flex-wrap items-center gap-8 mt-5 pt-4 border-t border-gray-100 ${!datesSelected ? "opacity-30 pointer-events-none select-none" : ""}`}>
          <div>
            <p className="text-[11px] text-gray-400 uppercase tracking-wide font-semibold">
              Free Slots <span className="normal-case font-normal text-gray-300">({effectiveDuration}-min)</span>
            </p>
            <p className="text-2xl font-bold text-gray-900 mt-0.5">{totalFreeSlots}</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400 uppercase tracking-wide font-semibold">Booked Slots</p>
            <p className="text-2xl font-bold text-gray-900 mt-0.5">{totalBookedSlots}</p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400 uppercase tracking-wide font-semibold">Interviewers with Slots</p>
            <p className="text-2xl font-bold text-gray-900 mt-0.5">
              {interviewersWithSlots}
              <span className="text-sm font-normal text-gray-400 ml-1">/ {templateInterviewers.length}</span>
            </p>
          </div>
          <div>
            <p className="text-[11px] text-gray-400 uppercase tracking-wide font-semibold">Dates with Availability</p>
            <p className="text-2xl font-bold text-gray-900 mt-0.5">{byDate.length}</p>
          </div>
          <button onClick={() => fetchSlots(activeInterviewers.map(u => u.id))} disabled={slotsLoading}
            className="ml-auto flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-gray-700 disabled:opacity-50 px-3 py-1.5 rounded-full border border-gray-200 bg-white transition-colors">
            <svg className={`w-3.5 h-3.5 ${slotsLoading ? "animate-spin" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            {slotsLoading ? "Loading…" : "Refresh Slots"}
          </button>
        </div>
      </div>

      {/* Slots by date */}
      {byDate.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 flex flex-col items-center justify-center py-16 gap-2">
          <svg className="w-8 h-8 text-gray-200" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
          {!datesSelected ? (
            <>
              <p className="text-sm text-gray-400">Select a date range to view available slots.</p>
            </>
          ) : ivrSearch.trim() && templateInterviewers.length === 0 ? (
            <>
              <p className="text-sm text-gray-400">No interviewer matches "{ivrSearch.trim()}".</p>
              <p className="text-xs text-gray-300">Check the spelling, or clear the search to see everyone.</p>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-400">No free slots in this range.</p>
              <p className="text-xs text-gray-300">Expand the date range or ask interviewers to add slots.</p>
            </>
          )}
        </div>
      ) : (
        <>
        <div className="space-y-3">
          {datePagination.paged.map(({ date, entries }) => {
            const freeOnDate   = entries.reduce((a, e) => a + e.slots.filter(s => !s.isBooked).length, 0);
            const bookedOnDate = entries.reduce((a, e) => a + e.slots.filter(s => s.isBooked).length, 0);
            const dateLabel = new Date(date + "T12:00:00").toLocaleDateString("en-GB", {
              weekday: "long", day: "numeric", month: "long", year: "numeric",
            });
            return (
              <div key={date} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                <div className="px-5 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between gap-2">
                  <p className="text-sm font-bold text-gray-800">{dateLabel}</p>
                  <div className="flex items-center gap-1.5">
                    {freeOnDate > 0 && (
                      <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                        {freeOnDate} free
                      </span>
                    )}
                    {bookedOnDate > 0 && (
                      <span className="text-xs font-semibold text-orange-700 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-full">
                        {bookedOnDate} booked
                      </span>
                    )}
                  </div>
                </div>
                <div className="divide-y divide-gray-50">
                  {entries.map(entry => (
                    <div key={entry.ivrId} className="px-5 py-3 flex items-center gap-4">
                      <p className="w-44 flex-shrink-0 text-sm font-semibold text-gray-800 truncate">{entry.ivrName}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {entry.slots
                          .slice().sort((a, b) => compareTimeLabels(a.time, b.time))
                          .map(s => (
                            <span key={s.id} title={s.isBooked ? "Booked — filled by an interview" : `Free — ${effectiveDuration}-minute slot`}
                              className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
                                s.isBooked
                                  ? "bg-orange-50 text-orange-700 border-orange-200"
                                  : "bg-emerald-50 text-emerald-700 border-emerald-200"
                              }`}>
                              {formatTimeLabel(s.time)} – {formatTimeLabel(addMinutesToTimeLabel(s.time, effectiveDuration))}{s.isBooked ? " · Booked" : ""}
                            </span>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <Pagination
          page={datePagination.page}
          totalPages={datePagination.totalPages}
          total={datePagination.total}
          pageSize={datePagination.pageSize}
          onPageChange={datePagination.setPage}
        />
        </>
      )}
    </div>
  );
}
