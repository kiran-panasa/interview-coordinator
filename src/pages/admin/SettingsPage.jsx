import { useState, useEffect, useRef, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import {
  Users, SlidersHorizontal, Shield, BookOpen, User as UserIcon,
  CheckCircle2, Copy, Check, FileSpreadsheet, FileText, UploadCloud, CalendarOff, Search, Target, IndianRupee,
} from "lucide-react";
import { ADMIN_SECTIONS } from "../../constants/adminSections";
import UserManagementTab from "../../features/settings/UserManagementTab";
import GeneralTab from "../../features/settings/GeneralTab";
import BlockedDatesTab from "../../features/settings/BlockedDatesTab";
import PreInterviewResourcesTab from "../../features/settings/PreInterviewResourcesTab";
import SkillMappingTab from "../../features/settings/SkillMappingTab";
import PayRatesTab from "../../features/settings/PayRatesTab";
import { parseInvitesCSV, downloadInviteSampleCSV, downloadInviteSampleExcel } from "../../utils/settingsCSV";
import { sendPasswordResetEmail } from "firebase/auth";
import { auth } from "../../firebase";
import { callAppsScript } from "../../lib/appsScript";
import {
  updateUser,
  createInvite, deleteInvite, updateInvite,
  getAllUsers, getInvites,
  getSkills, createSkill, updateSkill, deleteSkill,
  getRounds, createRound, updateRound, deleteRound,
  getVendors, createVendor, updateVendor, deleteVendor, setVendorMembers, resyncVendorInterviews, setVendorBillingType,
  updateVendorBillingDetails,
  getPrograms, createProgram, updateProgram, deleteProgram,
  getTemplates, updateTemplate, getCandidates, updateCandidate,
  getBlockedDates, createBlockedDate, updateBlockedDate, deleteBlockedDate,
  subscribeToPayRates, repairPayRateKeys, addPayRateRevision, deletePayRateKey, updatePayRatesEffectiveFrom,
  getPayRateDefaultPercentages, setPayRateDefaultPercentage,
} from "../../api/firestore";
import { rateKeyFor, resolveCurrentPayRates } from "../../utils/payRateHistory";
import { useAuth } from "../../AuthContext";
import Modal from "../../components/Modal";
import Toast from "../../components/Toast";
import Button from "../../components/Button";
import DatePicker from "../../components/DatePicker";
import { usePagination } from "../../hooks/usePagination";

const BLANK_INVITE = { name: "", phone: "", email: "", role: "interviewer", vendorId: "" };

const APPS_SCRIPT_URL    = import.meta.env.VITE_APPS_SCRIPT_URL;
const APPS_SCRIPT_SECRET = import.meta.env.VITE_APPS_SCRIPT_SECRET;

const ROLE_OPTIONS = [
  { value: "interviewer",         label: "Interviewer",           desc: "Can conduct interviews and submit evaluations" },
  { value: "admin",               label: "Admin",                 desc: "Full access — manage interviews, candidates, users" },
  { value: "content_team",        label: "Content Team",          desc: "Access to Templates page only" },
  { value: "vendor",              label: "Vendor",                desc: "No other access — only the Vendor Dashboard for one vendor. For an existing admin/interviewer who also needs vendor access, use the Vendor Dashboard Access column below instead of this role." },
];

const ALL_ROLES = [
  { value: "interviewer",         label: "Interviewer" },
  { value: "admin",               label: "Admin" },
  { value: "content_team",        label: "Content Team" },
  { value: "vendor",              label: "Vendor" },
];


const SECTIONS = [
  { value: "User Management",          icon: Users },
  { value: "General",                  icon: SlidersHorizontal },
  { value: "Blocked Dates",            icon: CalendarOff },
  { value: "Pre-Interview Resources",  icon: FileText },
  { value: "Interviewer Eligibility",  icon: Target },
  { value: "Pay Rates",                icon: IndianRupee },
];

const BLANK_BLOCK = { startDate: "", endDate: "", reason: "" };

const ROLE_GROUPS = [
  { value: "admin",               label: "Admin",                 dot: "bg-purple-400",  badge: "text-purple-700 bg-purple-50 border-purple-200" },
  { value: "interviewer",         label: "Interviewer",           dot: "bg-emerald-400", badge: "text-emerald-700 bg-emerald-50 border-emerald-200" },
  { value: "content_team",        label: "Content Team",          dot: "bg-blue-400",    badge: "text-blue-700 bg-blue-50 border-blue-200" },
];

export default function SettingsPage() {
  const { currentUser, userProfile } = useAuth();
  // Only the strict "admin" role can change another user's login email —
  // the broader ADMIN_ROLES set that has access to this page also includes
  // content_team, who shouldn't be able to touch Auth accounts.
  const canChangeEmail = userProfile?.role === "admin";
  const [searchParams] = useSearchParams();
  const sectionParam = searchParams.get("section");
  const [activeSection, setActiveSection] = useState(
    SECTIONS.some(s => s.value === sectionParam) ? sectionParam : "User Management"
  );

  // ── User Management state ─────────────────────────────────────────────────
  const [users,   setUsers]   = useState([]);
  const [invites, setInvites] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving,  setSaving]  = useState({});
  const [toast,   setToast]   = useState(null);

  const [pendingRoles, setPendingRoles] = useState({});

  // ── Edit Profile modal ─────────────────────────────────────────────────────
  // One combined form (name/email/phone/role) instead of separate Set
  // Phone / Change Email kebab entries — email changes still route through
  // /api/admin-actions (action: "update_email"; see that file for why: it
  // updates the actual Firebase Auth login account, not just the Firestore
  // display field, which a plain updateUser() can't do for another user).
  const [profileModal,  setProfileModal]  = useState(null); // user object | null
  const [profileForm,   setProfileForm]   = useState({ displayName: "", email: "", phone: "", role: "interviewer" });
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError,  setProfileError]  = useState("");

  const [skills,       setSkills]       = useState([]);
  const [newSkillName, setNewSkillName] = useState("");
  const [editingSkill, setEditingSkill] = useState(null);
  const [addingSkill,  setAddingSkill]  = useState(false);

  const [rounds,       setRounds]       = useState([]);
  const [newRoundName, setNewRoundName] = useState("");
  const [editingRound, setEditingRound] = useState(null);
  const [addingRound,  setAddingRound]  = useState(false);

  const [payRates, setPayRates] = useState([]);
  const [payRateDefaults, setPayRateDefaults] = useState({ percentages: {} });
  const [vendors,        setVendors]        = useState([]);
  const [newVendorName,  setNewVendorName]  = useState("");
  const [newVendorBillingType, setNewVendorBillingType] = useState("individual");
  const [editingVendor,  setEditingVendor]  = useState(null);
  const [addingVendor,   setAddingVendor]   = useState(false);
  // The interviewer roster being edited for one vendor — { id, name } while
  // open, holding a local Set of interviewer ids until Save writes it.
  const [managingVendor, setManagingVendor] = useState(null);
  const [vendorMemberIds, setVendorMemberIds] = useState(new Set());
  const [vendorMemberSearch, setVendorMemberSearch] = useState("");
  const [vendorMembersSaving, setVendorMembersSaving] = useState(false);
  const [vendorResyncing, setVendorResyncing] = useState(false);

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteForm,      setInviteForm]      = useState(BLANK_INVITE);
  const [inviteSaving,    setInviteSaving]    = useState(false);
  const [inviteError,     setInviteError]     = useState("");
  const [savedInvite,     setSavedInvite]     = useState(null);
  const [copiedId,        setCopiedId]        = useState(null);

  const [userRoleFilter,   setUserRoleFilter]   = useState("");
  const [inviteRoleFilter, setInviteRoleFilter] = useState("");
  const [userSearch,       setUserSearch]       = useState("");
  const [inviteSearch,     setInviteSearch]     = useState("");

  const [showCSV,      setShowCSV]      = useState(false);
  const [csvPreview,   setCsvPreview]   = useState([]);
  const [csvErrors,    setCsvErrors]    = useState([]);
  const [csvImporting, setCsvImporting] = useState(false);
  const fileRef = useRef();

  // ── Programs state ────────────────────────────────────────────────────────
  const [programs,      setPrograms]      = useState([]);
  const [addingProgram, setAddingProgram] = useState(false);
  const [newProgramName, setNewProgramName] = useState("");
  const [editingProgram, setEditingProgram] = useState(null);
  const [deletingProgram, setDeletingProgram] = useState(false);

  // ── Blocked Dates state ───────────────────────────────────────────────────
  const [blockedDates,    setBlockedDates]    = useState([]);
  const [showBlockModal,  setShowBlockModal]  = useState(false);
  const [blockEditTarget, setBlockEditTarget] = useState(null); // null = new
  const [blockForm,       setBlockForm]       = useState(BLANK_BLOCK);
  const [blockSaving,     setBlockSaving]     = useState(false);

  // One-time fetches instead of live listeners — this page reads its own
  // 5 collections in full, so each mutation handler below re-fetches just
  // the list it touched afterward to keep this admin's own view in sync.
  // The one tradeoff: a second admin with Settings open at the same time
  // won't see your change until they reload, unlike the old live listeners.
  const refetchUsers        = () => getAllUsers().then(setUsers);
  const refetchInvites      = () => getInvites().then(setInvites);
  const refetchSkills       = () => getSkills().then(setSkills);
  const refetchRounds       = () => getRounds().then(setRounds);
  const refetchVendors      = () => getVendors().then(setVendors);
  const refetchPrograms     = () => getPrograms().then(setPrograms);
  const refetchBlockedDates = () => getBlockedDates().then(setBlockedDates);

  useEffect(() => {
    Promise.all([getAllUsers(), getInvites()]).then(([u, i]) => {
      setUsers(u);
      setInvites(i);
      setLoading(false);
    });
    getSkills().then(setSkills);
    getRounds().then(setRounds);
    getVendors().then(setVendors);
    getPrograms().then(setPrograms);
    getBlockedDates().then(setBlockedDates);
    getPayRateDefaultPercentages().then(setPayRateDefaults);
    // One-time self-heal for a since-fixed bug (a program-split rate's
    // lookup key used to ignore which program it was for, so two
    // different programs' rates could silently collide and one would
    // vanish from the grid) — corrects any doc still carrying the old,
    // wrong key; a no-op once nothing's left to fix. Runs before the live
    // subscription below so a straggler doesn't flash stale for a moment.
    repairPayRateKeys();
    // Live, not a one-shot fetch — a one-time getPayRates() meant a change
    // made on one device/tab never appeared on another until it was
    // manually reloaded.
    const unsubPayRates = subscribeToPayRates(setPayRates);
    return unsubPayRates;
  }, []);

  // ── User Management handlers ──────────────────────────────────────────────
  const pending     = useMemo(() => users.filter(u => u.status === "pending"), [users]);
  const activeUsers = useMemo(() => users.filter(u => u.status === "active").sort((a, b) => {
    if (a.role === "admin" && b.role !== "admin") return -1;
    if (b.role === "admin" && a.role !== "admin") return 1;
    return (a.displayName || "").localeCompare(b.displayName || "");
  }), [users]);
  const pendingInvites = useMemo(() => invites.filter(i => i.status === "pending"), [invites]);

  const filteredUsers = useMemo(() => {
    const all = [...pending, ...activeUsers];
    let result = !userRoleFilter ? all
      : userRoleFilter === "pending" ? pending
      : activeUsers.filter(u => u.role === userRoleFilter);
    const q = userSearch.trim().toLowerCase();
    if (q) result = result.filter(u =>
      (u.displayName || "").toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q)
    );
    return result;
  }, [pending, activeUsers, userRoleFilter, userSearch]);

  const filteredInvites = useMemo(() => {
    let result = !inviteRoleFilter ? pendingInvites : pendingInvites.filter(i => i.role === inviteRoleFilter);
    const q = inviteSearch.trim().toLowerCase();
    if (q) result = result.filter(i =>
      (i.name || "").toLowerCase().includes(q) || (i.email || "").toLowerCase().includes(q)
    );
    return result;
  }, [pendingInvites, inviteRoleFilter, inviteSearch]);

  const signupLink = (email) =>
    `${window.location.origin}/login?mode=signup&email=${encodeURIComponent(email)}`;

  const copyLink = (id, email) => {
    navigator.clipboard.writeText(signupLink(email));
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const setSavingFor = (id, val) => setSaving(s => ({ ...s, [id]: val }));

  const approve = async (u) => {
    const role = pendingRoles[u.id] || "interviewer";
    const label = ALL_ROLES.find(r => r.value === role)?.label || role;
    setSavingFor(u.id, true);
    await updateUser(u.id, { role, status: "active" });
    await refetchUsers();
    setToast({ message: `${u.email} approved as ${label}.` });
    setSavingFor(u.id, false);
  };

  const reject = async (u) => {
    if (!confirm(`Reject and archive ${u.email}'s account?\n\nThey will lose access but their record is preserved.`)) return;
    await updateUser(u.id, { status: "archived", archivedAt: new Date().toISOString() });
    await refetchUsers();
    setToast({ message: "Account rejected and archived." });
  };

  const changeRole = async (u, newRole) => {
    if (u.role === newRole) return;
    const label = ALL_ROLES.find(r => r.value === newRole)?.label || newRole;
    if (!confirm(`Change ${u.displayName || u.email}'s role to "${label}"?`)) return;
    setSavingFor(u.id, true);
    await updateUser(u.id, { role: newRole });
    await refetchUsers();
    setToast({ message: `${u.displayName || u.email} is now ${label}.` });
    setSavingFor(u.id, false);
  };

  // Additive — does NOT touch u.role, so an existing admin/interviewer keeps
  // their normal dashboard and just gains a Vendor Dashboard link in their
  // nav for this one vendor (see VendorGuard/App.jsx). Setting it back to
  // "" clears vendorContactFor and removes that access.
  const setVendorContact = async (u, vendorId) => {
    setSavingFor(u.id, true);
    await updateUser(u.id, { vendorContactFor: vendorId || null });
    await refetchUsers();
    setToast({
      message: vendorId
        ? `${u.displayName || u.email} is now the vendor contact for ${vendors.find(v => v.id === vendorId)?.name || "this vendor"}.`
        : `${u.displayName || u.email} is no longer a vendor contact.`,
    });
    setSavingFor(u.id, false);
  };

  const revoke = async (u) => {
    if (!confirm(`Revoke access for ${u.email}? They will be moved to pending.`)) return;
    await updateUser(u.id, { status: "pending", role: null });
    await refetchUsers();
    setToast({ message: "Access revoked." });
  };

  const sendReset = async (u) => {
    try {
      await sendPasswordResetEmail(auth, u.email);
      setToast({ message: `Password reset email sent to ${u.email}.` });
    } catch {
      setToast({ message: "Failed to send reset email. Try again.", type: "error" });
    }
  };

  // Finds anyone else already hit by the bug fixed in AuthContext.jsx
  // (commit 39614a3) — a users/{uid} Firestore profile surviving while its
  // matching Firebase AUTH account got deleted out from under it, locking
  // that person out with a generic "Invalid email or password" and no way
  // back in through the login page itself. Repair recreates the Auth
  // account with that SAME uid (not a new one), so any interview/
  // availability/invoice history already tied to it stays linked — same
  // fix applied by hand via scripts/recover-auth-account.js the first time
  // this was found, now self-serve from here.
  const [orphanCheck, setOrphanCheck] = useState({ loading: false, error: "", results: null });
  const [repairingId, setRepairingId] = useState(null);

  const runOrphanCheck = async () => {
    setOrphanCheck({ loading: true, error: "", results: null });
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch("/api/admin-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ action: "find_orphans" }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || "Check failed.");
      setOrphanCheck({ loading: false, error: "", results: data.orphaned });
    } catch (e) {
      setOrphanCheck({ loading: false, error: e.message || "Check failed.", results: null });
    }
  };

  const repairOrphan = async (o) => {
    setRepairingId(o.uid);
    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch("/api/admin-actions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ action: "repair_orphan", targetUid: o.uid }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || "Repair failed.");
      if (o.email) await sendPasswordResetEmail(auth, o.email).catch(() => {});
      setOrphanCheck(prev => ({ ...prev, results: prev.results.filter(r => r.uid !== o.uid) }));
      setToast({ message: `${o.displayName || o.email} repaired — a password reset email was sent to them.` });
    } catch (e) {
      setToast({ message: e.message || "Repair failed.", type: "error" });
    }
    setRepairingId(null);
  };

  const openEditProfile = (u) => {
    setProfileModal(u);
    setProfileForm({
      displayName: u.displayName || "",
      email:       u.email || "",
      phone:       u.phone || "",
      role:        u.role || "interviewer",
      restrictedSections: u.restrictedSections || [],
    });
    setProfileError("");
  };
  const toggleRestrictedSection = (key) => setProfileForm(f => ({
    ...f,
    restrictedSections: f.restrictedSections.includes(key)
      ? f.restrictedSections.filter(x => x !== key)
      : [...f.restrictedSections, key],
  }));

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setProfileError("");
    const name  = profileForm.displayName.trim();
    const email = profileForm.email.trim();
    if (!name)  { setProfileError("Name is required.");  return; }
    if (!email) { setProfileError("Email is required."); return; }
    setProfileSaving(true);
    try {
      // Email changes route through the Auth-aware endpoint — see the
      // profileModal state comment above for why this can't just be
      // folded into the plain updateUser() call below like every other
      // field here.
      let emailResult = null;
      if (email.toLowerCase() !== (profileModal.email || "").toLowerCase()) {
        const idToken = await currentUser.getIdToken();
        const resp = await fetch("/api/admin-actions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
          body: JSON.stringify({ action: "update_email", targetUserId: profileModal.id, newEmail: email }),
        });
        const raw = await resp.text();
        try {
          emailResult = JSON.parse(raw);
        } catch {
          // Not JSON — the endpoint crashed before it could answer properly.
          // Say so plainly instead of surfacing a JSON parse error.
          setProfileError(`Email update failed on the server (HTTP ${resp.status}). Check the Vercel function logs for /api/admin-actions.`);
          setProfileSaving(false);
          return;
        }
        if (!resp.ok || !emailResult.success) {
          setProfileError(emailResult.message || "Failed to update email.");
          setProfileSaving(false);
          return;
        }
      }

      const otherChanges = {};
      if (name !== (profileModal.displayName || "")) otherChanges.displayName = name;
      const phone = profileForm.phone.trim() || null;
      if (phone !== (profileModal.phone || null)) otherChanges.phone = phone;
      // A user can't demote/change their own role from here — same rule
      // the table's own inline role dropdown already enforces.
      if (profileForm.role !== profileModal.role && profileModal.id !== currentUser?.uid) {
        otherChanges.role = profileForm.role;
      }
      // Same "can't change your own" guard as role above — an admin
      // restricting their OWN access would have no way to undo it.
      const prevRestricted = profileModal.restrictedSections || [];
      if (profileModal.id !== currentUser?.uid
          && profileForm.restrictedSections.slice().sort().join(",") !== prevRestricted.slice().sort().join(",")) {
        otherChanges.restrictedSections = profileForm.restrictedSections;
      }
      if (Object.keys(otherChanges).length) await updateUser(profileModal.id, otherChanges);

      await refetchUsers();
      setToast({ message: `Profile updated for ${name || profileModal.email}.` });

      // Best-effort notice to both addresses when email actually changed —
      // the old one so the account owner knows it changed even if they
      // weren't the one who asked (account-security transparency), the new
      // one so they know this is now their login. Password is unchanged.
      if (emailResult && !emailResult.unchanged && APPS_SCRIPT_URL) {
        const body =
          `Hi ${name || "there"},\n\n` +
          `The login email for your NxtWave Interview Coordinator account was changed by an admin:\n\n` +
          `Old email: ${emailResult.oldEmail}\nNew email: ${emailResult.newEmail}\n\n` +
          `Your password is unchanged — sign in with your new email and existing password.\n\n` +
          `If you didn't expect this change, please contact an admin immediately.\n\n` +
          `— NxtWave Team`;
        callAppsScript(APPS_SCRIPT_URL, APPS_SCRIPT_SECRET, {
          action: "sendEmail", subject: "Your account email was changed",
          body,
          recipients: [emailResult.oldEmail, emailResult.newEmail]
            .filter((v, i, arr) => v && arr.indexOf(v) === i)
            .map(em => ({ email: em, name })),
        }).catch(() => {});
      }

      setProfileModal(null);
    } catch (err) {
      setProfileError(err.message || "Failed to update profile. Try again.");
    }
    setProfileSaving(false);
  };

  // Pending invites have no Firebase Auth account yet (nobody's signed up),
  // so correcting a typo here is just a plain Firestore write — none of the
  // Auth-sync concerns handleSetEmail above exists for.
  const handleEditInviteEmail = async (invite) => {
    const next = window.prompt(`New email for ${invite.name || invite.email}:`, invite.email || "");
    if (!next) return;
    const trimmed = next.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setToast({ message: "That doesn't look like a valid email address.", type: "error" });
      return;
    }
    try {
      await updateInvite(invite.id, { email: trimmed });
      await refetchInvites();
      setToast({ message: "Invite email updated." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const handleInviteSubmit = async (e) => {
    e.preventDefault();
    setInviteError("");
    if (!inviteForm.name.trim()) { setInviteError("Name is required."); return; }
    if (!inviteForm.email.trim()) { setInviteError("Email is required."); return; }
    if (inviteForm.role === "vendor" && !inviteForm.vendorId) { setInviteError("Pick which vendor this is a contact for."); return; }
    const alreadyInvited = invites.find(
      i => i.email === inviteForm.email.toLowerCase().trim() && i.status === "pending"
    );
    if (alreadyInvited) { setInviteError("This email already has a pending invite."); return; }
    setInviteSaving(true);
    try {
      // vendorId is only meaningful for role "vendor" — omitted otherwise
      // (Firestore rejects an explicit undefined value) so it never lingers
      // on an invite doc for an unrelated role.
      const { vendorId, ...rest } = inviteForm;
      const payload = inviteForm.role === "vendor" ? inviteForm : rest;
      const id = await createInvite(payload);
      const created = { id, ...payload, email: inviteForm.email.toLowerCase().trim(), status: "pending", createdAt: new Date().toISOString() };
      await refetchInvites();
      setSavedInvite(created);
      setInviteForm(BLANK_INVITE);
    } catch {
      setInviteError("Failed to save invite. Try again.");
    } finally {
      setInviteSaving(false);
    }
  };

  const handleRemoveInvite = async (invite) => {
    if (!confirm(`Remove invite for ${invite.email}?`)) return;
    await deleteInvite(invite.id);
    await refetchInvites();
    setToast({ message: "Invite removed." });
  };

  const handleCSVFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const { rows, errors } = parseInvitesCSV(ev.target.result);
      const existingEmails = new Set(invites.filter(i => i.status === "pending").map(i => i.email));
      const filtered = rows.filter(r => !existingEmails.has(r.email));
      const skipped  = rows.length - filtered.length;
      setCsvPreview(filtered);
      setCsvErrors([
        ...errors,
        ...(skipped > 0 ? [`${skipped} row(s) skipped — already have pending invites`] : []),
      ]);
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleCSVImport = async () => {
    if (!csvPreview.length) return;
    setCsvImporting(true);
    const results = await Promise.allSettled(csvPreview.map(row => createInvite(row)));
    const imported = results.filter(r => r.status === "fulfilled").length;
    if (imported > 0) await refetchInvites();
    setCsvImporting(false);
    setShowCSV(false);
    setCsvPreview([]);
    setCsvErrors([]);
    setToast({ message: `${imported} invite${imported !== 1 ? "s" : ""} sent.` });
  };

  const closeCSV = () => { setShowCSV(false); setCsvPreview([]); setCsvErrors([]); };

  const handleAddSkill = async () => {
    const name = newSkillName.trim();
    if (!name) return;
    await createSkill(name);
    await refetchSkills();
    setNewSkillName("");
    setAddingSkill(false);
  };

  const handleRenameSkill = async () => {
    if (!editingSkill?.name?.trim()) return;
    await updateSkill(editingSkill.id, editingSkill.name.trim());
    await refetchSkills();
    setEditingSkill(null);
  };

  const handleDeleteSkill = async (s) => {
    if (!confirm(`Delete skill "${s.name}"?`)) return;
    await deleteSkill(s.id);
    await refetchSkills();
    setToast({ message: `"${s.name}" removed.` });
  };

  // ── Rounds handlers ────────────────────────────────────────────────────────
  const handleAddRound = async () => {
    const name = newRoundName.trim();
    if (!name) return;
    if (rounds.some(r => r.name.toLowerCase() === name.toLowerCase())) {
      setToast({ message: `A round named "${name}" already exists.`, type: "error" });
      return;
    }
    await createRound(name);
    await refetchRounds();
    setNewRoundName("");
    setAddingRound(false);
  };

  const handleRenameRound = async () => {
    const name = editingRound?.name?.trim();
    if (!name) return;
    if (rounds.some(r => r.id !== editingRound.id && r.name.toLowerCase() === name.toLowerCase())) {
      setToast({ message: `A round named "${name}" already exists.`, type: "error" });
      return;
    }
    await updateRound(editingRound.id, name);
    await refetchRounds();
    setEditingRound(null);
  };

  const handleDeleteRound = async (r) => {
    if (!confirm(`Delete round "${r.name}"?\n\nInterviews/invites that already use this round name are unaffected — this only removes it from the dropdown.`)) return;
    await deleteRound(r.id);
    await refetchRounds();
    setToast({ message: `"${r.name}" removed.` });
  };

  // ── Vendors handlers ───────────────────────────────────────────────────────
  const handleAddVendor = async () => {
    const name = newVendorName.trim();
    if (!name) return;
    await createVendor(name, newVendorBillingType);
    await refetchVendors();
    setNewVendorName("");
    setNewVendorBillingType("individual");
    setAddingVendor(false);
  };

  const handleRenameVendor = async () => {
    if (!editingVendor?.name?.trim()) return;
    await updateVendor(editingVendor.id, editingVendor.name.trim());
    await refetchVendors();
    setEditingVendor(null);
  };

  // "invoiced" (a real company billed in a lump sum) vs "individual" (a
  // grouping label only — each interviewer invoices themselves instead) —
  // see the Vendor type's own comment.
  const handleToggleVendorBillingType = async (v) => {
    const next = v.billingType === "invoiced" ? "individual" : "invoiced";
    await setVendorBillingType(v.id, next);
    await refetchVendors();
  };

  // This vendor's own "Billed To" details on its invoice header — "Invoiced"
  // vendors only (see PayRatesTab.jsx). NxtWave's own "Billed By" details are
  // a separate fixed settings singleton (src/api/companyProfile.ts, edited
  // under Settings → General), never editable per-vendor.
  const handleUpdateVendorBillingDetails = async (vendorId, details) => {
    await updateVendorBillingDetails(vendorId, details);
    setVendors(cur => cur.map(v => v.id === vendorId ? { ...v, ...details } : v));
  };

  // Same, for one individual panelist's own "Billed To" details (an
  // "Individual" vendor's panelists each invoice themselves).
  const handleUpdatePanelistBillingDetails = async (userId, details) => {
    await updateUser(userId, details);
    setUsers(cur => cur.map(u => u.id === userId ? { ...u, ...details } : u));
  };

  const handleDeleteVendor = async (v) => {
    const memberCount = users.filter(u => u.vendorId === v.id).length;
    if (!confirm(`Delete vendor "${v.name}"?${memberCount ? ` Its ${memberCount} interviewer(s) will become unassigned, not removed.` : ""}`)) return;
    await deleteVendor(v.id);
    await refetchVendors();
    await refetchUsers();
    setToast({ message: `"${v.name}" removed.` });
  };

  // ── Pay Rates handlers ─────────────────────────────────────────────────────
  // A rate is never edited in place — this always adds a NEW revision (see
  // the PayRate type's own comment). effectiveFrom defaults to today,
  // EXCEPT PayRatesTab.jsx's upsertCellFor passes an explicit, further-back
  // default (defaultRateEffectiveFrom) for a brand-new cell (nothing to
  // protect yet) — so entering a rate for the first time can still price
  // interviews already scheduled earlier this cycle, with nothing extra
  // for the admin to think about. A REVISION of an already-priced cell
  // never gets that — it always defaults to today, protecting the "never
  // reaches back and reprices already-worked interviews" guarantee. Updates
  // local state directly from the just-written data instead of a full
  // refetchPayRates() round trip — two cells saved close together (e.g. a
  // 90-min Program split's two groups entered back to back) used to race:
  // whichever refetch's network response happened to land LAST won, and
  // could overwrite the other's just-added rate with a snapshot read before
  // it existed, making it vanish from the screen despite having saved fine.
  const handleAddPayRate = async (data) => {
    const effectiveFrom = data.effectiveFrom || new Date().toISOString().slice(0, 10);
    const id = await addPayRateRevision(data, currentUser.uid);
    const newRate = {
      id, ...data,
      rateKey: rateKeyFor(data.vendorId, data.interviewerId, data.duration, data.outcome, data.programIds),
      effectiveFrom, createdAt: new Date().toISOString(), createdBy: currentUser.uid,
    };
    let nextPayRates = [...payRates, newRate];

    // Auto-fill sibling outcomes from the global default percentages
    // (Settings → Pay Rates' own top card) the instant a Completed rate is
    // entered anywhere — every vendor, every panelist, no per-cell setup
    // needed. Never overwrites a cell that already has its own current rate.
    if (data.outcome === "completed") {
      const currentKeys = new Set(resolveCurrentPayRates(payRates).map(r => r.rateKey));
      for (const [outcome, pct] of Object.entries(payRateDefaults.percentages || {})) {
        if (pct == null) continue;
        const siblingKey = rateKeyFor(data.vendorId, data.interviewerId, data.duration, outcome, data.programIds);
        if (currentKeys.has(siblingKey)) continue;
        const siblingData = {
          vendorId: data.vendorId, vendorName: data.vendorName,
          ...(data.interviewerId ? { interviewerId: data.interviewerId, interviewerName: data.interviewerName } : {}),
          ...(data.programIds ? { programIds: data.programIds, programNames: data.programNames } : {}),
          duration: data.duration, outcome, amount: Math.round(data.amount * (pct / 100)), percentOfCompleted: pct,
          // Same effective date as the Completed rate it's derived from —
          // otherwise a backdated Completed entry would still leave its
          // auto-filled siblings (No Show, Partially Completed, ...)
          // starting from today, defeating the backdate for everything but
          // Completed itself.
          effectiveFrom,
        };
        const siblingId = await addPayRateRevision(siblingData, currentUser.uid);
        nextPayRates = [...nextPayRates, {
          id: siblingId, ...siblingData, rateKey: siblingKey,
          effectiveFrom, createdAt: new Date().toISOString(), createdBy: currentUser.uid,
        }];
      }
    }
    setPayRates(nextPayRates);
  };
  // One outcome's default % of Completed, applied automatically wherever a
  // Completed rate is entered (see handleAddPayRate above). Changing or
  // removing it here cascades to every sibling rate anywhere that was
  // actually auto-filled FROM this default (percentOfCompleted set) — a
  // cell where an admin typed their own flat ₹ amount for this outcome was
  // never derived from this default, so it's always left untouched:
  //  - New %: every already-auto-filled sibling gets a fresh revision dated
  //    today at the new percentage (same as editing that cell by hand) —
  //    past interviews already priced under the old % are untouched, only
  //    current/future ones pick up the new rate. Also backfills this
  //    outcome onto every scope that already has a Completed rate but no
  //    rate of its own yet for it — otherwise a default added after the
  //    fact would only ever apply going forward.
  //  - Removed (pct == null): every auto-filled sibling is deleted outright
  //    (entire history, same as removing that outcome column by hand on
  //    one vendor/panelist) — there's no "default" left for it to mean
  //    anything once it's gone.
  const handleSetPayRateDefaultPercentage = async (outcome, pct) => {
    await setPayRateDefaultPercentage(outcome, pct, currentUser.uid);
    setPayRateDefaults(cur => {
      const percentages = { ...cur.percentages };
      if (pct == null) delete percentages[outcome]; else percentages[outcome] = pct;
      return { ...cur, percentages };
    });

    const current = resolveCurrentPayRates(payRates);
    const autoFilledSiblings = current.filter(r => r.outcome === outcome && r.percentOfCompleted != null);

    if (pct == null) {
      if (!autoFilledSiblings.length) return;
      for (const r of autoFilledSiblings) await deletePayRateKey(r.rateKey);
      const deletedKeys = new Set(autoFilledSiblings.map(r => r.rateKey));
      setPayRates(cur => cur.filter(r => !deletedKeys.has(r.rateKey)));
      return;
    }

    const currentByKey = new Map(current.map(r => [r.rateKey, r]));
    const effectiveFrom = new Date().toISOString().slice(0, 10);
    let nextPayRates = payRates;

    // Backfill — same scope that already has a Completed rate but no rate
    // of its own yet for this outcome.
    for (const c of current.filter(r => r.outcome === "completed")) {
      const siblingKey = rateKeyFor(c.vendorId, c.interviewerId, c.duration, outcome, c.programIds);
      if (currentByKey.has(siblingKey)) continue;
      const siblingData = {
        vendorId: c.vendorId, vendorName: c.vendorName,
        ...(c.interviewerId ? { interviewerId: c.interviewerId, interviewerName: c.interviewerName } : {}),
        ...(c.programIds ? { programIds: c.programIds, programNames: c.programNames } : {}),
        duration: c.duration, outcome, amount: Math.round(c.amount * (pct / 100)), percentOfCompleted: pct,
      };
      const id = await addPayRateRevision(siblingData, currentUser.uid);
      const newRate = { id, ...siblingData, rateKey: siblingKey, effectiveFrom, createdAt: new Date().toISOString(), createdBy: currentUser.uid };
      nextPayRates = [...nextPayRates, newRate];
      currentByKey.set(siblingKey, newRate);
    }

    // Re-price every already-auto-filled sibling still at the OLD %.
    for (const sib of autoFilledSiblings.filter(r => r.percentOfCompleted !== pct)) {
      const completedKey = rateKeyFor(sib.vendorId, sib.interviewerId, sib.duration, "completed", sib.programIds);
      const completedMatch = currentByKey.get(completedKey);
      if (!completedMatch) continue; // no Completed rate left for this scope — nothing to re-derive from
      const siblingData = {
        vendorId: sib.vendorId, vendorName: sib.vendorName,
        ...(sib.interviewerId ? { interviewerId: sib.interviewerId, interviewerName: sib.interviewerName } : {}),
        ...(sib.programIds ? { programIds: sib.programIds, programNames: sib.programNames } : {}),
        duration: sib.duration, outcome, amount: Math.round(completedMatch.amount * (pct / 100)), percentOfCompleted: pct,
      };
      const id = await addPayRateRevision(siblingData, currentUser.uid);
      nextPayRates = [...nextPayRates, {
        id, ...siblingData, rateKey: sib.rateKey, effectiveFrom,
        createdAt: new Date().toISOString(), createdBy: currentUser.uid,
      }];
    }
    setPayRates(nextPayRates);
  };
  // Wipes a cell's entire history — used when a cell is blanked back to
  // "unpaid" or its whole Duration/Outcome column is removed (PayRatesTab
  // confirms first in both cases).
  const handleDeletePayRateKey = async (rateKey) => {
    await deletePayRateKey(rateKey);
    setPayRates(cur => cur.filter(r => r.rateKey !== rateKey));
  };

  // Backdating a row that's never actually been revised (see
  // updatePayRatesEffectiveFrom's own comment on why that's the one
  // allowed in-place edit) — ids are every outcome's own rate doc for that
  // one row, all moved to the same corrected date together.
  const handleBackdateRow = async (ids, effectiveFrom) => {
    await updatePayRatesEffectiveFrom(ids, effectiveFrom);
    setPayRates(cur => cur.map(r => ids.includes(r.id) ? { ...r, effectiveFrom } : r));
  };

  const openManageVendorMembers = (v) => {
    setManagingVendor(v);
    setVendorMemberIds(new Set(users.filter(u => u.vendorId === v.id).map(u => u.id)));
    setVendorMemberSearch("");
  };

  const toggleVendorMember = (userId) => {
    setVendorMemberIds(prev => {
      const next = new Set(prev);
      next.has(userId) ? next.delete(userId) : next.add(userId);
      return next;
    });
  };

  const handleSaveVendorMembers = async () => {
    if (!managingVendor) return;
    setVendorMembersSaving(true);
    try {
      await setVendorMembers(managingVendor.id, [...vendorMemberIds]);
      await refetchUsers();
      setToast({ message: `Interviewers updated for "${managingVendor.name}".` });
      setManagingVendor(null);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setVendorMembersSaving(false);
  };

  // One-off fix for members who were already on this vendor before
  // setVendorMembers started keeping interview records in sync (or whose
  // records drifted some other way) — an interview's vendorId is only ever
  // snapshotted once, at creation time, so an interviewer added to a vendor
  // AFTER already running interviews left those older ones with no vendorId
  // at all, invisible to that vendor's own dashboard (Firestore rules gate
  // interview reads on vendorId matching exactly). Safe to run anytime —
  // idempotent, only touches records that are actually out of sync.
  const handleResyncVendorInterviews = async () => {
    if (!managingVendor) return;
    setVendorResyncing(true);
    try {
      const count = await resyncVendorInterviews(managingVendor.id);
      setToast({ message: count > 0 ? `Fixed ${count} interview record(s) for "${managingVendor.name}".` : `Everything for "${managingVendor.name}" was already in sync.` });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setVendorResyncing(false);
  };

  // ── Programs handlers ─────────────────────────────────────────────────────
  const handleAddProgram = async () => {
    const name = newProgramName.trim();
    if (!name) return;
    await createProgram(name, programs.length);
    await refetchPrograms();
    setNewProgramName("");
    setAddingProgram(false);
  };

  const handleRenameProgram = async () => {
    if (!editingProgram?.name?.trim()) return;
    await updateProgram(editingProgram.id, { name: editingProgram.name.trim() });
    await refetchPrograms();
    setEditingProgram(null);
  };

  const handleDeleteProgram = async (p) => {
    setDeletingProgram(true);
    const [allTemplates, allCandidates] = await Promise.all([getTemplates(), getCandidates()]);
    setDeletingProgram(false);

    const affectedTemplates  = allTemplates.filter(t => t.program === p.id);
    const affectedCandidates = allCandidates.filter(c => c.program === p.id);

    const parts = [];
    if (affectedTemplates.length  > 0) parts.push(`${affectedTemplates.length} template(s)`);
    if (affectedCandidates.length > 0) parts.push(`${affectedCandidates.length} candidate(s)`);

    const msg = parts.length > 0
      ? `Delete "${p.name}"? ${parts.join(" and ")} will be moved to Unassigned.`
      : `Delete program "${p.name}"?`;

    if (!confirm(msg)) return;

    await Promise.all([
      ...affectedTemplates.map(t  => updateTemplate(t.id,  { program: "" })),
      ...affectedCandidates.map(c => updateCandidate(c.id, { program: "" })),
      deleteProgram(p.id),
    ]);
    await refetchPrograms();

    setToast({ message: `"${p.name}" deleted.` });
  };

  // ── Blocked Dates handlers ────────────────────────────────────────────────
  const openNewBlock = () => {
    setBlockEditTarget(null);
    setBlockForm(BLANK_BLOCK);
    setShowBlockModal(true);
  };
  const openEditBlock = (b) => {
    setBlockEditTarget(b);
    setBlockForm({ startDate: b.startDate, endDate: b.endDate, reason: b.reason || "" });
    setShowBlockModal(true);
  };
  const handleSaveBlock = async () => {
    if (!blockForm.startDate) return setToast({ message: "Pick a start date.", type: "error" });
    const endDate = blockForm.endDate || blockForm.startDate;
    if (endDate < blockForm.startDate) return setToast({ message: "End date can't be before the start date.", type: "error" });
    if (!blockForm.reason.trim()) return setToast({ message: "Please add a reason for blocking these dates.", type: "error" });
    setBlockSaving(true);
    try {
      const data = { startDate: blockForm.startDate, endDate, reason: blockForm.reason.trim() };
      if (blockEditTarget) {
        await updateBlockedDate(blockEditTarget.id, data);
        await refetchBlockedDates();
        setToast({ message: "Blocked dates updated." });
      } else {
        await createBlockedDate({ ...data, createdBy: currentUser.uid });
        await refetchBlockedDates();
        setToast({ message: "Dates blocked." });
      }
      setShowBlockModal(false);
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
    setBlockSaving(false);
  };
  const handleDeleteBlock = async (b) => {
    const label = b.startDate === b.endDate ? b.startDate : `${b.startDate} – ${b.endDate}`;
    if (!confirm(`Unblock ${label}? Interviewers and candidates will be able to use these dates again.`)) return;
    try {
      await deleteBlockedDate(b.id);
      await refetchBlockedDates();
      setToast({ message: "Dates unblocked." });
    } catch (e) {
      setToast({ message: e.message, type: "error" });
    }
  };

  const usersPagination   = usePagination(filteredUsers,   10);
  const invitesPagination = usePagination(filteredInvites, 10);

  const roleBadge = (role) => {
    if (role === "admin") return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-purple-700 bg-purple-50 border border-purple-200 px-2 py-0.5 rounded-full">
        <Shield className="w-2.5 h-2.5" />
        Admin
      </span>
    );
    if (role === "content_team") return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-full">
        <BookOpen className="w-2.5 h-2.5" />
        Content Team
      </span>
    );
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
        <UserIcon className="w-2.5 h-2.5" />
        Interviewer
      </span>
    );
  };

  return (
    <div className="p-4 sm:p-6 md:p-8">
      {/* ── Page header ── */}
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }} className="mb-8">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900 tracking-tight">Settings</h1>
        <p className="text-sm text-gray-500 mt-1">Manage users, roles, invitations, and programs</p>
      </motion.div>

      {/* ── Section tabs ── */}
      <div className="flex items-center gap-1 bg-gray-100 p-1.5 rounded-full mb-8 w-fit max-w-full overflow-x-auto scrollbar-thin">
        {SECTIONS.map(s => (
          <button key={s.value} onClick={() => setActiveSection(s.value)}
            className={`flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-full whitespace-nowrap flex-shrink-0 transition-colors ${
              activeSection === s.value
                ? "bg-white text-brand-600 shadow-card"
                : "text-gray-500 hover:text-gray-700"
            }`}>
            <s.icon className="w-4 h-4" />
            {s.value}
          </button>
        ))}
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          USER MANAGEMENT SECTION
      ══════════════════════════════════════════════════════════════════════ */}
      {activeSection === "User Management" && (
        <UserManagementTab
          loading={loading}
          filteredUsers={filteredUsers} usersPagination={usersPagination}
          filteredInvites={filteredInvites} invitesPagination={invitesPagination} pendingInvites={pendingInvites}
          userRoleFilter={userRoleFilter} setUserRoleFilter={setUserRoleFilter}
          inviteRoleFilter={inviteRoleFilter} setInviteRoleFilter={setInviteRoleFilter}
          userSearch={userSearch} setUserSearch={setUserSearch}
          inviteSearch={inviteSearch} setInviteSearch={setInviteSearch}
          activeUsers={activeUsers} pending={pending}
          pendingRoles={pendingRoles} setPendingRoles={setPendingRoles}
          saving={saving}
          currentUser={currentUser}
          copiedId={copiedId} copyLink={copyLink}
          approve={approve} reject={reject} changeRole={changeRole} revoke={revoke}
          vendors={vendors} setVendorContact={setVendorContact}
          openEditProfile={openEditProfile}
          handleRemoveInvite={handleRemoveInvite} handleEditInviteEmail={handleEditInviteEmail}
          onOpenInviteModal={() => { setSavedInvite(null); setInviteForm(BLANK_INVITE); setInviteError(""); setShowInviteModal(true); }}
          onOpenCSV={() => { setCsvPreview([]); setCsvErrors([]); setShowCSV(true); }}
          orphanCheck={orphanCheck} runOrphanCheck={runOrphanCheck}
          repairingId={repairingId} repairOrphan={repairOrphan}
        />
      )}


      {activeSection === "General" && (
        <GeneralTab
          skills={skills} rounds={rounds} programs={programs}
          addingSkill={addingSkill} setAddingSkill={setAddingSkill}
          newSkillName={newSkillName} setNewSkillName={setNewSkillName}
          editingSkill={editingSkill} setEditingSkill={setEditingSkill}
          handleAddSkill={handleAddSkill} handleRenameSkill={handleRenameSkill}
          handleDeleteSkill={handleDeleteSkill}
          addingRound={addingRound} setAddingRound={setAddingRound}
          newRoundName={newRoundName} setNewRoundName={setNewRoundName}
          editingRound={editingRound} setEditingRound={setEditingRound}
          handleAddRound={handleAddRound} handleRenameRound={handleRenameRound}
          handleDeleteRound={handleDeleteRound}
          vendors={vendors} users={users}
          addingVendor={addingVendor} setAddingVendor={setAddingVendor}
          newVendorName={newVendorName} setNewVendorName={setNewVendorName}
          newVendorBillingType={newVendorBillingType} setNewVendorBillingType={setNewVendorBillingType}
          editingVendor={editingVendor} setEditingVendor={setEditingVendor}
          handleAddVendor={handleAddVendor} handleRenameVendor={handleRenameVendor}
          handleDeleteVendor={handleDeleteVendor} openManageVendorMembers={openManageVendorMembers}
          handleToggleVendorBillingType={handleToggleVendorBillingType}
          addingProgram={addingProgram} setAddingProgram={setAddingProgram}
          newProgramName={newProgramName} setNewProgramName={setNewProgramName}
          editingProgram={editingProgram} setEditingProgram={setEditingProgram}
          handleAddProgram={handleAddProgram} handleRenameProgram={handleRenameProgram}
          handleDeleteProgram={handleDeleteProgram} deletingProgram={deletingProgram}
        />
      )}

      {activeSection === "Blocked Dates" && (
        <BlockedDatesTab
          blockedDates={blockedDates}
          onAdd={openNewBlock} onEdit={openEditBlock} onDelete={handleDeleteBlock}
        />
      )}

      {activeSection === "Pre-Interview Resources" && <PreInterviewResourcesTab />}

      {activeSection === "Interviewer Eligibility" && <SkillMappingTab />}

      {activeSection === "Pay Rates" && (
        <PayRatesTab
          payRates={payRates} vendors={vendors} users={users} allPrograms={programs}
          payRateDefaults={payRateDefaults} handleSetPayRateDefaultPercentage={handleSetPayRateDefaultPercentage}
          handleAddPayRate={handleAddPayRate}
          handleDeletePayRateKey={handleDeletePayRateKey}
          handleBackdateRow={handleBackdateRow}
          handleUpdateVendorBillingDetails={handleUpdateVendorBillingDetails}
          handleUpdatePanelistBillingDetails={handleUpdatePanelistBillingDetails}
        />
      )}

      {/* ── Invite Modal ── */}
      <Modal open={showInviteModal} onClose={() => { setShowInviteModal(false); setSavedInvite(null); }} title="Invite">
        {savedInvite ? (
          <div className="space-y-5">
            <div className="flex flex-col items-center gap-2 py-4">
              <div className="w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center">
                <CheckCircle2 className="w-6 h-6 text-emerald-600" />
              </div>
              <p className="font-semibold text-gray-900">Invite saved!</p>
              <p className="text-sm text-gray-500 text-center">
                Share this link with <strong>{savedInvite.name}</strong>. They'll be registered as{" "}
                <strong>{ROLE_OPTIONS.find(r => r.value === savedInvite.role)?.label || "Interviewer"}</strong>.
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Signup link</p>
              <div className="flex items-center gap-2 p-3 bg-gray-50 border border-gray-200 rounded-xl">
                <p className="flex-1 text-xs font-mono text-gray-700 break-all">{signupLink(savedInvite.email)}</p>
                <button onClick={() => copyLink(savedInvite.id, savedInvite.email)}
                  className={`flex-shrink-0 flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${copiedId === savedInvite.id ? "bg-emerald-100 text-emerald-700" : "bg-brand-600 text-white hover:bg-brand-700"}`}>
                  {copiedId === savedInvite.id ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedId === savedInvite.id ? "Copied!" : "Copy"}
                </button>
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="secondary" className="flex-1" onClick={() => { setSavedInvite(null); setInviteForm(BLANK_INVITE); }}>
                Invite another
              </Button>
              <Button variant="primary" className="flex-1" onClick={() => { setShowInviteModal(false); setSavedInvite(null); }}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleInviteSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Full Name <span className="text-red-400">*</span></label>
              <input type="text" value={inviteForm.name} placeholder="e.g. Rahul Sharma"
                onChange={e => setInviteForm(f => ({ ...f, name: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Phone Number</label>
              <input type="tel" value={inviteForm.phone} placeholder="e.g. +91 98765 43210"
                onChange={e => setInviteForm(f => ({ ...f, phone: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Email <span className="text-red-400">*</span></label>
              <input type="email" value={inviteForm.email} placeholder="interviewer@example.com"
                onChange={e => setInviteForm(f => ({ ...f, email: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-2">Role <span className="text-red-400">*</span></label>
              <div className="space-y-2">
                {ROLE_OPTIONS.map(opt => (
                  <label key={opt.value}
                    className={`flex items-start gap-3 p-3 border rounded-xl cursor-pointer transition-colors ${inviteForm.role === opt.value ? "border-brand-400 bg-brand-50" : "border-gray-200 hover:border-gray-300 hover:bg-gray-50"}`}>
                    <input type="radio" name="invite-role" value={opt.value} checked={inviteForm.role === opt.value}
                      onChange={() => setInviteForm(f => ({ ...f, role: opt.value }))}
                      className="mt-0.5 accent-brand-600 flex-shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-gray-800">{opt.label}</p>
                      <p className="text-xs text-gray-400">{opt.desc}</p>
                    </div>
                  </label>
                ))}
              </div>
            </div>
            {inviteForm.role === "vendor" && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Which Vendor? <span className="text-red-400">*</span></label>
                <select value={inviteForm.vendorId} onChange={e => setInviteForm(f => ({ ...f, vendorId: e.target.value }))}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500">
                  <option value="">Select a vendor…</option>
                  {vendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                </select>
              </div>
            )}
            {inviteError && <p className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2">{inviteError}</p>}
            <p className="text-xs text-gray-400">After saving, you'll get a signup link to share with the interviewer.</p>
            <div className="flex gap-3 pt-1">
              <Button type="button" variant="secondary" className="flex-1" onClick={() => setShowInviteModal(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" className="flex-1" disabled={inviteSaving}>
                {inviteSaving ? "Saving…" : "Save & Get Link"}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* ── CSV Import Modal ── */}
      <Modal open={showCSV} onClose={closeCSV} title="Import Invites from CSV" wide>
        <div className="space-y-5">
          <div className="px-4 py-3 bg-gray-50 border border-gray-200 rounded-xl">
            <p className="text-sm font-semibold text-gray-700 mb-0.5">Template format</p>
            <p className="text-xs text-gray-400 mb-1">Columns: name, phone, email, role</p>
            <p className="text-xs text-gray-400 mb-3">Valid roles: <span className="font-mono">interviewer</span>, <span className="font-mono">admin</span>, <span className="font-mono">content_team</span> (defaults to interviewer if blank/invalid)</p>
            <div className="flex gap-2">
              <button onClick={downloadInviteSampleExcel}
                className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-900 px-3 py-1.5 border border-emerald-200 rounded-full hover:bg-emerald-50 transition-colors">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Download Excel (.xlsx)
              </button>
              <button onClick={downloadInviteSampleCSV}
                className="flex items-center gap-1.5 text-xs font-semibold text-brand-600 hover:text-brand-700 px-3 py-1.5 border border-brand-200 rounded-full hover:bg-brand-50 transition-colors">
                <FileText className="w-3.5 h-3.5" />
                Download CSV
              </button>
            </div>
          </div>

          <div
            onClick={() => fileRef.current?.click()}
            className="border-2 border-dashed border-gray-200 rounded-xl p-8 flex flex-col items-center gap-2 cursor-pointer hover:border-brand-300 hover:bg-brand-50 transition-colors">
            <UploadCloud className="w-8 h-8 text-gray-300" strokeWidth={1.5} />
            <p className="text-sm font-semibold text-gray-600">Click to choose a CSV file</p>
            <p className="text-xs text-gray-400">.csv files only</p>
            <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={handleCSVFile} />
          </div>

          {csvErrors.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 space-y-1">
              <p className="text-xs font-bold text-amber-700 uppercase tracking-wide">Notes</p>
              {csvErrors.map((e, i) => <p key={i} className="text-xs text-amber-600">• {e}</p>)}
            </div>
          )}

          {csvPreview.length > 0 && (
            <div>
              <p className="text-xs font-bold text-gray-500 uppercase tracking-wide mb-2">{csvPreview.length} invites ready to send</p>
              <div className="border border-gray-200 rounded-xl max-h-60 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-gray-50">
                    <tr className="border-b border-gray-200">
                      {["Name", "Email", "Phone", "Role"].map(h => (
                        <th key={h} className="text-left font-semibold text-gray-400 uppercase tracking-wide px-3 py-2">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-50">
                    {csvPreview.map((r, i) => (
                      <tr key={i} className="hover:bg-gray-50/70 transition-colors">
                        <td className="px-3 py-2 font-semibold text-gray-800">{r.name || "—"}</td>
                        <td className="px-3 py-2 font-mono text-gray-600">{r.email}</td>
                        <td className="px-3 py-2 text-gray-600">{r.phone || "—"}</td>
                        <td className="px-3 py-2">{roleBadge(r.role)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <Button variant="secondary" className="flex-1" onClick={closeCSV}>
              Cancel
            </Button>
            <Button variant="primary" className="flex-1" onClick={handleCSVImport} disabled={csvImporting || csvPreview.length === 0}>
              {csvImporting ? "Sending…" : `Send ${csvPreview.length || ""} Invites`}
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Edit Profile modal ── */}
      <Modal open={!!profileModal} onClose={() => !profileSaving && setProfileModal(null)} title="Edit Profile">
        {profileModal && (
          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Name</label>
              <input
                type="text" autoFocus
                value={profileForm.displayName}
                onChange={e => setProfileForm(f => ({ ...f, displayName: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Email</label>
              {canChangeEmail ? (
                <input
                  type="email"
                  value={profileForm.email}
                  onChange={e => setProfileForm(f => ({ ...f, email: e.target.value }))}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              ) : (
                <p className="text-sm text-gray-500 px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl">{profileForm.email}</p>
              )}
              <p className="text-xs text-gray-400 mt-1.5">
                {canChangeEmail
                  ? "This updates their actual sign-in account, not just how it's displayed — their password stays the same, and both the old and new address get notified."
                  : "Only an admin can change the login email."}
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Phone</label>
              <input
                type="tel"
                value={profileForm.phone}
                onChange={e => setProfileForm(f => ({ ...f, phone: e.target.value }))}
                placeholder="+91 98765 43210"
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <p className="text-xs text-gray-400 mt-1.5">Include country code, e.g. +91 for India. Leave blank to remove.</p>
            </div>
            {profileModal.id !== currentUser?.uid && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Role</label>
                <select
                  value={profileForm.role}
                  onChange={e => setProfileForm(f => ({ ...f, role: e.target.value }))}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 bg-white cursor-pointer">
                  {ALL_ROLES.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>
            )}

            {profileModal.id !== currentUser?.uid && profileForm.role === "admin" && (
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Restrict Access</label>
                <p className="text-xs text-gray-400 mb-2">Tick any section this admin should NOT be able to see or open.</p>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 border border-gray-200 rounded-xl p-3 max-h-40 overflow-y-auto">
                  {ADMIN_SECTIONS.map(s => (
                    <label key={s.key} className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer">
                      <input type="checkbox" checked={profileForm.restrictedSections.includes(s.key)} onChange={() => toggleRestrictedSection(s.key)} />
                      {s.label}
                    </label>
                  ))}
                </div>
              </div>
            )}

            {profileError && <p className="text-xs text-red-500">{profileError}</p>}

            <div className="flex items-center justify-between pt-1">
              <button type="button" onClick={() => sendReset(profileModal)}
                className="text-xs font-semibold text-brand-600 hover:underline">
                Send password reset email
              </button>
              <div className="flex gap-3">
                <Button type="button" variant="secondary" onClick={() => setProfileModal(null)} disabled={profileSaving}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={profileSaving}>
                  {profileSaving ? "Saving…" : "Save"}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* ── Manage Vendor Interviewers modal ── */}
      <Modal open={!!managingVendor} onClose={() => setManagingVendor(null)} title={managingVendor ? `Interviewers — ${managingVendor.name}` : "Interviewers"}>
        <div className="space-y-3">
          <p className="text-xs text-gray-400">
            Check who belongs to this vendor. An interviewer can only be under one vendor at a time — checking them here moves them out of any other vendor. Unchecked and never assigned means they're independent, not tied to any vendor.
          </p>
          <button type="button" onClick={handleResyncVendorInterviews} disabled={vendorResyncing}
            className="text-xs font-semibold text-brand-600 hover:text-brand-700 disabled:opacity-50 transition-colors"
            title="Re-stamp this vendor onto any current member's older interview records that are missing it — fixes a panelist's counts not showing up on this vendor's own dashboard.">
            {vendorResyncing ? "Fixing interview records…" : "Fix missing interview records for current members"}
          </button>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={vendorMemberSearch}
              onChange={e => setVendorMemberSearch(e.target.value)}
              placeholder="Search interviewers…"
              autoFocus
              className="w-full border border-gray-200 rounded-full pl-8 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500"
            />
          </div>
          <div className="max-h-80 overflow-y-auto border border-gray-100 rounded-xl divide-y divide-gray-50 scrollbar-thin">
            {(() => {
              const q = vendorMemberSearch.trim().toLowerCase();
              const list = users
                .filter(u => u.role === "interviewer" && u.status === "active")
                .filter(u => !q || (u.displayName || "").toLowerCase().includes(q) || (u.email || "").toLowerCase().includes(q))
                .sort((a, b) => (a.displayName || a.email).localeCompare(b.displayName || b.email));
              if (list.length === 0) {
                return (
                  <p className="text-xs text-gray-400 px-3 py-4 text-center">
                    {q ? `No interviewers match "${vendorMemberSearch}".` : "No active interviewers yet."}
                  </p>
                );
              }
              return list.map(u => (
                <label key={u.id} className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-gray-50">
                  <input type="checkbox" checked={vendorMemberIds.has(u.id)} onChange={() => toggleVendorMember(u.id)}
                    className="accent-brand-600 w-4 h-4" />
                  <span className="text-gray-800">{u.displayName || u.email}</span>
                  {u.vendorId && u.vendorId !== managingVendor?.id && (
                    <span className="text-[10px] text-gray-400 ml-auto">
                      currently: {vendors.find(v => v.id === u.vendorId)?.name || "another vendor"}
                    </span>
                  )}
                </label>
              ));
            })()}
          </div>
          <div className="flex gap-3 pt-2">
            <Button variant="primary" size="lg" onClick={handleSaveVendorMembers} disabled={vendorMembersSaving} className="flex-1">
              {vendorMembersSaving ? "Saving…" : "Save"}
            </Button>
            <Button variant="secondary" size="lg" onClick={() => setManagingVendor(null)} className="px-5">
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      {/* ── Block Dates modal ── */}
      <Modal open={showBlockModal} onClose={() => setShowBlockModal(false)} title={blockEditTarget ? "Edit Blocked Dates" : "Block Dates"}>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Start Date <span className="text-red-400">*</span></label>
              <DatePicker value={blockForm.startDate}
                onChange={e => setBlockForm(f => ({ ...f, startDate: e.target.value, endDate: f.endDate && f.endDate < e.target.value ? "" : f.endDate }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">End Date</label>
              <DatePicker value={blockForm.endDate} min={blockForm.startDate || undefined}
                onChange={e => setBlockForm(f => ({ ...f, endDate: e.target.value }))}
                placeholder={blockForm.startDate || "dd/mm/yyyy"}
                className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
              <p className="text-[11px] text-gray-400 mt-1">Leave blank to block a single day.</p>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1">Reason / Remark <span className="text-red-400">*</span></label>
            <textarea rows={3} value={blockForm.reason}
              onChange={e => setBlockForm(f => ({ ...f, reason: e.target.value }))}
              placeholder="e.g. Public holiday — Independence Day"
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 resize-none" />
            <p className="text-[11px] text-gray-400 mt-1">Visible to panelists on their Availability calendar.</p>
          </div>
          <div className="flex gap-3 pt-1">
            <Button variant="primary" className="flex-1" onClick={handleSaveBlock} disabled={blockSaving}>
              {blockSaving ? "Saving…" : blockEditTarget ? "Save Changes" : "Block Dates"}
            </Button>
            <Button variant="secondary" onClick={() => setShowBlockModal(false)}>
              Cancel
            </Button>
          </div>
        </div>
      </Modal>

      {toast && <Toast message={toast.message} type={toast.type} onDone={() => setToast(null)} />}
    </div>
  );
}
