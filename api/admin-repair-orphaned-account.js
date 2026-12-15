import { getDb } from "./_lib/firebaseAdmin.js";
import { getAuth } from "firebase-admin/auth";

// Repairs one orphan found by admin-find-orphaned-accounts.js — recreates
// the missing Firebase Auth account with the SAME uid as its surviving
// users/{uid} Firestore profile (never a new, random one), so every
// interview/availability/invoice record already referencing that uid as
// interviewerId stays linked. No password is set here — the frontend
// (src/features/settings/UserManagementTab.jsx) sends a standard password
// reset email right after this succeeds, same self-serve flow as any other
// password reset in this app.
//
// POST /api/admin-repair-orphaned-account
// Body: { targetUid: string }
// Auth: "Authorization: Bearer <caller's Firebase ID token>" — same
// admin-only check as admin-update-user-email.js.

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "method_not_allowed" });
  }

  try {
    const db = getDb();

    const header = req.headers.authorization || "";
    const idToken = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!idToken) {
      return res.status(401).json({ success: false, error: "unauthorized" });
    }

    let callerUid;
    try {
      ({ uid: callerUid } = await getAuth().verifyIdToken(idToken));
    } catch {
      return res.status(401).json({ success: false, error: "unauthorized" });
    }

    const callerSnap = await db.collection("users").doc(callerUid).get();
    const callerRole = callerSnap.exists ? callerSnap.data().role : null;
    if (callerRole !== "admin") {
      return res.status(403).json({ success: false, error: "forbidden", message: "Only an admin can repair an account." });
    }

    const { targetUid } = req.body || {};
    if (!targetUid) {
      return res.status(400).json({ success: false, error: "invalid_parameter", message: "targetUid is required." });
    }

    const targetSnap = await db.collection("users").doc(targetUid).get();
    if (!targetSnap.exists) {
      return res.status(404).json({ success: false, error: "not_found", message: "No profile exists for that uid." });
    }
    const { email, displayName } = targetSnap.data();
    if (!email) {
      return res.status(400).json({ success: false, error: "no_email", message: "That profile has no email on file." });
    }

    // Safety: if an Auth account already exists for this uid, this isn't
    // actually an orphan (anymore) — don't touch it.
    const alreadyExists = await getAuth().getUser(targetUid).catch(() => null);
    if (alreadyExists) {
      return res.status(409).json({ success: false, error: "already_exists", message: "An Auth account already exists for this uid — nothing to repair." });
    }

    await getAuth().createUser({ uid: targetUid, email, emailVerified: true, displayName: displayName || undefined });

    return res.status(200).json({ success: true, uid: targetUid, email });
  } catch (err) {
    console.error("admin-repair-orphaned-account error:", err);
    return res.status(500).json({ success: false, error: "internal_error", message: err?.message || "Unexpected error." });
  }
}
