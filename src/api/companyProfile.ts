import { db } from "../firebase";
import { doc, getDoc, setDoc } from "firebase/firestore";
import type { CompanyProfile } from "../types";

// Single-document settings collection — same shape/reasoning as
// payRateDefaults.ts's own SETTINGS_DOC. NxtWave's own fixed "Billed To"
// details printed on every invoice (src/utils/invoiceDocument.js) — set
// once here (Settings → General), NEVER editable per-vendor or per-invoice
// (see the Vendor/User billing fields in types.ts for the OTHER side,
// "Billed By", which IS per-vendor/per-panelist editable).
const SETTINGS_DOC = doc(db, "settings", "companyProfile");

const DEFAULTS: CompanyProfile = { name: "", address: "", gstin: "", pan: "" };

export async function getCompanyProfile(): Promise<CompanyProfile> {
  const snap = await getDoc(SETTINGS_DOC);
  return snap.exists() ? ({ ...DEFAULTS, ...snap.data() } as CompanyProfile) : DEFAULTS;
}

export async function setCompanyProfile(profile: CompanyProfile, updatedBy: string): Promise<void> {
  await setDoc(SETTINGS_DOC, { ...profile, updatedAt: new Date().toISOString(), updatedBy });
}
