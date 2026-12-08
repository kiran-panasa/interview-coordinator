import { getDb } from "./_lib/firebaseAdmin.js";
import { getAuth } from "firebase-admin/auth";
import { pushEdgeResult, safeEqual, touchAndPushEdgeResult } from "./_lib/edgeResults.js";

// Called BY our own frontend right after any change to an interview's
// status, feedback or recording/transcript link (see pushToEdgeIfApplicable
// in src/api/interviews.ts). The client only ever sends an id — the result
// itself is read server-side, and non-Edge interviews are skipped here, so
// the frontend doesn't need to know which program an interview belongs to.
// Keeps EDGE_RESULTS_API_KEY out of the browser bundle.
//
// Also called by the Apps Script once it has saved an interview's
// recording link (Meet takes a while to process it, so it lands after the
// interview was marked completed). That path uses a shared secret, since
// Apps Script isn't a logged-in user, and also stamps updatedAt so Edge's
// "changed since" manual sync sees the new link — Edge interviews only.
//
// POST /api/push-edge-result
// Body: { interviewId: string }
// Auth: EITHER "Authorization: Bearer <this app's own Firebase ID token>"
//       (the frontend) OR "x-internal-secret: <EDGE_PUSH_INTERNAL_SECRET>"
//       (the Apps Script recording sweep)

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "method_not_allowed" });
  }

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
