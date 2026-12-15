// The roadmap's month axis, measured: for each language and screen, every
// current month and every period, no two labels may touch or leave the chart,
// and the axis must name its years (src/utils/roadmapAxis.js).
//
// What it caught: labels placed every Nth month with no idea how wide they
// were. A year label (`2027年1月`, `jan. de 2027`) ran into its neighbour in
// 99 of 2,880 layouts, in English at 375px as well as Japanese; and a two-year
// phone axis named no year at all in 9 months of 12.
import { expect, test } from '@playwright/test';
import { LOCALES, VIEWPORTS, openApp } from './app.js';

const SCREENS = ['phone375', 'phone440', 'tabletPortrait1024', 'desktop1600'];
const PERIODS = ['1m', '3m', '6m', '1y', '2y'];
// Labels closer than this, px, count as touching.
const MIN_GAP = 2;

async function openRoadmap(browser, viewport, locale) {
  const { context, page } = await openApp(browser, {
    viewport, locale, now: new Date(2026, 0, 15, 11, 20),
    storage: { 'day-planner-goals-view-mode': 'timeline' },
    // Goals that run across every period from every month of the year.
    after: () => {
      const goals = JSON.parse(localStorage.getItem('day-planner-goals') || '[]');
      for (const g of goals) { g.startDate = '2025-01-01'; g.targetDate = '2029-06-30'; }
      localStorage.setItem('day-planner-goals', JSON.stringify(goals));
    },
  });
  if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="goals"]').click();
  else await page.locator('[data-space-switcher] button').nth(1).click();
  await expect(page.locator('[data-goal-range] button').first()).toBeVisible();
  return { context, page };
}

// The label boxes in reading order, with the chart they sit on.
const measureAxis = (page) => page.evaluate(() => {
  const spans = [...document.querySelectorAll('[data-axis-label]')];
  if (!spans.length) return null;
  const chart = spans[0].parentElement.parentElement.parentElement.getBoundingClientRect();
  return {
    chartLeft: chart.left,
    chartRight: chart.right,
    labels: spans.map((s) => {
      const r = s.getBoundingClientRect();
      return { text: s.textContent, month: s.dataset.axisMonth, left: r.left, right: r.right };
    }),
  };
});

const problemsIn = (axis) => {
  if (!axis) return ['no axis labels'];
  const out = [];
  const { labels } = axis;
  labels.forEach((l, k) => {
    if (l.left < axis.chartLeft - 0.5 || l.right > axis.chartRight + 0.5) out.push(`"${l.text}" leaves the chart`);
    if (k > 0) {
      const gap = l.left - labels[k - 1].right;
      if (gap < MIN_GAP) out.push(`"${labels[k - 1].text}" and "${l.text}" ${gap < 0 ? `overlap by ${(-gap).toFixed(1)}px` : `are ${gap.toFixed(1)}px apart`}`);
    }
    // The year: on the first label, and on each label whose year differs
    // from the label before it.
    const year = l.month.slice(0, 4);
    const named = k === 0 || year !== labels[k - 1].month.slice(0, 4);
    if (named && !l.text.includes(year)) out.push(`"${l.text}" (${l.month}) does not name its year`);
  });
  return out;
};

for (const screen of SCREENS) {
  for (const locale of LOCALES) {
    test(`roadmap axis · ${locale} · ${screen}`, async ({ browser }) => {
      const viewport = VIEWPORTS[screen];
      const { context, page } = await openRoadmap(browser, viewport, locale);
      const found = [];
      for (let month = 0; month < 12; month++) {
        await context.clock.setSystemTime(new Date(2026, month, 15, 11, 20));
        // Each period is a fresh axis from the clock's month: the chart
        // rebuilds its months when the period changes.
        for (const [k, period] of PERIODS.entries()) {
          await page.locator('[data-goal-range] button').nth(k).click();
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
          for (const p of problemsIn(await measureAxis(page))) found.push(`${2026}-${String(month + 1).padStart(2, '0')} ${period}: ${p}`);
        }
      }
      await context.close();
      expect(found).toEqual([]);
    });
  }
}
