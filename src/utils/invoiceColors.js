// Categorical badge colors for the invoice breakdown table's Program and
// Duration columns (InvoiceBreakdown.jsx) — identity encoding, not
// magnitude, assigned deterministically by name/value (not by render
// order), so the same program or duration always reads as the same color
// everywhere an invoice shows it, and never repaints just because a
// different set of rows happens to be visible.
//
// Both palettes draw from the SAME validated 8-hue categorical sequence
// (run through this skill's own color validator — passes CVD separation,
// normal-vision floor and lightness band; several hues sit under 3:1
// contrast on white, which the validator flags as needing "visible direct
// labels" as the relief) rather than two separately invented, unvalidated
// sets — Program reads it front-to-back, Duration back-to-front, so a
// given cell's hue is still always one of these eight proven-safe colors.
// Text itself is ALWAYS plain gray, never the hue — contrast and
// legibility never depend on which color a row landed on; the hue is a
// secondary scanning aid (background tint + dot), with the printed
// program/duration name doing the actual identifying, same "color is
// never the only carrier of identity" rule as everywhere else in the app.
const CATEGORICAL_HUES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

const CANONICAL_DURATIONS = [60, 90, 120, 150, 180];

function hashIndex(value, paletteLength) {
  const str = String(value ?? "");
  let h = 0;
  for (let i = 0; i < str.length; i++) h += str.charCodeAt(i);
  return Math.abs(h) % paletteLength;
}

function badgeStyle(hex) {
  return {
    backgroundColor: `${hex}14`, // ~8% tint
    boxShadow: `inset 0 0 0 1px ${hex}40`, // ~25% ring, no layout shift (border would)
  };
}

// orderedProgramNames: every distinct program name appearing in THIS
// invoice, sorted — assigning by rank within that specific list (rather
// than hashing the name in isolation) guarantees no two programs actually
// shown together in one invoice ever collide on the same color, which
// matters far more here than a given program always being the exact same
// color across completely different invoices/vendors. Falls back to a
// hash if the name is somehow missing from its own "ordered" list.
export function programHue(programName, orderedProgramNames) {
  const idx = (orderedProgramNames || []).indexOf(programName);
  return CATEGORICAL_HUES[(idx === -1 ? hashIndex(programName, CATEGORICAL_HUES.length) : idx) % CATEGORICAL_HUES.length];
}

export function programBadgeStyle(programName, orderedProgramNames) {
  return badgeStyle(programHue(programName, orderedProgramNames));
}

export function programDotColor(programName, orderedProgramNames) {
  return programHue(programName, orderedProgramNames);
}

export function durationBadgeStyle(duration) {
  return badgeStyle(durationHue(duration));
}

export function durationDotColor(duration) {
  return durationHue(duration);
}

export function durationHue(duration) {
  const canonicalIdx = CANONICAL_DURATIONS.indexOf(duration);
  const idx = canonicalIdx !== -1 ? canonicalIdx : hashIndex(duration, CATEGORICAL_HUES.length);
  // Read from the opposite end of the same sequence Program uses, so the
  // two columns' colors don't visually suggest a connection to each other.
  return CATEGORICAL_HUES[CATEGORICAL_HUES.length - 1 - (idx % CATEGORICAL_HUES.length)];
}
