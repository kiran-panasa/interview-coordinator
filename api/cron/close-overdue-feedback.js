import { getDb } from "../_lib/firebaseAdmin.js";
import { runFeedbackNeverSubmittedSweep } from "../_lib/feedbackNeverSubmittedSweep.js";

// GET /api/cron/close-overdue-feedback — scheduled daily by vercel.json's
// "crons" entry, same auth pattern as cron/generate-ai-reports.js (Vercel
// sends "Authorization: Bearer $CRON_SECRET" automatically for scheduled
// invocations; anyone else hitting this URL directly gets rejected).
//
// Force-closes a still-"scheduled" interview to "no_feedback_submitted"
// once its feedback deadline (Settings -> General -> Feedback Deadline)
// plus its own extra "auto-close after" grace period has passed with
// feedback still never submitted — see _lib/feedbackNeverSubmittedSweep.js
// for the actual logic. A no-op (0 scanned/closed) whenever that grace
// period isn't configured.

export default async function handler(req, res) {
  const authHeader = req.headers.authorization || "";
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "unauthorized" });
  }

  try {
    const db = getDb();
    const result = await runFeedbackNeverSubmittedSweep(db);
    return res.status(200).json(result);
  } catch (err) {
    console.error("cron/close-overdue-feedback error:", err);
    return res.status(500).json({ error: "internal_error", message: err?.message || "Unexpected error." });
  }
}
