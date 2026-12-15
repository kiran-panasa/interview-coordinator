// One-off recovery tool: recreates a Firebase Auth account that was lost
// (e.g. deleted by the old loadProfile bug in src/AuthContext.jsx, already
// fixed so this can't happen again going forward) while its Firestore
// users/{uid} profile doc survived untouched.
//
// Recreating with the SAME uid as that existing Firestore doc is the whole
// point — a plain "Sign up" on the login page would get Firebase to assign
// a brand new random uid instead, which would orphan every interview/
// availability/invoice record that references this person's OLD uid as
// interviewerId.
//
// Usage:
//   node scripts/recover-auth-account.js --key <path-to-service-account.json> --uid <existing-firestore-doc-id> --email <email> --password <new-password>
//
// The service account JSON (Firebase Console -> Project Settings (gear
// icon) -> Service Accounts tab -> Generate new private key) is read from
// disk only, never committed, never sent anywhere else by this script.
// Delete the downloaded key file once you're done with it.

import { readFileSync } from "fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

const keyPath  = arg("key");
const uid      = arg("uid");
const email    = arg("email");
const password = arg("password");

if (!keyPath || !uid || !email || !password) {
  console.error("Usage: node scripts/recover-auth-account.js --key <service-account.json> --uid <uid> --email <email> --password <new-password>");
  process.exit(1);
}

const serviceAccount = JSON.parse(readFileSync(keyPath, "utf8"));
initializeApp({ credential: cert(serviceAccount) });
const auth = getAuth();

const existing = await auth.getUser(uid).catch(() => null);
if (existing) {
  console.error(`A user already exists with uid ${uid} (email: ${existing.email}). Aborting — nothing changed.`);
  process.exit(1);
}

const user = await auth.createUser({ uid, email, password, emailVerified: true });
console.log(`Created Auth account for ${user.email} with uid ${user.uid}.`);
console.log("They can now sign in with this email and the password you just set.");
