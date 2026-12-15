import { describe, expect, it } from 'vitest';
import {
  AXIS_LABEL_GAP_PX, AXIS_STEPS, axisMinStep, axisMonthTicks, planAxisLabels,
} from './roadmapAxis.js';

// Every app language, and the chart widths the roadmap has at a 375px and a
// 440px phone, a portrait 1024px tablet and a 1600px desktop.
const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'ja', 'pl', 'pt-BR', 'pt-PT', 'uk', 'zh-CN', 'zh-TW'];
const CHARTS = [
  { name: 'phone 375', width: 351, isMobile: true },
  { name: 'phone 440', width: 416, isMobile: true },
  { name: 'tablet 1024', width: 634, isMobile: false },
  { name: 'desktop 1600', width: 1210, isMobile: false },
];
const PERIODS = [1, 3, 6, 12, 24];

// A width model at the axis's 10px: a full-width character an em, anything
// else 0.62 of one, which is no narrower than Inter's lowercase and digits.
// The browser harness (test/layout) measures the real font.
const measure = (text) => {
  let w = 0;
  for (const ch of text) w += /[　-鿿가-힯＀-￯]/.test(ch) ? 10 : 6.2;
  return w;
};
const labeller = (ticks, language) => (index, withYear) =>
  new Intl.DateTimeFormat(language, { month: 'short', ...(withYear ? { year: 'numeric' } : {}) })
    .format(new Date(ticks[index].ms));

const plan = ({ language, chart, months, now, width = chart.width }) => {
  const { ticks } = axisMonthTicks(now, months);
  return {
    ticks,
    ...planAxisLabels({ ticks, width, label: labeller(ticks, language), measure, minStep: axisMinStep(months, chart.isMobile) }),
  };
};

const problems = (labels, width) => labels.flatMap((l, k) => [
  ...(l.left < 0 || l.right > width ? [`${l.text} leaves the chart`] : []),
  ...(k > 0 && l.left - labels[k - 1].right < AXIS_LABEL_GAP_PX ? [`${labels[k - 1].text} meets ${l.text}`] : []),
]);

describe('planAxisLabels', () => {
  // The findings' matrix (#2551 follow-up): every language, chart, period and
  // current month. The fixed every-Nth rule overlapped in 99 of these
  // layouts, at a year label every time.
  it('never lets two labels meet or leave the chart', () => {
    const found = [];
    for (const language of LANGUAGES) for (const chart of CHARTS) for (const months of PERIODS) for (let m = 0; m < 12; m++) {
      const { labels } = plan({ language, chart, months, now: new Date(2026, m, 15) });
      for (const p of problems(labels, chart.width)) found.push(`${language} ${chart.name} ${months}m from month ${m + 1}: ${p}`);
    }
    expect(found).toEqual([]);
  });

  // A two-year phone axis read `2月 6月 10月 2月 6月 10月 2月`: the year
  // showed only on a labelled January, and with a label every fourth month
  // there was none.
  it('names the year on the first label and wherever a labelled year changes', () => {
    for (const language of LANGUAGES) for (const chart of CHARTS) for (const months of PERIODS) for (let m = 0; m < 12; m++) {
      const { ticks, labels } = plan({ language, chart, months, now: new Date(2026, m, 15) });
      const label = labeller(ticks, language);
      labels.forEach((l, k) => {
        const yearChanged = k === 0 || ticks[l.index].year !== ticks[labels[k - 1].index].year;
        expect(l.text).toBe(label(l.index, yearChanged));
      });
      if (labels.length) expect(labels[0].text).toMatch(/2026/);
    }
  });

  it('reads the two-year phone axis from February with its years', () => {
    const { labels } = plan({ language: 'ja', chart: CHARTS[1], months: 24, now: new Date(2026, 1, 15) });
    const texts = labels.map((l) => l.text);
    expect(texts[0]).toBe('2026年2月');
    expect(texts).toContain('2027年2月');
    expect(texts.at(-1)).toBe('2028年2月');
  });

  it('keeps the density each period had where those labels fit', () => {
    const desktop = CHARTS[3];
    expect(plan({ language: 'en', chart: desktop, months: 24, now: new Date(2026, 6, 15) }).step).toBe(3);
    expect(plan({ language: 'en', chart: desktop, months: 12, now: new Date(2026, 6, 15) }).step).toBe(1);
    expect(plan({ language: 'en', chart: CHARTS[1], months: 6, now: new Date(2026, 2, 15) }).step).toBe(1);
  });

  it('thins the labels where they do not fit, and moves to the next step only then', () => {
    // The screenshot's case: 6 months on a 440px phone from July, ja.
    const ja = plan({ language: 'ja', chart: CHARTS[1], months: 6, now: new Date(2026, 6, 15) });
    expect(ja.step).toBeGreaterThan(1);
    expect(AXIS_STEPS).toContain(ja.step);
    expect(problems(ja.labels, CHARTS[1].width)).toEqual([]);
  });

  it('hangs a label left of its gridline only where it would leave the chart', () => {
    const { labels } = plan({ language: 'en', chart: CHARTS[3], months: 6, now: new Date(2026, 6, 15) });
    expect(labels.at(-1).align).toBe('right');
    expect(labels.slice(0, -1).every((l) => l.align === 'left')).toBe(true);
  });

  // The degenerate end, decided: when even twelve-monthly labels collide, the
  // axis keeps one label, the first month with its year, and drops the rest.
  it('keeps only the first label, with its year, when no step fits', () => {
    const { ticks } = axisMonthTicks(new Date(2026, 6, 15), 24);
    const wide = () => 200; // every label wider than half the chart
    const result = planAxisLabels({ ticks, width: 351, label: labeller(ticks, 'pt-BR'), measure: wide, minStep: 4 });
    expect(result.step).toBeNull();
    expect(result.labels).toHaveLength(1);
    expect(result.labels[0]).toMatchObject({ index: 0, text: 'jul. de 2026', align: 'left' });
  });

  it('keeps no label when even the first is wider than the chart', () => {
    const { ticks } = axisMonthTicks(new Date(2026, 6, 15), 6);
    const result = planAxisLabels({ ticks, width: 40, label: labeller(ticks, 'en'), measure: () => 60 });
    expect(result).toEqual({ step: null, labels: [] });
  });

  it('uses the floor step as it is before the chart is measured', () => {
    const { ticks } = axisMonthTicks(new Date(2026, 6, 15), 12);
    const measureNever = () => { throw new Error('measured before the chart was'); };
    const result = planAxisLabels({ ticks, width: 0, label: labeller(ticks, 'en'), measure: measureNever, minStep: 2 });
    expect(result.step).toBe(2);
    expect(result.labels.map((l) => l.index)).toEqual([0, 2, 4, 6, 8, 10, 12]);
    expect(result.labels.at(-1).align).toBe('right');
    expect(result.labels[0].text).toBe('Jul 2026');
  });
});

describe('axisMonthTicks', () => {
  it('runs from the current month to the period later, across the chart', () => {
    const { ticks } = axisMonthTicks(new Date(2026, 10, 20), 3);
    expect(ticks.map((t) => [t.year, t.month])).toEqual([[2026, 10], [2026, 11], [2027, 0], [2027, 1]]);
    expect(ticks[0].frac).toBe(0);
    expect(ticks.at(-1).frac).toBe(1);
  });
});
