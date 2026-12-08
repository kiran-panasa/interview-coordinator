import {
  ResponsiveContainer, BarChart, Bar, Cell, LabelList,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";

// Validated against the dataviz skill's colorblind/contrast checks as this
// exact 4-color, fixed-order sequence (node scripts/validate_palette.js) —
// adjacent pairs (Completed/Cancelled, Cancelled/Rescheduled, Rescheduled/
// No-Show) all clear both the CVD and normal-vision floors in light AND
// dark-simulated rendering. Never reorder or swap these per-filter — the
// whole point of a fixed categorical order is that a series' color never
// changes meaning depending on what else is on screen. Completed is green
// and No-Show is red deliberately (real-world good/bad semantics, not an
// arbitrary categorical hue) — re-validated as a set after that swap.
export const CATEGORY_COLORS = {
  completed:   "#059669", // green
  cancelled:   "#f2a600", // yellow
  rescheduled: "#6a4ce2", // violet
  noShow:      "#ec4647", // red
};
export const CATEGORY_LABELS = {
  completed: "Completed", cancelled: "Cancelled", rescheduled: "Rescheduled", noShow: "No-Show",
};
const CATEGORY_KEYS = ["completed", "cancelled", "rescheduled", "noShow"];

const AXIS_TICK = { fill: "#9ca3af", fontSize: 11, fontWeight: 600 };
const GRID_STROKE = "#eef0f3";

// Values lead, labels follow (dataviz skill's tooltip hierarchy) — the
// number is the strong, high-contrast element, the series name secondary,
// each row keyed with a short stroke of its own color rather than a filled
// box (box-weight ink is a label's job at this density).
function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-white border border-gray-200 rounded-xl shadow-card px-3 py-2 text-xs">
      <p className="font-semibold text-gray-500 mb-1.5">{label}</p>
      <div className="space-y-1">
        {payload.map(p => (
          <div key={p.dataKey} className="flex items-center gap-2">
            <span className="w-3 h-0.5 rounded-full flex-shrink-0" style={{ background: p.color }} />
            <span className="text-gray-500">{CATEGORY_LABELS[p.dataKey] || p.name}</span>
            <span className="font-bold text-gray-900 ml-auto tabular-nums">{p.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Day view — a single snapshot, no time axis at all: "compare magnitude
// across categories" (dataviz skill's form table), not a trend. Only 4 bars
// total, so every one gets a direct value label on top — no reliance on
// hover to read a number that's this easy to just print.
export function DaySnapshotChart({ totals }) {
  const data = CATEGORY_KEYS.map(key => ({ key, label: CATEGORY_LABELS[key], value: totals[key] || 0 }));
  return (
    <ResponsiveContainer width="100%" height={280}>
      <BarChart data={data} margin={{ top: 24, right: 16, left: 0, bottom: 8 }}>
        <CartesianGrid vertical={false} stroke={GRID_STROKE} />
        <XAxis dataKey="label" tick={AXIS_TICK} axisLine={{ stroke: "#e5e7eb" }} tickLine={false} />
        <YAxis allowDecimals={false} tick={AXIS_TICK} axisLine={false} tickLine={false} width={32} />
        <Tooltip content={<ChartTooltip />} cursor={{ fill: "#f9fafb" }} />
        <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={64}>
          <LabelList dataKey="value" position="top" style={{ fontSize: 12, fontWeight: 700, fill: "#374151" }} />
          {data.map(d => <Cell key={d.key} fill={CATEGORY_COLORS[d.key]} />)}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

// Week/Month trend — grouped bar, one cluster per day/week, four bars per
// cluster (categorical color, fixed order). Wrapped in its own horizontally
// scrollable track and given a minimum width scaled to the point count, so
// a month's ~30 daily clusters stay readable (comfortably bar-width apart)
// instead of being squeezed to fit, rather than silently thinning the bars.
export function SeriesTrendChart({ data }) {
  const minWidth = Math.max(560, data.length * 72);
  return (
    <div className="overflow-x-auto -mx-1 px-1 scrollbar-thin">
      <div style={{ minWidth }}>
        <ResponsiveContainer width="100%" height={320}>
          <BarChart data={data} margin={{ top: 16, right: 16, left: 0, bottom: 8 }} barGap={2} barCategoryGap="20%">
            <CartesianGrid vertical={false} stroke={GRID_STROKE} />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={{ stroke: "#e5e7eb" }} tickLine={false} interval={0} />
            <YAxis allowDecimals={false} tick={AXIS_TICK} axisLine={false} tickLine={false} width={32} />
            {/* Per-bar hover tooltip — the dataviz skill's default hover
               layer for bars (the mark itself is the hit target, no
               crosshair needed). */}
            <Tooltip content={<ChartTooltip />} cursor={{ fill: "#f9fafb" }} />
            {/* Legend always present for >=2 series — identity is never
               color-alone. Rect-shaped keys mirror the bar mark itself.
               Recharts' <Legend> defaults itemSorter to "value", which
               alphabetizes the payload AFTER it's built — that's what was
               re-ordering it to Cancelled/Completed/No-Show/Rescheduled
               regardless of the explicit payload below. itemSorter={null}
               (not just omitting the prop — defaultProps only yields to
               undefined) is what actually turns the sort off, so the
               payload's own CATEGORY_KEYS order — the exact order the bars
               render in within each cluster — is what's finally shown. */}
            <Legend
              payload={CATEGORY_KEYS.map(key => ({ value: key, type: "rect", color: CATEGORY_COLORS[key] }))}
              itemSorter={null}
              formatter={(value) => <span className="text-xs font-semibold text-gray-600">{CATEGORY_LABELS[value] || value}</span>}
              iconType="rect" iconSize={10}
            />
            {CATEGORY_KEYS.map(key => (
              <Bar key={key} dataKey={key} name={key} fill={CATEGORY_COLORS[key]} radius={[3, 3, 0, 0]} maxBarSize={28}>
                <LabelList dataKey={key} position="top" style={{ fontSize: 10, fontWeight: 700, fill: "#374151" }} />
              </Bar>
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
