import { db } from "../firebase";
import { doc, getDoc, setDoc, updateDoc, deleteField } from "firebase/firestore";
import type { PayRateDefaultPercentages, InterviewStatus } from "../types";

// Single-document settings collection — same shape/reasoning as
// selfBookSettings.ts/nudgeSettings.ts's own SETTINGS_DOC (there's only
// ever one set of defaults for the whole app).
const SETTINGS_DOC = doc(db, "settings", "payRateDefaultPercentages");

const DEFAULTS: PayRateDefaultPercentages = { percentages: {} };

export async function getPayRateDefaultPercentages(): Promise<PayRateDefaultPercentages> {
  const snap = await getDoc(SETTINGS_DOC);
  return snap.exists() ? (snap.data() as PayRateDefaultPercentages) : DEFAULTS;
}

// Sets (or clears, with pct=null) exactly one outcome's default % — a
// dotted-field update so two different outcomes edited close together
// never race/clobber each other the way a read-modify-write of the whole
// map could.
export async function setPayRateDefaultPercentage(
  outcome: InterviewStatus, pct: number | null, updatedBy: string
): Promise<void> {
  const snap = await getDoc(SETTINGS_DOC);
  if (!snap.exists()) {
    await setDoc(SETTINGS_DOC, {
      percentages: pct != null ? { [outcome]: pct } : {},
      updatedAt: new Date().toISOString(), updatedBy,
    });
    return;
  }
  await updateDoc(SETTINGS_DOC, {
    [`percentages.${outcome}`]: pct != null ? pct : deleteField(),
    updatedAt: new Date().toISOString(), updatedBy,
  });
}
