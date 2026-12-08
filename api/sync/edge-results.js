import { getDb } from "../_lib/firebaseAdmin.js";
import { getAuth } from "firebase-admin/auth";
import {
  EDGE_PROGRAM_NAME, buildEdgeResult, checkEdgeResultsAuth, resolveEdgeProgram,
  pushEdgeResult, safeEqual, touchAndPushEdgeResult,
} from "../_lib/edgeResults.js";

// Pull side of the Edge results integration — what the Edge portal's own
// "Sync results" button calls (from Edge's BACKEND, which holds the token).
// Returns the same per-interview object the automatic push sends (see
// api/_lib/edgeResults.js), for Edge 2.0 interviews only, in every status.
// See README-edge-results.md for the full contract.
//
// ONE serverless function serves both Edge directions — the Hobby plan caps
// a deployment at 12 functions, so the push endpoint lives here too:
//   GET  /api/sync/edge-results  → manual sync (Edge's Sync button)
//   POST /api/push-edge-result   → automatic push trigger (rewritten here in
//                                  vercel.json; see handlePush below)

const BATCH_SIZE = 200;
const MAX_BATCHES = 10;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

function sendJson(res, status, body) {
  res.status(status).setHeader("Cache-Control", "no-store").json(body);
}

function encodeCursor(orderValue, docId) {
  return Buffer.from(JSON.stringify({ v: orderValue, id: docId }), "utf8").toString("base64url");
}
function decodeCursor(token) {
  try {
    const { v, id } = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
    if (typeof id !== "string" || v === undefined) return null;
    return { orderValue: v, docId: id };
  } catch {
    return null;
  }
}

// Fills candidateUid for older interviews created before it was snapshotted
// onto the interview, with one batched read instead of one per interview.
async function fillMissingUids(db, docs) {
  const missing = [...new Set(docs.filter(d => !d.data().candidateUid && d.data().candidateId).map(d => d.data().candidateId))];
  const uidByCandidateId = new Map();
  if (missing.length) {
    const snaps = await db.getAll(...missing.map(id => db.collection("candidates").doc(id)));
    snaps.forEach(s => { if (s.exists && s.data().uid) uidByCandidateId.set(s.id, s.data().uid); });
  }
  return docs.map(d => {
    const iv = d.data();
    const uid = iv.candidateUid || uidByCandidateId.get(iv.candidateId) || null;
    return { id: d.id, iv: uid ? { ...iv, candidateUid: uid } : iv };
  });
}

// Automatic push trigger. Called by our own frontend after any status,
// feedback or recording/transcript change (pushToEdgeIfApplicable in
// src/api/interviews.ts), and by the Apps Script after it saves a
// recording/transcript link. Only an interview id comes in; the result is
// read server-side and non-Edge interviews are skipped.
// Auth: EITHER "Authorization: Bearer <Firebase ID token>" (frontend) OR
//       "x-internal-secret: <EDGE_PUSH_INTERNAL_SECRET>" (Apps Script, which
//       also stamps updatedAt so the manual sync sees the new link).
async function handlePush(req, res) {
  // getDb() initializes the Admin app; must run before getAuth().
  const db = getDb();

  const internalSecret = req.headers["x-internal-secret"];
  const expectedSecret = process.env.EDGE_PUSH_INTERNAL_SECRET;
  const viaInternalSecret = !!(internalSecret && expectedSecret && safeEqual(internalSecret, expectedSecret));

  if (!viaInternalSecret) {
    const header = req.headers.authorization || "";
    const idToken = header.startsWith("Bearer ") ? header.slice(7) : null;
    try {
      if (!idToken) throw new Error("missing token");
      await getAuth().verifyIdToken(idToken);
    } catch {
      return res.status(401).json({ success: false, error: "unauthorized" });
    }
  }

  const { interviewId } = req.body || {};
  if (!interviewId || typeof interviewId !== "string") {
    return res.status(400).json({ success: false, error: "invalid_parameter", message: "interviewId is required" });
  }

  try {
    const outcome = viaInternalSecret
      ? await touchAndPushEdgeResult(db, interviewId)
      : await pushEdgeResult(db, interviewId);
    if (outcome.notFound) return res.status(404).json({ success: false, error: "not_found" });
    if (outcome.skipped) return res.status(200).json({ success: true, skipped: true });
    return res.status(200).json({ success: true });
  } catch (err) {
    console.error("push-edge-result error:", interviewId, err);
    return res.status(502).json({ success: false, error: "edge_push_failed" });
  }
}

