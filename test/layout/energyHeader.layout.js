// The Energy score in the day header (components/DayEnergy.jsx), measured in
// every view that draws one: nothing set, and the widest value.
//
// What it guards: the header row is full. A day's cell that grows to hold the
// number takes the width from its neighbours, and the date columns then no
// longer stand over their lanes (WEEK, with the long month name it used to
// draw), or the row wraps to a second line. WEEK and SCHED write the date as
// short as the drawn widths ask (hooks/useStripDateFormat.js). In both states a
// cell is as wide as the others and the row is one line; only today is a
// button; an unset day other than today shows nothing.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

// A Wednesday late in September, the longest month name and a two-digit day.
const NOW = new Date(2026, 8, 16, 7, 0);
const TODAY = '2026-09-16';
const YESTERDAY = '2026-09-15';
const row = (date, value) => ({ id: date, date, owner: null, value, source: 'manual', setAt: '2026-09-16T05:00:00.000Z' });
const SET = JSON.stringify([row(TODAY, 100), row(YESTERDAY, 100)]);

const VIEWS = [
  { view: 'week', screen: 'desktop1600', days: 7, icon: false },
  { view: 'week', screen: 'desktop1280', days: 7, icon: false },
  { view: 'sched', screen: 'desktop1600', days: 7, icon: false },
  { view: 'sched', screen: 'desktop1280', days: 7, icon: false },
  { view: 'multi', screen: 'desktop1600', icon: true },
  { view: 'day', screen: 'desktop1600', icon: true },
  { view: 'grid', screen: 'phone375', tab: 'Timeline', icon: true },
  { view: 'grid', screen: 'communicator360', tab: 'Timeline', icon: true },
];
const LANGS = ['en', 'fr', 'pt-PT', 'zh-CN'];

const cells = (page, today) => page.evaluate((day) => {
  const visible = (el) => el.getClientRects().length > 0;
  const actions = [...document.querySelectorAll('[data-day-header-actions]')].filter(visible);
  // The header row's own, not the day groups further down (SCHED).
  const top = Math.min(...actions.map((a) => a.getBoundingClientRect().top));
  const inRow = actions.filter((a) => Math.abs(a.getBoundingClientRect().top - top) < 30);
  return inRow.map((a) => {
    const line = a.parentElement;
    const cell = line.parentElement;
    const c = cell.getBoundingClientRect();
    const l = line.getBoundingClientRect();
    const energy = a.querySelector('[data-day-energy]');
    const e = energy?.getBoundingClientRect();
    return {
      date: a.dataset.dayHeaderActions,
      today: a.dataset.dayHeaderActions === day,
      width: c.width,
      lineHeight: l.height,
      overflow: Math.max(l.right - c.right, c.left - l.left, cell.scrollWidth - cell.clientWidth),
      energy: energy ? { tag: energy.tagName, state: energy.dataset.dayEnergy, text: energy.textContent, icon: !!energy.querySelector('svg'), right: e.right - c.right, tall: e.height } : null,
    };
  });
}, today);

async function openView(browser, { view, screen, tab }, locale, scores) {
  const opened = await openApp(browser, {
    viewport: VIEWPORTS[screen], locale, now: NOW,
    storage: {
      'day-planner-default-view': JSON.stringify(view),
      'day-planner-tablet-landscape-default-view': JSON.stringify(view),
      'day-planner-mobile-default-view': '"grid"',
      'day-planner-energy-scores': scores,
    },
  });
  if (tab) await opened.page.locator('nav button, [data-mobile-tab]').first().waitFor().catch(() => {});
  if (tab && locale === 'en') await opened.page.getByRole('button', { name: tab, exact: true }).click();
  await expect(opened.page.locator('[data-day-header-actions]').first()).toBeAttached();
  await settle(opened.page);
  return opened;
}

for (const v of VIEWS) {
  for (const locale of v.tab ? ['en'] : LANGS) {
    test(`Energy fits the ${v.view} header, empty and set · ${v.screen} · ${locale}`, async ({ browser }) => {
      const drawn = {};
      for (const [state, scores] of [['empty', '[]'], ['set', SET]]) {
        const { context, page } = await openView(browser, v, locale, scores);
        drawn[state] = await cells(page, TODAY);
        await context.close();
      }
      const { empty, set } = drawn;
      if (v.days) expect(empty, 'the view under test is the one drawn').toHaveLength(v.days);
      expect(set.map((c) => c.date)).toEqual(empty.map((c) => c.date));

      const todayEmpty = empty.find((c) => c.today);
      expect(todayEmpty.energy).toMatchObject({ tag: 'BUTTON', state: 'empty', text: '', icon: true });
      expect(empty.filter((c) => !c.today && c.energy), 'an unset day shows nothing').toEqual([]);
      const todaySet = set.find((c) => c.today);
      expect(todaySet.energy).toMatchObject({ tag: 'BUTTON', state: 'present', text: '100', icon: v.icon });
      const before = set.find((c) => c.date === YESTERDAY);
      if (before) expect(before.energy).toMatchObject({ tag: 'SPAN', state: 'present', text: '100' });

      for (const [state, list] of Object.entries(drawn)) {
        const widths = list.map((c) => c.width);
        // A device pixel of rounding either way, and the first cell's missing border.
        expect(Math.max(...widths) - Math.min(...widths), `${state}: no day is wider than another`).toBeLessThanOrEqual(1.5);
        for (const c of list) {
          expect(c.overflow, `${state} ${c.date}: the row stays in its cell`).toBeLessThanOrEqual(1);
          expect(c.lineHeight, `${state} ${c.date}: one line`).toBeLessThanOrEqual(30);
        }
      }
    });
  }
}

test('typed in from the header, on a short phone with the field in reach', async ({ browser }) => {
  const { context, page } = await openView(browser, { view: 'grid', screen: 'communicator360', tab: 'Timeline' }, 'en', '[]');
  await page.locator('[data-day-energy="empty"]').first().click();
  const input = page.locator('[data-energy-input]');
  await expect(page.locator('[data-energy-slider] input'), 'no keyboard until the number is tapped').toBeFocused();
  const box = await page.locator('[data-energy-dialog] [role="dialog"]').boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(VIEWPORTS.communicator360.height + 1);
  await input.fill('74');
  await page.locator('[data-energy-save]').click();
  await expect(page.locator('[data-energy-dialog]')).toHaveCount(0);
  await expect(page.locator('[data-day-energy="present"]').first()).toHaveText('74');
  // A tap on the number opens the entry, not a new all-day task.
  await page.locator('[data-day-energy="present"]').first().click();
  await expect(input).toHaveValue('74');
  // Back closes it.
  await page.goBack();
  await expect(page.locator('[data-energy-dialog]')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await expect(page.locator('[data-day-energy="present"]').first()).toHaveText('74');
  await context.close();
});

test('an entry being typed survives a fold', async ({ browser }) => {
  const { context, page } = await openView(browser, { view: 'grid', screen: 'foldClosed393', tab: 'Timeline' }, 'en', '[]');
  await page.locator('[data-day-energy="empty"]').first().click();
  await page.locator('[data-energy-input]').fill('74');
  await page.setViewportSize({ width: VIEWPORTS.foldOpen1092.width, height: VIEWPORTS.foldOpen1092.height });
  await settle(page);
  await expect(page.locator('[data-energy-input]')).toHaveValue('74');
  await context.close();
});
