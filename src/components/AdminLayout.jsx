import { NavLink, Outlet, useNavigate, useLocation, Navigate } from "react-router-dom";
import { signOut } from "firebase/auth";
import { auth } from "../firebase";
import { useAuth } from "../AuthContext";
import { useMemo, useEffect, useRef, useState } from "react";
import {
  useUnreadUserNotifications, useAdhocQuestions, usePendingScheduleInvites, usePendingInboundRequests,
} from "../hooks/subscriptions";
import { useActiveAdmins } from "../hooks/queries";
import { createNotification, markInboundRequestNotified } from "../api/firestore";
import ErrorBoundary from "./ErrorBoundary";
import { ROLE_LABELS } from "../constants/roles";
import { sectionKeyForPath } from "../constants/adminSections";
import {
  LayoutDashboard, Users, UserCog, FileText, Bell, Inbox,
  CalendarClock, HelpCircle, Settings, Info, LogOut, BarChart3, Building2, Menu, X, PieChart, IndianRupee,
} from "lucide-react";

const ALL_NAV = [
  { to: "/admin/dashboard",    label: "Dashboard",           roles: ["admin"],                                        icon: LayoutDashboard },
  { to: "/admin/candidates",   label: "Candidates",          roles: ["admin"],                                        icon: Users },
  { to: "/admin/interviewers", label: "Interviewers",        roles: ["admin"],                                        icon: UserCog },
  { to: "/admin/templates",    label: "Interview Templates", roles: ["admin", "content_team", "interviewer_content"], icon: FileText },
  { to: "/admin/inbound",      label: "Inbound",             roles: ["admin"],                                        icon: Inbox },
  { to: "/admin/nudge",        label: "Nudge",               roles: ["admin"],                                        icon: Bell },
  { to: "/admin/interviews",   label: "Interviews",          roles: ["admin"],                                        icon: CalendarClock },
  { to: "/admin/questions",    label: "Question Bank",       roles: ["admin", "content_team", "interviewer_content"], icon: HelpCircle },
  { to: "/admin/interviewer-stats", label: "Interviewer Statistics", roles: ["admin"],                                 icon: BarChart3 },
  { to: "/admin/vendor-analytics",  label: "Analytics",              roles: ["admin"],                                 icon: PieChart },
  { to: "/admin/vendor-directory",  label: "Vendor Dashboards",      roles: ["admin"],                                 icon: Building2 },
  { to: "/admin/invoices",          label: "Invoices",               roles: ["admin"],                                 icon: IndianRupee },
  { to: "/admin/settings",     label: "Settings",            roles: ["admin"],                                        icon: Settings },
  { to: "/admin/about",        label: "About",               roles: ["admin", "content_team", "interviewer_content"], icon: Info },
];

