import { db } from "../firebase";
import {
  collection, doc, addDoc, getDocs, deleteDoc, query, where,
} from "firebase/firestore";
import type { Invoice } from "../types";

// Frozen snapshots only — never updated in place (see the Invoice type's
// own comment on why) — so the only writes here are create/delete, no
// update function.
export async function createInvoice(data: Omit<Invoice, "id" | "generatedAt">): Promise<string> {
  const ref = await addDoc(collection(db, "invoices"), {
    ...data, generatedAt: new Date().toISOString(),
  });
  return ref.id;
}

export async function getInvoicesForVendor(vendorId: string): Promise<Invoice[]> {
  const snap = await getDocs(query(
    collection(db, "invoices"),
    where("scope", "==", "vendor"),
    where("vendorId", "==", vendorId),
  ));
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as Invoice))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
}

export async function getInvoicesForInterviewer(interviewerId: string): Promise<Invoice[]> {
  const snap = await getDocs(query(
    collection(db, "invoices"),
    where("scope", "==", "individual"),
    where("interviewerId", "==", interviewerId),
  ));
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as Invoice))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
}

export async function deleteInvoice(id: string): Promise<void> {
  await deleteDoc(doc(db, "invoices", id));
}
