import { getDb } from "./_lib/firebaseAdmin.js";
import { randomToken } from "./_lib/ssoSession.js";
import { createSession, exchangeTokenForSession } from "./_lib/ssoExchange.js";
import { setSessionCookies, clearSessionCookies, getValidSession, requireCsrf } from "./_lib/ssoSession.js";
import { sendWhatsAppOtp } from "./_lib/whatsapp.js";
import { sendSmsOtp } from "./_lib/sms.js";
import {
  DEFAULT_ATTEMPT_LIMIT_MESSAGE, DEFAULT_HIDDEN_SCORE_MESSAGE,
  DEFAULT_NO_SHOW_LIMIT, DEFAULT_NO_SHOW_BLOCKED_MESSAGE,
  DEFAULT_CANCEL_LIMIT, DEFAULT_CANCEL_BLOCKED_MESSAGE,
  DEFAULT_SELF_BOOK_WINDOW_DAYS,
} from "../src/constants/templateAttempts.js";
import { computeSelfBookWindow, computeFixedCycleWindow, DEFAULT_SELF_BOOK_CUTOFF_TIME } from "../src/utils/selfBookWindow.js";

// Every /api/sso/* route, consolidated into one function — Vercel's Hobby
// plan caps a deployment at 12 Serverless Functions, and the 7 separate SSO
// files (accounts/token, accounts/callback, callback, me, logout,
// otp/request, otp/verify) pushed this project's total to 14, which is
// what made the "mobile-number login" deployment fail outright.
//
// This is a plain literal file, not a [...path] bracket route — Vercel's
// Next.js-style dynamic function-route convention isn't honored for this
// project's (Vite) framework preset, so a bracket file silently became
// unreachable (every request fell through to the SPA shell instead).
// vercel.json instead rewrites each friendly /api/sso/* path here with a
// ?route= query param, which this dispatches on.

const SECURE = process.env.NODE_ENV === "production";

// How much longer, past an invite's own expiresAt, a candidate can still
// book it from the authenticated Student Dashboard (Slot Overview tab)
// even after the emailed/magic link itself would call it expired — the
// link has no server-side enforcement of its own, so this is the one place
// that actually draws a hard line. After this, the invite is dropped from
// /me's pendingInvites (so it stops showing as bookable) and selfBook stops
// treating it as still-open (so "Find Slots" starts a fresh one instead of
// being stuck on a dead invite forever).
const BOOKING_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
function isPastGrace(invite) {
  return !!invite.expiresAt && new Date(invite.expiresAt).getTime() + BOOKING_GRACE_MS < Date.now();
}

// A per-candidate exception to a template's own attempt cap (set on
// Candidates → kebab → "Manage Attempts"), for the rare case where one
// specific candidate genuinely needs a different limit than everyone else
// on that template — an escalated extra attempt, or none at all — without
// touching the template's own setting. candidate.attemptOverrides is a
// map of templateId -> override:
//   - no entry at all        -> use the template's own maxAttempts
//   - 0                      -> unlimited for THIS candidate regardless
//                                of what the template says
//   - a positive integer     -> THIS candidate's personal cap for that
//                                template, replacing the template's own
// Returns null for "no cap" either way, otherwise the number to compare
// attemptsUsed against.
function effectiveMaxAttempts(templateMaxAttempts, override) {
  if (override === 0) return null;
  if (typeof override === "number" && override > 0) return override;
  return templateMaxAttempts ?? null;
}

// Same shape as effectiveMaxAttempts above, but the no-show block is ON by
// default — a template whose maxNoShows is null/undefined (never touched,
// or explicitly cleared back to "use the default") still enforces
// DEFAULT_NO_SHOW_LIMIT, rather than being unlimited the way a blank
// maxAttempts is. An admin opts a template OUT entirely by setting
// maxNoShows to exactly 0; candidate.noShowOverrides works exactly like
// attemptOverrides (0 = unlimited for just this candidate — the
// "unblock them" action; a positive integer = their personal cap).
function effectiveMaxNoShows(templateMaxNoShows, override) {
  if (override === 0) return null;
  if (typeof override === "number" && override > 0) return override;
  if (templateMaxNoShows === 0) return null;
  if (typeof templateMaxNoShows === "number" && templateMaxNoShows > 0) return templateMaxNoShows;
  return DEFAULT_NO_SHOW_LIMIT;
}

// Same shape as effectiveMaxNoShows above, but for the candidate cancelling
// their own booking repeatedly — on by default (DEFAULT_CANCEL_LIMIT), an
// admin opts a template OUT entirely by setting maxCancellations to exactly
// 0, and candidate.cancelOverrides works exactly like noShowOverrides (0 =
// unlimited for just this candidate — the "unblock them" action; a
// positive integer = their personal cap).
function effectiveMaxCancellations(templateMaxCancellations, override) {
  if (override === 0) return null;
  if (typeof override === "number" && override > 0) return override;
  if (templateMaxCancellations === 0) return null;
  if (typeof templateMaxCancellations === "number" && templateMaxCancellations > 0) return templateMaxCancellations;
  return DEFAULT_CANCEL_LIMIT;
}

// How many days of slots a Self Book / reschedule invite opens up for this
// template, from the earliest bookable date — see
// DEFAULT_SELF_BOOK_WINDOW_DAYS. Unlike the no-show limit, there's no
// per-candidate override here (Manage Attempts only ever covers attempt/
// no-show caps) — it's purely a per-template admin setting.
function effectiveSelfBookWindowDays(templateWindowDays) {
  if (typeof templateWindowDays === "number" && templateWindowDays > 0) return templateWindowDays;
  return DEFAULT_SELF_BOOK_WINDOW_DAYS;
}

