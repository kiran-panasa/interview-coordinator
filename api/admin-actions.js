import { getDb } from "./_lib/firebaseAdmin.js";
import { getAuth } from "firebase-admin/auth";

// Single admin-only endpoint multiplexing a few distinct Admin-SDK-only
// actions, instead of one serverless function file per action. This
// project is on Vercel's Hobby plan, which caps Serverless Functions per
// deployment at 12 — this repo was already sitting right at that limit,
// so adding admin-find-orphaned-accounts.js + admin-repair-orphaned-
// account.js as two more files quietly failed every deployment after the
// build itself succeeded (no code-level error at all — the platform just
// rejects the function count during its own deploy step, which doesn't
// show up in `vite build`/tsc locally and barely surfaces in Vercel's own
// CLI output). Multiplexing everything here via `action` keeps the
// function count flat no matter how many admin-only server actions get
// added later — add a new action, not a new file.
//
// POST /api/admin-actions
// Body: { action: "update_email", targetUserId, newEmail }
//     | { action: "find_orphans" }
//     | { action: "repair_orphan", targetUid }
// Auth: "Authorization: Bearer <caller's Firebase ID token>" — the
// caller's own users/{uid} Firestore doc must have role === "admin"
// (the strict admin role, not the broader ADMIN_ROLES page-access set).

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "method_not_allowed" });
  }

  // Everything below runs inside this try, including Admin SDK init. An init
  // failure outside a try used to make Vercel return its own plain-text error
  // page, which the browser then failed to parse as JSON — hiding the real cause.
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
      return res.status(403).json({ success: false, error: "forbidden", message: "Admins only." });
    }

    const { action } = req.body || {};
    if (action === "update_email")   return await updateEmail(db, req, res);
    if (action === "find_orphans")   return await findOrphans(db, res);
    if (action === "repair_orphan")  return await repairOrphan(db, req, res);
    return res.status(400).json({ success: false, error: "invalid_action" });
  } catch (err) {
    console.error("admin-actions error:", err);
    return res.status(500).json({ success: false, error: "internal_error", message: err?.message || "Unexpected error." });
  }
}

// Changes an interviewer/admin's actual LOGIN email (the Firebase Auth
// account), not just the display field in Firestore. Every other
// admin-on-user action in this app (changeRole, revoke, Set Phone — see
// src/pages/admin/SettingsPage.jsx) is a plain client-side Firestore write,
// because none of them touch the Auth account itself. Email is different:
// users/{uid}.email and the Auth user's real email are two separate things,
// and nothing keeps them in sync automatically. Writing only the Firestore
// field (the "obvious" quick way to do this) would silently desync them —
// the UI would show the new email while the person could still only log in
// with the old one. The Firebase client SDK can't fix this either:
// updateEmail() only works on the CURRENTLY signed-in user's own account,
// not another user's, by design. An admin changing someone ELSE's email
// requires the Admin SDK, which only runs server-side — hence this action.
async function updateEmail(db, req, res) {
  const { targetUserId, newEmail } = req.body || {};
  if (!targetUserId || !newEmail) {
    return res.status(400).json({ success: false, error: "invalid_parameter", message: "targetUserId and newEmail are required." });
  }
  const trimmedEmail = String(newEmail).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
    return res.status(400).json({ success: false, error: "invalid_email", message: "That doesn't look like a valid email address." });
  }

  const targetSnap = await db.collection("users").doc(targetUserId).get();
  if (!targetSnap.exists) {
    return res.status(404).json({ success: false, error: "not_found" });
  }
  const oldEmail = targetSnap.data().email || "";
  if (oldEmail.toLowerCase() === trimmedEmail) {
    return res.status(200).json({ success: true, oldEmail, newEmail: trimmedEmail, unchanged: true });
  }

  try {
    // Updates the actual Auth account — this is what the person logs in
    // with. Their password is untouched; they sign in the same way as
    // before, just with the new email.
    await getAuth().updateUser(targetUserId, { email: trimmedEmail });

    // Keep the Firestore profile in sync — every notification/display/
    // export in the app reads from here, not from Auth directly.
    await db.collection("users").doc(targetUserId).update({ email: trimmedEmail });

    // Interviews carry a copy of the interviewer's email from when they were
    // scheduled. Without updating those too, the interviewer's own list and
    // admin filters would stop matching them after the change.
    const ivSnap = await db.collection("interviews").where("interviewerId", "==", targetUserId).get();
    for (let i = 0; i < ivSnap.docs.length; i += 450) {
      const batch = db.batch();
      ivSnap.docs.slice(i, i + 450).forEach(d => batch.update(d.ref, { interviewerEmail: trimmedEmail }));
      await batch.commit();
    }

    return res.status(200).json({ success: true, oldEmail, newEmail: trimmedEmail });
  } catch (err) {
    if (err?.code === "auth/email-already-exists") {
      return res.status(409).json({ success: false, error: "email_in_use", message: "That email is already used by another account." });
    }
    if (err?.code === "auth/invalid-email") {
      return res.status(400).json({ success: false, error: "invalid_email", message: "That doesn't look like a valid email address." });
    }
    throw err;
  }
}

// Read-only diagnostic for the exact failure mode src/AuthContext.jsx's
// loadProfile used to be able to cause (see commit 39614a3): a
// users/{uid} Firestore profile surviving while its matching Firebase
// AUTH account got deleted out from under it, leaving that person locked
// out with a generic "Invalid email or password" and no way back in
// through the login page itself (see scripts/recover-auth-account.js,
// the tool used to repair one already-found case of this by hand).
//
// Finds every such orphan across the WHOLE project in one request instead
// of waiting for each affected person to notice and report it individually.
async function findOrphans(db, res) {
  // Every Firestore profile — doc id IS the uid it was created for.
  const usersSnap = await db.collection("users").get();

  // Every real Auth account, paginated (listUsers caps at 1000/page).
  const authUids = new Set();
  let pageToken;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    page.users.forEach(u => authUids.add(u.uid));
    pageToken = page.pageToken;
  } while (pageToken);

  const orphaned = usersSnap.docs
    .filter(d => !authUids.has(d.id))
    .map(d => ({
      uid:         d.id,
      email:       d.data().email || null,
      displayName: d.data().displayName || null,
      role:        d.data().role || null,
      status:      d.data().status || null,
    }));

  return res.status(200).json({
    success: true,
    totalProfiles: usersSnap.size,
    totalAuthAccounts: authUids.size,
    orphanedCount: orphaned.length,
    orphaned,
  });
}

// Repairs one orphan found by findOrphans above — recreates the missing
// Firebase Auth account with the SAME uid as its surviving users/{uid}
// Firestore profile (never a new, random one), so every interview/
// availability/invoice record already referencing that uid as
// interviewerId stays linked. No password is set here — the frontend
// (src/features/settings/UserManagementTab.jsx) sends a standard password
// reset email right after this succeeds, same self-serve flow as any other
// password reset in this app.
async function repairOrphan(db, req, res) {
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
}
