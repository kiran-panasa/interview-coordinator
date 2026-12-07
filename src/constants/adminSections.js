import {
  LayoutDashboard, Users, UserCog, FileText, Inbox, Bell,
  CalendarClock, HelpCircle, Settings, Info, BarChart3, Building2, PieChart, IndianRupee,
} from "lucide-react";

// Every nav destination AdminLayout.jsx's sidebar can show — the single
// source of truth for both the sidebar itself and the Restrict Access
// checklist below, so a newly added admin page only ever needs to be added
// HERE to show up in both places automatically, never drifting apart.
export const ALL_NAV = [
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

// A nav item's own restriction key — the last path segment of its route
// (e.g. "/admin/vendor-directory" -> "vendor-directory"), same for every
// caller so there's only one place this derivation lives.
export function sectionKeyForPath(to) {
  return to.split("/").pop();
}

// Every ALL_NAV destination that can be individually hidden from a specific
// admin via User.restrictedSections (see the User type's own comment) —
// "dashboard" is the one deliberate exception, since it's the mandatory
// landing page an admin always lands on after login (locking it would leave
// nowhere to redirect a restricted admin to). Everything else in ALL_NAV is
// included automatically, so a newly added nav item shows up here with zero
// extra work.
//
// Shared by AdminLayout.jsx (filters the sidebar AND blocks direct URL
// access to a restricted section) and SettingsPage.jsx's profile editor
// (the checklist an admin uses to restrict another admin) — one list, so
// the two can never drift apart.
export const ADMIN_SECTIONS = ALL_NAV
  .filter(item => item.to !== "/admin/dashboard")
  .map(item => ({ key: sectionKeyForPath(item.to), label: item.label }));