// Picks between the two window shapes (see src/utils/selfBookWindow.js) for
// whichever mode this template is in. "fixed" mode's dateRangeEnd never
// moves with `now` the way "rolling" mode's does — that's the whole point.
function computeTemplateSelfBookWindow(template, now, cutoffTime) {
  if (template?.selfBookWindowMode === "fixed") {
    const anchorWeekday = typeof template.selfBookCycleAnchorWeekday === "number" ? template.selfBookCycleAnchorWeekday : 0;
    const windowDays = effectiveSelfBookWindowDays(template.selfBookWindowDays);
    const { cycleStart, dateRangeStart, dateRangeEnd, closed, nextCycleStart } = computeFixedCycleWindow(now, anchorWeekday, windowDays, cutoffTime);
    return { cycleStart, dateRangeStart, dateRangeEnd, closed, nextCycleStart };
  }
  const { earliestDate, todayIso } = computeSelfBookWindow(now, cutoffTime);
  const windowDays = effectiveSelfBookWindowDays(template?.selfBookWindowDays);
  const dateRangeEnd = new Date(new Date(earliestDate + "T00:00:00+05:30").getTime() + windowDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  // Rolling mode has no earlier "cycle" to reveal, but same-day booking is
  // still never allowed — today itself sits right before dateRangeStart,
  // so cycleStart = today (not dateRangeStart) gets the picker to show it
  // as a disabled placeholder too, same treatment as fixed mode's elapsed
  // days, instead of the date strip just silently starting at "Tomorrow".
  return { cycleStart: todayIso, dateRangeStart: earliestDate, dateRangeEnd, closed: false, nextCycleStart: null };
}

export default async function handler(req, res) {
  const route = String(req.query.route || "");

  try {
    switch (route) {
      case "accounts/token":    return await accountsToken(req, res);
      case "accounts/callback": return await accountsCallback(req, res);
      case "callback":          return await backendCallback(req, res);
      case "me":                return await me(req, res);
      case "logout":            return await logout(req, res);
      case "otp/request":       return await otpRequest(req, res);
      case "otp/verify":        return await otpVerify(req, res);
      case "profile/resume":    return await updateResume(req, res);
      case "interviews/self-book-start": return await selfBookStart(req, res);
      case "interviews/self-book": return await selfBook(req, res);
      default:                  return res.status(404).json({ error: "not_found" });
    }
  } catch (err) {
    console.error(`sso/${route} error:`, err);
    return res.status(500).json({ error: "internal_error" });
  }
}

// ── POST /api/sso/accounts/token ───────────────────────────────────────────
// Server-to-server endpoint Forms calls to mint a one-time login token.
const tokenRateLimitState = new Map();
function underTokenRateLimit(ip) {
  const now = Date.now();
  const entry = tokenRateLimitState.get(ip);
  if (!entry || now - entry.windowStart > 60_000) { tokenRateLimitState.set(ip, { count: 1, windowStart: now }); return true; }
  entry.count++;
  // This is a server-to-server call from Forms, already gated by the API
  // key check above — the cap here is just a backstop against a runaway
  // bug, not abuse prevention. 30/min serialized every student sign-in
  // through one shared limit (Forms calls this from one backend IP), so a
  // mass-login wave of 2,000+ students would 429 almost everyone. Raised
  // to give real headroom while still catching a genuine runaway loop.
  return entry.count <= 600;
}
// TEMPORARY — logs every real call Forms makes to accountsToken, AND every
// callback exchange attempt (accountsCallback/backendCallback) whether it
// succeeds or fails, to its own Firestore collection — so the whole
// mint-token -> redirect -> exchange chain is diagnosable directly from the
// Firebase console (filter by candidateId/userId) instead of needing Forms'
// own server logs, which aren't available to us. Safe to remove once the
// integration is confirmed working end to end.
async function logTokenAttempt(db, fields) {
  // Mirror to Vercel runtime logs (`vercel logs`) so the outcome is readable
  // without Firestore console access. Never includes the API key itself.
  console.log("[sso-token]", JSON.stringify({ outcome: fields.outcome, userId: fields.userId, candidateId: fields.candidateId, rawBody: fields.rawBody }));
  try {
    await db.collection("ssoTokenRequestLog").add({ at: new Date().toISOString(), ...fields });
  } catch { /* never let logging break the real response */ }
}

async function accountsToken(req, res) {
  const db = getDb();
  if (req.method !== "POST") {
    await logTokenAttempt(db, { outcome: "method_not_allowed", method: req.method });
    return res.status(405).json({ error: "method_not_allowed" });
  }
  const apiKey = req.headers["x-api-key"];
  const keyMatches = !!apiKey && !!process.env.FORMS_SSO_API_KEY && apiKey === process.env.FORMS_SSO_API_KEY;
  if (!keyMatches) {
    await logTokenAttempt(db, {
      outcome: "unauthorized",
      apiKeyReceived: apiKey ? `${apiKey.slice(0, 6)}…(len ${apiKey.length})` : null,
      contentType: req.headers["content-type"] || null,
      rawBody: typeof req.body === "object" ? JSON.stringify(req.body) : String(req.body || ""),
    });
    return res.status(401).json({ error: "unauthorized" });
  }
  const ip = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (!underTokenRateLimit(ip)) {
    await logTokenAttempt(db, { outcome: "rate_limited", ip });
    return res.status(429).json({ error: "rate_limited" });
  }

  const userId = String(req.body?.user_id || "").trim();
  if (!userId) {
    await logTokenAttempt(db, {
      outcome: "invalid_parameter",
      contentType: req.headers["content-type"] || null,
      rawBody: typeof req.body === "object" ? JSON.stringify(req.body) : String(req.body || ""),
    });
    return res.status(400).json({ error: "invalid_parameter", message: "user_id is required." });
  }

  // Duplicate candidate records for the SAME student (added twice, e.g. by
  // two separate bulk uploads) used to make every step below fail — each
  // one demanded exactly ONE match, so 2 matches was treated as "not
  // registered" and Forms redirected back with no token (sso_error=
  // missing_token). Mirrors the mobile-OTP fix (447532b): when more than
  // one record matches, prefer one that actually has templates assigned.
  const pickOne = (docs) => docs.length === 0 ? null
    : docs.length === 1 ? docs[0]
    : docs.find(d => (d.data().templateIds || []).length > 0) || docs[0];

  const snap = await db.collection("candidates").where("uid", "==", userId).get();
  let candidate = pickOne(snap.docs);
  let fallbackUsed = false;
  // A genuinely unregistered student (the common case Forms actually hits
  // at volume — whole cohorts not yet added) used to fail EVERY fallback
  // below, each of which re-ran its own full `candidates` collection scan:
  // up to 3 full reads back to back (loose-uid, phone, email) before
  // concluding "not found". On a large collection that's slow enough to
  // blow past Forms' own call timeout, which they then report to us as a
  // 502 ("CLIENT_BACKEND_TOKEN_FETCH_FAILED") even though this endpoint
  // itself returns a clean 200 — just too slowly. Fetched lazily (only
  // candidates whose exact-uid lookup above already missed need it at
  // all) and cached here so every fallback below reuses the SAME one read.
  let allCandidatesSnap = null;
  async function getAllCandidates() {
    if (!allCandidatesSnap) allCandidatesSnap = await db.collection("candidates").get();
    return allCandidatesSnap;
  }
  // Firestore's "==" is exact — a UID saved with invisible leading/trailing
  // whitespace, or differing only in case, looks identical to an admin on
  // screen but silently never matches here. Only runs on the already-slow
  // not-found path (never the common case), and only trusts the fallback
  // when it resolves to exactly one candidate, same as the exact match.
  if (!candidate) {
    const allSnap = await getAllCandidates();
    const loose = allSnap.docs.filter(d => (d.data().uid || "").trim().toLowerCase() === userId.toLowerCase());
    if (loose.length > 0) { candidate = pickOne(loose); fallbackUsed = true; }

    // Name/UID swapped on save (e.g. a CSV whose columns were mis-mapped):
    // the student's real Forms user_id sits in `name` and their name in
    // `uid`. The admin Candidates page silently displays these swapped back
    // (see isSwapped in CandidatesPage.jsx), so an admin sees the right UID
    // on screen while this lookup — which reads the real `uid` field —
    // never matches. Match on `name` too, and repair the record the same
    // way the admin "Fix: Swap Name ↔ UID" action does, so every later
    // login takes the fast exact-uid path.
    if (!candidate) {
      const swapped = allSnap.docs.filter(d => (d.data().name || "").trim().toLowerCase() === userId.toLowerCase());
      if (swapped.length > 0) {
        candidate = pickOne(swapped);
        fallbackUsed = true;
        const old = candidate.data();
        await candidate.ref.update({ uid: userId, name: old.uid || old.name }).catch(() => {});
        await logTokenAttempt(db, { outcome: "success_via_swapped_name_uid_healed", userId, candidateId: candidate.id });
      }
    }
  }
  // Some candidates' stored uid is simply the WRONG value, not a
  // formatting slip — confirmed by cases where editing a candidate's uid
  // to exactly match this log's userId made login work immediately.
  // Forms' own user_id is a UUID tied to the student's Accounts login,
  // which an admin has no way to know when typing a uid in by hand. Phone
  // number is far more likely to agree across both systems, so it's tried
  // as a last resort — matched on the last 10 digits only, to ignore
  // country-code/formatting differences — and the candidate's uid is
  // self-healed to the correct value so this candidate never needs this
  // fallback again.
  let healedUid = false;
  if (!candidate) {
    const bodyPhone = String(req.body?.phone || req.body?.mobile || req.body?.phone_number || req.body?.mobile_number || "").trim();
    const digits = bodyPhone.replace(/\D/g, "").slice(-10);
    if (digits.length === 10) {
      // Fast path: most stored phone numbers are already in the exact
      // format sent here, so an indexed query resolves it without reading
      // every candidate document. Only falls through to the full scan
      // below (for formatting differences) when this finds nothing.
      if (bodyPhone) {
        const exactPhone = await db.collection("candidates").where("phone", "==", bodyPhone).get();
        if (exactPhone.docs.length > 0) {
          candidate = pickOne(exactPhone.docs);
          fallbackUsed = true;
          await candidate.ref.update({ uid: userId }).catch(() => {});
          healedUid = true;
        }
      }
      if (!candidate) {
        const allSnap = await getAllCandidates();
        const phoneMatches = allSnap.docs.filter(d => (d.data().phone || "").replace(/\D/g, "").slice(-10) === digits);
        if (phoneMatches.length > 0) {
          candidate = pickOne(phoneMatches);
          fallbackUsed = true;
          await candidate.ref.update({ uid: userId }).catch(() => {});
          healedUid = true;
        }
      }
    }
  }
  // Same idea by email, for when Forms sends an email but no phone —
  // the admin's Access Requests page already scrapes email out of the
  // logged body (src/utils/accessRequests.js), so Forms is known to send
  // it at least sometimes.
  if (!candidate) {
    const bodyEmail = String(req.body?.email || req.body?.student_email || "").trim().toLowerCase();
    if (bodyEmail.includes("@")) {
      // Fast path: an indexed exact match catches the common case where
      // the stored email is already lowercase/trimmed, without a full
      // scan. Falls through to the full scan only for genuine case or
      // whitespace mismatches.
      const exactEmail = await db.collection("candidates").where("email", "==", bodyEmail).get();
      if (exactEmail.docs.length > 0) {
        candidate = pickOne(exactEmail.docs);
        fallbackUsed = true;
        await candidate.ref.update({ uid: userId }).catch(() => {});
        healedUid = true;
      }
      if (!candidate) {
        const allSnap = await getAllCandidates();
        const emailMatches = allSnap.docs.filter(d => (d.data().email || "").trim().toLowerCase() === bodyEmail);
        if (emailMatches.length > 0) {
          candidate = pickOne(emailMatches);
          fallbackUsed = true;
          await candidate.ref.update({ uid: userId }).catch(() => {});
          healedUid = true;
        }
      }
    }
  }
  // Student not found: mint a real, normal one-time token anyway — same
  // shape, same TTL, same {"auth_token": "..."} response as the success
  // path below — rather than returning an error body with no token. Forms'
  // get_redirect_url service has repeatedly 502'd on the no-token response
  // regardless of what that body contained (confirmed via our own Vercel
  // logs: our side returns a clean, fast 200 every time; their side still
  // fails), so it's not something fixable from our side by changing the
  // response shape — Forms' own redirect never fires, so the student never
  // even reaches our "you're not registered" screen (SsoCallbackPage.jsx
  // already had one, it just couldn't be reached).
  //
  // Minting a token here instead means Forms ALWAYS gets the exact same
  // success-shaped response and ALWAYS proceeds with its (already working)
  // redirect to our own /sso/callback — where exchangeTokenForSession
  // below recognizes this token's null candidateId and returns
  // student_not_found itself, which SsoCallbackPage.jsx renders as the
  // same "you're not registered" message. The whole not-found path now
  // happens entirely within systems we control.
  const notFoundCandidate = !candidate;
  if (notFoundCandidate) {
    await logTokenAttempt(db, {
      outcome: "student_not_found", userId, matchCount: snap.size,
      // Full request body, not just user_id — the goal is to see what
      // else Forms actually sends (phone? email?) so the fallback above
      // can be widened if this still isn't enough to resolve someone.
      rawBody: typeof req.body === "object" ? JSON.stringify(req.body) : String(req.body || ""),
    });
  }
  if (fallbackUsed) {
    await logTokenAttempt(db, {
      outcome: healedUid ? "success_via_phone_match_uid_healed" : "success_via_loose_uid_match",
      userId, candidateId: candidate.id,
    });
  }

  const token = randomToken();
  const createdAt = new Date();
  // 15 minutes, not 5 — Forms can show its own interstitial UI between OTP
  // success and actually redirecting the browser back here, and this token
  // is single-use regardless, so a longer window costs nothing but gives
  // real-world redirect delays (slow network, a "continue" tap) more room
  // before a student lands on "This sign-in link has expired".
  const expiresAt = new Date(createdAt.getTime() + 15 * 60 * 1000);
  await db.collection("ssoLoginTokens").doc(token).set({
    candidateId: notFoundCandidate ? null : candidate.id, studentUid: userId,
    createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString(), used: false,
  });
  if (!notFoundCandidate) {
    await logTokenAttempt(db, { outcome: "success", userId, candidateId: candidate.id });
  }
  // Exactly {"auth_token": "..."} per their documented contract — no extra
  // fields, in case their backend does strict response-schema validation.
  // Sent identically whether or not a candidate was actually found — see
  // the comment above for why.
  return res.status(200).json({ auth_token: token });
}

// ── POST /api/sso/accounts/callback?auth_token=X ───────────────────────────
// Frontend-driven exchange, called by the /sso/callback React page. Logs to
// the same ssoTokenRequestLog collection as accountsToken above — a token
// can be minted successfully there and still fail here (expired/already
// used/invalid), which otherwise left no trace anywhere diagnosable from
// the Firebase console.
async function accountsCallback(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  const db = getDb();
  const authToken = String(req.query?.auth_token || "");
  const result = await exchangeTokenForSession(authToken);
  if (result.error) {
    await logTokenAttempt(db, { outcome: `callback_${result.error}`, authTokenPrefix: authToken.slice(0, 8) });
    return res.status(401).json({ error: result.error });
  }
  await logTokenAttempt(db, { outcome: "callback_success", sessionId: result.sessionId });
  setSessionCookies(res, result.sessionId, result.csrfToken, { secure: SECURE });
  return res.status(200).json({ success: true });
}

// ── GET /api/sso/callback?auth_token=X ──────────────────────────────────────
// Backend-driven exchange — redirects the browser straight to the dashboard.
async function backendCallback(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
  const db = getDb();
  const authToken = String(req.query?.auth_token || "");
  const result = await exchangeTokenForSession(authToken);
  if (result.error) {
    await logTokenAttempt(db, { outcome: `callback_${result.error}`, authTokenPrefix: authToken.slice(0, 8) });
    return res.redirect(302, `/student/portal?sso_error=${encodeURIComponent(result.error)}`);
  }
  await logTokenAttempt(db, { outcome: "callback_success", sessionId: result.sessionId });
  setSessionCookies(res, result.sessionId, result.csrfToken, { secure: SECURE });
  return res.redirect(302, "/student/dashboard");
}

// ── GET /api/sso/me ──────────────────────────────────────────────────────────
async function me(req, res) {
  if (req.method !== "GET") return res.status(405).json({ error: "method_not_allowed" });
  const session = await getValidSession(req);
  if (!session) return res.status(401).json({ error: "no_session" });

  const db = getDb();
  const candidateSnap = await db.collection("candidates").doc(session.candidateId).get();
  if (!candidateSnap.exists) return res.status(404).json({ error: "candidate_not_found" });
  const candidate = candidateSnap.data();

  const [programSnap, templateSnaps] = await Promise.all([
    candidate.program ? db.collection("programs").doc(candidate.program).get() : Promise.resolve(null),
    Promise.all((candidate.templateIds || []).map(tid => db.collection("interviewTemplates").doc(tid).get())),
  ]);
  const programName = programSnap?.exists ? programSnap.data().name : (candidate.program || "");
  // Paused/retired templates (Templates page → Mark as Draft/Archive) drop
  // out of Eligible Interviews and Self Book entirely — unset or "active"
  // (every template that existed before this field did) stays visible, as
  // before. Doesn't touch pendingInvites below: an invite already sent for
  // a template that's since been archived still shows/works exactly as it
  // did, since the student already has something in motion for it.
  const templates = templateSnaps
    .filter(s => s.exists && (s.data().status || "active") === "active")
    .map(s => ({
      id: s.id, name: s.data().name, durationMinutes: s.data().durationMinutes || 60,
      maxAttempts: s.data().maxAttempts ?? null,
      attemptLimitMessage: s.data().attemptLimitMessage || "",
      // null/undefined both mean "use the platform default" here (unlike
      // maxAttempts, where blank means unlimited) — see effectiveMaxNoShows.
      maxNoShows: s.data().maxNoShows ?? null,
      noShowBlockedMessage: s.data().noShowBlockedMessage || "",
      maxCancellations: s.data().maxCancellations ?? null,
      cancelBlockedMessage: s.data().cancelBlockedMessage || "",
    }));

  // Only invites for templates CURRENTLY assigned to this candidate —
  // candidate.templateIds can change after an invite was created (admin
  // reassigns templates), and a stale invite for a template the student
  // isn't assigned to anymore shouldn't still show as bookable.
  const assignedTemplateIds = new Set(candidate.templateIds || []);
  const invitesSnap = await db.collection("scheduleInvites").where("candidateId", "==", session.candidateId).get();
  const pendingInvites = invitesSnap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    // "confirmed" is superseded by the real Interview doc it created (see
    // handleConfirmBooking in CandidateSchedulingTab.jsx) — nothing to show
    // here once that exists. A REJECTED booking (status "cancelled" with a
    // rejectionReason — the only path that ever sets this combination, see
    // handleRejectBooking) is kept, not dropped, so the candidate can still
    // see it under My Interviews' Cancelled section with the reason, even
    // though they already got an email about it when it happened — losing
    // it from pendingInvites otherwise meant it just vanished from the
    // dashboard with no trace once the admin acted on it. A withdrawn
    // nudge or an expired never-booked invite (cancelled, no reason, or
    // past its own grace window) still has no reason to stick around.
    .filter(inv => inv.status !== "confirmed")
    .filter(inv => inv.status === "cancelled"
      ? !!inv.rejectionReason
      : inv.templateId && assignedTemplateIds.has(inv.templateId) && !isPastGrace(inv))
    .map(inv => ({
      id: inv.id, inviteToken: inv.inviteToken || "", templateId: inv.templateId || "", templateName: inv.templateName || "",
      round: inv.round || "", status: inv.status,
      dateRangeStart: inv.dateRangeStart || "", dateRangeEnd: inv.dateRangeEnd || "", expiresAt: inv.expiresAt || "",
      // InlineSlotPicker.jsx (Slot Overview / Book an Interview tab) reads
      // all four of these straight off the invite — duration (wrong default
      // of 60min for any non-default-length template otherwise),
      // timeRangeStart/End (an admin-set business-hours restriction, if
      // any), and interviewerIds (the skill-matched/manually-restricted
      // panelist pool, see findSkillMatchedInterviewerIds in selfBook) —
      // previously missing here entirely, so none of them ever reached the
      // dashboard's picker even though the public email-link flow
      // (SchedulePage.jsx, which reads the full invite doc directly) always
      // respected them correctly.
      duration: inv.duration || 60,
      timeRangeStart: inv.timeRangeStart || "",
      timeRangeEnd: inv.timeRangeEnd || "",
      interviewerIds: inv.interviewerIds || null,
      // Also read directly off the invite by InlineSlotPicker.jsx, for the
      // admin-notification emails it sends on booking/no-slots — without
      // these the emails literally said "undefined has selected a slot..."
      // (candidateName), and resolveActionAdminRecipients had no actor to
      // scope to so it fell back to broadcasting every active admin instead
      // of just the one who sent/owns this invite (sentBy). noSlotsNotifiedAt
      // is the guard against re-sending that same email every refresh.
      candidateName: inv.candidateName || "",
      sentBy: inv.sentBy || "",
      noSlotsNotifiedAt: inv.noSlotsNotifiedAt || "",
      // bookedDate/Time — the slot the candidate actually picked, once
      // status is pending_confirmation — was missing here too, so the
      // "awaiting confirmation" card on the dashboard could only say
      // "a slot was selected," never which one. selfBooked distinguishes a
      // student-initiated invite from an admin-sent nudge, shown on the
      // dashboard so it's clear where this invite came from.
      bookedDate: inv.bookedDate || "",
      bookedTime: inv.bookedTime || "",
      selfBooked: !!inv.selfBooked,
      rejectionReason: inv.rejectionReason || "",
      createdAt: inv.createdAt || "",
      updatedAt: inv.updatedAt || "",
    }));

  // Matched by candidateId (the normal, correct path) UNIONED with a
  // candidateEmail match — a booking made against a different/duplicate
  // candidate doc for the same person (e.g. one created by an admin via the
  // old email-link nudge flow, another provisioned by SSO) would otherwise
  // silently never show up here even though session.candidateId itself
  // resolved correctly. This is the same class of linkage gap as the
  // Forms/Accounts uid mismatch found earlier (different dimension — that
  // was candidate.uid vs this account's SSO user_id; this is candidateId vs
  // a stale/duplicate candidate doc) — catching it here means a candidate
  // record mismatch degrades to "shows twice if duplicated" rather than
  // "an interview silently never appears."
  const [byIdSnap, byEmailSnap] = await Promise.all([
    db.collection("interviews").where("candidateId", "==", session.candidateId).get(),
    candidate.email
      ? db.collection("interviews").where("candidateEmail", "==", candidate.email).get()
      : Promise.resolve({ docs: [] }),
  ]);
  const interviewDocsById = new Map();
  [...byIdSnap.docs, ...byEmailSnap.docs].forEach(d => interviewDocsById.set(d.id, d));
  const interviews = [...interviewDocsById.values()]
    .map(d => {
      const iv = d.data();
      return {
        id: d.id, candidateName: candidate.name, templateId: iv.templateId || "", templateName: iv.templateName || "", round: iv.round || "",
        scheduledDate: iv.scheduledDate || "", scheduledTime: iv.scheduledTime || "",
        duration: iv.duration || 60, status: iv.status, meetLink: iv.meetLink || "",
        rescheduleRequested: !!iv.rescheduleRequested,
        rescheduleApproved: !!iv.rescheduleApproved,
        aiReport: iv.aiReport || null,
        // The two summary numbers, plus the Integrity checklist's own
        // answers (for the detailed breakdown popup) — not the rest of the
        // feedback blob (raw per-domain interviewer comments on technical
        // performance etc.), which isn't meant for the candidate to see.
        integrityScore: iv.feedback?.integrityScore ?? null,
        finalScore: iv.feedback?.finalVerdict ?? null,
        integrityAnswers: iv.feedback?.domains?.integrity || null,
        cancelReason: iv.cancelReason || "",
        cancelledBy: iv.cancelledBy || "",
        rescheduledTo: iv.rescheduledTo || "",
        // Set ONLY when an admin swaps out the interviewer (or re-homes a
        // declined interview) — see InterviewsPage.jsx's isLiveReassignment/
        // openReassign. The candidate's own date/time never changes in that
        // flow, so StudentDashboardPage filters this interview out
        // entirely once it's set, same idea as rescheduledTo above but for
        // an admin-driven swap instead of the candidate's own reschedule.
        reassignedTo: iv.reassignedTo || "",
        createdAt: iv.createdAt || "",
        updatedAt: iv.updatedAt || "",
      };
    })
    .sort((a, b) => (b.scheduledDate || "").localeCompare(a.scheduledDate || ""));

  // Per-template attempt cap (Templates → Lifecycle) — only a COMPLETED
  // interview counts as a used attempt, same rule as the attempt-number
  // labels elsewhere (a cancelled/declined retry doesn't burn an attempt).
  // Annotated onto `templates` (not filtered out) so the dashboard can
  // still show the template with its limit-reached message instead of it
  // just disappearing with no explanation.
  const completedCountByTemplateId = {};
  const noShowCountByTemplateId = {};
  const cancelCountByTemplateId = {};
  interviews.forEach(iv => {
    if (!iv.templateId) return;
    if (iv.status === "completed") {
      completedCountByTemplateId[iv.templateId] = (completedCountByTemplateId[iv.templateId] || 0) + 1;
    } else if (iv.status === "no_show") {
      noShowCountByTemplateId[iv.templateId] = (noShowCountByTemplateId[iv.templateId] || 0) + 1;
    } else if (iv.status === "cancelled" && (iv.cancelledBy === "candidate" || (iv.cancelledBy === "admin" && iv.cancelCause === "candidate_issue"))) {
      cancelCountByTemplateId[iv.templateId] = (cancelCountByTemplateId[iv.templateId] || 0) + 1;
    }
  });
  const templatesWithAttempts = templates.map(t => {
    const effectiveMax = effectiveMaxAttempts(t.maxAttempts, candidate.attemptOverrides?.[t.id]);
    const attemptsUsed = completedCountByTemplateId[t.id] || 0;
    const limitReached = effectiveMax != null && attemptsUsed >= effectiveMax;
    const noShowEffectiveMax = effectiveMaxNoShows(t.maxNoShows, candidate.noShowOverrides?.[t.id]);
    const noShowCount = noShowCountByTemplateId[t.id] || 0;
    const noShowBlocked = noShowEffectiveMax != null && noShowCount >= noShowEffectiveMax;
    const cancelEffectiveMax = effectiveMaxCancellations(t.maxCancellations, candidate.cancelOverrides?.[t.id]);
    const cancelCount = cancelCountByTemplateId[t.id] || 0;
    const cancelBlocked = cancelEffectiveMax != null && cancelCount >= cancelEffectiveMax;
    return {
      ...t, attemptsUsed,
      // Overwritten with the candidate-specific EFFECTIVE cap (override
      // already applied) — the dashboard only ever needs "how many am I
      // allowed," not the template's raw default vs. this candidate's
      // override as two separate numbers.
      maxAttempts: effectiveMax,
      limitReached,
      attemptLimitMessage: limitReached ? (t.attemptLimitMessage || DEFAULT_ATTEMPT_LIMIT_MESSAGE) : "",
      maxNoShows: noShowEffectiveMax,
      noShowCount,
      noShowBlocked,
      noShowBlockedMessage: noShowBlocked ? (t.noShowBlockedMessage || DEFAULT_NO_SHOW_BLOCKED_MESSAGE) : "",
      maxCancellations: cancelEffectiveMax,
      cancelCount,
      cancelBlocked,
      cancelBlockedMessage: cancelBlocked ? (t.cancelBlockedMessage || DEFAULT_CANCEL_BLOCKED_MESSAGE) : "",
    };
  });

  // Per-template "show the AI Report / Final Score to the student" toggle
  // (Templates → Lifecycle) — a completed interview can reference a
  // template no longer in candidate.templateIds (reassigned away since),
  // so this looks the template up directly rather than reusing `templates`
  // above, which is scoped to currently-assigned ones only.
  const templateByIdForScore = new Map();
  templateSnaps.forEach(s => { if (s.exists) templateByIdForScore.set(s.id, s.data()); });
  const missingTemplateIds = [...new Set(
    interviews.filter(iv => iv.templateId && !templateByIdForScore.has(iv.templateId)).map(iv => iv.templateId)
  )];
  if (missingTemplateIds.length) {
    const extraSnaps = await Promise.all(missingTemplateIds.map(tid => db.collection("interviewTemplates").doc(tid).get()));
    extraSnaps.forEach(s => { if (s.exists) templateByIdForScore.set(s.id, s.data()); });
  }
  const interviewsWithScoreVisibility = interviews.map(iv => {
    const tmpl = templateByIdForScore.get(iv.templateId);
    // Independent toggles — unset/true (every template before this existed)
    // stays visible on both. The Integrity Score is a separate, always-
    // visible feature, untouched by either of these.
    const showAiReport   = !tmpl || tmpl.showAiReportToStudent !== false;
    const showFinalScore = !tmpl || tmpl.showFinalScoreToStudent !== false;
    return {
      ...iv,
      showAiReport, showFinalScore,
      hiddenScoreNote: (showAiReport && showFinalScore) ? "" : (tmpl?.hiddenScoreMessage || DEFAULT_HIDDEN_SCORE_MESSAGE),
    };
  });

  return res.status(200).json({
    candidate: { name: candidate.name, email: candidate.email, uid: candidate.uid || "", program: programName, resumeLink: candidate.resumeLink || "" },
    templates: templatesWithAttempts, interviews: interviewsWithScoreVisibility, pendingInvites,
  });
}

// ── POST /api/sso/logout ─────────────────────────────────────────────────────
async function logout(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!requireCsrf(req)) return res.status(403).json({ error: "csrf_mismatch" });
  const session = await getValidSession(req);
  if (session) await getDb().collection("ssoSessions").doc(session.id).delete().catch(() => {});
  clearSessionCookies(res, { secure: SECURE });
  return res.status(200).json({ success: true });
}

