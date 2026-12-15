// Shared between InterviewerLayout.jsx's mandatory-profile popup
// (MandatoryProfileModal.jsx) and InterviewersPage.jsx's admin "Require
// Profile Form" controls/status badge — one source of truth for what
// counts as a fully filled-in profile, so the two can never silently
// disagree about whether someone still needs to see the popup.
export const PROFILE_FORM_FIELDS = ["displayName", "phone", "company", "companyRole", "experience", "linkedin"];

export function isProfileFormComplete(user) {
  return PROFILE_FORM_FIELDS.every(k => !!String(user?.[k] ?? "").trim());
}
