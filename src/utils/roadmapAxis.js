// The roadmap's month axis: which ticks get a label, what each one says, and
// which way it hangs from its gridline (GoalTimeline).
//
// A label used to go on every Nth month, N fixed per period and device, and the
// year only on a labelled January. Nothing knew how wide a label was, so a
// year label (`2027年1月`, `jan. de 2027`, `січ. 2027 р.`, two to four times
// a month's width) ran into its neighbour; and on a two-year phone axis, where
// a January was labelled only in some months, no year showed at all. The
// planner below decides from the labels' measured widths instead.

/** Months between labels, finest first. */
export const AXIS_STEPS = [1, 2, 3, 4, 6, 12];
/** Least room between two labels, px. */
export const AXIS_LABEL_GAP_PX = 6;
/** How far a label stands off its gridline, px (`left: 2` / `right: 2`). */
export const AXIS_LABEL_INSET_PX = 2;

/**
 * The density each period had before the planner, kept as a floor: where those
 * labels fit, nothing changes; the planner only thins them where they do not.
 */
export const axisMinStep = (months, isMobile) => {
  if (months <= 6) return 1;
  if (months <= 12) return isMobile ? 2 : 1;
  return isMobile ? 4 : 3;
};

/**
 * The axis's months: one tick at the start of each, from the current month to
 * `months` later, with its position across the chart.
 */
export const axisMonthTicks = (now, months) => {
  const left = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const right = new Date(now.getFullYear(), now.getMonth() + months, 1).getTime();
  const ticks = [];
  for (let i = 0; i <= months; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    ticks.push({ ms: d.getTime(), month: d.getMonth(), year: d.getFullYear(), frac: (d.getTime() - left) / (right - left) });
  }
  return { leftEdge: left, span: right - left, ticks };
};

const placeLabel = (tick, text, width, measure, inset) => {
  const x = tick.frac * width;
  const w = measure(text);
  // A label hangs right of its gridline, unless that runs it past the chart's
  // right edge (the last tick always does): then it hangs left.
  if (x + inset + w <= width) return { align: 'left', left: x + inset, right: x + inset + w };
  return { align: 'right', left: x - inset - w, right: x - inset };
};

const labelledIndices = (count, step) => {
  const out = [];
  for (let i = 0; i < count; i += step) out.push(i);
  return out;
};

// The year goes on the first label, and on the first label of each new year.
const withYears = (ticks, indices) => indices.map((index, k) => ({
  index,
  withYear: k === 0 || ticks[index].year !== ticks[indices[k - 1]].year,
}));

/**
 * Plan the axis labels.
 *
 * @param ticks   [{ frac, year }]: each month's start, in order, frac being
 *                its position across the chart (0 at the left edge, 1 at the
 *                right).
 * @param width   the chart's width, px. 0 when it has not been measured yet.
 * @param label   (index, withYear) => the label's text
 * @param measure (text) => its width, px, in the axis font
 * @param minStep the density floor (axisMinStep)
 * @returns { step, labels: [{ index, text, align, left, right }] }
 *
 * The step is the finest in AXIS_STEPS, from minStep up, at which every label
 * lies inside the chart and no two come closer than AXIS_LABEL_GAP_PX.
 *
 * Before the chart is measured (width 0: the first render, a server render)
 * the floor step is used as it is, each label hanging right of its gridline
 * but the last.
 *
 * When no step fits, the axis carries ONE label: the first month, with its
 * year. Twelve-monthly labels on a one- or two-year axis are the coarsest the
 * axis offers, and a chart too narrow even for those is too narrow for any
 * reading but "it starts here", so that is the one kept: a label is dropped,
 * never drawn over another. If even that one is wider than the chart, the axis
 * carries none, and its gridlines alone remain. `step` is null in both cases.
 */
export function planAxisLabels({
  ticks, width, label, measure, minStep = 1,
  gap = AXIS_LABEL_GAP_PX, inset = AXIS_LABEL_INSET_PX,
}) {
  if (!ticks.length) return { step: null, labels: [] };
  const steps = AXIS_STEPS.filter((s) => s >= minStep);
  if (!steps.length) steps.push(AXIS_STEPS[AXIS_STEPS.length - 1]);

  if (!(width > 0)) {
    const step = steps[0];
    return {
      step,
      labels: withYears(ticks, labelledIndices(ticks.length, step)).map(({ index, withYear }) => ({
        index,
        text: label(index, withYear),
        align: ticks[index].frac > 0.99 ? 'right' : 'left',
        left: null,
        right: null,
      })),
    };
  }

  for (const step of steps) {
    const labels = withYears(ticks, labelledIndices(ticks.length, step)).map(({ index, withYear }) => {
      const text = label(index, withYear);
      return { index, text, ...placeLabel(ticks[index], text, width, measure, inset) };
    });
    const inside = labels.every((l) => l.left >= 0 && l.right <= width);
    const apart = labels.every((l, k) => k === 0 || l.left - labels[k - 1].right >= gap);
    if (inside && apart) return { step, labels };
  }

  const text = label(0, true);
  const only = { index: 0, text, ...placeLabel(ticks[0], text, width, measure, inset) };
  return { step: null, labels: only.left >= 0 && only.right <= width ? [only] : [] };
}