// ── POST /api/sso/otp/request ────────────────────────────────────────────────
// Two independent limiters: a generous per-IP ceiling (this is a login
// screen many students on the same campus/office network will hit within
// the same minute — a cohort of ~150 behind one shared NAT IP is the normal
// case, not an attack, so this only needs to catch an actual flood) and a
// much tighter per-phone-number one, which is the limiter that actually
// matters for abuse — repeatedly OTP-bombing one person's phone. Both are
// in-memory (reset on cold start, not shared across concurrent serverless
// instances) — a soft, best-effort limit, not a hard security boundary.
const otpRateLimitState = new Map();
function underOtpRateLimit(ip) {
  const now = Date.now();
  const entry = otpRateLimitState.get(ip);
  if (!entry || now - entry.windowStart > 60_000) { otpRateLimitState.set(ip, { count: 1, windowStart: now }); return true; }
  entry.count++;
  return entry.count <= 120;
}
const otpPhoneRateLimitState = new Map();
function underOtpPhoneRateLimit(phone) {
  const now = Date.now();
  const entry = otpPhoneRateLimitState.get(phone);
  if (!entry || now - entry.windowStart > 10 * 60_000) { otpPhoneRateLimitState.set(phone, { count: 1, windowStart: now }); return true; }
  entry.count++;
  return entry.count <= 5;
}
function generateOtp() { return String(Math.floor(100000 + Math.random() * 900000)); }
async function otpRequest(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  const ip = (req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  if (!underOtpRateLimit(ip)) {
    return res.status(429).json({ error: "rate_limited", message: "Too many sign-in attempts from your network right now — please wait a minute and try again." });
  }

  const phone = String(req.body?.phone || "").trim();
  if (!phone) return res.status(400).json({ error: "invalid_parameter", message: "phone is required." });
  if (!underOtpPhoneRateLimit(phone)) {
    return res.status(429).json({ error: "rate_limited", message: "Too many codes requested for this number — please wait a few minutes and try again." });
  }
  const digits = phone.replace(/\D/g, "").slice(-10);

  const db = getDb();
  const exactSnap = await db.collection("candidates").where("phone", "==", phone).get();
  let candidate = exactSnap.size === 1 ? exactSnap.docs[0] : null;

  // Exact match either found nothing (the stored phone differs only in
  // formatting — country code, spaces, dashes — from what the student
  // typed) or found more than one candidate sharing that exact string (a
  // duplicate record — admin-side creation now checks for these before
  // inserting, see findCandidateByUidOrEmail, but that doesn't retroactively
  // clean up records that already existed). Either way, fall back to a
  // normalized last-10-digit match across every candidate — the same
  // approach the user_id SSO flow already relies on for its own phone
  // fallback (see tokenExchange above) — and when THAT still finds more
  // than one, prefer whichever actually has templates assigned, since
  // logging into a record with none would just show an empty dashboard.
  if (!candidate && digits.length === 10) {
    const allSnap = await db.collection("candidates").get();
    const matches = allSnap.docs.filter(d => (d.data().phone || "").replace(/\D/g, "").slice(-10) === digits);
    if (matches.length === 1) candidate = matches[0];
    else if (matches.length > 1) candidate = matches.find(d => (d.data().templateIds || []).length > 0) || matches[0];
  }

  if (!candidate) return res.status(404).json({ error: "student_not_found", message: "No access — you're not registered. Please connect with your team." });

  const otp = generateOtp();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + 10 * 60 * 1000);
  await db.collection("otpLoginCodes").add({
    candidateId: candidate.id, phone, otp,
    createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString(), used: false,
  });

  // SMS is the primary channel — plain text, not WhatsApp. WhatsApp stays
  // as a secondary fallback (harmless to keep, in case it's configured
  // too), then the on-screen dev fallback if neither is set up yet.
  const sms = await sendSmsOtp(phone, otp);
  if (sms.sent) return res.status(200).json({ success: true, channel: "sms" });

  const whatsapp = await sendWhatsAppOtp(phone, otp);
  if (whatsapp.sent) return res.status(200).json({ success: true, channel: "whatsapp" });

  console.warn(`OTP for ${phone} (SMS not configured: ${sms.reason}; WhatsApp not configured: ${whatsapp.reason}):`, otp);
  return res.status(200).json({ success: true, channel: "dev_fallback", devOtp: otp, reason: sms.reason });
}

