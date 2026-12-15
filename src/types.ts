// ── Users & Auth ──────────────────────────────────────────────────────────────

// "vendor" is a standalone role for someone with no other access at all —
// e.g. a vendor-side point of contact who isn't also an admin/interviewer.
// An EXISTING admin/interviewer instead gets Vendor Dashboard access
// additively via vendorContactFor below, without their own role ever
// changing — see ROLE.VENDOR in constants/roles.js.
export type UserRole = "admin" | "interviewer" | "content_team" | "vendor";
export type UserStatus = "active" | "inactive" | "pending";

export interface User {
  id: string;
  email: string;
  displayName?: string;
  role: UserRole;
  status: UserStatus;
  templateIds?: string[];
  skills?: string[];
  phone?: string;
  // Which outsourcing vendor this interviewer belongs to (see api/vendors.ts)
  // — admin-managed grouping used to filter/report Interviews and
  // Interviewer Stats by vendor. Absent for in-house interviewers and for
  // any non-interviewer account. Does NOT by itself grant Vendor Dashboard
  // access — that's vendorContactFor below, a separate concept (an
  // interviewer can belong to a vendor without being that vendor's contact,
  // and a vendor's contact doesn't have to also be one of its interviewers).
  vendorId?: string | null;
  // Set when this person is a designated point of contact for a vendor —
  // grants access to the Vendor Dashboard (/vendor/dashboard), scoped to
  // that one vendor's interviewers/interviews/slots. Additive: an admin or
  // interviewer with this set keeps their normal role's access too, they
  // just also get a Vendor Dashboard link in their nav. A brand-new person
  // with role "vendor" and no other role has ONLY this access.
  vendorContactFor?: string | null;
  // Per-admin, admin-configured list of section keys (see
  // src/constants/adminSections.js's ADMIN_SECTIONS) this specific admin is
  // NOT allowed to see — absent/empty means full access, today's default
  // behavior for every existing admin. Only meaningful for role "admin";
  // ignored for every other role. Hides the matching nav link AND blocks
  // direct URL access to that section (see AdminLayout.jsx) — enforced
  // again in firestore.rules for the sections that actually gate data
  // access there (not just UI), so it's a real restriction, not just a
  // hidden button.
  restrictedSections?: string[];
  createdAt?: string;
  // "Billed To" details for an individual-vendor panelist's own invoice —
  // admin-editable (Settings → Pay Rates), printed on that panelist's
  // invoice (src/utils/invoicePdf.js). Absent for everyone else.
  billingAddress?: string;
  billingPan?: string;
  // Profile fields collected on ProfilePage.jsx (self-serve, optional) and
  // also, when profileFormRequired is set, via the mandatory first-login
  // popup (MandatoryProfileModal.jsx) — same fields, same storage, just two
  // different entry points. See utils/profileForm.js for the required set.
  company?: string;
  companyRole?: string;
  experience?: string;
  linkedin?: string;
  // Admin-picked per interviewer (InterviewersPage.jsx "Require Profile
  // Form") for anyone whose details admin doesn't already have on file —
  // when set and the fields above aren't all filled in yet, InterviewerLayout.jsx
  // blocks the whole portal behind MandatoryProfileModal until they are.
  profileFormRequired?: boolean;
  profileFormCompletedAt?: string;
}

// An outsourcing vendor an interviewer can be grouped under (Settings →
// General → Vendors) — purely a label for filtering/reporting; membership
// (User.vendorId) grants no access of its own. A vendor CAN have a login
// via a designated contact (User.vendorContactFor), which is a separate,
// admin-assigned concept from membership — see User above.
export interface Vendor {
  id: string;
  name: string;
  createdAt: string;
  // "invoiced" = a real third-party company NxtWave pays a lump sum to
  // monthly (they distribute pay to their own panelists internally) — gets
  // the "Invoice" tab/generation on its own Vendor Dashboard. "individual"
  // (the default, including every vendor created before this existed) is
  // just a grouping label with no vendor-level billing of its own — each
  // of its interviewers sees/generates their own invoice instead, in their
  // own interviewer portal. See src/utils/payRates.js.
  billingType?: "invoiced" | "individual";
  // "Billed To" company details for an "invoiced" vendor's own invoice —
  // admin-editable (Settings → Pay Rates), printed on that vendor's invoice
  // (src/utils/invoicePdf.js). Meaningless for "individual" vendors,
  // which bill via each interviewer's own User.billingAddress/billingPan
  // instead.
  billingAddress?: string;
  billingEmail?: string;
  billingPhone?: string;
  billingGstin?: string;
  billingPan?: string;
  // GST rate (%, e.g. 18) to add on top of every line item's pre-tax
  // amount when this vendor's invoice is generated — admin-set here
  // (Settings → Pay Rates), absent/0 means this vendor's invoices carry no
  // GST at all (today's default, and the only behavior that existed before
  // this field did). Frozen onto the invoice itself as Invoice.gstRatePercent
  // at generation time (see computeInvoice, utils/invoiceCalc.js) so a rate
  // change here never retroactively changes an already-generated invoice's
  // total. Meaningless for "individual" vendors/panelists — they have no
  // GSTIN to begin with.
  billingGstRate?: number;
}

// NxtWave's own fixed "Billed By" company profile — one singleton, set once
// in Settings → General (src/api/companyProfile.ts), printed as-is on every
// invoice. Never editable per-vendor or per-invoice.
export interface CompanyProfile {
  name: string;
  address: string;
  gstin: string;
  pan: string;
}

// Every interview status that represents something that actually happened
// (as opposed to "hasn't happened yet") — the full set of outcomes an admin
// could plausibly want to pay (or not) for. computeInvoice/PayRatesTab give
// every one of these as an option; which ones actually get a rate (and
// therefore get paid) is entirely the admin's call per vendor/individual.
export const PAYABLE_OUTCOMES: InterviewStatus[] = [
  "completed", "partially_completed", "no_show", "dropped_off", "cancelled", "declined",
];

// NOT a real Interview.status — a Pay Rates-only pseudo-outcome for a
// "completed" interview whose feedback was submitted after its own
// deadline (Settings -> General -> Feedback Deadline). Priced exactly like
// any other outcome — its own rate per vendor/panelist/duration/program,
// settable directly or via the "Default % of Completed" card, same as
// Partially Completed/No Show — rather than one hardcoded global
// percentage, so admin has the same per-scope flexibility here as
// everywhere else in Pay Rates. computeInvoice only ever looks this up
// when isFeedbackLate (src/utils/feedbackDeadline.js) is true for a
// "completed" interview; if no rate is configured for it, that interview
// is simply priced at the normal "completed" rate instead (never silently
// zero) — see computeInvoice's own comment.
export const LATE_FEEDBACK_OUTCOME = "completed_late";
// The full set PayRatesTab.jsx (and the "Default % of Completed" card)
// offer as outcome columns — PAYABLE_OUTCOMES plus the pseudo-outcome
// above. Never used for invoice ELIGIBILITY (computeInvoice still checks
// a real interview's status against PAYABLE_OUTCOMES only) — only for
// which outcomes are pricing-configurable.
export const PAY_RATE_OUTCOMES: string[] = [...PAYABLE_OUTCOMES, LATE_FEEDBACK_OUTCOME];

