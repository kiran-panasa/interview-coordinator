import { db } from "../firebase";
import { doc, getDoc, setDoc, onSnapshot } from "firebase/firestore";
import type { FeedbackDeadlineSettings } from "../types";
import { reportFirestoreListenerError } from "../utils/firestoreSubscribe";

// Single-document settings collection — same shape as nudgeSettings.ts /
// selfBookSettings.ts / interviewerBreakSettings.ts.
const SETTINGS_DOC = doc(db, "settings", "feedbackDeadline");

// Matches the policy already in force/announced to panelists (same-day
// 11:59 PM, 50% deduction if missed) — not an arbitrary placeholder, so
// the feature enforces what's already been communicated from the moment
// it ships, with no separate first-time setup step required.
const DEFAULTS: FeedbackDeadlineSettings = {
  graceDays: 0,
  graceTime: "23:59",
  latePenaltyPercent: 50,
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
