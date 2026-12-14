import { db } from "../firebase";
import {
  collection, doc, addDoc, getDocs, deleteDoc, updateDoc, query, where,
} from "firebase/firestore";
import type { Invoice } from "../types";

// The frozen NUMBERS (lineItems/total/etc.) are never updated in place
// (see the Invoice type's own comment on why) — only `status` ever
// changes afterward, via confirmInvoice/markInvoiceProcessed below.
export async function createInvoice(data: Omit<Invoice, "id" | "generatedAt" | "status">): Promise<string> {
  const ref = await addDoc(collection(db, "invoices"), {
    ...data, status: "pending_confirmation", generatedAt: new Date().toISOString(),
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

// Bulk version of getInvoicesForInterviewer above — the Vendor Dashboard's
// own data source for an "individual"-billingType vendor's Invoice tab
// (each panelist invoices themselves, but the vendor contact can still see
// all of them read-only here; see firestore.rules' matching invoices read
// clause). Same 30-per-`in`-clause chunking as getInterviewsForInterviewers.
export async function getInvoicesForInterviewers(interviewerIds: string[]): Promise<Invoice[]> {
  const ids = [...new Set(interviewerIds)].filter(Boolean);
  if (ids.length === 0) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
  const results = await Promise.all(chunks.map(chunk =>
    getDocs(query(collection(db, "invoices"), where("scope", "==", "individual"), where("interviewerId", "in", chunk)))
  ));
  return results.flatMap(snap => snap.docs.map(d => ({ id: d.id, ...d.data() } as Invoice)))
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
}

// Admin's own centralized Invoices page (AdminInvoicesPage.jsx) — every
// invoice (both scopes, every vendor/panelist) generated for one exact
// calendar month, so it can list everything in one place instead of
// browsing into each vendor's own dashboard one at a time. Relies on the
// admin bulk-generate flow always using a full calendar month's exact
// start date (never an arbitrary custom range — that's the vendor's own
// self-serve "Generate a new invoice" only).
export async function getInvoicesForMonth(periodStart: string): Promise<Invoice[]> {
  const snap = await getDocs(query(collection(db, "invoices"), where("periodStart", "==", periodStart)));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as Invoice));
}

// The vendor contact (scope "vendor") or interviewer (scope "individual")
// this invoice belongs to checking the interview/payment counts are
// accurate from their end — see the Invoice type's own comment on the
// status workflow. One-way: never moves back to "pending_confirmation".
// `confirmationSignature` is the resized data URL from
// utils/signatureImage.js (see SignatureUpload.jsx) — optional only
// because admin's own "Confirm on their behalf" escape hatch
// (AdminInvoicesPage.jsx) has no signature to attach.
export async function confirmInvoice(
  id: string,
  confirmedBy: string,
  confirmedByName?: string,
  confirmationSignature?: string,
): Promise<void> {
  await updateDoc(doc(db, "invoices", id), {
    status: "confirmed",
    confirmedAt: new Date().toISOString(),
    confirmedBy,
    ...(confirmedByName ? { confirmedByName } : {}),
    ...(confirmationSignature ? { confirmationSignature } : {}),
  });
}

// Admin marking a confirmed invoice as acted on (payment initiated) —
// purely a status/bookkeeping flag, no further numbers change.
export async function markInvoiceProcessed(id: string, processedBy: string): Promise<void> {
  await updateDoc(doc(db, "invoices", id), {
    status: "processed", processedAt: new Date().toISOString(), processedBy,
  });
}

export async function deleteInvoice(id: string): Promise<void> {
  await deleteDoc(doc(db, "invoices", id));
}
