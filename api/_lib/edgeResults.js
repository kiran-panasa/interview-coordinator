// Interview results sent to the Edge portal — Edge 2.0 interviews only.
// Shared by both directions so they can never disagree on what a result
// looks like:
//   - push (IC -> Edge, automatic): pushEdgeResult(), on every status change
//     and whenever the recording/transcript link arrives
//   - pull (Edge -> IC, Edge's manual "Sync" button): api/sync/edge-results.js
//
// "Is this an Edge interview" is answered by the interview's TEMPLATE being
// assigned to the Edge 2.0 Program (Template.program = Program doc id), not
// by the candidate's own programs — a candidate can be in Academy AND Edge.

import { timingSafeEqual } from "node:crypto";

export const EDGE_PROGRAM_NAME = "Edge 2.0";

// Edge's own auth, kept separate from api/_lib/auth.js (the Academy sync's)
// so nothing Academy uses is touched. Constant-time compare.
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function checkEdgeResultsAuth(req) {
  const expected = process.env.EDGE_SYNC_RESULTS_TOKEN;
  if (!expected) {
    return { status: 500, body: { success: false, error: "server_misconfigured", message: "EDGE_SYNC_RESULTS_TOKEN is not configured." } };
  }
  const match = (req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { status: 401, body: { success: false, error: "unauthorized", message: "Missing or malformed Authorization header. Expected: Bearer <token>." } };
  }
  if (!safeEqual(match[1].trim(), expected)) {
    return { status: 401, body: { success: false, error: "unauthorized", message: "Invalid bearer token." } };
  }
  return null;
}

const lower = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");

export async function resolveEdgeProgram(db) {
  const snap = await db.collection("programs").get();
  const docSnap = snap.docs.find(d => lower(d.data().name) === lower(EDGE_PROGRAM_NAME));
  return docSnap ? { id: docSnap.id, name: docSnap.data().name || EDGE_PROGRAM_NAME } : null;
}

// The "DSA — brute to optimal" section, found by name: the first enabled
// domain whose label contains "DSA" (any case, any dash). Matching on "DSA"
// rather than the full label keeps a dash/spacing difference between
// templates from silently dropping the rating.
export function findDsaDomainId(templateData) {
  const domains = Array.isArray(templateData?.domains) ? templateData.domains : [];
  const dsa = domains.find(d => d && d.enabled !== false && /\bdsa\b/i.test(d.label || ""));
  return dsa ? dsa.id : null;
}

function toNumberOrNull(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Edge's validator rejects the whole message (push) or the whole page (pull)
// when one field is off, so the builder only ever emits values it accepts:
// http(s) links or null, a parseable ISO updatedAt, non-empty template/status.
function httpUrlOrNull(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.length > 2048 || !/^https?:\/\/\S+$/i.test(s)) return null;
  try { return new URL(s).hostname ? s : null; } catch { return null; }
}

function toIsoOrNull(v) {
  if (!v) return null;
  const d = typeof v?.toDate === "function" ? v.toDate() : new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function nonEmpty(v) {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

// The exact object Edge receives, one per interview. `interviewId` and
// `updatedAt` aren't for display: Edge keys its row on interviewId and
// ignores any message whose updatedAt is older than the one it holds.
export function buildEdgeResult(interviewId, iv, templateData, program) {
  const feedback = iv.feedback || null;
  const dsaDomainId = findDsaDomainId(templateData);
  return {
    interviewId,
    uid: iv.candidateUid || null,
    program: program?.name || EDGE_PROGRAM_NAME,
    template: nonEmpty(templateData?.name) || nonEmpty(iv.templateName) || iv.templateId || "unknown",
    status: nonEmpty(iv.status) || "unknown",
    finalVerdict: toNumberOrNull(feedback?.finalVerdict),
    dsaBruteToOptimalRating: dsaDomainId ? toNumberOrNull(feedback?.domains?.[dsaDomainId]?.domain_rating) : null,
    recordingUrl: httpUrlOrNull(iv.meetingRecordingUrl),
    transcriptUrl: httpUrlOrNull(iv.transcriptUrl),
    updatedAt: toIsoOrNull(iv.updatedAt) || toIsoOrNull(iv.createdAt) || new Date().toISOString(),
  };
}

// Older interviews were created before candidateUid was snapshotted onto
// the interview (see withCandidateUid in src/api/interviews.ts) — fall back
// to the candidate's own doc, same as the Academy push does.
async function resolveUid(db, iv) {
  if (iv.candidateUid || !iv.candidateId) return iv;
  const snap = await db.collection("candidates").doc(iv.candidateId).get();
  const uid = snap.exists ? snap.data().uid : null;
  return uid ? { ...iv, candidateUid: uid } : iv;
}

export async function loadEdgeResult(db, interviewId, program) {
  const ivSnap = await db.collection("interviews").doc(interviewId).get();
  if (!ivSnap.exists) return { notFound: true };
  const iv = ivSnap.data();
  if (!program || !iv.templateId) return { skipped: true };
  const tplSnap = await db.collection("interviewTemplates").doc(iv.templateId).get();
  const templateData = tplSnap.exists ? tplSnap.data() : null;
  if (templateData?.program !== program.id) return { skipped: true };
  return { result: buildEdgeResult(interviewId, await resolveUid(db, iv), templateData, program) };
}

// Looks the interview up, and if it's an Edge 2.0 interview POSTs its
// current result to Edge. Always sends the CURRENT state (never a diff), so
// a repeated or out-of-order push is harmless on Edge's side.
// Returns { sent } | { skipped } | { notFound }; throws if Edge rejects it.
export async function pushEdgeResult(db, interviewId) {
  const url = process.env.EDGE_RESULTS_URL;
  const key = process.env.EDGE_RESULTS_API_KEY;
  if (!url || !key) throw new Error("EDGE_RESULTS_URL / EDGE_RESULTS_API_KEY not set.");

  const program = await resolveEdgeProgram(db);
  const loaded = await loadEdgeResult(db, interviewId, program);
  if (!loaded.result) return loaded;

  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": key },
    body: JSON.stringify(loaded.result),
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    const detail = (await resp.text().catch(() => "")).slice(0, 300);
    throw new Error(`Edge rejected the push (${resp.status}): ${detail}`);
  }
  return { sent: true };
}

// For a recording/transcript link saved by a background job (the nightly
// sweep, the Apps Script) rather than through the app. Only for Edge 2.0
// interviews: stamps a fresh updatedAt — so Edge's "changed since" manual
// sync also sees the new link — then pushes. Non-Edge interviews (Academy
// included) are left completely untouched: no write, no push.
export async function touchAndPushEdgeResult(db, interviewId) {
  const program = await resolveEdgeProgram(db);
  const loaded = await loadEdgeResult(db, interviewId, program);
  if (!loaded.result) return loaded;
  await db.collection("interviews").doc(interviewId).update({ updatedAt: new Date().toISOString() });
  return pushEdgeResult(db, interviewId);
}
