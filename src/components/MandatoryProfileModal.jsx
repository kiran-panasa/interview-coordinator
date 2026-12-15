import { useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { useAuth } from "../AuthContext";
import { updateUser } from "../api/firestore";
import { PROFILE_FORM_FIELDS } from "../utils/profileForm";

const inputCls = "w-full border border-gray-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 transition-colors bg-white";
const labelCls = "block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1.5";

function Field({ label, children }) {
  return (
    <div>
      <label className={labelCls}>{label}</label>
      {children}
    </div>
  );
}

// Blocks the entire interviewer portal (see InterviewerLayout.jsx's
// needsProfileForm) until someone admin flagged via "Require Profile Form"
// (InterviewersPage.jsx) has filled in every field here — deliberately not
// dismissable (no backdrop click, no close button): admin picked this
// specific person because their details weren't already on file, so
// letting them skip past it would defeat the point. Saves through the
// same updateUser call ProfilePage.jsx's own (optional, anytime-editable)
// version uses — this is just a forced first pass over the same data.
export default function MandatoryProfileModal() {
  const { currentUser, userProfile, refreshProfile } = useAuth();
  const [form, setForm] = useState({
    displayName: userProfile?.displayName || "",
    phone:       userProfile?.phone       || "",
    company:     userProfile?.company     || "",
    companyRole: userProfile?.companyRole || "",
    experience:  userProfile?.experience  || "",
    linkedin:    userProfile?.linkedin    || "",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError]   = useState("");

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));
  const missing = PROFILE_FORM_FIELDS.filter(k => !String(form[k] || "").trim());

  const handleSubmit = async () => {
    if (missing.length > 0) {
      setError("Please fill in every field before continuing.");
      return;
    }
    setError("");
    setSaving(true);
    try {
      await updateUser(currentUser.uid, {
        displayName: form.displayName.trim(),
        phone:       form.phone.trim(),
        company:     form.company.trim(),
        companyRole: form.companyRole.trim(),
        experience:  form.experience.trim(),
        linkedin:    form.linkedin.trim(),
        profileFormCompletedAt: new Date().toISOString(),
      });
      await refreshProfile();
    } catch (e) {
      setError(e.message || "Couldn't save — please try again.");
    }
    setSaving(false);
  };

  return (
    <div className="fixed inset-0 z-[100] bg-gray-900/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white rounded-[1.75rem] shadow-2xl max-w-lg w-full my-8">
        <div className="px-6 pt-6 pb-4 border-b border-gray-100">
          <h2 className="text-lg font-bold text-gray-900">Complete your profile to continue</h2>
          <p className="text-sm text-gray-500 mt-1">
            We need a few details from you before you can access the dashboard — this only takes a minute.
          </p>
        </div>
        <div className="px-6 py-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Full Name *">
              <input value={form.displayName} onChange={e => set("displayName", e.target.value)}
                placeholder="Your full name" className={inputCls} />
            </Field>
            <Field label="Mobile Number *">
              <input value={form.phone} onChange={e => set("phone", e.target.value)}
                placeholder="+91 98765 43210" className={inputCls} />
            </Field>
            <Field label="Email">
              <input value={userProfile?.email || ""} readOnly
                className={`${inputCls} bg-gray-50 text-gray-400 cursor-not-allowed`} />
            </Field>
            <Field label="Current Company *">
              <input value={form.company} onChange={e => set("company", e.target.value)}
                placeholder="e.g. NxtWave" className={inputCls} />
            </Field>
            <Field label="Current Designation / Role *">
              <input value={form.companyRole} onChange={e => set("companyRole", e.target.value)}
                placeholder="e.g. Senior Software Engineer" className={inputCls} />
            </Field>
            <Field label="Total Years of Experience *">
              <input type="number" min={0} max={50} value={form.experience}
                onChange={e => set("experience", e.target.value)}
                placeholder="e.g. 5" className={inputCls} />
            </Field>
            <Field label="LinkedIn Profile *">
              <input value={form.linkedin} onChange={e => set("linkedin", e.target.value)}
                placeholder="https://linkedin.com/in/yourprofile" className={inputCls} />
            </Field>
          </div>
          {error && (
            <p className="flex items-center gap-1.5 text-xs text-red-600">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" /> {error}
            </p>
          )}
        </div>
        <div className="px-6 py-4 bg-gray-50/60 rounded-b-[1.75rem] flex justify-end">
          <button onClick={handleSubmit} disabled={saving || missing.length > 0}
            className="flex items-center gap-2 text-sm font-semibold text-white bg-emerald-600 rounded-full px-5 py-2.5 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {saving ? "Saving…" : "Submit & Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}
