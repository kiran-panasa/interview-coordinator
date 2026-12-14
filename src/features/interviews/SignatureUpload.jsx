import { useRef, useState } from "react";
import { PenLine, X } from "lucide-react";
import { readAndResizeSignature } from "../../utils/signatureImage";

// Gates confirming an invoice on actually uploading a signature image first
// — used by MyInvoicesPage.jsx (interviewer) and VendorDashboardPage.jsx
// (vendor contact), the two places someone actually confirms their own
// invoice (see confirmInvoice's own comment in api/invoices.ts). Local to
// that one confirm action, not a reusable profile-level signature — each
// invoice's own confirmation carries its own proof rather than one image
// quietly replayed across every invoice this person ever confirms.
export default function SignatureUpload({ value, onChange }) {
  const inputRef = useRef(null);
  const [error, setError] = useState("");

  const handleFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please upload an image file.");
      return;
    }
    setError("");
    try {
      onChange(await readAndResizeSignature(file));
    } catch {
      setError("Couldn't read that image — try a different file.");
    }
  };

  return (
    <div className="space-y-1.5">
      {value ? (
        <div className="flex items-center gap-3 bg-white border border-gray-200 rounded-xl px-3 py-2">
          <img src={value} alt="Your uploaded signature" className="h-10 object-contain" />
          <span className="text-xs text-gray-500">Signature attached</span>
          <button type="button" onClick={() => onChange(null)}
            title="Remove and upload a different one"
            className="ml-auto text-gray-400 hover:text-red-500 transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => inputRef.current?.click()}
          className="flex items-center gap-2 text-xs font-semibold text-brand-600 border border-dashed border-brand-300 rounded-xl px-3 py-2 hover:bg-brand-50 transition-colors">
          <PenLine className="w-3.5 h-3.5" /> Upload your signature to confirm
        </button>
      )}
      <input ref={inputRef} type="file" accept="image/*" className="hidden" onChange={handleFile} />
      {error && <p className="text-[11px] text-red-600">{error}</p>}
    </div>
  );
}
