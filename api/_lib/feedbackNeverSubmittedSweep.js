// Date math duplicated from src/utils/feedbackDeadline.js (computeFeedbackDeadline)
// rather than cross-imported, since that file imports from dates.ts — a
// TypeScript file Vite resolves client-side but this plain-Node serverless
// function's own bundler isn't guaranteed to. Keep the two in sync if the
// deadline formula ever changes.
function computeFeedbackDeadline(scheduledDate, graceDays, graceTime) {
  if (!scheduledDate) return null;
  const [h, m] = (graceTime || "23:59").split(":").map(Number);
  const d = new Date(`${scheduledDate}T00:00:00+05:30`);
  d.setDate(d.getDate() + (graceDays || 0));
  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return new Date(`${dateStr}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+05:30`);
}

// Nightly cron (api/cron/close-overdue-feedback.js) — the automatic
// counterpart to the "Feedback Overdue" flag (src/utils/feedbackDeadline.js's
// isFeedbackOverdue, shown on the Interviews page/Interviewer Statistics/
// Vendor Dashboard): once a "scheduled" interview's own feedback deadline
// PLUS this extra configured grace period has passed with feedback still
// never submitted, force-closes it to the terminal status
// "no_feedback_submitted" — now a real PAYABLE_OUTCOMES entry in Pay Rates
// (no rate configured there means ₹0, same convention as any other
// outcome), so a never-submitted interview stops being invisible/excluded
// from every invoice and becomes an explicit, auditable ₹0 line instead.
// Disabled entirely (does nothing) when neverSubmittedGraceDays isn't set —
// auto-changing a status is a bigger step than just flagging one, so it's
// opt-in, not a default.
export async function runFeedbackNeverSubmittedSweep(db, { lookbackDays = 90, maxPerRun = 200 } = {}) {
  const settingsSnap = await db.collection("settings").doc("feedbackDeadline").get();
  const settings = settingsSnap.exists ? settingsSnap.data() : {};
  const { graceDays = 0, graceTime = "23:59", neverSubmittedGraceDays } = settings;
  if (neverSubmittedGraceDays == null) {
    return { scanned: 0, closed: 0, skipped: "neverSubmittedGraceDays not configured" };
  }

  const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const snap = await db.collection("interviews")
    .where("status", "==", "scheduled")
    .where("scheduledDate", ">=", since)
    .get();

  const now = new Date();
  let closed = 0;
  for (const docSnap of snap.docs) {
    if (closed >= maxPerRun) break;
    const iv = docSnap.data();
    const deadline = computeFeedbackDeadline(iv.scheduledDate, graceDays, graceTime);
    if (!deadline) continue;
    const cutoff = new Date(deadline.getTime() + neverSubmittedGraceDays * 24 * 60 * 60 * 1000);
    if (now <= cutoff) continue;

    await docSnap.ref.update({
      status: "no_feedback_submitted",
      autoClosedNoFeedbackAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    await docSnap.ref.collection("history").add({
      changes: [{ field: "status", label: "Status", from: "scheduled", to: "no_feedback_submitted" }],
      changedBy: "system",
      changedByName: "Auto-closed (feedback never submitted)",
      changedAt: now.toISOString(),
      calendarSyncStatus: "not_applicable",
      notificationStatus: "not_applicable",
    });
    closed++;
  }

  return { scanned: snap.size, closed };
}
