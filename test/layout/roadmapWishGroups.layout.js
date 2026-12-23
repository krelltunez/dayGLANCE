// The Roadmap grouped by wish (#1686), measured. With Aspire on the Roadmap
// offers "Group by: Area | Wish"; by wish, each wish is a header drawn whole
// over the bars of the goals that answer it, and the goals with no wish come
// last. A wish is a sentence, so the header wraps and the rows give way: a
// header held to the Area header's one line cut the wish off.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, LOCALES, openApp, settle } from './app.js';

const NOW = new Date(2026, 11, 16, 9, 0);
const AT = '2026-12-01T00:00:00.000Z';
const LONG_WISH = 'Be strong enough to hike hut to hut through the Dolomites with my children and their children when I am sixty';
const wish = (id, text, order) => ({ id, kind: 'wish', text, order, createdAt: AT, updatedAt: AT });
const goal = (id, title, color, extra = {}) => ({
  id, title, status: 'active', color, startDate: '2026-10-01', targetDate: '2027-09-01', createdAt: AT, updatedAt: AT, ...extra,
});
const STORAGE = {
  'day-planner-aspire-enabled': 'true',
  'day-planner-goals-projects-enabled': 'true',
  'day-planner-goals-view-mode': 'timeline',
  'day-planner-roadmap-group': 'wish',
  'day-planner-wishes': JSON.stringify({
    w1: wish('w1', 'Become a published author', 1), w2: wish('w2', LONG_WISH, 2), w3: wish('w3', 'Speak Italian', 3),
    m1: { ...wish('m1', 'Done beats perfect', 1), kind: 'motto' },
  }),
  'day-planner-areas': JSON.stringify([{ id: 'a1', name: 'Health', color: 'bg-orange-500', order: 1 }]),
  'day-planner-goals': JSON.stringify([
    goal('draft', 'Finish the first draft', 'bg-emerald-500', { wishId: 'w1' }),
    goal('book', 'Publish my first book', 'bg-emerald-500', { wishId: 'w1' }),
    goal('walk', 'Walk the Alta Via 1', 'bg-orange-500', { wishId: 'w2', areaId: 'a1' }),
    goal('fit', 'Run a half marathon', 'bg-orange-500', { wishId: 'w2', areaId: 'a1' }),
    goal('sail', 'Learn to sail', 'bg-pink-500'),
  ]),
};

async function openRoadmap(browser, screen, { storage = STORAGE, locale = 'en' } = {}) {
  const viewport = VIEWPORTS[screen];
  const { context, page } = await openApp(browser, { viewport, locale, now: NOW, storage });
  if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="goals"]').click();
  else await page.locator('[data-space-switcher] button').nth(1).click();
  await expect(page.locator('[data-goal-range] button').first()).toBeVisible();
  await settle(page);
  return { context, page };
}

// Each group: its kind, its header's box and text box, and its bars' boxes.
const measure = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  return [...document.querySelectorAll('[data-roadmap-group]')].map((g) => {
    const header = g.querySelector('[data-roadmap-group-header]');
    const text = header.querySelector('span:last-child');
    return {
      kind: g.dataset.roadmapGroup,
      text: text.textContent,
      header: box(header),
      label: box(text),
      clipped: text.scrollWidth > text.clientWidth + 1 || text.scrollHeight > text.clientHeight + 1,
      lines: Math.round(text.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight)),
      chart: box(g.parentElement),
      bars: [...g.querySelectorAll('button[title]')].map(box),
    };
  });
});

for (const screen of ['phone375', 'desktop1600']) {
  test(`${screen}: each wish is a header drawn whole over its goals, no wish last`, async ({ browser }) => {
    const { context, page } = await openRoadmap(browser, screen);
    const groups = await measure(page);
    expect(groups.map((g) => g.kind)).toEqual(['wish', 'wish', 'none']);
    expect(groups.map((g) => g.text)).toEqual(['Become a published author', LONG_WISH, 'No wish yet']);
    // A wish with no goal in the chart has no header.
    expect(groups.some((g) => g.text === 'Speak Italian')).toBe(false);
    expect(groups.map((g) => g.bars.length)).toEqual([2, 2, 1]);
    for (const g of groups) {
      expect(g.clipped, `${g.text} is cut off`).toBe(false);
      expect(g.label.left).toBeGreaterThanOrEqual(g.chart.left - 0.5);
      expect(g.label.right).toBeLessThanOrEqual(g.chart.right + 0.5);
      // The bars start under the whole header, wrapped or not.
      for (const bar of g.bars) expect(bar.top).toBeGreaterThanOrEqual(g.label.bottom - 0.5);
    }
    // One group ends before the next begins.
    for (let i = 1; i < groups.length; i += 1) {
      const last = Math.max(...groups[i - 1].bars.map((b) => b.bottom));
      expect(groups[i].header.top).toBeGreaterThanOrEqual(last - 0.5);
    }
    if (screen === 'phone375') expect(groups[1].lines).toBeGreaterThan(1);
    await context.close();
  });
}

test('the control switches between Area and Wish, and the choice is kept', async ({ browser }) => {
  const { context, page } = await openRoadmap(browser, 'desktop1600');
  await expect(page.locator('[data-goal-group-by="wish"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-goal-group-by="area"]').click();
  expect((await measure(page)).map((g) => [g.kind, g.text])).toEqual([['area', 'Health'], ['none', 'No Defined Area']]);
  expect(await page.evaluate(() => localStorage.getItem('day-planner-roadmap-group'))).toBe('area');
  await page.locator('[data-goal-group-by="wish"]').click();
  expect((await measure(page))[0].kind).toBe('wish');
  await context.close();
});

test('with Aspire off there is no control and the Roadmap groups by Area', async ({ browser }) => {
  const { context, page } = await openRoadmap(browser, 'desktop1600', { storage: { ...STORAGE, 'day-planner-aspire-enabled': 'false' } });
  await expect(page.locator('[data-goal-group]')).toHaveCount(0);
  expect((await measure(page)).map((g) => g.kind)).toEqual(['area', 'none']);
  // The stored choice is kept for when the switch is on again.
  expect(await page.evaluate(() => localStorage.getItem('day-planner-roadmap-group'))).toBe('wish');
  await context.close();
});

for (const screen of ['phone375', 'desktop1600']) {
  test(`${screen}: Group by and Range fit in every language`, async ({ browser }) => {
    test.setTimeout(240_000);
    for (const locale of LOCALES) {
      const { context, page } = await openRoadmap(browser, screen, { locale });
      const found = await page.evaluate(() => {
        const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        return {
          width: document.documentElement.clientWidth,
          group: box(document.querySelector('[data-goal-group]')),
          range: box(document.querySelector('[data-goal-range]')),
          buttons: [...document.querySelectorAll('[data-goal-group] button, [data-goal-range] button')].map((b) => ({ ...box(b), cut: b.scrollWidth > b.clientWidth + 1 })),
        };
      });
      for (const b of [found.group, found.range, ...found.buttons]) {
        expect(b.left, locale).toBeGreaterThanOrEqual(0);
        expect(b.right, locale).toBeLessThanOrEqual(found.width + 0.5);
      }
      expect(found.buttons.some((b) => b.cut), locale).toBe(false);
      // Side by side or one under the other: never overlapping.
      const apart = found.group.right <= found.range.left + 0.5 || found.range.right <= found.group.left + 0.5
        || found.group.bottom <= found.range.top + 0.5 || found.range.bottom <= found.group.top + 0.5;
      expect(apart, `${locale}: the two controls overlap`).toBe(true);
      await context.close();
    }
  });
}
