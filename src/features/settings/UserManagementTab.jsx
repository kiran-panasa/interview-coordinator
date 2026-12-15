import { motion } from "framer-motion";
import { Upload, UserPlus, Users, Mail, Copy, Check, Shield, User as UserIcon, BookOpen, Search, Building2, ShieldAlert, Wrench, Loader2 } from "lucide-react";
import { formatDateShort } from "../../utils/dates";
import KebabMenu from "../../components/KebabMenu";
import Pagination from "../../components/Pagination";
import Button from "../../components/Button";
import { SkeletonRows } from "../../components/Skeleton";

const ALL_ROLES = [
  { value: "interviewer",         label: "Interviewer" },
  { value: "admin",               label: "Admin" },
  { value: "content_team",        label: "Content Team" },
  { value: "vendor",              label: "Vendor" },
];

function roleBadge(role) {
  if (role === "admin") return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-full">
      <Shield className="w-2.5 h-2.5" />
      Admin
    </span>
  );
  if (role === "content_team") return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
      <BookOpen className="w-2.5 h-2.5" />
      Content Team
    </span>
  );
  if (role === "vendor") return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-orange-700 bg-orange-50 border border-orange-200 px-2 py-0.5 rounded-full">
      <Building2 className="w-2.5 h-2.5" />
      Vendor
    </span>
  );
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
      <UserIcon className="w-2.5 h-2.5" />
      Interviewer
    </span>
  );
}