// ── POST /api/sso/otp/verify ──────────────────────────────────────────────────
async function otpVerify(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  const phone = String(req.body?.phone || "").trim();
  const otp   = String(req.body?.otp   || "").trim();
  if (!phone || !otp) return res.status(400).json({ error: "invalid_parameter" });

  const db = getDb();
  const snap = await db.collection("otpLoginCodes").where("phone", "==", phone).where("used", "==", false).get();
  const record = snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];

  if (!record) return res.status(401).json({ error: "no_code_requested" });
  if (new Date(record.expiresAt) < new Date()) return res.status(401).json({ error: "code_expired" });
  if (record.otp !== otp) return res.status(401).json({ error: "incorrect_code" });

  await db.collection("otpLoginCodes").doc(record.id).update({ used: true, usedAt: new Date().toISOString() });

  const session = await createSession(record.candidateId);
  setSessionCookies(res, session.sessionId, session.csrfToken, { secure: SECURE });
  return res.status(200).json({ success: true });
}

// ── POST /api/sso/profile/resume ───────────────────────────────────────────
// Lets the signed-in student set/update their own resume link — scoped to
// their OWN candidate record only (session.candidateId, never a client-
// supplied id), same pattern as every other session-gated write here.
async function updateResume(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!requireCsrf(req)) return res.status(403).json({ error: "csrf_mismatch" });
  const session = await getValidSession(req);
  if (!session) return res.status(401).json({ error: "no_session" });

  const resumeLink = String(req.body?.resumeLink || "").trim();
  if (resumeLink && !/^https?:\/\//i.test(resumeLink)) {
    return res.status(400).json({ error: "invalid_url", message: "Resume link must be a valid http(s) URL." });
  }
  await getDb().collection("candidates").doc(session.candidateId).update({
    resumeLink, resumeUpdatedAt: new Date().toISOString(),
  });
  return res.status(200).json({ success: true, resumeLink });
}

