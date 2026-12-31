// The Energy score in the day header (components/DayEnergy.jsx), measured in
// every view that draws one: nothing set, and the widest value.
//
// What it guards: the header row is full. A day's cell that grows to hold the
// number takes the width from its neighbours, and the date columns no longer
// stand over their lanes, or the row wraps to a second line. WEEK and SCHED
// write their days as short as the drawn widths ask (hooks/useStripDateFormat.js),
// and the text drawn is compared with that hook's own steps, so a test cannot
// pass on a date the view does not draw. The number keeps its icon wherever it
// fits: alone beside the target it reads as a count of targets. In both states
// a cell is as wide as the others and the row is one line; only today is a
// button; an unset day other than today shows nothing.
import { expect, test } from '@playwright/test';
import { STEPS } from '../../src/hooks/useStripDateFormat.js';
import { VIEWPORTS, openApp, settle } from './app.js';

// A Wednesday late in September, the longest month name and a two-digit day.
const NOW = new Date(2026, 8, 16, 7, 0);
const TODAY = '2026-09-16';
const YESTERDAY = '2026-09-15';
const row = (date, value) => ({ id: date, date, owner: null, value, source: 'manual', setAt: '2026-09-16T05:00:00.000Z' });
const SET = JSON.stringify([row(TODAY, 100), row(YESTERDAY, 100)]);

const VIEWS = [
  { view: 'week', screen: 'desktop1600', days: 7, strip: true, icon: true },
  { view: 'week', screen: 'desktop1280', days: 7, strip: true, icon: true },
  { view: 'sched', screen: 'desktop1600', days: 7, strip: true, icon: true },
  // Too narrow for the icon beside a number in any language here.
  { view: 'sched', screen: 'desktop1280', days: 7, strip: true, icon: false },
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
      weekday: line.children[0]?.textContent,
      text: line.children[1]?.textContent,
      lineHeight: l.height,
      overflow: Math.max(l.right - c.right, c.left - l.left, cell.scrollWidth - cell.clientWidth),
      energy: energy ? { tag: energy.tagName, state: energy.dataset.dayEnergy, text: energy.textContent, icon: !!energy.querySelector('svg'), right: e.right - c.right, tall: e.height } : null,
    };
  });
}, today);

/** Which of the hook's steps the row is drawn in: every day in the same one. */
const stepOf = (list, locale) => STEPS.findIndex((step) => list.every((c) => {
  const date = new Date(`${c.date}T12:00:00`);
  const shown = c.energy?.state === 'present' ? c.energy.icon : step.energyIcon;
  return shown === step.energyIcon && c.text === new Intl.DateTimeFormat(locale, step.dateFormat).format(date)
    && c.weekday === new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date);
}));

async function openView(browser, { view, screen, tab }, locale, scores, after) {
  const opened = await openApp(browser, {
    viewport: VIEWPORTS[screen], locale, now: NOW, after,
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
      let groups = [];
      for (const [state, scores] of [['empty', '[]'], ['set', SET]]) {
        const { context, page } = await openView(browser, v, locale, scores);
        drawn[state] = await cells(page, TODAY);
        if (state === 'set') {
          groups = await page.evaluate(() => [...document.querySelectorAll('[data-day-energy="present"]')]
            .filter((el) => !el.closest('[data-strip-day]')).map((el) => !!el.querySelector('svg')));
        }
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

      if (v.strip) {
        expect(stepOf(empty, locale), `empty: ${empty.map((c) => c.text)}`).toBeGreaterThanOrEqual(0);
        expect(stepOf(set, locale), `set: ${set.map((c) => c.text)}`).toBeGreaterThanOrEqual(0);
      }

      if (v.view === 'sched') expect(groups, "the day groups' own headers have room for the icon").toEqual([true]);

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

// Two-digit scores are the usual ones, and WEEK then keeps the month's name.
for (const [screen, locale, today] of [['desktop1600', 'en', 'Sep 16'], ['desktop1280', 'en', 'Sep 16'], ['desktop1280', 'fr', '16 sept.']]) {
  test(`WEEK draws "${today}", the icon and 84 · ${screen} · ${locale}`, async ({ browser }) => {
    const { context, page } = await openView(browser, { view: 'week', screen }, locale, JSON.stringify([row(TODAY, 84)]));
    const cell = (await cells(page, TODAY)).find((c) => c.today);
    expect(cell).toMatchObject({ text: today, energy: { text: '84', icon: true } });
    await context.close();
  });
}

// A key task's star is one more thing on the line, and its list hangs below
// the cell.
for (const view of ['week', 'sched']) {
  test(`a starred day fits too, and its list is not cut off by the cell · ${view}`, async ({ browser }) => {
    const { context, page } = await openView(browser, { view, screen: 'desktop1600' }, 'en', JSON.stringify([row(TODAY, 84)]), () => {
      const tasks = JSON.parse(localStorage.getItem('day-planner-tasks'));
      tasks.find((task) => task.date === '2026-09-16').starredDate = '2026-09-16';
      localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
    });
    const star = page.locator('[data-strip-day] [data-day-key-tasks]');
    await expect(star).toHaveCount(1);
    const list = await cells(page, TODAY);
    for (const c of list) expect(c.overflow, `${c.date}: ${c.text}`).toBeLessThanOrEqual(1);
    expect(list.find((c) => c.today).energy).toMatchObject({ text: '84', icon: true });
    await star.click();
    const seen = await star.evaluate((el) => {
      const popup = el.parentElement.lastElementChild;
      const r = popup.getBoundingClientRect();
      return popup !== el && [0.1, 0.5, 0.9].every((y) => popup.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * y)));
    });
    expect(seen, 'the list is on screen').toBe(true);
    await context.close();
  });
}

test('starring a task measures the row again', async ({ browser }) => {
  const { context, page } = await openView(browser, { view: 'sched', screen: 'desktop1600' }, 'en', JSON.stringify([row(TODAY, 84)]));
  const before = stepOf(await cells(page, TODAY), 'en');
  expect(before).toBeGreaterThanOrEqual(0);
  await page.getByRole('button', { name: 'Star as a key task for today' }).first().click();
  await expect(page.locator('[data-strip-day] [data-day-key-tasks]')).toHaveCount(1);
  const after = await cells(page, TODAY);
  // A shorter step, whichever one this machine's font leaves room for.
  expect(stepOf(after, 'en')).toBeGreaterThan(before);
  for (const c of after) expect(c.overflow, `${c.date}: ${c.text}`).toBeLessThanOrEqual(1);
  expect(after.find((c) => c.today).energy).toMatchObject({ text: '84', icon: true });
  await context.close();
});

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