// Admin-configured pricing table that invoice generation multiplies
// interview counts against — see src/api/payRates.ts and
// src/utils/invoiceCalc.js. Every rate is filed under a vendor
// (Settings → Pay Rates shows one card per vendor), but what it actually
// MEANS depends on that vendor's own billingType (Vendor.billingType):
// - "invoiced" vendor: a flat rate for this (duration, outcome) — no
//   interviewerId — prices that vendor's own single monthly invoice,
//   regardless of which of its panelists did the interview.
// - "individual" vendor (the default/grouping-only kind): interviewerId is
//   REQUIRED — one specific panelist's own rate, since there's no company
//   contract behind the group to price as a whole. Looked up by
//   interviewerId alone when computing that person's own invoice (phase 3),
//   independent of whether they're still filed under the same vendor by
//   the time they generate it.
// A PayRate is never edited in place — same reasoning and pattern as
// ScoringRuleVersion (src/api/scoringRules.ts): a "change" always creates a
// NEW document instead, so a past invoice (or an interview paid out months
// ago) keeps reflecting whatever the rate card actually said on that day,
// even after it's since been revised. Every revision of "the same cell"
// (same vendor[+interviewer], duration, outcome) shares one `rateKey` (see
// rateKeyFor, src/utils/payRateHistory.js) and is distinguished only by
// effectiveFrom — resolveCurrentPayRates picks the one in force today (or
// any given date) for display, activeRateAsOf picks the one in force on one
// specific interview's own date for invoice math.
export interface PayRate {
  id: string;
  rateKey: string;
  vendorId: string;
  vendorName: string; // denormalized for display, same reasoning as other snapshots in this app
  interviewerId?: string; // required for an "individual"-billingType vendor's rate, absent for "invoiced"
  interviewerName?: string;
  // Optional, per-vendor opt-in (via "+ Add Program" in the Pay Rate Card) —
  // absent/empty means this rate applies to every program alike, today's
  // default for every vendor. Set when a vendor needs DIFFERENT pricing for
  // the same duration+outcome depending on which program the interview was
  // for (e.g. Academy 90 min Completed paid differently from Edge 90 min
  // Completed). More than one id means several programs deliberately SHARE
  // this one price (e.g. Academy + Edge + NIAT all at ₹1,000 for 60 min) —
  // one rate, not a separate identical row per program. See activeRateAsOf
  // (src/utils/payRateHistory.js), which prefers a rate whose programIds
  // include the interview's own program over a general one, and falls back
  // to the general rate otherwise. programNames is denormalized in the same
  // order as programIds, same reasoning as every other *Name snapshot in
  // this app.
  programIds?: string[];
  programNames?: string[];
  duration: number;
  // Usually a real InterviewStatus, but can also be LATE_FEEDBACK_OUTCOME
  // ("completed_late") — see that const's own comment.
  outcome: InterviewStatus | "completed_late";
  // The actual ₹ value every invoice computation reads (computeInvoice,
  // InvoiceBreakdown, the printable document) — always present and always
  // authoritative, regardless of how it was entered.
  amount: number;
  // Set only when this rate was entered as "NN%" (of that same
  // duration+scope's own "completed" rate) rather than typed directly —
  // purely a display/re-entry convenience (PayRatesTab shows "₹300 (30%)"
  // instead of just "₹300"), computed ONCE at entry time and stored
  // alongside `amount`. Editing the Completed rate afterward does NOT
  // retroactively recompute this one — re-enter "NN%" again to refresh it.
  percentOfCompleted?: number;
  // "YYYY-MM-DD" — this revision is in force from this date forward, up
  // until a later revision of the same rateKey takes over. Defaults to the
  // day it was entered ("change starting now").
  effectiveFrom: string;
  createdAt: string;
  createdBy?: string;
}

