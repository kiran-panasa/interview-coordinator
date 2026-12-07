import { db } from "../firebase";
import { doc, getDoc, setDoc, onSnapshot } from "firebase/firestore";
import type { FeedbackDeadlineSettings } from "../types";
import { reportFirestoreListenerError } from "../utils/firestoreSubscribe";

// Single-document settings collection — same shape as nudgeSettings.ts /
// selfBookSettings.ts / interviewerBreakSettings.ts.
const SETTINGS_DOC = doc(db, "settings", "feedbackDeadline");

// Matches the deadline already announced to panelists (same-day 11:59 PM)
// — not an arbitrary placeholder, so the feature enforces it from the
// moment it ships, with no separate first-time setup step required. What a
// late submission actually pays is configured separately, as
// LATE_FEEDBACK_OUTCOME's own rate in Pay Rates. neverSubmittedGraceDays
// starts disabled (null) — auto-closing a status is a bigger step than
// just flagging one, so it's opt-in, not a numeric default.
const DEFAULTS: FeedbackDeadlineSettings = {
  graceDays: 0,
  graceTime: "23:59",
  neverSubmittedGraceDays: null,
};

export function subscribeToFeedbackDeadlineSettings(
  callback: (settings: FeedbackDeadlineSettings) => void
): () => void {
  return onSnapshot(
    SETTINGS_DOC,
    snap => callback(snap.exists() ? (snap.data() as FeedbackDeadlineSettings) : DEFAULTS),
    err => reportFirestoreListenerError("feedbackDeadlineSettings", err)
  );
}

export async function getFeedbackDeadlineSettings(): Promise<FeedbackDeadlineSettings> {
  const snap = await getDoc(SETTINGS_DOC);
  return snap.exists() ? (snap.data() as FeedbackDeadlineSettings) : DEFAULTS;
}

export async function updateFeedbackDeadlineSettings(
  data: Partial<Omit<FeedbackDeadlineSettings, "updatedAt">>,
  updatedBy: string
): Promise<void> {
  await setDoc(
    SETTINGS_DOC,
    { ...DEFAULTS, ...data, updatedAt: new Date().toISOString(), updatedBy },
    { merge: true }
  );
}
