export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const [y, m, d] = String(dateStr).split("-");
  return `${d}/${m}/${y}`;
}

// "2026-11-01" -> "1st Nov 2026" — pure calendar-date arithmetic via
// Date.UTC/a fixed UTC month-name lookup, never the viewer's own local
// timezone (same reasoning as computeFeedbackDeadline's own fix elsewhere —
// a plain `new Date(dateStr)` read with local get/toLocaleDateString can
// silently shift which calendar day this names for anyone not in UTC+0 or
// later).
export function formatDateOrdinal(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const [y, mo, da] = String(dateStr).split("-").map(Number);
  const day = da;
  const suffix = (day % 10 === 1 && day !== 11) ? "st"
    : (day % 10 === 2 && day !== 12) ? "nd"
    : (day % 10 === 3 && day !== 13) ? "rd" : "th";
  const monthName = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][mo - 1];
  return `${day}${suffix} ${monthName} ${y}`;
}

export function formatDateLong(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  return new Date(dateStr + "T12:00:00").toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric",
  });
}

export function formatDateShort(isoStr: string | null | undefined): string {
  if (!isoStr) return "—";
  return new Date(isoStr).toLocaleDateString("en-GB");
}

export function formatDateTime(isoStr: string | null | undefined): string {
  if (!isoStr) return "—";
  return new Date(isoStr).toLocaleString("en-GB", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  });
}

// All interview times are scheduled and displayed in IST — parsed with an
// explicit +05:30 offset so the resulting instant is correct regardless of
// the viewer's own machine/browser timezone. Without this, a device whose
// OS timezone isn't IST would compare against the wrong moment (e.g. the
// "past interview time" gate on the Interviewer Portal's "Mark as Completed"
// button silently staying wrong for hours).
export function toInterviewDateTime(scheduledDate: string, hour: number, minute: number): Date {
  return new Date(
    `${scheduledDate}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+05:30`
  );
}

export function isPast(dateOrIso: string | Date): boolean {
  return new Date(dateOrIso) < new Date();
}

// Converts a "9:00 AM" / "09:00 PM" style label OR a 24-hour "HH:MM" label
// (scheduledTime is stored in whichever format the flow that set it used —
// an availability-slot pick stores 12-hour AM/PM, a native <input
// type="time"> stores 24-hour) to minutes-since-midnight. Silently returning
// 0 for an unrecognized format used to make a 24-hour input parse as
// midnight — e.g. addMinutesToTimeLabel("15:35", 60) came out "1:00 AM"
// instead of "4:35 PM" — so both formats are matched explicitly now instead
// of just one with a silent fallback.
export function timeToMinutes(label: string | null | undefined): number {
  if (!label) return 0;
  const ampm = label.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampm) {
    let h = parseInt(ampm[1], 10) % 12;
    if (ampm[3].toUpperCase() === "PM") h += 12;
    return h * 60 + parseInt(ampm[2], 10);
  }
  const hhmm = label.match(/^(\d{1,2}):(\d{2})$/);
  if (hhmm) return parseInt(hhmm[1], 10) * 60 + parseInt(hhmm[2], 10);
  return 0;
}

export function compareTimeLabels(a: string, b: string): number {
  return timeToMinutes(a) - timeToMinutes(b);
}

// Orders a candidate's interviews for attempt numbering ("2nd Attempt",
// latest status): by when the interview takes place, not when its record
// was created — so an interview re-imported or recreated later (e.g. after
// an accidental delete) still lands in its real place in the sequence.
// Same date and time falls back to creation order.
export function compareByInterviewDate(
  a: { scheduledDate?: string; scheduledTime?: string; createdAt?: string },
  b: { scheduledDate?: string; scheduledTime?: string; createdAt?: string }
): number {
  return (a.scheduledDate || "").localeCompare(b.scheduledDate || "")
    || timeToMinutes(a.scheduledTime) - timeToMinutes(b.scheduledTime)
    || (a.createdAt || "").localeCompare(b.createdAt || "");
}

// Normalizes either a 24-hour "HH:MM" (native <input type="time">, used by
// the admin's TimePicker) or an already-12-hour "h:mm AM/PM" label (used by
// the self-book/availability slot system) into one consistent "h:mm AM/PM"
// display string. scheduledTime is stored in whichever format the flow
// that set it used (see timeToMinutes above) — without normalizing at
// display time, the exact same kind of booking shows "19:30" in one place
// and "07:30 PM" in another depending purely on which flow created it, not
// anything about the booking itself. Only ever use this for DISPLAY — never
// on a value bound to an <input>, which still needs its native format.
export function formatTimeLabel(label: string | null | undefined): string {
  if (!label) return "—";
  const trimmed = String(label).trim();
  const ampm = trimmed.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampm) {
    const h = parseInt(ampm[1], 10);
    return `${h}:${ampm[2]} ${ampm[3].toUpperCase()}`;
  }
  const hhmm = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (hhmm) {
    let h = parseInt(hhmm[1], 10);
    const period = h >= 12 ? "PM" : "AM";
    h = h % 12; if (h === 0) h = 12;
    return `${h}:${hhmm[2]} ${period}`;
  }
  return trimmed; // unrecognized shape — show as-is rather than hide it
}

// "18:00" -> 1080 — for 24-hour "HH:MM" <input type="time"> values (as
// opposed to timeToMinutes above, which parses "3:00 PM" style labels).
export function hhmmToMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

// "3:00 PM" + 90 -> "4:30 PM", "15:35" + 60 -> "16:35" — used to show an
// interview's end time alongside its start time and duration. Output
// matches the input's own format (24-hour in, 24-hour out) so a "Start –
// End" range never mixes styles.
export function addMinutesToTimeLabel(label: string, minutesToAdd: number): string {
  const is24Hour = /^\d{1,2}:\d{2}$/.test((label || "").trim());
  const total = timeToMinutes(label) + minutesToAdd;
  const wrapped = ((total % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  if (is24Hour) {
    return `${String(h24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }
  const ampm = h24 >= 12 ? "PM" : "AM";
  let h = h24 % 12; if (h === 0) h = 12;
  return `${h}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function parseInterviewStart(scheduledDate: string, scheduledTime: string): Date | null {
  if (!scheduledDate || !scheduledTime) return null;
  try {
    const match = scheduledTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
    if (!match) return null;
    let h = parseInt(match[1]);
    const min = parseInt(match[2]);
    const ampm = match[3]?.toUpperCase();
    if (ampm === "PM" && h < 12) h += 12;
    if (ampm === "AM" && h === 12) h = 0;
    return toInterviewDateTime(scheduledDate, h, min);
  } catch { return null; }
}
