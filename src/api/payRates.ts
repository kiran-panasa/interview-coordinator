import { db } from "../firebase";
import {
  collection, doc, getDocs, addDoc, deleteDoc, query, where, orderBy,
} from "firebase/firestore";
import type { PayRate } from "../types";
import { rateKeyFor } from "../utils/payRateHistory";

// Every revision ever entered, across every vendor/interviewer/duration/
// outcome — see the PayRate type's own comment on why a change is always a
// new doc, never an edit in place. Fetched as one flat list; callers
// resolve "current" (resolveCurrentPayRates) or "active on date X"
// (activeRateAsOf) themselves — see src/utils/payRateHistory.js.
export async function getPayRates(): Promise<PayRate[]> {
  const snap = await getDocs(query(collection(db, "payRates"), orderBy("effectiveFrom", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as PayRate));
}

// Always a NEW document — never updates an existing one. effectiveFrom
// defaults to today when not given (the common case: "change it starting
// now"); rateKey is derived here so every caller shares the exact same
// grouping key instead of re-deriving it ad hoc.
export async function addPayRateRevision(
  data: Omit<PayRate, "id" | "rateKey" | "createdAt" | "effectiveFrom"> & { effectiveFrom?: string },
  createdBy: string
): Promise<string> {
  const rateKey = rateKeyFor(data.vendorId, data.interviewerId, data.duration, data.outcome);
  const ref = await addDoc(collection(db, "payRates"), {
    ...data,
    rateKey,
    effectiveFrom: data.effectiveFrom || new Date().toISOString().slice(0, 10),
    createdAt: new Date().toISOString(),
    createdBy,
  });
  return ref.id;
}

// Wipes EVERY revision of one cell — used when a cell is blanked back to
// "unpaid" or its whole Duration/Outcome column is removed. Unlike a single
// revision's own one-off correction, this means "there was never a rate
// here," so the full history goes with it rather than just the latest
// entry.
export async function deletePayRateKey(rateKey: string): Promise<void> {
  const snap = await getDocs(query(collection(db, "payRates"), where("rateKey", "==", rateKey)));
  await Promise.all(snap.docs.map(d => deleteDoc(d.ref)));
}

// Removes exactly one revision (e.g. undoing a just-made typo) without
// touching any other revision sharing the same rateKey.
export async function deletePayRateRevision(id: string): Promise<void> {
  await deleteDoc(doc(db, "payRates", id));
}
