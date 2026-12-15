import { createContext, useContext, useEffect, useMemo, useCallback, useState } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { auth } from "./firebase";
import { getMyProfile, createUserProfile, getAnyInviteByEmail, updateInvite } from "./api/firestore";
import { logError } from "./utils/logger";
import { onFirestoreListenerError } from "./utils/firestoreSubscribe";
import { BOOTSTRAP_EMAIL } from "./constants/roles";

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [currentUser,  setCurrentUser]  = useState(null);
  const [userProfile,  setUserProfile]  = useState(null);
  const [authLoading,  setAuthLoading]  = useState(true);
  // Set if loadProfile() is still pending after a long timeout — normally
  // this resolves in well under a second, but a corrupted local Firestore
  // cache in one specific browser profile can make the very first read
  // hang forever with no error, no timeout, nothing to click: the app just
  // sits on "Loading…" indefinitely (confirmed via a real report — stuck
  // for days in one profile, works immediately in incognito). This turns
  // that silent infinite hang into a visible, actionable state.
  const [authStuck,    setAuthStuck]    = useState(false);

  const loadProfile = async (user) => {
    // getMyProfile returning null legitimately means "no users/{uid} doc
    // exists" (a plain getDoc, never throws just because the doc is
    // missing) — genuinely different from the READ ITSELF failing
    // (a network blip, a dropped request, a stale token, Firestore being
    // briefly unreachable). The two used to collapse into the same `null`
    // here via .catch(() => null), which meant a transient failure with
    // nothing wrong with the account could reach the "no profile" branch
    // below and have it mistaken for a brand-new illegitimate signup —
    // permanently deleting a real person's Firebase Auth account over
    // nothing worse than a dropped request. Keeping the two separate
    // means that branch can only ever run on a CONFIRMED missing profile.
    let profile, profileFetchFailed = false;
    try {
      profile = await getMyProfile(user.uid);
    } catch (e) {
      logError(e, { label: "getMyProfile" });
      profileFetchFailed = true;
    }

    if (profileFetchFailed) {
      setUserProfile(null);
      return;
    }

    if (!profile) {
      // New account — check invite to assign correct role/status immediately.
      // ANY invite record (not just one still sitting "pending") counts as
      // proof this person was legitimately invited — a "registered" invite
      // just means they already signed up here before, and if their
      // users/{uid} doc is missing now (deleted outside the app, or never
      // finished writing), that's lost profile data, not evidence they were
      // never invited. Checking only a pending invite here used to treat
      // that exact case as a brand-new illegitimate signup and delete the
      // Auth account below — and since the SAME check ran again on every
      // retry (their invite stays "registered", never "pending" again),
      // every subsequent login attempt deleted the account again right
      // after Firebase accepted the password, which looks from the login
      // form like a permanent, unfixable "Invalid email or password".
      const isBootstrap = user.email?.toLowerCase() === BOOTSTRAP_EMAIL.toLowerCase();
      const invite = !isBootstrap ? await getAnyInviteByEmail(user.email).catch(e => { logError(e, { label: "getAnyInviteByEmail" }); return null; }) : null;
      // No invite for this email at all (and not the bootstrap admin) —
      // reject the signup outright, same policy LoginPage.jsx's own public
      // signup form already enforces (its own comment: "only someone an
      // admin already invited is allowed to actually create an account").
      // This used to instead write a "pending" profile here, which raced
      // against LoginPage.jsx's own identical invite check running
      // concurrently off the SAME signup — onAuthStateChanged fires as soon
      // as the Auth account exists, independently of LoginPage's own await
      // chain, so whichever of the two finished first decided the outcome.
      // When THIS one lost the race, LoginPage.jsx's cred.user.delete()
      // removed the AUTH account afterward, but that call never touches
      // Firestore — leaving this "pending" doc behind forever, orphaned
      // under a uid with no account left at all. Doing the exact same
      // reject-not-create here closes the race by making both sides
      // converge on the same "nothing is written" outcome, whichever
      // actually runs first.
      if (!isBootstrap && !invite) {
        await user.delete().catch(e => logError(e, { label: "rejectSignup:deleteAuthUser", uid: user.uid }));
        await signOut(auth).catch(() => {});
        setUserProfile(null);
        return;
      }
      await createUserProfile(user.uid, {
        email:       user.email,
        displayName: invite?.name || user.displayName || user.email.split("@")[0],
        phone:       invite?.phone || null,
        role:        isBootstrap ? "admin"      : (invite.role || "interviewer"),
        status:      "active",
        // Only ever present on a "vendor"-role invite (see the Settings ->
        // Invite modal's "Which Vendor?" picker) — carries straight over so
        // a brand-new vendor-only account lands with Vendor Dashboard
        // access already in place, no separate admin step needed after signup.
        vendorContactFor: invite?.vendorId || null,
        createdAt:   new Date().toISOString(),
      }).catch(e => logError(e, { label: "createUserProfile", uid: user.uid }));
      if (invite?.status === "pending") {
        await updateInvite(invite.id, { status: "registered", registeredAt: new Date().toISOString() })
          .catch(e => logError(e, { label: "updateInvite:registered", inviteId: invite.id }));
      }
      profile = await getMyProfile(user.uid).catch(e => { logError(e, { label: "getMyProfile:post-create" }); return null; });
    }
    // Deliberately no auto-recovery for an existing profile.status ===
    // "pending" — today that ONLY ever happens via Settings -> User
    // Management's "Revoke access" (see SettingsPage.jsx's revoke()), a
    // deliberate admin action. An earlier version of this function treated
    // ANY pending profile as a leftover race-condition artifact and
    // silently reactivated it (as role "interviewer", no less, regardless
    // of what role they'd actually had) the next time that person merely
    // loaded the app — which meant Revoke access never actually stuck for
    // anyone who'd ever been through a normal invite+signup, undoing itself
    // within one login. A revoked account now stays on PendingPage.jsx
    // ("Awaiting Approval") until an admin explicitly Approves it again.

    setUserProfile(profile);
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      // Phone-only sign-in means OTP identity verification on the login page.
      // Don't update auth state — sign out immediately and let the login page handle it.
      const phoneOnly = user?.providerData?.length === 1
        && user.providerData[0].providerId === "phone";
      if (phoneOnly) {
        signOut(auth);
        return;
      }

      // Anonymous sessions (signInAnonymously, used purely by the student
      // self-book flow — InlineSlotPicker.jsx/SchedulePage.jsx/
      // StudentDashboardPage.jsx — to satisfy Firestore rules for reading
      // availability) must never go through loadProfile below: they have no
      // email and no users/{uid} doc by design, so the invite-lookup there
      // (getInviteByEmail(user.email), email == null) used to throw, get
      // treated as "no invite for this email", and have loadProfile reject
      // the signup outright — deleting the anonymous Auth user and signing
      // it out out from under the student mid-booking. Every subsequent
      // Firestore read (slots, availability) then failed permission-denied,
      // which looked exactly like a rules bug but was really this global
      // listener tearing down a session a totally different part of the
      // app had just created and was actively relying on.
      if (user?.isAnonymous) {
        setCurrentUser(user);
        setUserProfile(null);
        setAuthLoading(false);
        return;
      }

      setAuthLoading(true);
      setAuthStuck(false);
      setCurrentUser(user);
      let settled = false;
      const stuckTimer = setTimeout(() => {
        if (!settled) {
          logError(new Error("Auth profile load timed out"), { label: "authLoadingTimeout", uid: user?.uid });
          setAuthStuck(true);
        }
      }, 15000);
      if (user) await loadProfile(user);
      else setUserProfile(null);
      settled = true;
      clearTimeout(stuckTimer);
      setAuthLoading(false);
    });
    return unsub;
  }, []);

  // Firebase ID tokens expire hourly and normally auto-refresh on a timer —
  // but browsers throttle timers in backgrounded tabs, so a tab left idle
  // for a while can come back with a stale token. Every Firestore call then
  // silently fails until the token refreshes on its own, so this checks on
  // every tab-focus — but only actually FORCES a refresh (getIdToken(true),
  // a real round-trip to Google's auth servers) when the cached token is
  // genuinely close to expiring. Doing that unconditionally on every single
  // tab switch — not just after a long idle stretch — meant a transient
  // failure on any one of those frequent calls (a network blip, a laptop
  // still reconnecting WiFi after waking up) could read to the Firebase SDK
  // as an invalid session and sign the user out for real, which is a much
  // worse outcome than the stale-token problem this was meant to prevent.
  useEffect(() => {
    const onVisible = async () => {
      if (document.visibilityState !== "visible" || !auth.currentUser) return;
      try {
        const { expirationTime } = await auth.currentUser.getIdTokenResult();
        const msUntilExpiry = new Date(expirationTime).getTime() - Date.now();
        if (msUntilExpiry < 5 * 60 * 1000) await auth.currentUser.getIdToken(true);
      } catch (e) {
        logError(e, { label: "forceTokenRefresh" });
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // Safety net for the cases the proactive refresh above doesn't catch
  // (a genuine network drop, not just a stale token) — every onSnapshot()
  // listener in the app reports here when its stream dies. Previously that
  // failure was completely silent: no error, whatever "loading" flag was
  // gating the page just never flipped again, and the only way out was a
  // hard reload + re-login.
  const [connectionLost, setConnectionLost] = useState(false);
  useEffect(() => onFirestoreListenerError(() => setConnectionLost(true)), []);

  // Guards against the same anonymous-session hazard the onAuthStateChanged
  // listener above does — loadProfile has no email/users doc to work with
  // for an anonymous user and would reject/delete the session. Not reachable
  // today (the only caller, ProfilePage.jsx, is an interviewer-only page an
  // anonymous student session never reaches) but nothing about this
  // function's own name/signature warns a future caller away from it, so
  // it's checked here too rather than left as something every caller has
  // to independently know to avoid.
  const refreshProfile = useCallback(() => {
    if (currentUser && !currentUser.isAnonymous) loadProfile(currentUser);
  }, [currentUser]); // eslint-disable-line react-hooks/exhaustive-deps

  // Best-effort nuke of this origin's local storage/IndexedDB (where a
  // corrupted Firestore cache would live) before reloading — a plain
  // reload alone often isn't enough if the stuck read is caused by
  // genuinely corrupted local persistence, not just an in-memory hang.
  const clearCacheAndReload = useCallback(async () => {
    try {
      if (window.indexedDB?.databases) {
        const dbs = await indexedDB.databases();
        await Promise.all(dbs.map(d => d.name && new Promise(resolve => {
          const req = indexedDB.deleteDatabase(d.name);
          req.onsuccess = req.onerror = req.onblocked = resolve;
        })));
      }
    } catch { /* best effort */ }
    try { sessionStorage.clear(); localStorage.clear(); } catch { /* ignore */ }
    window.location.reload();
  }, []);

  const ctxValue = useMemo(
    () => ({ currentUser, userProfile, authLoading, authStuck, refreshProfile, clearCacheAndReload }),
    [currentUser, userProfile, authLoading, authStuck, refreshProfile, clearCacheAndReload]
  );

  return (
    <AuthContext.Provider value={ctxValue}>
      {children}
      {connectionLost && (
        <div className="fixed bottom-0 inset-x-0 z-[9999] bg-amber-600 text-white text-sm px-4 py-2.5 flex items-center justify-center gap-3 shadow-lg">
          <span>Connection to the server was lost — some data may be out of date.</span>
          <button
            onClick={clearCacheAndReload}
            className="font-semibold underline underline-offset-2 hover:no-underline"
          >
            Reload
          </button>
          <button
            onClick={() => setConnectionLost(false)}
            className="text-white/70 hover:text-white"
            aria-label="Dismiss"
          >
            ✕
          </button>
        </div>
      )}
    </AuthContext.Provider>
  );
}
