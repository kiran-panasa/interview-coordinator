import { db } from "../firebase";
import {
  collection, doc, getDocs, addDoc, deleteDoc, query, where, orderBy, writeBatch, onSnapshot,
} from "firebase/firestore";
import type { PayRate } from "../types";
import { rateKeyFor } from "../utils/payRateHistory";
import { reportFirestoreListenerError } from "../utils/firestoreSubscribe";

// Every revision ever entered, across every vendor/interviewer/duration/
// outcome — see the PayRate type's own comment on why a change is always a
// new doc, never an edit in place. Fetched as one flat list; callers
// resolve "current" (resolveCurrentPayRates) or "active on date X"
// (activeRateAsOf) themselves — see src/utils/payRateHistory.js.
export async function getPayRates(): Promise<PayRate[]> {
  const snap = await getDocs(query(collection(db, "payRates"), orderBy("effectiveFrom", "desc")));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as PayRate));
}

// Live version of getPayRates — a one-time fetch meant every open tab/
// device only ever saw whatever was loaded when the page opened, so a
// change made on one laptop (or one browser tab) never appeared on
// another until that other one was manually reloaded. Settings -> Pay
// Rates (and anywhere else rates need to stay current across devices)
// should prefer this over the one-shot fetch.
export function subscribeToPayRates(callback: (payRates: PayRate[]) => void): () => void {
  return onSnapshot(
    query(collection(db, "payRates"), orderBy("effectiveFrom", "desc")),
    snap => callback(snap.docs.map(d => ({ id: d.id, ...d.data() } as PayRate))),
    err => reportFirestoreListenerError("payRates", err)
  );
}

// Always a NEW document — never updates an existing one. effectiveFrom
// defaults to today when not given (the common case: "change it starting
// now"); rateKey is derived here so every caller shares the exact same
// grouping key instead of re-deriving it ad hoc.
export async function addPayRateRevision(
  data: Omit<PayRate, "id" | "rateKey" | "createdAt" | "effectiveFrom"> & { effectiveFrom?: string },
  createdBy: string
): Promise<string> {
  const rateKey = rateKeyFor(data.vendorId, data.interviewerId, data.duration, data.outcome, data.programIds);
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

// The one deliberate exception to "a rate is never edited in place" (see
// PayRate's own comment in types.ts): correcting a row's effectiveFrom
// AFTER the fact, but ONLY while it's still that row's one and only
// period — i.e. nothing has ever actually been revised yet, so there's no
// real "this changed on date X" history to protect. Lets an admin backdate
// a rate they already typed in (defaulting to "today", before this had a
// way to set it) so it can still price an already-elapsed month, without
// having to delete and re-enter it. See PayRatesTab.jsx's RowHistoryButton,
// the only caller — it only offers this while periods.length === 1.
export async function updatePayRatesEffectiveFrom(ids: string[], effectiveFrom: string): Promise<void> {
  const batch = writeBatch(db);
  ids.forEach(id => batch.update(doc(db, "payRates", id), { effectiveFrom }));
  await batch.commit();
}

// One-time data repair for a since-fixed bug: addPayRateRevision used to
// compute rateKey WITHOUT programIds, so two different program groups for
// the same vendor/interviewer/duration/outcome (e.g. a 60 min Academy rate
// and a 60 min Edge 2.0 rate, after "+ Add Program" split them) silently
// collided under the identical key — resolveCurrentPayRates then kept only
// whichever had the latest effectiveFrom and the OTHER's real, saved rate
// just vanished from every grid (while still sitting in Firestore
// untouched, which is why it could look fine on one device's cached load
// and missing on another's). Recomputes every doc's rateKey from its own
// fields and corrects any that don't match what the fixed function would
// now produce. Safe to call repeatedly — a no-op once nothing's wrong.
export async function repairPayRateKeys(): Promise<number> {
  const snap = await getDocs(collection(db, "payRates"));
  const mismatched = snap.docs.filter(d => {
    const data = d.data() as PayRate;
    return data.rateKey !== rateKeyFor(data.vendorId, data.interviewerId, data.duration, data.outcome, data.programIds);
  });
  for (let i = 0; i < mismatched.length; i += 450) {
    const batch = writeBatch(db);
    mismatched.slice(i, i + 450).forEach(d => {
      const data = d.data() as PayRate;
      batch.update(d.ref, { rateKey: rateKeyFor(data.vendorId, data.interviewerId, data.duration, data.outcome, data.programIds) });
    });
    await batch.commit();
  }
  return mismatched.length;
}