export default function AdminLayout() {
  const { currentUser, userProfile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Sidebar is a fixed 240px column, fine on desktop but it was permanently
  // eating most of a phone screen's width — below md it's now an off-canvas
  // drawer, toggled by the hamburger in the mobile top bar below.
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const role = userProfile?.role || "admin";
  const restrictedSections = userProfile?.restrictedSections || [];
  // Additive, not role-gated like the rest of ALL_NAV — appended whenever
  // this admin is ALSO a vendor's contact (see setVendorContact in
  // SettingsPage.jsx), on top of their normal admin nav, not instead of it.
  const nav = useMemo(() => {
    const base = ALL_NAV
      .filter(item => item.roles.includes(role))
      .filter(item => !restrictedSections.includes(sectionKeyForPath(item.to)));
    if (!userProfile?.vendorContactFor) return base;
    return [...base, { to: "/vendor/dashboard", label: "Vendor View", icon: Building2 }];
  }, [role, userProfile?.vendorContactFor, restrictedSections.join(",")]);
  // A restricted section is hidden from the sidebar above, but that alone
  // doesn't stop someone just typing the URL directly — this blocks that
  // too, bouncing back to the dashboard instead of rendering the page.
  // Real data-level enforcement (so a restricted admin can't reach the
  // underlying data some other way either) lives in firestore.rules for the
  // collections that actually gate access on admin role.
  const currentSectionKey = sectionKeyForPath(location.pathname);
  const isBlocked = restrictedSections.includes(currentSectionKey);

  const notifications     = useUnreadUserNotifications(currentUser?.uid);
  const adhocQs           = useAdhocQuestions();
  const pendingInvites    = usePendingScheduleInvites();
  const inboundRequests   = usePendingInboundRequests();
  // Targeted equality-only fetch — avoids reading the entire users
  // collection just to find who to notify below.
  const { data: activeAdmins = [] } = useActiveAdmins();
  const unreadResponses  = notifications.filter(n => n.type === "response" && n.status === "unread").length;
  const pendingBookings  = pendingInvites.length;
  const pendingAdhoc     = adhocQs.filter(q => q.status === "pending").length;
  const pendingInbound   = inboundRequests.filter(r => r.status === "pending").length;
  const nudgeBadge       = unreadResponses + pendingBookings;

  // Fires an in-app notification to every active admin the first time a new
  // pending inbound request appears — fires from whichever admin happens to
  // have the app open (no server automation exists for this), same
  // reliability level as every other in-app notification in this app.
  // notifiedRef guards against re-firing on the next render before the
  // Firestore markInboundRequestNotified write round-trips back down.
  const notifiedRef = useRef(new Set());
  useEffect(() => {
    const toNotify = inboundRequests.filter(r => r.status === "pending" && !r.notifiedAt && !notifiedRef.current.has(r.id));
    if (!toNotify.length) return;
    const admins = activeAdmins;
    toNotify.forEach(r => {
      notifiedRef.current.add(r.id);
      admins.forEach(a => {
        createNotification({
          type:           "inbound_request",
          recipientId:    a.id,
          recipientEmail: a.email,
          candidateName:  r.candidateName,
          message:        `New Intensive Program interview request from ${r.candidateName} (${r.candidateEmail}) via IOE Admin Portal.`,
          status:         "unread",
        }).catch(() => {});
      });
      markInboundRequestNotified(r.id).catch(() => {});
    });
  }, [inboundRequests, activeAdmins]);

  const initials = (userProfile?.displayName || userProfile?.email || "?").trim().charAt(0).toUpperCase();

  return (
    <div className="flex min-h-screen bg-gray-50">
      {/* Mobile-only top bar — the only way to open the sidebar below md. */}
      <div className="md:hidden fixed top-0 inset-x-0 z-30 h-14 bg-white border-b border-gray-100 flex items-center gap-3 px-4">
        <button onClick={() => setMobileNavOpen(true)} className="p-1.5 -ml-1.5 text-gray-500 hover:text-gray-700">
          <Menu className="w-5 h-5" />
        </button>
        <img src="/nxtwave-logo-circle.png" alt="NxtWave" className="w-9 h-9 rounded-full object-contain flex-shrink-0" />
        <p className="text-sm font-bold text-gray-900 tracking-tight">Interview Coordinator</p>
      </div>

      {/* Backdrop for the mobile drawer — tap to dismiss. */}
      {mobileNavOpen && (
        <div className="md:hidden fixed inset-0 bg-black/30 z-40" onClick={() => setMobileNavOpen(false)} />
      )}

      <aside className={`w-60 bg-white border-r border-gray-100 flex flex-col fixed inset-y-0 left-0 top-0 z-50
        transition-transform duration-200 ease-out md:translate-x-0
        ${mobileNavOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="px-5 py-5 border-b border-gray-100">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <img src="/nxtwave-logo-circle.png" alt="NxtWave" className="w-12 h-12 rounded-full object-contain flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-gray-900 leading-tight tracking-tight">Interview</p>
                <p className="text-xs text-brand-600 font-semibold leading-tight">Coordinator</p>
              </div>
            </div>
            <button onClick={() => setMobileNavOpen(false)} className="md:hidden p-1 text-gray-400 hover:text-gray-600 flex-shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto scrollbar-thin">
          <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-widest px-2 mb-2">{ROLE_LABELS[role] || role}</p>
          {nav.map(item => {
            const needsAttention = (item.to === "/admin/nudge" && nudgeBadge > 0) || (item.to === "/admin/inbound" && pendingInbound > 0);
            const Icon = item.icon;
            return (
              <NavLink key={item.to} to={item.to} onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `group flex items-center gap-2.5 px-3 py-2 rounded-full text-sm transition-all duration-150 ${
                    isActive
                      ? "bg-brand-600 text-white font-semibold shadow-card"
                      : needsAttention
                        ? "bg-red-50 text-red-700 font-semibold hover:bg-red-100"
                        : "text-gray-600 font-medium hover:bg-gray-50 hover:text-gray-900"
                  }`
                }>
                <Icon className="w-4 h-4 flex-shrink-0" strokeWidth={2} />
                <span className="flex-1">{item.label}</span>
                {item.to === "/admin/nudge" && nudgeBadge > 0 && (
                  <span className="text-[10px] font-bold bg-red-500 text-white px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                    {nudgeBadge}
                  </span>
                )}
                {item.to === "/admin/inbound" && pendingInbound > 0 && (
                  <span className="text-[10px] font-bold bg-red-500 text-white px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                    {pendingInbound}
                  </span>
                )}
                {item.to === "/admin/questions" && pendingAdhoc > 0 && (
                  <span className="text-[10px] font-bold bg-amber-500 text-white px-1.5 py-0.5 rounded-full min-w-[18px] text-center">
                    {pendingAdhoc}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="px-4 py-4 border-t border-gray-100">
          <div className="flex items-center gap-2.5 mb-3">
            <div className="w-8 h-8 rounded-full bg-brand-100 text-brand-700 flex items-center justify-center text-xs font-bold flex-shrink-0">
              {initials}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-gray-800 truncate">{userProfile?.displayName || userProfile?.email}</p>
              <p className="text-[11px] text-gray-400">{ROLE_LABELS[role] || role}</p>
            </div>
          </div>
          <button onClick={() => signOut(auth).then(() => navigate("/login"))}
            className="w-full flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-red-500 transition-colors">
            <LogOut className="w-3.5 h-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <main className="md:ml-60 pt-14 md:pt-0 flex-1 min-h-screen min-w-0">
        <ErrorBoundary>
          {isBlocked ? <Navigate to="/admin/dashboard" replace /> : <Outlet context={{ adhocQs }} />}
        </ErrorBoundary>
      </main>
    </div>
  );
}
