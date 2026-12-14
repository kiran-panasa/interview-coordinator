// Reads an uploaded signature image file and returns a small base64 JPEG
// data URL, resized so it comfortably fits inline on an Invoice document
// (Firestore has a ~1MB per-document limit, and this field sits alongside
// everything else on that doc) — a phone photo of a signed paper or a
// screenshot can easily be several MB at full resolution otherwise. No
// Firebase Storage involved: this project has none set up, and a signature
// this small has no real reason to need its own bucket/rules/upload
// pipeline — storing the data URL directly on the invoice doc is simpler
// and keeps read/write access exactly the same as every other invoice
// field (see firestore.rules' invoices match block).
const MAX_DIMENSION = 480;
const JPEG_QUALITY = 0.82;

export function readAndResizeSignature(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error("Could not read file"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Could not decode image"));
      img.onload = () => {
        const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        // Signature photos are usually ink on a white/transparent background
        // — flattening onto white first means a transparent PNG upload
        // doesn't silently turn black once re-encoded as JPEG (which has no
        // alpha channel).
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", JPEG_QUALITY));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
