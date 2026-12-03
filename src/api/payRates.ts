import { db } from "../firebase";
import {
  collection, doc, getDocs, addDoc, updateDoc, deleteDoc, query, orderBy,
} from "firebase/firestore";
import type { PayRate } from "../types";

// One rate per (Program, Duration, Outcome) combination — the admin-managed
// pricing table invoice generation (both the per-vendor Invoice tab and an
// individual interviewer's own invoice) multiplies interview counts
// against. Program-keyed rather than template-keyed, so it works for every
// program without a code change, and a program added later just needs its
// own rates added here. "duration" is minutes (matches Interview.duration/
// DURATIONS); "outcome" is "completed" or "no_show" — the only two interview
// statuses this app currently pays for.
export async function getPayRates(): Promise<PayRate[]> {
  const snap = await getDocs(query(collection(db, "payRates"), orderBy("programName")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as PayRate));
}

export async function addPayRate(data: Omit<PayRate, "id" | "createdAt">): Promise<string> {
  const ref = await addDoc(collection(db, "payRates"), {
    ...data, createdAt: new Date().toISOString(),
  });
  return ref.id;
}

export async function updatePayRate(id: string, amount: number): Promise<void> {
  await updateDoc(doc(db, "payRates", id), { amount, updatedAt: new Date().toISOString() });
}

export async function deletePayRate(id: string): Promise<void> {
  await deleteDoc(doc(db, "payRates", id));
}
