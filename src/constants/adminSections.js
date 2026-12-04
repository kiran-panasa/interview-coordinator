// Every admin-only nav destination that can be individually hidden from a
// specific admin via User.restrictedSections (see the User type's own
// comment) — "dashboard" is deliberately excluded, since it's the
// mandatory landing page an admin always lands on after login (locking it
// would leave nowhere to redirect a restricted admin to). "templates"/
// "questions"/"about" are also excluded — they're shared with
// content_team/interviewer_content, not admin-sensitive the way the rest
// of this list is.
//
// Shared by AdminLayout.jsx (filters the sidebar AND blocks direct URL
// access to a restricted section) and SettingsPage.jsx's profile editor
// (the checklist an admin uses to restrict another admin) — one list, so
// the two can never drift apart.
export const ADMIN_SECTIONS = [
  { key: "candidates",        label: "Candidates" },
  { key: "interviewers",      label: "Interviewers" },
  { key: "inbound",           label: "Inbound" },
  { key: "nudge",             label: "Nudge" },
  { key: "interviews",        label: "Interviews" },
  { key: "interviewer-stats", label: "Interviewer Statistics" },
  { key: "vendor-analytics",  label: "Analytics" },
  { key: "vendor-directory",  label: "Vendor Dashboards" },
  { key: "invoices",          label: "Invoices" },
  { key: "settings",          label: "Settings" },
];

// A nav item's own restriction key — the last path segment of its route
// (e.g. "/admin/vendor-directory" -> "vendor-directory"), same for every
// caller so there's only one place this derivation lives.
export function sectionKeyForPath(to) {
  return to.split("/").pop();
}