export default function UserManagementTab({
  loading,
  filteredUsers, usersPagination,
  filteredInvites, invitesPagination, pendingInvites,
  userRoleFilter, setUserRoleFilter,
  inviteRoleFilter, setInviteRoleFilter,
  userSearch, setUserSearch,
  inviteSearch, setInviteSearch,
  activeUsers, pending,
  pendingRoles, setPendingRoles,
  saving,
  currentUser,
  copiedId, copyLink,
  approve, reject, changeRole, revoke,
  vendors, setVendorContact,
  openEditProfile,
  handleRemoveInvite, handleEditInviteEmail,
  onOpenInviteModal, onOpenCSV,
  orphanCheck, runOrphanCheck, repairingId, repairOrphan,
}) {
  return (
    <>
      {/* Action buttons */}
      <div className="flex justify-end gap-2 mb-8">
        <Button variant="secondary" icon={Upload} onClick={onOpenCSV}>
          Import CSV
        </Button>
        <Button variant="primary" icon={UserPlus} onClick={onOpenInviteModal}>
          Invite
        </Button>
      </div>

      {/* Account health check — finds anyone whose Firestore profile
         survived while their Firebase Auth login got deleted out from
         under it (the bug fixed in AuthContext.jsx), which shows up to
         them as a plain "Invalid email or password" they otherwise have
         no way to self-diagnose. */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8 bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-5"
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-gray-400 flex-shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-gray-900">Account Health Check</h2>
              <p className="text-xs text-gray-400 mt-0.5">
                Finds anyone whose login got lost while their profile survived — can't sign in, nothing wrong with their account otherwise.
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" icon={orphanCheck.loading ? Loader2 : ShieldAlert}
            onClick={runOrphanCheck} disabled={orphanCheck.loading}
            className={orphanCheck.loading ? "[&_svg]:animate-spin" : ""}>
            {orphanCheck.loading ? "Checking…" : "Run Check"}
          </Button>
        </div>
        {orphanCheck.error && (
          <p className="text-xs text-red-600 mt-3">{orphanCheck.error}</p>
        )}
        {orphanCheck.results && (
          orphanCheck.results.length === 0 ? (
            <p className="text-xs text-emerald-600 mt-3 font-medium">Nothing found — everyone's login is in sync with their profile.</p>
          ) : (
            <div className="mt-4 divide-y divide-gray-50 border-t border-gray-100">
              {orphanCheck.results.map(o => (
                <div key={o.uid} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900 truncate">{o.displayName || "—"}</p>
                    <p className="text-xs text-gray-500 font-mono truncate">{o.email}</p>
                  </div>
                  <Button variant="primary" size="sm" icon={repairingId === o.uid ? Loader2 : Wrench}
                    onClick={() => repairOrphan(o)} disabled={repairingId === o.uid}
                    className={`flex-shrink-0 ${repairingId === o.uid ? "[&_svg]:animate-spin" : ""}`}>
                    {repairingId === o.uid ? "Repairing…" : "Repair & Email Reset Link"}
                  </Button>
                </div>
              ))}
            </div>
          )
        )}
      </motion.div>

      {/* Users table */}
      <motion.div
        initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
        className="mb-8"
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
            <Users className="w-4 h-4 text-gray-400" />
            Users
            <span className="px-2 py-0.5 text-xs font-bold bg-gray-100 text-gray-600 rounded-full">
              {activeUsers.length + pending.length}
            </span>
            {pending.length > 0 && (
              <span className="px-2 py-0.5 text-xs font-bold bg-amber-100 text-amber-700 rounded-full">
                {pending.length} pending
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={userSearch}
                onChange={e => setUserSearch(e.target.value)}
                placeholder="Search name or email…"
                className="text-xs border border-gray-200 rounded-full pl-8 pr-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-400 bg-white text-gray-700 w-48"
              />
            </div>
            <select
              value={userRoleFilter}
              onChange={e => setUserRoleFilter(e.target.value)}
              className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-400 bg-white text-gray-600 cursor-pointer">
              <option value="">All roles</option>
              <option value="pending">Pending</option>
              {ALL_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
        </div>
        <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden">
          {loading ? (
            <div className="p-4"><SkeletonRows count={5} /></div>
          ) : filteredUsers.length === 0 ? (
            <p className="text-center text-gray-400 py-14 text-sm">No users match this filter.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-100">
                    {["Name", "Email", "Role", "Vendor Dashboard Access", ""].map(h => (
                      <th key={h} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-3">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {usersPagination.paged.map(u => u.status === "pending" ? (
                    <tr key={u.id} className="hover:bg-amber-50 bg-amber-50/50 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-gray-900">{u.displayName || "—"}</span>
                          <span className="text-[10px] font-bold text-amber-700 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded-full">Pending</span>
                        </div>
                        <p className="text-xs text-gray-400 mt-0.5">{u.createdAt ? formatDateShort(u.createdAt) : ""}</p>
                      </td>
                      <td className="px-4 py-3 text-gray-500 font-mono text-xs">{u.email}</td>
                      <td className="px-4 py-3">
                        <select
                          value={pendingRoles[u.id] || "interviewer"}
                          onChange={e => setPendingRoles(s => ({ ...s, [u.id]: e.target.value }))}
                          disabled={saving[u.id]}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-amber-400 bg-white text-gray-700 disabled:opacity-60 cursor-pointer">
                          {ALL_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-300">—</td>
                      <td className="px-4 py-3">
                        <KebabMenu actions={[
                          { label: saving[u.id] ? "Approving…" : "Approve", onClick: () => approve(u), highlight: true, disabled: saving[u.id] },
                          { label: "Reject", onClick: () => reject(u), danger: true },
                        ]} />
                      </td>
                    </tr>
                  ) : (
                    <tr key={u.id} className="odd:bg-white even:bg-gray-50/40 hover:bg-gray-50/70 transition-colors">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-gray-900">{u.displayName || "—"}</span>
                          {u.id === currentUser?.uid && (
                            <span className="text-[10px] font-bold text-purple-600 bg-purple-50 border border-purple-200 px-1.5 py-0.5 rounded-full">You</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-500 font-mono text-xs">{u.email}</td>
                      <td className="px-4 py-3">
                        {u.id === currentUser?.uid ? (
                          roleBadge(u.role)
                        ) : (
                          <select
                            value={u.role || "interviewer"}
                            disabled={saving[u.id]}
                            onChange={e => changeRole(u, e.target.value)}
                            className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-400 bg-white text-gray-700 disabled:opacity-60 cursor-pointer">
                            {ALL_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                          </select>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {/* Additive — doesn't touch u.role, see setVendorContact in
                           SettingsPage.jsx. Lets an existing admin/interviewer also
                           become one vendor's contact without losing their own access. */}
                        <select
                          value={u.vendorContactFor || ""}
                          disabled={saving[u.id]}
                          onChange={e => setVendorContact(u, e.target.value)}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-400 bg-white text-gray-700 disabled:opacity-60 cursor-pointer">
                          <option value="">None</option>
                          {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <KebabMenu actions={[
                          { label: "Edit Profile", onClick: () => openEditProfile(u) },
                          { label: "Revoke access", onClick: () => revoke(u), danger: true, disabled: saving[u.id], show: u.id !== currentUser?.uid },
                        ]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <Pagination
                page={usersPagination.page}
                totalPages={usersPagination.totalPages}
                total={usersPagination.total}
                pageSize={usersPagination.pageSize}
                onPageChange={usersPagination.setPage}
              />
            </>
          )}
        </div>
      </motion.div>

      {/* Invited — awaiting signup */}
      {(pendingInvites.length > 0 || loading) && (
        <motion.div
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, delay: 0.05 }}
          className="mb-8"
        >
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Mail className="w-4 h-4 text-gray-400" />
              Invited — Awaiting Signup
              {pendingInvites.length > 0 && (
                <span className="px-2 py-0.5 text-xs font-bold bg-gray-100 text-gray-600 rounded-full">{pendingInvites.length}</span>
              )}
            </h2>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={inviteSearch}
                  onChange={e => setInviteSearch(e.target.value)}
                  placeholder="Search name or email…"
                  className="text-xs border border-gray-200 rounded-full pl-8 pr-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-400 bg-white text-gray-700 w-48"
                />
              </div>
              <select
                value={inviteRoleFilter}
                onChange={e => setInviteRoleFilter(e.target.value)}
                className="text-xs border border-gray-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-brand-400 bg-white text-gray-600 cursor-pointer">
                <option value="">All roles</option>
                {ALL_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>
          </div>
          {loading ? (
            <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft p-4"><SkeletonRows count={3} /></div>
          ) : (
            <div className="bg-white rounded-[1.75rem] border border-gray-100 shadow-soft overflow-hidden">
              {filteredInvites.length === 0 ? (
                <p className="text-center text-gray-400 py-14 text-sm">No invites match this filter.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-gray-100">
                        {["Name", "Email", "Role", "Invited On", ""].map(h => (
                          <th key={h} className="text-left text-xs font-semibold text-gray-400 uppercase tracking-wide px-4 py-2.5">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {invitesPagination.paged.map(inv => (
                        <tr key={inv.id} className="odd:bg-white even:bg-gray-50/40 hover:bg-gray-50/70 transition-colors">
                          <td className="px-4 py-3 font-semibold text-gray-900">{inv.name || "—"}</td>
                          <td className="px-4 py-3 text-gray-500 font-mono text-xs">{inv.email}</td>
                          <td className="px-4 py-3">{roleBadge(inv.role)}</td>
                          <td className="px-4 py-3 text-gray-400 text-xs">{inv.createdAt ? formatDateShort(inv.createdAt) : "—"}</td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3 whitespace-nowrap">
                              <button onClick={() => copyLink(inv.id, inv.email)}
                                className={`text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${copiedId === inv.id ? "text-emerald-600" : "text-brand-600 hover:text-brand-700"}`}>
                                {copiedId === inv.id ? <Check className="w-3.5 h-3.5 flex-shrink-0" /> : <Copy className="w-3.5 h-3.5 flex-shrink-0" />}
                                {copiedId === inv.id ? "Copied!" : "Copy link"}
                              </button>
                              {handleEditInviteEmail && (
                                <button onClick={() => handleEditInviteEmail(inv)}
                                  className="text-xs text-gray-500 hover:text-gray-800 font-medium transition-colors">
                                  Edit Email
                                </button>
                              )}
                              <button onClick={() => handleRemoveInvite(inv)}
                                className="text-xs text-red-400 hover:text-red-600 font-medium transition-colors">
                                Remove
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  </div>
                  <Pagination
                    page={invitesPagination.page}
                    totalPages={invitesPagination.totalPages}
                    total={invitesPagination.total}
                    pageSize={invitesPagination.pageSize}
                    onPageChange={invitesPagination.setPage}
                  />
                </>
              )}
            </div>
          )}
        </motion.div>
      )}
    </>
  );
}