// Global, app-wide default % of a Completed rate for other outcomes (e.g.
// Partially Completed always defaults to 50%, No Show to 30%) — set ONCE
// here (Settings → Pay Rates' own top card) instead of per vendor/panelist.
// Entering any Completed rate anywhere (any vendor, panelist, duration,
// program) auto-fills these as sibling rates at that SAME scope the moment
// it's saved (see handleAddPayRate, SettingsPage.jsx) — never overwrites a
// cell that already has its own current rate. An outcome absent here is
// simply never auto-filled, and auto-filled cells behave exactly like any
// manually-entered one afterward (editable, removable, has its own
// history) — this is a one-time autofill convenience, not a live link back
// to this setting.
export interface PayRateDefaultPercentages {
  percentages: Partial<Record<InterviewStatus, number>>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface InvoiceLineItem {
  programId: string;
  programName: string;
  duration: number;
  outcome: "completed" | "no_show";
  count: number;
  rate: number;
  subtotal: number;
  hasRate: boolean;
}

export interface InvoicePanelistBreakdown {
  interviewerId: string;
  interviewerName: string;
  completed: number;
  noShow: number;
  total: number;
}

// A frozen snapshot from computeInvoice (src/utils/invoiceCalc.js) at the
// moment it was generated — deliberately never recomputed live, so editing
// the Pay Rate Card later never silently changes a past invoice's numbers.
// "vendor" scope = one of this vendor's own monthly invoices (billingType
// "invoiced" only, generated from that vendor's own "Invoice" tab);
// "individual" scope = one interviewer's own invoice (any vendor, including
// "individual"-billingType ones and "No Vendor").
// Pending confirmation (default on generate) -> Confirmed (the vendor
// contact, or the interviewer for an "individual" invoice, has checked the
// interview/payment counts are accurate from their end) -> Processed (admin
// has acted on it — payment initiated). Each step is a one-way forward
// transition, set via confirmInvoice/markInvoiceProcessed (api/invoices.ts),
// never backward — the frozen numbers themselves never change regardless
// of status.
export type InvoiceStatus = "pending_confirmation" | "confirmed" | "processed";

export interface Invoice {
  id: string;
  // A human-facing label ("INV-Nov-02") frozen at generation time — the "02"
  // is this invoice's own position among every invoice (both scopes)
  // generated for that calendar month so far, not a global lifetime
  // counter. Absent on any invoice generated before this field existed; the
  // printable document just omits the line entirely for those rather than
  // backfilling a number that was never really assigned at the time.
  invoiceNumber?: string;
  scope: "vendor" | "individual";
  vendorId?: string;
  vendorName?: string;
  interviewerId?: string;
  interviewerName?: string;
  periodStart: string;
  periodEnd: string;
  lineItems: InvoiceLineItem[];
  panelists?: InvoicePanelistBreakdown[];
  total: number;
  // The GST rate (%) actually applied when this invoice was generated — a
  // frozen snapshot of that vendor's Vendor.billingGstRate at that moment,
  // same reasoning as every other frozen number on this type. Absent (or a
  // vendor with no rate set at generation time) means `total` above is the
  // plain pre-tax sum of lineItems' subtotals, same as before this field
  // existed; present means `total` already includes GST at this rate.
  gstRatePercent?: number;
  generatedAt: string;
  generatedBy: string;
  generatedByName: string;
  // Defaults to "pending_confirmation" on every newly created invoice (see
  // createInvoice) — absent only on an invoice generated before this status
  // workflow existed, which every read site treats the same as
  // "pending_confirmation".
  status?: InvoiceStatus;
  confirmedAt?: string;
  confirmedBy?: string; // uid of the vendor contact / interviewer who confirmed
  confirmedByName?: string; // display name, same pairing as generatedBy/generatedByName
  // A small (resized client-side, see utils/signatureImage.js), base64 data
  // URL of the signature the vendor contact/interviewer uploaded at the
  // moment they confirmed THIS invoice — gates confirmInvoice itself (see
  // its own comment in api/invoices.ts), never a reusable profile-level
  // signature quietly replayed across invoices. Shown under the line items
  // on both InvoiceBreakdown.jsx and the downloadable PDF once present;
  // absent on any invoice confirmed before this existed.
  confirmationSignature?: string;
  processedAt?: string;
  processedBy?: string; // admin uid
}

// ── Student Queries ───────────────────────────────────────────────────────────
// Support queries a candidate raises from the Student Dashboard ("AI report
// not generated", "panelist didn't join the call", "slot doubt", or
// anything else) — written/replied-to on the student side via the SSO
// session-authenticated backend (api/sso-handler.js's queries/create and
// queries/reply, never a direct client Firestore write from an anonymous
// session), and read/replied-to on the admin side via plain Firestore
// (src/api/studentQueries.ts, src/pages/admin/QueriesPage.jsx).
export type QueryCategory = "ai_report" | "panelist_no_show" | "slot_doubt" | "other";
export type QueryStatus = "open" | "replied" | "closed";

export interface QueryMessage {
  from: "student" | "admin";
  text: string;
  at: string;
  byName?: string; // set on admin messages — who replied
}

export interface StudentQuery {
  id: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  candidateUid?: string;
  category: QueryCategory;
  interviewId?: string | null;
  status: QueryStatus;
  messages: QueryMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface Invite {
  id: string;
  email: string;
  name?: string;
  phone?: string;
  role: UserRole;
  // Only meaningful when role === "vendor" — which vendor this brand-new
  // account is the contact for, carried over onto the new User doc's own
  // vendorContactFor on signup (see AuthContext.jsx's invite-consuming
  // loadProfile). Irrelevant for every other role.
  vendorId?: string;
  status: "pending" | "accepted" | "revoked";
  createdAt: string;
}

// ── Candidates ────────────────────────────────────────────────────────────────

export interface Candidate {
  id: string;
  name: string;
  email: string;
  phone?: string;
  uid?: string;
  // Legacy single-value field — kept for backward compat with existing
  // documents, not written by new code. See programs below and
  // utils/candidatePrograms.ts.
  program?: string;
  // A candidate can belong to more than one Program at once (e.g. "Edge
  // 2.0" and "Academy"). Read via getCandidateProgramIds(), which falls
  // back to the legacy `program` string for documents that predate this.
  programs?: string[];
  templateIds?: string[];
  resumeLink?: string;
  notes?: string;
  source?: string; // e.g. "ioe-portal" — set when materialized from an InboundRequest
  status?: string;
  // Set to "pending_nudge" when a candidate is moved from Inbound, so they
  // surface in Nudge's "Pending Nudge" tab distinct from the full candidate
  // list; flipped to "nudged" the moment the first invite is actually sent.
  // Absent entirely for candidates added any other way (manual/CSV) — they
  // only ever appear in the regular Candidates tab.
  nudgeStatus?: "pending_nudge" | "nudged";
  archived?: boolean;
  archivedAt?: string | null;
  // Per-candidate exceptions to a template's own attempt cap (Candidates →
  // kebab → "Manage Attempts") — map of templateId -> override. No entry
  // means "use the template's own maxAttempts"; 0 means unlimited for just
  // this candidate; a positive integer replaces the template's cap with
  // this candidate's own. See effectiveMaxAttempts in api/sso-handler.js.
  attemptOverrides?: Record<string, number>;
  // Same shape/semantics as attemptOverrides above, but for the no-show
  // block (Candidates → kebab → "Manage Attempts & No-Shows") — map of
  // templateId -> override. No entry means "use the template's own
  // maxNoShows (or the platform default of 2 if the template's never set
  // one)"; 0 means unlimited no-shows for just this candidate — the
  // admin's "unblock him" action. See effectiveMaxNoShows in
  // api/sso-handler.js.
  noShowOverrides?: Record<string, number>;
  // Same shape/semantics as noShowOverrides above, but for the cancel block
  // (Candidates → kebab → "Manage Attempts & No-Shows") — map of templateId
  // -> override. No entry means "use the template's own maxCancellations
  // (or the platform default of 3 if the template's never set one)"; 0
  // means unlimited cancellations for just this candidate — the admin's
  // "unblock him" action. See effectiveMaxCancellations in api/sso-handler.js.
  cancelOverrides?: Record<string, number>;
  createdAt: string;
  createdBy?: string;
}

// ── Inbound requests (e.g. from IOE Admin Portal) ───────────────────────────────

export type InboundRequestStatus = "pending" | "moved_to_nudge" | "dismissed";

export interface InboundRequest {
  id: string;
  uid: string;
  candidateName: string;
  candidateEmail: string;
  phase: string;
  batch: string;
  week: string;
  requestedDate: string; // "YYYY-MM-DD"
  status: InboundRequestStatus;
  requestedAt: string;
  requestedBy: string;
  source: string; // e.g. "ioe-portal" — see src/utils/inboundProgramMapping.js
  program?: string; // explicit Program id/name, if the source system ever sends one directly
  notifiedAt?: string | null;
  candidateId?: string | null;
  movedAt?: string | null;
  movedBy?: string;
}

// ── Skills & Programs ─────────────────────────────────────────────────────────

export interface Skill {
  id: string;
  name: string;
  createdAt?: string;
}

// Admin-managed round names offered wherever a round is picked (Schedule
// Interview, Nudge → Candidates, a Program's default round) — replaces the
// old hardcoded DEFAULT_ROUNDS / NUDGE_ROUND_OPTIONS constant lists so a
// name saved once (or typed as "Other…" and used) shows up everywhere,
// with no per-page rework needed to keep multiple lists in sync.
export interface Round {
  id: string;
  name: string;
  createdAt?: string;
}

export interface Program {
  id: string;
  name: string;
  order: number;
  // Auto-filled into Nudge's Template/Round fields when this Program is
  // selected as the filter — still overridable per campaign. Solves having
  // to manually pick a template every time (see src/features/settings/GeneralTab.jsx).
  defaultTemplateId?: string;
  defaultRound?: string;
  createdAt?: string;
}

export interface BlockedDate {
  id: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;   // YYYY-MM-DD — same as startDate for a single blocked day
  reason: string;
  createdBy?: string;
  createdAt?: string;
}

export interface NudgeReminderSettings {
  reminder1DelayDays: number;
  reminder2DelayDays: number;
  sendTime: string; // "HH:mm", 24-hour, Asia/Kolkata
  updatedAt?: string;
  updatedBy?: string;
}

// Self-book/reschedule booking window — same-day booking is never allowed
// (enforced unconditionally, not configurable); cutoffTime decides whether
// tomorrow is still bookable (before it) or closed (at/after it), pushing
// the earliest bookable day to the day after instead. See
// src/utils/selfBookWindow.js (computeSelfBookWindow) for the actual
// date math, shared between client and api/sso-handler.js.
export interface SelfBookCutoffSettings {
  cutoffTime: string; // "HH:mm", 24-hour, Asia/Kolkata
  updatedAt?: string;
  updatedBy?: string;
}

// "Two interviews back-to-back is fine; after that, give the interviewer a
// break before a third gets booked" — see injectConsecutiveBreaks
// (src/utils/interviewerBreaks.js) for the actual enforcement, which turns
// this into synthetic busy windows an interviewer's existing bookings
// produce, so the break period is never offered as a start time at all.
export interface InterviewerBreakSettings {
  afterCount: number;   // consecutive back-to-back interviews before a break kicks in
  breakMinutes: number; // length of that break
  updatedAt?: string;
  updatedBy?: string;
}

// When a panelist must submit feedback (status moves off "scheduled") by —
// see src/utils/feedbackDeadline.js for the actual date math shared by
// every read site (Interviews page's "Feedback Overdue" flag, Interviewer
// Statistics/Vendor Dashboard's overdue counts, and computeInvoice's late-
// feedback pricing). The deadline is always relative to the interview's
// OWN scheduledDate, in IST, same timezone handling as every other
// interview time calculation in this app (see toInterviewDateTime). What
// a LATE submission actually pays is NOT configured here — that's
// LATE_FEEDBACK_OUTCOME's own rate in Pay Rates (per vendor/panelist/
// duration, same as any other outcome), not a single global percentage.
export interface FeedbackDeadlineSettings {
  // Days after the interview's own date the deadline falls on — 0 means
  // "the same day" (e.g. a 6th-dated interview is due by graceTime on the
  // 6th itself).
  graceDays: number;
  graceTime: string; // "HH:mm", 24-hour, IST — e.g. "23:59"
  updatedAt?: string;
  updatedBy?: string;
}

export interface InviteHistoryEntry {
  id: string;
  status: string;
  at: string;
  note?: string;
}

// One entry per admin edit to an already-scheduled Interview — logged to
// interviews/{id}/history. `changes` covers every field touched by that
// single save action (a reschedule that also swaps the panelist is one
// entry with two changes, not two entries).
export interface InterviewFieldChange {
  field: string;
  label: string;
  from: unknown;
  to: unknown;
}

export interface InterviewHistoryEntry {
  id: string;
  changes: InterviewFieldChange[];
  changedBy: string;
  changedByName: string;
  changedAt: string;
  calendarSyncStatus: "synced" | "failed" | "not_applicable";
  calendarSyncError?: string;
  notificationStatus: "sent" | "failed" | "not_applicable";
}

export interface PreInterviewResourceLink {
  id: string;
  label: string;
  url: string;
  type: "instruction" | "reference";
}

export interface PreInterviewResourcesSettings {
  videoGuideLabel?: string;
  videoGuideUrl?: string;
  documents: PreInterviewResourceLink[];
  updatedAt?: string;
  updatedBy?: string;
}

// ── Templates ─────────────────────────────────────────────────────────────────

// "multi_dropdown" is a checkbox-list variant of "dropdown" — same raw
// string[] `options` shape, but the stored/submitted value is a string[]
// (the picked options) instead of a single string.
export type FieldType = "text" | "scored_dropdown" | "dropdown" | "multi_dropdown" | "number" | "boolean";

export interface FieldOption {
  value: string | number;
  label: string;
}

export interface Field {
  id: string;
  label: string;
  type: FieldType;
  options?: FieldOption[];
  required?: boolean;
  weight?: number; // scored_dropdown only — % of 100 for card fields, relative points for domain-level checklists
  placeholder?: string;
}

export type DomainType = "theory" | "coding" | "project" | "resume" | "overall_feedback" | "integrity";

export interface Domain {
  id: string;
  label: string;
  type: DomainType | string;
  enabled?: boolean;
  order?: number;
  domainFields?: Field[];
  cardFields?: Field[];
  weightInVerdict?: number; // % share of the Final Interview Verdict; 0 = excluded (e.g. Interview Integrity)
  defaultCardCount?: number;
}

export interface QuestionBank {
  theory?: string[];
  coding?: string[];
  project?: string[];
  resume?: string[];
}

export interface Template {
  id: string;
  name: string;
  // Lifecycle — controls student-facing visibility only. "active" (or
  // unset, for every template that existed before this field did) is
  // bookable and shows in a candidate's Eligible Interviews / Self Book
  // list; "draft" and "archived" both hide it from students (see me() and
  // resolveSelfBookTarget in api/sso-handler.js) without touching any
  // interview already scheduled/completed on it, or admin-side visibility
  // (Templates page, Nudge, Interviews) — none of that reads this field.
  // "draft" vs "archived" is purely organizational for admins (still being
  // built vs retired); both behave identically to students.
  status?: "active" | "draft" | "archived";
  // Attempt cap (Templates → Lifecycle) — null/unset means unlimited. Only
  // a COMPLETED interview counts toward it (same rule as the attempt-number
  // badges elsewhere; a cancelled/declined retry doesn't burn an attempt).
  // Once reached, the template stops accepting new Self Book bookings
  // (resolveSelfBookTarget in api/sso-handler.js) but existing interviews
  // are untouched. attemptLimitMessage is shown to the candidate in place
  // of the normal "Find Slots" card; falls back to
  // DEFAULT_ATTEMPT_LIMIT_MESSAGE (src/constants/templateAttempts.js) when
  // blank.
  maxAttempts?: number | null;
  attemptLimitMessage?: string;
  // No-show block (Templates → Lifecycle) — unlike maxAttempts, this is ON
  // by default: null/undefined (never configured, or cleared back to
  // "use the default") means the platform default (DEFAULT_NO_SHOW_LIMIT,
  // src/constants/templateAttempts.js) applies, not unlimited. An admin
  // sets this to exactly 0 to opt a template OUT of the no-show block
  // entirely. Counts interviews whose
  // CURRENT status is "no_show" for this candidate+template — so an admin
  // correcting a mis-marked no-show (correctInterviewStatus) automatically
  // lowers the count too, no separate cleanup needed. Once reached, Self
  // Book refuses new bookings (resolveSelfBookTarget in api/sso-handler.js)
  // with noShowBlockedMessage (falls back to DEFAULT_NO_SHOW_BLOCKED_MESSAGE
  // when blank). An admin can grant a specific candidate more chances via
  // Candidate.noShowOverrides without touching this template-wide setting.
  maxNoShows?: number | null;
  noShowBlockedMessage?: string;
  // Cancel block (Templates → Lifecycle) — same on-by-default shape as
  // maxNoShows above: null/undefined means the platform default
  // (DEFAULT_CANCEL_LIMIT, src/constants/templateAttempts.js) applies, not
  // unlimited; exactly 0 opts a template OUT of the block entirely. Counts
  // interviews whose CURRENT status is "cancelled" AND cancelledBy ===
  // "candidate" for this candidate+template — an admin or interviewer
  // cancellation never counts against the candidate. Once reached, Self
  // Book refuses new bookings (resolveSelfBookTarget in api/sso-handler.js)
  // with cancelBlockedMessage (falls back to DEFAULT_CANCEL_BLOCKED_MESSAGE
  // when blank). An admin can grant a specific candidate more chances via
  // Candidate.cancelOverrides without touching this template-wide setting.
  maxCancellations?: number | null;
  cancelBlockedMessage?: string;
  // How many days of slots a Self Book / reschedule invite opens up for
  // this template, from the earliest bookable date (Templates →
  // Lifecycle → "Booking Window"). null/undefined means the platform
  // default (DEFAULT_SELF_BOOK_WINDOW_DAYS, src/constants/templateAttempts.js)
  // applies in "rolling" mode. See effectiveSelfBookWindowDays in
  // api/sso-handler.js. In "fixed" mode (selfBookWindowMode below) this is
  // instead how many days are visible starting from selfBookCycleAnchorWeekday
  // each week — see computeFixedCycleWindow in src/utils/selfBookWindow.js.
  selfBookWindowDays?: number | null;
  // "rolling" (default/unset) = today's original behavior: the window
  // slides forward one day every day, so a student who never books always
  // sees a fresh selfBookWindowDays-sized block starting tomorrow — nothing
  // ever actually closes. "fixed" = the window is pinned to a specific
  // weekday (selfBookCycleAnchorWeekday) and automatically flips to the next
  // occurrence of that weekday once today crosses it, regardless of when
  // the template was turned on or looked at — see computeFixedCycleWindow.
  selfBookWindowMode?: "rolling" | "fixed" | null;
  // 0 (Sun) - 6 (Sat) — which weekday each week's fixed cycle opens on. Only
  // read when selfBookWindowMode === "fixed"; null/undefined there falls
  // back to Sunday (0).
  selfBookCycleAnchorWeekday?: number | null;
  // Whether a completed interview on this template shows its AI Report and
  // its Final Score to the candidate (Templates → Lifecycle) — independent
  // toggles, so a template can hide one without the other (e.g. show the
  // score but keep the AI report back). Unset/true means visible on both —
  // the default, and what every template behaved like before this existed.
  // hiddenScoreMessage is shown in place of whichever is hidden (same note
  // for both, shown once even if both are off) — falls back to
  // DEFAULT_HIDDEN_SCORE_MESSAGE (src/constants/templateAttempts.js) when
  // blank. Never affects the Integrity Score, which is a separate,
  // always-visible feature. See me() in api/sso-handler.js.
  showAiReportToStudent?: boolean;
  showFinalScoreToStudent?: boolean;
  hiddenScoreMessage?: string;
  program?: string;
  domains: Domain[];
  skills?: string[];
  // Hand-picked eligible-interviewer list (Settings → Skill Mapping) —
  // mutually exclusive with `skills` above (picking one clears the other).
  // When set, Self Book restricts to exactly these interviewers instead of
  // skill-matching; see resolveSelfBookTarget in api/sso-handler.js.
  interviewerIds?: string[];
  // Default interview length for this template, in minutes — pre-fills the
  // Duration field wherever an invite/interview is created on this template
  // (still overridable per-booking). Absent on templates created before
  // this existed; every read site falls back to 60.
  durationMinutes?: number;
  // Which panelist-conduct audit rubric (api/_lib/panelistAuditRubrics.js's
  // RUBRICS keys) applies to interviews on this template — set once by an
  // admin (Templates → Lifecycle), chosen from the program/track/duration
  // this template actually represents. Unset means this template never
  // gets a panelist audit generated (nothing to apply). Deliberately a
  // fixed admin choice, not something Claude guesses per interview, since
  // we already know the template with certainty.
  auditRubricKey?: string;
  questionBank?: QuestionBank;
  questionIds?: string[];
  // Link to this template's Interview Guidelines / Format doc (e.g. a Google
  // Drive link) — shown to the interviewer above Questions Asked on the
  // interview they're running. Always read live from the template at render
  // time (never snapshotted onto the interview), so editing/removing it here
  // applies immediately to every interview already scheduled on this template.
  guidelinesDocUrl?: string;
  guidelinesDocLabel?: string;
  createdAt: string;
  updatedAt?: string;
}

// One "version" of a template's scoring rules — stored at
// interviewTemplates/{templateId}/scoringRules/{id}, never edited in place
// once created (see addScoringRuleVersion in src/api/scoringRules.ts). A
// change always creates a NEW version effective from a chosen date forward;
// every version that ever existed stays exactly as it was, which is what
// gives getActiveScoringRule's "whichever version was active on date X" a
// real history to look up instead of one mutable current setting.
export interface ScoringRuleVersion {
  id: string;
  templateId: string;
  // "YYYY-MM-DD" — this version is the active one for every interview
  // completed on or after this date, up until a later version's own
  // effectiveFrom. The version with the latest effectiveFrom <= today is
  // "current"; a version is never deleted, only superseded.
  effectiveFrom: string;
  // null/undefined = finalVerdict is shown as-is, out of 5 (today's
  // behavior everywhere else in the app). A number (e.g. 100) means the
  // Interviews page's Normalized Score column shows finalVerdict scaled to
  // that max instead — purely a display value; finalVerdict itself (the
  // panelist's raw score) is never altered.
  normalizeTo?: number | null;
  // Ordered, non-overlapping ranges evaluated against finalVerdict's
  // PERCENTAGE of 5 (e.g. finalVerdict 3.5 -> 70%) regardless of
  // normalizeTo, so bands stay meaningful even for a template that isn't
  // normalized for display. First matching range wins.
  finalStatusBands: { min: number; max: number; label: string }[];
  createdAt: string;
  createdBy: string;
}

// ── Questions ─────────────────────────────────────────────────────────────────

export type Difficulty = "easy" | "medium" | "hard";

export interface Question {
  id: string;
  text: string;
  suggestedAnswer?: string;
  domainType: DomainType[];
  difficulty?: Difficulty;
  topic?: string;
  skills?: string[];
  templateIds?: string[];
  status: "active" | "archived";
  usageCount?: number;
  createdAt: string;
  updatedAt?: string;
}

export interface AdhocQuestion {
  id: string;
  text: string;
  suggestedAnswer?: string;
  domainType?: DomainType[];
  difficulty?: Difficulty;
  topic?: string;
  skills?: string[];
  status: "pending" | "approved" | "rejected";
  promotedQuestionId?: string;
  reviewedAt?: string;
  reviewedBy?: string;
  // Reason an admin gave when rejecting (mandatory — see handleReject in
  // QuestionsPage.jsx). Absent on anything rejected before this existed.
  rejectionReason?: string;
  // The question text as actually approved — an admin can edit the
  // interviewer's original submission before approving it (see
  // handleApprove), so this can differ from `text` above (the original
  // submission, never overwritten). Lets the Review Queue history show
  // both the "before" (text) and "after" (approvedText) when they diverge.
  approvedText?: string;
  createdAt: string;
  interviewId?: string;
  candidateId?: string;
  interviewerId?: string;
  // Snapshotted from the source interview at submission time — see
  // createAdhocQuestion's caller in InterviewQuestions.jsx. Absent on
  // ad-hoc questions submitted before this existed.
  interviewerName?: string | null;
  templateId?: string | null;
  templateName?: string | null;
  round?: string | null;
}

export interface QuestionFilters {
  domainType?: string;
  difficulty?: string;
  skill?: string;
  status?: string;
}

// ── Interviews ────────────────────────────────────────────────────────────────

export interface FeedbackDomainState {
  cards?: Record<string, unknown>[];
  [key: string]: unknown;
}

export interface Feedback {
  domains?: Record<string, FeedbackDomainState>;
  overallRecommendation?: string;
  comments?: string;
  submittedAt?: string;
  importedFromSheet?: boolean;
  finalVerdict?: number | null;
  scoreIncomplete?: boolean;   // partially completed with unrated verdict sections (in-app or sheet import), so finalVerdict is left null
  missingSections?: string[];  // labels of those sections
  integrityScore?: number; // 0–5, see computeIntegrityScore in utils/templateEngine.js
  [key: string]: unknown;
}

export type InterviewStatus =
  | "pending_acceptance"
  | "scheduled"
  | "completed"
  | "partially_completed"
  | "no_show"
  | "dropped_off"
  | "cancelled"
  | "declined";

export interface AiReportCompetency {
  name: string;
  assessment: string;
  observations: string;
}

export interface AiReportNextStep {
  title: string;
  description: string;
}

export interface AiCandidateReport {
  decision: "retake_tests" | "retake_interview" | "move_forward";
  decisionLabel: string;
  summary: string;
  competencies: AiReportCompetency[];
  reasons: string[];
  positiveObservations: string[];
  recommendation: string;
  nextSteps: AiReportNextStep[];
  generatedAt: string;
}

export interface PanelistAuditFinding {
  issue: string;
  quote: string;
  timestamp: string;
}

export interface PanelistAuditRemark {
  area: string;
  whatHappened: string;
  severity: "good" | "fix" | "critical";
  remark: string;
}

export interface PanelistAuditNextStep {
  action: string;
  example: string;
}

// Audits the PANELIST'S CONDUCT of an interview — completely separate from
// AiCandidateReport above, which assesses the candidate. See
// api/_lib/panelistAuditReport.js / panelistAuditRubrics.js. Generated
// automatically once a completed interview's transcript is ready AND its
// template has an auditRubricKey assigned (see Template.auditRubricKey
// below); a manual "Generate Panelist Audit" admin action exists as a
// safety-net retry, not the primary path.
export interface PanelistAuditReport {
  rubricKey: string;
  rubricLabel: string;
  verdict: "good_to_continue" | "continue_after_feedback" | "not_yet_pause_solo";
  verdictReason: string;
  criticalFindings: PanelistAuditFinding[];
  checkRecordingItems: string[];
  remarks: PanelistAuditRemark[];
  wrongAnswersPassed: string[];
  strengths: string[];
  nextSteps: PanelistAuditNextStep[];
  // The only part of this report shown to the panelist themselves (see
  // PanelistAuditModal.jsx) — everything else above is admin-only review
  // detail, same distinction the source spec itself draws between an
  // internal audit and the "ready-to-send message for the panelist".
  finalMessage: string;
  generatedAt: string;
}

export interface Interview {
  id: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string;
  // Snapshotted from Candidate.uid (Academy's own student identifier, e.g.
  // "STU-2024-001") at creation time — same denormalization as
  // candidateName/candidateEmail above, added later so it's absent on
  // interviews created before this existed. See withCandidateUid in
  // api/interviews.ts and backfillCandidateUidOnce for historical rows.
  candidateUid?: string;
  interviewerId: string;
  interviewerEmail: string;
  interviewerName?: string;
  // Snapshotted from the interviewer's own vendor membership (User.vendorId)
  // at write time — lets the Vendor Dashboard's Firestore security rules
  // check this directly against a vendor contact's own vendorContactFor
  // without a second cross-document lookup in the rule itself. See
  // withVendorId in api/interviews.ts and backfillVendorIdOnce for
  // historical rows; null/absent for in-house (non-vendor) interviewers.
  vendorId?: string | null;
  templateId?: string;
  templateName?: string;
  // Set to "self_book" when this interview was created by confirmSelfBooking
  // (src/services/booking.service.js) — i.e. the candidate booked and
  // auto-confirmed it themselves from the Student Dashboard, with no admin
  // review step. Absent for admin-scheduled and admin-confirmed Nudge
  // bookings. Used by the Interviews page's "Booked via" filter/badge.
  bookingSource?: "self_book";
  // Snapshotted from the template's own Program assignment (Template.program
  // -> Program.id/name, see src/api/programs.ts) at creation time — lets a
  // direct-Firestore reader (e.g. Academy Nexus) filter on an exact program
  // name instead of guessing "is this an Academy interview" from the
  // template's own display name, which templates aren't required to match
  // (e.g. "Frontend Development" belongs to the Academy program without
  // being named "Academy ..."). See withProgramInfo in api/interviews.ts
  // and backfillProgramInfoOnce for historical rows.
  programId?: string;
  programName?: string;
  scheduledDate: string;
  scheduledTime: string;
  // Minutes. Absent on interviews created before this field existed —
  // every read site falls back to 60 (iv.duration || 60), which matches
  // what those interviews were actually run at.
  duration?: number;
  round?: string;
  status: InterviewStatus;
  // Mandatory whenever status is "partially_completed" (see
  // markInterviewPartiallyCompleted in api/interviews.ts) — the
  // interviewer-supplied reason the interview wasn't fully completed,
  // carried through to admin views and the Download Feedback export for
  // payment reconciliation / audit purposes.
  partialCompletionReason?: string;
  // Mandatory whenever status is "dropped_off" (see markInterviewDroppedOff
  // in api/interviews.ts) — distinct from a no-show (the candidate never
  // joined at all) and from partially_completed (there's always a real,
  // if incomplete, evaluation). A drop-off is "they joined, then left
  // before there was enough to call it a real evaluation" — unlike
  // partially_completed, `feedback` is OPTIONAL here: present only when the
  // interviewer used the feedback form's own "Save as Candidate Drop-Off"
  // button to carry across whatever they'd filled in before the candidate
  // left, absent for the plain "nothing to evaluate" case.
  dropOffReason?: string;
  // "YYYY-MM-DD", IST — set by reopenNoShowInterview/
  // reopenCancelledInterview/reopenDroppedOffInterview (api/interviews.ts)
  // to the reopen date, whenever any of them resets status back to
  // "scheduled". isFeedbackOverdue/isFeedbackLate (utils/feedbackDeadline.js)
  // use this instead of scheduledDate once set, so a feedback deadline tied
  // to the interview's original (possibly long-past) date doesn't brand a
  // reopened interview "overdue" the instant it's reopened, or a promptly-
  // submitted feedback afterward as "late" through no fault of the panelist.
  feedbackDeadlineBaseDate?: string;
  // Set when an admin overrides the status after auditing the recording/
  // transcript — e.g. a panelist marked "Completed" but the call only ran
  // a few minutes before the candidate dropped (see correctInterviewStatus
  // in api/interviews.ts). Distinct from partialCompletionReason/
  // declineReason, which are set by the interviewer themselves in the
  // normal flow — this one is always an after-the-fact admin correction.
  auditCorrectionReason?: string;
  auditCorrectedAt?: string;
  // Set whenever an interviewer declines an admin-scheduled interview (see
  // handleDecline in InterviewDetail.jsx) — shown to admins on the
  // Interviews page so a decline isn't just a silent status flip with no
  // context, and to guide reassigning a different interviewer.
  declineReason?: string;
  // Set on a declined interview once an admin reassigns it to someone else
  // via "Reassign Interviewer" (InterviewsPage.jsx) — points at the NEW
  // interview doc created for the new interviewer. The declined doc itself
  // is otherwise left untouched (status/declineReason stay exactly as the
  // original interviewer left them), so their own decline stays a
  // permanent, accurate record rather than being overwritten in place.
  reassignedTo?: string;
  // The inverse — set on the newly-created interview, pointing back at the
  // declined one it was reassigned from.
  reassignedFrom?: string;
  // Set whenever an interview is cancelled with a reason attached — either
  // the interviewer cancelling their own scheduled interview directly (see
  // handleCancelInterview in InterviewDetail.jsx) or an admin cancelling
  // from the Interviews page (see handleCancel there). Shown next to the
  // status badge once status is "cancelled", same as partialCompletionReason/
  // declineReason are for their own statuses.
  cancelReason?: string;
  cancelledBy?: "interviewer" | "admin" | "candidate";
  // Admin-cancel only (set via the Cause picker in InterviewsPage.jsx's
  // cancel modal) — distinguishes an admin cancelling because OF the
  // candidate (e.g. candidate asked to cancel through admin) from an admin
  // cancelling for an admin/panelist-side reason. "candidate_issue" counts
  // toward the candidate's own cancel limit exactly like a direct
  // candidate cancellation does (see candidateBlocking.js/
  // candidateTemplateStatus.js); "admin_issue" does not, same as today's
  // plain admin cancel, and triggers the same same-slot reassignment
  // attempt an interviewer cancellation does (see
  // src/utils/interviewReassignment.js). Absent on interviewer/candidate
  // cancellations and on interviews cancelled before this existed.
  cancelCause?: "admin_issue" | "candidate_issue";
  // Set whenever this interview's interviewerId got swapped to a different,
  // available interviewer at the same slot instead of actually cancelling
  // it (see attemptReassignment in src/utils/interviewReassignment.js) —
  // status stays "scheduled" through this, cancelReason/cancelledBy are
  // never set, and the candidate is never notified. Lightweight markers for
  // the admin-only "Reassigned" badge (InterviewsPage.jsx); the full event
  // (who/when/why) is logged in this interview's own history subcollection
  // (logInterviewHistory/getInterviewHistory) same as a manual reassign.
  reassignedCount?: number;
  lastReassignedFromName?: string;
  lastReassignedToName?: string;
  lastReassignedAt?: string;
  lastReassignReason?: string;
  // Set by the student themselves via "Request Reschedule" on the Student
  // Dashboard (POST /api/sso/interviews/request-reschedule in
  // api/sso-handler.js) — surfaced on the Interviews page next to the
  // status badge and via the "Reschedule Requested" quick filter/sidebar
  // badge (see useRescheduleRequestedInterviews). An admin flips
  // rescheduleRequested back to false via "Approve Reschedule"
  // (handleApproveReschedule in InterviewsPage.jsx), which sets
  // rescheduleApproved below — the reason/requestedAt are deliberately left
  // in place (not cleared) so the row keeps showing that this interview was
  // once flagged, in whatever status it's in by then, instead of that
  // history disappearing the moment it's approved.
  rescheduleRequested?: boolean;
  rescheduleRequestReason?: string | null;
  rescheduleRequestedAt?: string | null;
  rescheduleRequestResolvedAt?: string | null;
  // Set once an admin approves a reschedule request — the interview is
  // actually cancelled at that point (Calendar event removed, slot freed,
  // interviewer notified; see handleApproveReschedule in InterviewsPage.jsx),
  // with this flag + cancelReason left in place so it's clearly
  // distinguishable from a plain admin/interviewer cancellation.
  rescheduleApproved?: boolean;
  rescheduleApprovedAt?: string | null;
  // Set on the OLD cancelled interview once the candidate actually books
  // their new slot (see linkRescheduledInterview in api/interviews.ts,
  // called from handleConfirmBooking in CandidateSchedulingTab.jsx) —
  // points at the NEW interview doc. No reciprocal field on the new one:
  // it never happened, so there's nothing for the new record to reference
  // back to.
  rescheduledTo?: string;
  candidateJoined?: boolean;
  attendanceMarkedAt?: string;
  questionsAsked?: (string | { questionId: string })[];
  questionRemarks?: Record<string, string>;
  feedback?: Feedback;
  feedbackDraft?: (Record<string, unknown> & { savedAt: string }) | null;
  // Computed ONCE, at the same moment feedback.finalVerdict is finalized
  // (completeInterview in api/interviews.ts), from whichever ScoringRule
  // version was active that day for this interview's template — never
  // recomputed afterward, even if the template's rules change later. This
  // is deliberate: an interview scored 3 months ago must keep showing
  // whatever its own rules said at the time, not get silently reinterpreted
  // under today's rules. finalVerdict itself (the panelist's raw out-of-5
  // score) is never touched by any of this.
  normalizedScore?: number | null;
  finalStatus?: string | null;
  // Which version produced the two fields above — lets an admin trace
  // exactly which rule was in force, even long after that version is no
  // longer the active one. Absent entirely when no ScoringRule exists yet
  // for the template (normalizedScore/finalStatus are also absent then).
  scoringRuleVersionId?: string;
  scoringComputedAt?: string;
  meetLink?: string;
  eventId?: string;
  // Set whenever scheduleInterviewMeet's Apps Script call reports it
  // couldn't grant the interviewer co-host/host-management access on the
  // Calendar event — surfaced on the Interviews page's Meet column so an
  // admin can go grant it by hand, since nothing retries this automatically.
  hostManagementWarning?: string;
  transcriptUrl?: string;
  meetingRecordingUrl?: string;
  recallBotId?: string;
  aiReport?: AiCandidateReport;
  panelistAudit?: PanelistAuditReport;
  // Set true whenever an interview is marked completed (see
  // markInterviewCompleted in api/interviews.ts); the Apps Script sweep
  // queries on this instead of scanning every completed interview, and
  // flips it back to false once a report is generated or it gives up after
  // a few days with no recording/transcript ever showing up.
  aiReportPending?: boolean;
  aiReportPendingSince?: string;
  // Snapshotted from the candidate at scheduling time — stale once the
  // candidate record changes. The Interviewer Portal prefers a live lookup
  // via candidateId instead (see InterviewDetail.jsx); these remain as a
  // fallback for legacy/imported interviews with no resolvable candidateId.
  roleAppliedFor?: string;
  resumeLink?: string;
  // Admin-managed, editable any time after scheduling — shown to the
  // interviewer alongside the Meet link and Resume, in order (Assignment 1,
  // Assignment 2, ...). Plain URLs; display order IS the label.
  assignmentLinks?: string[];
  reminder24hSentAt?: string;
  reminder1hSentAt?: string;
  nextNudgeAt?: string | null;
  nudgeCount?: number;
  importedFromSheet?: boolean;
  archived?: boolean;
  archivedAt?: string | null;
  // Admin who created this interview (uid) — used to route admin-facing
  // email notifications (e.g. "interviewer accepted") to just that admin
  // instead of every admin. Absent for legacy/imported interviews.
  createdBy?: string;
  createdAt: string;
  updatedAt?: string;

