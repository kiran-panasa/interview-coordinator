import { db } from "../firebase";
import {
  collection, doc, getDocs, addDoc, updateDoc, deleteDoc, deleteField, query,
} from "firebase/firestore";
import type { PayRate } from "../types";

// One rate per (scope, vendorId?, duration, outcome) combination — see the
// PayRate type's own comment for why this is scoped by WHO is being paid
// (a specific vendor, or the one shared "individual" rate set) rather than
// by program. Fetched as a flat, unsorted list — callers filter down to the
// scope/vendorId they actually need (computeInvoice, PayRatesTab's own
// per-section grouping).
export async function getPayRates(): Promise<PayRate[]> {
  const snap = await getDocs(query(collection(db, "payRates")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as PayRate));
}

export async function addPayRate(data: Omit<PayRate, "id" | "createdAt">): Promise<string> {
  const ref = await addDoc(collection(db, "payRates"), {
    ...data, createdAt: new Date().toISOString(),
  });
  return ref.id;
}

// percentOfCompleted omitted (not undefined — see the PayRate type's own
// comment) clears any previously-stored percentage, same as a plain
// ₹-typed amount should when it overwrites a percentage-derived one.
export async function updatePayRate(id: string, amount: number, percentOfCompleted?: number): Promise<void> {
  await updateDoc(doc(db, "payRates", id), {
    amount,
    percentOfCompleted: percentOfCompleted != null ? percentOfCompleted : deleteField(),
    updatedAt: new Date().toISOString(),
  });
}

export async function deletePayRate(id: string): Promise<void> {
  await deleteDoc(doc(db, "payRates", id));
}