// Resolves which active interviewers are eligible for a template's
// "Required Skills" (Template.skills, set on the Templates page) — an
// interviewer qualifies only if their own skills (InterviewersPage.jsx /
// ProfilePage.jsx) cover EVERY skill the template requires, not just one.
// Returns null (meaning "no restriction, use the full active-interviewer
// pool") when the template has no required skills set, OR when skill data
// is incomplete enough that nobody currently qualifies — self-book must
// never silently show zero bookable interviewers just because admins
// haven't finished tagging skills yet; it's meant to narrow the pool, not
// be able to block booking outright.
async function findSkillMatchedInterviewerIds(db, templateSkills) {
  if (!templateSkills || !templateSkills.length) return null;
  const snap = await db.collection("users")
    .where("role", "in", ["interviewer", "interviewer_content"])
    .where("status", "==", "active")
    .get();
  const matched = snap.docs
    .filter(d => {
      const userSkills = d.data().skills || [];
      return templateSkills.every(s => userSkills.includes(s));
    })
    .map(d => d.id);
  if (!matched.length) {
    console.warn(`[selfBook] No active interviewer matches all required skills [${templateSkills.join(", ")}] — falling back to the full interviewer pool.`);
    return null;
  }
  return matched;
}

// Shared by selfBookStart (read-only preview) and selfBook (actually
// creates the invite) — validates the template is really assigned to this
// candidate, and finds any still-open invite for it worth reusing instead
// of creating a duplicate (not one that's sat unbooked well past its own
// window — isPastGrace — since that's effectively abandoned and reusing it
// would just hand back the same dead-end invite forever instead of a fresh
// one).
async function resolveSelfBookTarget(db, session, templateId, replacingInterviewId, rescheduleReason) {
  const candidateSnap = await db.collection("candidates").doc(session.candidateId).get();
  if (!candidateSnap.exists) return { error: "candidate_not_found", status: 404 };
  const candidate = candidateSnap.data();
  if (!(candidate.templateIds || []).includes(templateId)) {
    return { error: "template_not_assigned", status: 403 };
  }

  // Same-day booking is never allowed; the cutoff time (Settings -> General
  // -> Self-Book Window, default 5:30 PM IST) decides whether tomorrow is
  // still open (before it) or closed too (at/after it) — see
  // computeSelfBookWindow/computeTemplateSelfBookWindow below. Enforced
  // here, not just in the client's countdown banner, since that's only
  // ever a courtesy — a stale page open past the cutoff must not still be
  // able to book tomorrow.
  const cutoffSnap = await db.collection("settings").doc("selfBookCutoff").get();
  const cutoffTime = cutoffSnap.exists ? (cutoffSnap.data().cutoffTime || DEFAULT_SELF_BOOK_CUTOFF_TIME) : DEFAULT_SELF_BOOK_CUTOFF_TIME;

  // Defense in depth for the attempt-cap check /me already annotates onto
  // the templates list (limitReached) — covers "they had the dashboard
  // open before the limit was reached/lowered" and the public
  // SchedulePage.jsx / Nudge-reuse path, which doesn't go through /me at
  // all. Blocks BOTH a brand-new draft and reusing an existing in-flight
  // invite for this template — reaching the cap mid-booking is a rare
  // edge (e.g. the limit was set after they'd already started one), but
  // should still be refused rather than let through.
  const capSnap = await db.collection("interviewTemplates").doc(templateId).get();
  const capTemplate = capSnap.exists ? capSnap.data() : null;
  const capEffectiveMax = effectiveMaxAttempts(capTemplate?.maxAttempts, candidate.attemptOverrides?.[templateId]);
  if (capEffectiveMax != null) {
    const completedSnap = await db.collection("interviews")
      .where("candidateId", "==", session.candidateId)
      .where("templateId", "==", templateId)
      .where("status", "==", "completed")
      .get();
    if (completedSnap.size >= capEffectiveMax) {
      return {
        error: "attempt_limit_reached",
        status: 403,
        message: capTemplate?.attemptLimitMessage || DEFAULT_ATTEMPT_LIMIT_MESSAGE,
      };
    }
  }

  // No-show block — same defense-in-depth reasoning as the attempt cap
  // above (/me already annotates this onto the template list too). Counts
  // CURRENT status only, so an admin correcting a mis-marked no-show
  // (correctInterviewStatus) un-blocks the candidate automatically.
  const noShowEffectiveMax = effectiveMaxNoShows(capTemplate?.maxNoShows, candidate.noShowOverrides?.[templateId]);
  if (noShowEffectiveMax != null) {
    const noShowSnap = await db.collection("interviews")
      .where("candidateId", "==", session.candidateId)
      .where("templateId", "==", templateId)
      .where("status", "==", "no_show")
      .get();
    if (noShowSnap.size >= noShowEffectiveMax) {
      return {
        error: "no_show_limit_reached",
        status: 403,
        message: capTemplate?.noShowBlockedMessage || DEFAULT_NO_SHOW_BLOCKED_MESSAGE,
      };
    }
  }

  // Cancel block — same defense-in-depth reasoning as the attempt/no-show
  // caps above. Counts cancellations where cancelledBy === "candidate", PLUS
  // an admin cancellation explicitly marked cancelCause: "candidate_issue"
  // (the admin cancelled ON BEHALF OF a candidate-side problem — see the
  // Cause picker in InterviewsPage.jsx's cancel modal) — functionally the
  // candidate's own cancellation either way. An admin/interviewer
  // cancellation for any other reason still never counts against them.
  const cancelEffectiveMax = effectiveMaxCancellations(capTemplate?.maxCancellations, candidate.cancelOverrides?.[templateId]);
  if (cancelEffectiveMax != null) {
    const [candidateCancelSnap, adminCandidateIssueCancelSnap] = await Promise.all([
      db.collection("interviews")
        .where("candidateId", "==", session.candidateId)
        .where("templateId", "==", templateId)
        .where("status", "==", "cancelled")
        .where("cancelledBy", "==", "candidate")
        .get(),
      db.collection("interviews")
        .where("candidateId", "==", session.candidateId)
        .where("templateId", "==", templateId)
        .where("status", "==", "cancelled")
        .where("cancelledBy", "==", "admin")
        .where("cancelCause", "==", "candidate_issue")
        .get(),
    ]);
    const cancelCount = candidateCancelSnap.size + adminCandidateIssueCancelSnap.size;
    if (cancelCount >= cancelEffectiveMax) {
      return {
        error: "cancel_limit_reached",
        status: 403,
        message: capTemplate?.cancelBlockedMessage || DEFAULT_CANCEL_BLOCKED_MESSAGE,
      };
    }
  }

  // Duplicate-booking guard — a candidate must never end up with two ACTIVE
  // (unresolved) interviews for the same template at once. "Active" means
  // scheduled/pending_acceptance; once one resolves (completed, cancelled,
  // no-show, etc.) booking again is fine, same as always. This was missing
  // entirely before — nothing here or in /api/sso/me's attempt-count check
  // (which only ever counted COMPLETED interviews) stopped a second,
  // independent booking for a template the candidate already had one
  // scheduled for. Excludes the specific interview THIS call is
  // rescheduling (replacingInterviewId) — resolving that one by moving it
  // to a new time is the same booking, not a duplicate of it.
  const activeDuplicateSnap = await db.collection("interviews")
    .where("candidateId", "==", session.candidateId)
    .where("templateId", "==", templateId)
    .where("status", "in", ["scheduled", "pending_acceptance"])
    .get();
  const activeDuplicate = activeDuplicateSnap.docs.find(d => d.id !== replacingInterviewId);
  if (activeDuplicate) {
    const iv = activeDuplicate.data();
    return {
      error: "duplicate_active_booking",
      status: 409,
      message: `You already have ${capTemplate?.name ? `a "${capTemplate.name}"` : "an"} interview scheduled on ${iv.scheduledDate} at ${iv.scheduledTime}. Please attend it, or cancel/reschedule that one first before booking again.`,
    };
  }

  const existingSnap = await db.collection("scheduleInvites")
    .where("candidateId", "==", session.candidateId)
    .where("templateId", "==", templateId)
    .get();
  const existing = existingSnap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .find(inv => !["confirmed", "cancelled"].includes(inv.status) && !isPastGrace(inv));
  if (existing) {
    // Self Book is the candidate's escape hatch for "none of the dates on
    // offer actually work for me" — including when the existing invite is
    // a Nudge-sent one with a narrower window than self-book's own, this
    // template's configured selfBookWindowDays. The slot picker needs its
    // full window to show, but the invite's OWN dateRangeStart/End is
    // never touched for it — it's what
    // an admin configured and what the Nudge card on the dashboard reads
    // directly from Firestore, so widening it here used to make that card
    // silently show a different (wrong) window than what was actually
    // sent. Instead, return a copy with an EFFECTIVE range computed
    // on the fly (never persisted) for the picker to use.
    const win = computeTemplateSelfBookWindow(capTemplate, new Date(), cutoffTime);
    // A fixed-cycle template currently sitting in its gap (no cycle open
    // right now) has nothing to widen WITH — leave the existing invite's
    // own range exactly as it is rather than erroring out: it's likely a
    // Nudge-sent invite with its own valid window, unrelated to self-book's
    // cycle being closed, and this reuse path is a convenience, not a gate.
    const effective = win.closed ? { ...existing } : {
      ...existing,
      dateRangeStart: (!existing.dateRangeStart || existing.dateRangeStart < win.dateRangeStart) ? win.dateRangeStart : existing.dateRangeStart,
      dateRangeEnd: (!existing.dateRangeEnd || existing.dateRangeEnd < win.dateRangeEnd) ? win.dateRangeEnd : existing.dateRangeEnd,
      // Only for a self-book-originated invite being resumed — never for a
      // genuine Nudge-sent one reused via this same path. The picker uses
      // this purely to render already-elapsed days of the current fixed
      // cycle as disabled placeholders ("this day existed, you missed it"),
      // which would be meaningless/wrong on an admin-set Nudge range.
      ...(existing.selfBooked ? { cycleStart: win.cycleStart } : {}),
      // Template-configured time-of-day window (e.g. 6:00 PM–9:00 PM) —
      // only a fallback: a Nudge-sent invite's OWN timeRangeStart/End
      // (set per-invite in InterviewerNudgeTab) always wins, since that's
      // an admin's deliberate narrower choice for that one invite, not
      // something this template-wide default should quietly override.
      timeRangeStart: existing.timeRangeStart || capTemplate?.selfBookTimeRangeStart || "",
      timeRangeEnd: existing.timeRangeEnd || capTemplate?.selfBookTimeRangeEnd || "",
    };
    // Reschedule flow, reusing a pre-existing invite for this template
    // (uncommon, but possible) — best-effort patch so handleConfirmBooking
    // still knows to cancel+link the old interview once this gets confirmed,
    // and so the reason the candidate gave is there for admin to see then.
    if (replacingInterviewId && !existing.replacingInterviewId) {
      await db.collection("scheduleInvites").doc(existing.id).update({
        replacingInterviewId,
        ...(rescheduleReason ? { rescheduleReason } : {}),
      }).catch(() => {});
      effective.replacingInterviewId = replacingInterviewId;
      if (rescheduleReason) effective.rescheduleReason = rescheduleReason;
    }
    return { candidate, existing: effective };
  }

  const templateSnap = await db.collection("interviewTemplates").doc(templateId).get();
  if (!templateSnap.exists) return { error: "template_not_found", status: 404 };
  const template = templateSnap.data();
  // Defense in depth for the "template got paused while this page was
  // already open" race — /api/sso/me already excludes a non-active
  // template from what the student is shown in the first place.
  if ((template.status || "active") !== "active") {
    return { error: "template_not_active", status: 403 };
  }

  // Required Skills and a hand-picked interviewer list (Settings → Skill
  // Mapping) are independently combinable, not exclusive — when both are
  // set, an interviewer must satisfy BOTH: the picked list narrows an
  // already skill-qualified pool down further, rather than adding
  // unqualified exceptions on top of it.
  const explicitInterviewerIds = Array.isArray(template.interviewerIds) && template.interviewerIds.length
    ? template.interviewerIds
    : null;
  let matchedInterviewerIds;
  if (explicitInterviewerIds && template.skills?.length) {
    const skillMatched = await findSkillMatchedInterviewerIds(db, template.skills);
    // findSkillMatchedInterviewerIds returns null when it fell back to the
    // full pool (no active interviewer currently has the required skills)
    // — that's a tagging gap, not a reason to also zero out the explicit
    // pick, so the explicit list is used as-is in that case rather than
    // intersecting against "everyone."
    matchedInterviewerIds = skillMatched ? explicitInterviewerIds.filter(id => skillMatched.includes(id)) : explicitInterviewerIds;
  } else if (explicitInterviewerIds) {
    matchedInterviewerIds = explicitInterviewerIds;
  } else {
    matchedInterviewerIds = await findSkillMatchedInterviewerIds(db, template.skills);
  }
  const win = computeTemplateSelfBookWindow(template, new Date(), cutoffTime);
  // Unlike the "existing invite" reuse path above, there's nothing to fall
  // back to here — this IS the student initiating a brand-new booking, so
  // a fixed-cycle template currently in its gap genuinely has no slots to
  // offer right now. Refuse clearly rather than handing back a draft whose
  // own dateRangeStart is already past its dateRangeEnd.
  if (win.closed) {
    const friendly = new Date(win.nextCycleStart + "T00:00:00+05:30")
      .toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
    return {
      error: "booking_window_closed",
      status: 403,
      message: `Booking for this round isn't open right now — it opens again on ${friendly}.`,
    };
  }
  const { dateRangeStart, dateRangeEnd, cycleStart } = win;
  const expiresAt = new Date(new Date(dateRangeEnd + "T00:00:00+05:30").getTime() + 24 * 60 * 60 * 1000).toISOString();

  return {
    candidate,
    draft: {
      templateId, templateName: template.name, program: template.program || candidate.program || "",
      round: template.name, duration: template.durationMinutes || 60,
      dateRangeStart, dateRangeEnd, cycleStart, expiresAt,
      timeRangeStart: template.selfBookTimeRangeStart || "",
      timeRangeEnd: template.selfBookTimeRangeEnd || "",
      ...(matchedInterviewerIds ? { interviewerIds: matchedInterviewerIds } : {}),
      ...(replacingInterviewId ? { replacingInterviewId } : {}),
      ...(rescheduleReason ? { rescheduleReason } : {}),
    },
  };
}

