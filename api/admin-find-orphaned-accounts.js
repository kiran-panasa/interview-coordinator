import { getDb } from "./_lib/firebaseAdmin.js";
import { getAuth } from "firebase-admin/auth";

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
//
// GET /api/admin-find-orphaned-accounts
// Auth: "Authorization: Bearer <caller's Firebase ID token>" — same
// admin-only check as admin-update-user-email.js.

export default async function handler(req, res) {
  if (req.method !== "GET") {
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
      return res.status(403).json({ success: false, error: "forbidden", message: "Only an admin can run this check." });
    }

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
  } catch (err) {
    console.error("admin-find-orphaned-accounts error:", err);
    return res.status(500).json({ success: false, error: "internal_error", message: err?.message || "Unexpected error." });
  }
}