export default async function handler(req, res) {
  if (req.method === "POST") return handlePush(req, res);

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  if (req.method === "OPTIONS") return res.status(204).end();

  if (req.method !== "GET") {
    return sendJson(res, 405, { success: false, error: "method_not_allowed", message: "Only GET is supported." });
  }

  const authError = checkEdgeResultsAuth(req);
  if (authError) return sendJson(res, authError.status, authError.body);

  // Taken BEFORE reading, so a change made while this request runs is
  // picked up again by the next sync rather than falling into a gap.
  const syncedAt = new Date().toISOString();
  const { lastSyncTime, cursor } = req.query;
  const uid = typeof req.query.uid === "string" ? req.query.uid.trim() : "";

  let lastSyncIso = null;
  if (lastSyncTime) {
    const parsed = new Date(lastSyncTime);
    if (Number.isNaN(parsed.getTime())) {
      return sendJson(res, 400, { success: false, error: "invalid_parameter", message: "lastSyncTime must be a valid ISO-8601 datetime." });
    }
    lastSyncIso = parsed.toISOString();
  }

  let pageSize = DEFAULT_PAGE_SIZE;
  if (req.query.pageSize !== undefined) {
    const n = Number(req.query.pageSize);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_SIZE) {
      return sendJson(res, 400, { success: false, error: "invalid_parameter", message: `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}.` });
    }
    pageSize = n;
  }

  let startAfter = null;
  if (cursor) {
    startAfter = decodeCursor(cursor);
    if (!startAfter) {
      return sendJson(res, 400, { success: false, error: "invalid_parameter", message: "cursor is invalid or corrupted." });
    }
  }

  try {
    const db = getDb();
    const program = await resolveEdgeProgram(db);
    if (!program) {
      return sendJson(res, 500, { success: false, error: "server_misconfigured", message: `Program "${EDGE_PROGRAM_NAME}" was not found in Interview Coordinator.` });
    }
    const tplSnap = await db.collection("interviewTemplates").where("program", "==", program.id).get();
    const templateById = new Map(tplSnap.docs.map(d => [d.id, d.data()]));
    const meta = { syncedAt, program: program.name };
    const toResult = ({ id, iv }) => buildEdgeResult(id, iv, templateById.get(iv.templateId), program);

    // One student: every Edge 2.0 interview they have, unpaged (a student
    // has a handful at most). Matches on the interview's own candidateUid
    // AND on the candidate record, so interviews from before candidateUid
    // was snapshotted are found too.
    if (uid) {
      const [byUidSnap, candSnap] = await Promise.all([
        db.collection("interviews").where("candidateUid", "==", uid).get(),
        db.collection("candidates").where("uid", "==", uid).get(),
      ]);
      const byId = new Map(byUidSnap.docs.map(d => [d.id, d]));
      for (const c of candSnap.docs) {
        const s = await db.collection("interviews").where("candidateId", "==", c.id).get();
        s.docs.forEach(d => byId.set(d.id, d));
      }
      const docs = [...byId.values()].filter(d => templateById.has(d.data().templateId));
      const data = (await fillMissingUids(db, docs))
        .map(x => ({ ...x, iv: { ...x.iv, candidateUid: x.iv.candidateUid || uid } }))
        .map(toResult)
        .sort((a, b) => String(a.updatedAt || "").localeCompare(String(b.updatedAt || "")));
      return sendJson(res, 200, { success: true, data, pagination: { pageSize: data.length, nextCursor: null, hasMore: false }, meta });
    }

    // Everything (no lastSyncTime) or only what changed since lastSyncTime.
    // Edge interviews are picked out of the ordered scan in memory, so no
    // extra Firestore index is needed.
    const orderField = lastSyncIso ? "updatedAt" : "scheduledDate";
    let base = db.collection("interviews");
    if (lastSyncIso) base = base.where("updatedAt", ">", lastSyncIso);
    base = base.orderBy(orderField, "asc").orderBy("__name__", "asc");

    const matched = [];
    let cursorPos = startAfter;
    let exhausted = false;
    for (let batch = 0; batch < MAX_BATCHES && matched.length < pageSize; batch++) {
      let q = base.limit(BATCH_SIZE);
      if (cursorPos) q = q.startAfter(cursorPos.orderValue, cursorPos.docId);
      const snap = await q.get();
      if (snap.empty) { exhausted = true; break; }
      for (const doc of snap.docs) {
        cursorPos = { orderValue: doc.get(orderField), docId: doc.id };
        if (templateById.has(doc.get("templateId"))) {
          matched.push(doc);
          if (matched.length >= pageSize) break;
        }
      }
      if (snap.size < BATCH_SIZE) { exhausted = true; break; }
    }

    const data = (await fillMissingUids(db, matched)).map(toResult);
    const hasMore = !exhausted;
    const nextCursor = hasMore && cursorPos ? encodeCursor(cursorPos.orderValue, cursorPos.docId) : null;
    return sendJson(res, 200, { success: true, data, pagination: { pageSize, nextCursor, hasMore }, meta });
  } catch (err) {
    console.error("edge-results sync error:", err);
    return sendJson(res, 500, { success: false, error: "internal_error", message: "Something went wrong processing the sync request." });
  }
}