// ── POST /api/sso/interviews/self-book-start ─────────────────────────────────
// Creates no NEW invite — returns everything InlineSlotPicker needs to show
// live slots for a template the student picked from "Self Book an
// Interview" (duration/date-range/eligible interviewers), without writing a
// fresh ScheduleInvite until they actually confirm a slot (see selfBook
// below and InlineSlotPicker's ensureInvite). Previously the invite was
// created the moment a template was picked, which meant abandoning the
// picker without choosing a slot left a dangling "Ready to Book" entry
// behind forever. If the template already has an existing invite (e.g. a
// Nudge-sent one with a narrower window), the returned dateRangeStart/End
// is a wider EFFECTIVE range computed just for this response — see
// resolveSelfBookTarget — never written back to that invite's own
// Firestore doc, and this never creates a new doc either.
async function selfBookStart(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  const session = await getValidSession(req);
  if (!session) return res.status(401).json({ error: "no_session" });
  const templateId = String(req.body?.templateId || "").trim();
  if (!templateId) return res.status(400).json({ error: "invalid_parameter" });
  // Set when this self-book is really a reschedule (see "Request
  // Reschedule" on the Student Dashboard) — carried through to selfBook
  // below and ultimately read by handleConfirmBooking (admin side) to
  // cancel+link the OLD interview once the new one is actually booked.
  // rescheduleReason is shown to admin right there at that same confirm
  // step — no separate notification sent when the candidate first asks.
  const replacingInterviewId = String(req.body?.replacingInterviewId || "").trim() || null;
  const rescheduleReason = String(req.body?.rescheduleReason || "").trim() || null;

  const db = getDb();
  const result = await resolveSelfBookTarget(db, session, templateId, replacingInterviewId, rescheduleReason);
  if (result.error) return res.status(result.status).json({ error: result.error, ...(result.message ? { message: result.message } : {}) });
  if (result.existing) {
    const inv = result.existing;
    return res.status(200).json({
      inviteId: inv.id, templateId, templateName: inv.templateName, duration: inv.duration,
      dateRangeStart: inv.dateRangeStart, dateRangeEnd: inv.dateRangeEnd, cycleStart: inv.cycleStart,
      interviewerIds: inv.interviewerIds || null,
      replacingInterviewId: inv.replacingInterviewId || null,
      timeRangeStart: inv.timeRangeStart || "",
      timeRangeEnd: inv.timeRangeEnd || "",
    });
  }
  return res.status(200).json({ inviteId: null, ...result.draft });
}

