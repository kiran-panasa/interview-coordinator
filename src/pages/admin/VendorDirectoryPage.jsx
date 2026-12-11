import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Building2, Search, ExternalLink, Users, UserX } from "lucide-react";
import { useVendors, useUsers } from "../../hooks/queries";
import { Skeleton } from "../../components/Skeleton";

// Reserved pseudo-vendor-id for "every active interviewer with no vendor
// set at all" — see the matching constant in VendorDashboardPage.jsx.
const NO_VENDOR_ID = "__none__";

// A colored initial avatar per vendor — same deterministic hash-based
// pattern used for vendor/panelist rows on the Analytics page, so a
// vendor's card color stays consistent everywhere it shows up.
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

const fadeUp = {
  hidden:  { opacity: 0, y: 10 },
  visible: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: i * 0.03, duration: 0.25, ease: "easeOut" } }),
};

// A quick way to open any vendor's own dashboard on demand — previously
// the only path was Settings -> User Management -> set THIS admin's own
// "Vendor Dashboard Access" to that vendor, which only ever showed one
// vendor's dashboard at a time (whichever one that admin account happened
// to be pointed at) and required changing it every time to look at a
// different vendor. Each card here opens straight to that vendor's
// dashboard in a new tab via /admin/vendor-view/:vendorId (see
// VendorDashboardPage.jsx's isAdminBrowsing) — read-only, never touches
// this admin's own vendorContactFor setting at all.
export default function VendorDirectoryPage() {
  const { data: vendors = [], isLoading } = useVendors();
  const { data: usersAll = [] } = useUsers();
  const [search, setSearch] = useState("");

  const interviewerCountByVendor = useMemo(() => {
    const m = new Map();
    usersAll.forEach(u => {
      if (!u.vendorId) return;
      if (u.role !== "interviewer" || u.status !== "active") return;
      m.set(u.vendorId, (m.get(u.vendorId) || 0) + 1);
    });
    return m;
  }, [usersAll]);
  // Same role/status check as above, inverted on vendorId — active
  // interviewers not grouped under any vendor at all, same set the
  // Interviewers page's own "No Vendor" filter surfaces.
  const noVendorCount = useMemo(() => usersAll.filter(u =>
    u.role === "interviewer" && u.status === "active" && !u.vendorId
  ).length, [usersAll]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter(v => v.name?.toLowerCase().includes(q));
  }, [vendors, search]);

  const openVendor = (vendorId) => {
    window.open(`/admin/vendor-view/${vendorId}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="p-4 sm:p-6 md:p-8">
      <div className="sticky top-14 md:top-0 z-20 bg-gray-50 pb-1">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="mb-6">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight flex items-center gap-2">
          <Building2 className="w-5 h-5 text-brand-500" /> Vendor Dashboards
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          Open any vendor's own dashboard — click a card to view it in a new tab.
        </p>
      </motion.div>

      <div className="relative mb-5 w-full sm:w-72">
        <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder="Search vendors…"
          className="text-sm border border-gray-200 rounded-full pl-9 pr-3.5 py-2.5 focus:outline-none focus:ring-2 focus:ring-brand-500 bg-white text-gray-700 w-full"
        />
      </div>
      </div>
      {/* ── end sticky header ── */}

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28 w-full rounded-[1.75rem]" />)}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Not a real vendor — always shown first, unaffected by the
             search box above, so there's always a way to see the
             interviewers nobody's grouped under a vendor yet (same set the
             Interviewers page's own "No Vendor" filter surfaces). */}
          <motion.button
            custom={0} initial="hidden" animate="visible" variants={fadeUp}
            onClick={() => openVendor(NO_VENDOR_ID)}
            className="text-left bg-white rounded-[1.75rem] border border-dashed border-gray-200 shadow-soft hover:shadow-card hover:-translate-y-0.5 transition-all p-5 group"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0 bg-gray-100 text-gray-500">
                  <UserX className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="font-bold text-gray-900 truncate">No Vendor</p>
                  <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                    <Users className="w-3 h-3 flex-shrink-0" />
                    {noVendorCount} active panelist{noVendorCount === 1 ? "" : "s"}
                  </p>
                </div>
              </div>
              <ExternalLink className="w-4 h-4 text-gray-300 group-hover:text-brand-500 flex-shrink-0 transition-colors" />
            </div>
            <span className="inline-flex items-center justify-center w-full mt-4 py-2 rounded-full text-xs font-bold bg-gray-100 text-gray-600 group-hover:bg-gray-200 transition-colors">
              Open Dashboard
            </span>
          </motion.button>
          {filteredVendors.length === 0 && (
            <div className="sm:col-span-2 lg:col-span-2 flex flex-col items-center justify-center py-10 gap-2 bg-white rounded-[1.75rem] border border-gray-100 shadow-soft">
              <Building2 className="w-8 h-8 text-gray-200" strokeWidth={1.5} />
              <p className="text-sm text-gray-400 text-center px-4">
                {search ? `No vendor matches "${search}".` : "No vendors added yet — add one under Settings → General."}
              </p>
            </div>
          )}
          {filteredVendors.map((v, i) => (
            <motion.button
              key={v.id} custom={i + 1} initial="hidden" animate="visible" variants={fadeUp}
              onClick={() => openVendor(v.id)}
              className="text-left bg-white rounded-[1.75rem] border border-gray-100 shadow-soft hover:shadow-card hover:-translate-y-0.5 transition-all p-5 group"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <span className={`w-10 h-10 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0 ${avatarColor(v.id)}`}>
                    {initials(v.name)}
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold text-gray-900 truncate">{v.name}</p>
                    <p className="text-xs text-gray-400 flex items-center gap-1 mt-0.5">
                      <Users className="w-3 h-3 flex-shrink-0" />
                      {interviewerCountByVendor.get(v.id) || 0} active panelist{(interviewerCountByVendor.get(v.id) || 0) === 1 ? "" : "s"}
                    </p>
                  </div>
                </div>
                <ExternalLink className="w-4 h-4 text-gray-300 group-hover:text-brand-500 flex-shrink-0 transition-colors" />
              </div>
              <span className="inline-flex items-center justify-center w-full mt-4 py-2 rounded-full text-xs font-bold bg-brand-50 text-brand-700 group-hover:bg-brand-100 transition-colors">
                Open Dashboard
              </span>
            </motion.button>
          ))}
        </div>
      )}
    </div>
  );
}