  // ── Partial completion → Reschedule & Resume (REMOVED — read-only now) ────
  // "Reschedule & Resume" no longer exists as an action (a Partially
  // Completed interview is never carried forward — "Schedule a Meet"
  // creates a totally fresh, unlinked interview instead). These fields are
  // kept only so historical records resumed before the removal still
  // display correctly (InterviewDetail.jsx, InterviewsPage.jsx's "Resumed
  // by"/"Continues ... session" badges) — nothing writes them anymore.
  //
  // Was set on the NEW interview record created by "Reschedule & Resume" —
  // true whenever that record picked up where an earlier Partially
  // Completed interview left off, so every view could tell it apart from
  // an ordinary interview — most importantly so a finished "Completed"
  // there was never confused with a normal full interview for payment
  // purposes.
  resumedFromPartial?: boolean;
  // Points back at the Partially Completed interview this one continues.
  // That original record is left completely untouched (status, feedback,
  // partialCompletionReason all stay exactly as the first panelist left
  // them, as its own permanent row) — this is purely a cross-link so either
  // side can be navigated to from the other, same pattern as
  // reassignedFrom/reassignedTo above.
  resumedFromInterviewId?: string;
  // The inverse — set on the ORIGINAL Partially Completed interview once
  // it's resumed, pointing forward at the new record that continued it.
  resumedAsInterviewId?: string;
  // Legacy — interviews resumed before Reschedule & Resume was changed to
  // create a new record instead of overwriting this one in place hold their
  // prior sessions' history here (oldest first: interviewer, schedule,
  // Meet/recording links, the reason it stopped). No longer written by new
  // resumes (see resumedFromInterviewId instead), kept only so old records
  // still render correctly.
  priorSessions?: PriorInterviewSession[];
  // Domain ids that already had data in the interview this one resumed —
  // DynamicFeedbackForm renders exactly these read-only, so a later
  // panelist can't edit what an earlier one already submitted, while still
  // filling in the remaining sections on the same form. Cleared (or simply
  // absent) on a normal, never-resumed interview.
  feedbackLockedDomains?: string[];
}

export interface PriorInterviewSession {
  interviewerId: string;
  interviewerName?: string;
  interviewerEmail?: string;
  scheduledDate?: string;
  scheduledTime?: string;
  duration?: number;
  meetLink?: string;
  eventId?: string;
  meetingRecordingUrl?: string;
  transcriptUrl?: string;
  // Why THIS session ended without finishing — the same value that was on
  // partialCompletionReason at the time it was archived.
  partialCompletionReason?: string;
  // When this session was archived (i.e. when the NEXT resume happened).
  endedAt: string;
}

// ── Notifications ─────────────────────────────────────────────────────────────

export interface AppNotification {
  id: string;
  type: string;
  recipientId: string;
  recipientEmail: string;
  interviewId?: string;
  candidateName?: string;
  message?: string;
  status: "unread" | "read";
  createdAt: string;
}

// ── Availability ──────────────────────────────────────────────────────────────

export interface AvailabilitySlot {
  id: string;
  date: string;
  time: string;
  isBooked: boolean;
  interviewId?: string | null;
  inviteId?: string;
  // Set on every raw slot a candidate's booking consumed (a longer
  // interview can span more than one), so rejecting/resending/deleting
  // that invite can find and free all of them, not just the one clicked —
  // see bookSlotForCandidate / freeSlotsHeldByInvite in api/scheduling.ts
  // and api/availability.ts.
  heldByInviteId?: string | null;
  bookedAt?: string;
  flagged?: boolean;
}

export interface AvailableSlot {
  slotId: string;
  interviewerId: string;
  interviewerName: string;
  interviewerEmail: string;
  date: string;
  time: string;
  isBooked: boolean;
}

// A block of real, current time an interviewer is committed to, computed
// live from their actual interviews (see getInterviewerBusyWindows in
// api/availability.ts) rather than a flag any scheduling path has to
// remember to set — so it's correct no matter how the interview was
// created (manual, nudge, import) or later changed (reschedule/cancel).
export interface BusyWindow {
  date: string;
  startMin: number;
  endMin: number;
}

// ── Scheduling ────────────────────────────────────────────────────────────────

export type ScheduleInviteStatus =
  | "sent"
  | "otp_verified"
  | "pending_confirmation"
  | "confirmed"
  | "cancelled";

export interface ScheduleInvite {
  id: string;
  candidateId?: string;
  candidateUid?: string;
  candidateEmail: string;
  candidateName?: string;
  templateId?: string;
  templateName?: string;
  round?: string;
  program?: string;
  programName?: string;
  dateRangeStart?: string;
  dateRangeEnd?: string;
  // Minutes — chosen by the admin when sending the nudge (30/60/90/custom),
  // carried into the invite email, and applied to the Interview created once
  // the candidate's booking is confirmed. Absent on invites sent before this
  // field existed; every read site falls back to 60.
  duration?: number;
  // Optional "HH:MM" (24-hour) bounds — when set, the candidate scheduling
  // page only offers a panelist's slots whose start time falls within this
  // window, even if the panelist submitted availability outside it (e.g. an
  // admin restricting bookings to business hours while a panelist happens
  // to have late-evening slots on file). Unset means no restriction.
  timeRangeStart?: string;
  timeRangeEnd?: string;
  // Optional explicit panelist restriction — when set (non-empty), the
  // candidate scheduling page only ever shows slots from these interviewers,
  // regardless of their profile's Skills or anything else. When absent, every
  // active interviewer's slots are eligible. Replaces the old model where an
  // interviewer's own templateIds field silently gated their eligibility per
  // campaign — that was error-prone (an interviewer with no templates
  // assigned meant zero candidates ever saw their availability, with no
  // visible reason why) and is no longer consulted for this at all.
  interviewerIds?: string[] | null;
  // Set once an admin has been emailed that this candidate had zero
  // bookable slots after duration/time-window filtering — guards against
  // re-notifying every time the candidate reloads the scheduling page.
  noSlotsNotifiedAt?: string | null;
  inviteToken: string;
  expiryHours?: number;
  status: ScheduleInviteStatus;
  sentAt?: string;
  expiresAt?: string;
  sentBy?: string;
  bookedSlotId?: string;
  bookedInterviewerId?: string;
  bookedDate?: string;
  bookedTime?: string;
  bookedAt?: string;
  interviewId?: string;
  // Set when this invite is a candidate-initiated reschedule (see
  // handleRequestReschedule in StudentDashboardPage.jsx / resolveSelfBookTarget
  // in api/sso-handler.js) — points at the OLD interview being replaced, so
  // confirming this booking knows to cancel that one and link the two
  // together (see confirmSelfBooking in src/services/booking.service.js).
  replacingInterviewId?: string | null;
  // Set when an admin rejects a candidate's booked slot (see Pending
  // Confirmations on the Nudge > Candidates tab) — the reason they typed,
  // also emailed to the candidate verbatim inside a fixed template.
  rejectionReason?: string;
  // Automated reminder tracking
  nudgeCount?: number;
  reminder1SentAt?: string | null;
  reminder2SentAt?: string | null;
  noResponseFlaggedAt?: string | null;
  updatedAt?: string;
  createdAt: string;
}

export interface OtpVerification {
  id: string;
  inviteToken: string;
  otp: string;
  used: boolean;
  createdAt: string;
}