// ── POST /api/sso/interviews/self-book ───────────────────────────────────────
// Actually creates the ScheduleInvite — called at CONFIRM time (see
// InlineSlotPicker's ensureInvite), not when the template is first picked.
// Creates the same shape admin-created invites have, pre-verified (status
// "otp_verified") since the SSO session already proved identity. Scoped to
// interviewers matching the template's Required Skills when any are set
// (see findSkillMatchedInterviewerIds) — same interviewerIds field an
// admin's manual "Select Panelists" picker already uses, so
// getAvailableSlots (src/api/availability.ts) needs no changes to respect it.
async function selfBook(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (!requireCsrf(req)) return res.status(403).json({ error: "csrf_mismatch" });
  const session = await getValidSession(req);
  if (!session) return res.status(401).json({ error: "no_session" });

  const templateId = String(req.body?.templateId || "").trim();
  if (!templateId) return res.status(400).json({ error: "invalid_parameter" });
  const replacingInterviewId = String(req.body?.replacingInterviewId || "").trim() || null;
  const rescheduleReason = String(req.body?.rescheduleReason || "").trim() || null;

  const db = getDb();
  const result = await resolveSelfBookTarget(db, session, templateId, replacingInterviewId, rescheduleReason);
  if (result.error) return res.status(result.status).json({ error: result.error, ...(result.message ? { message: result.message } : {}) });
  if (result.existing) return res.status(200).json({ success: true, inviteId: result.existing.id, reused: true });

  const { candidate, draft } = result;
  const now = new Date();
  const ref = await db.collection("scheduleInvites").add({
    candidateId: session.candidateId,
    candidateUid: candidate.uid || "",
    candidateEmail: candidate.email,
    candidateName: candidate.name,
    templateId: draft.templateId,
    templateName: draft.templateName,
    program: draft.program,
    round: draft.round,
    duration: draft.duration,
    dateRangeStart: draft.dateRangeStart,
    dateRangeEnd: draft.dateRangeEnd,
    ...(draft.timeRangeStart ? { timeRangeStart: draft.timeRangeStart } : {}),
    ...(draft.timeRangeEnd ? { timeRangeEnd: draft.timeRangeEnd } : {}),
    status: "otp_verified",
    inviteToken: randomToken(16),
    selfBooked: true,
    ...(draft.interviewerIds ? { interviewerIds: draft.interviewerIds } : {}),
    ...(draft.replacingInterviewId ? { replacingInterviewId: draft.replacingInterviewId } : {}),
    ...(draft.rescheduleReason ? { rescheduleReason: draft.rescheduleReason } : {}),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: draft.expiresAt,
  });

  return res.status(200).json({ success: true, inviteId: ref.id });
}

