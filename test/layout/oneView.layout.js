// ONE (#2598): the day as one column across the whole calendar, so tasks at
// the same hour stand side by side, each wide enough to read
// (components/OneView.jsx over DayView's DayViewColumn, utils/dayViewColumns.js
// oneViewColumns).
//
// What it holds: one date in the header over one 24-hour column the width of
// the calendar, six tasks at 10:00 drawn in it at a readable width, and the
// tablet's header naming the one day ONE shows, not the days DAY spans.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const IDS = ['one-1', 'one-2', 'one-3', 'one-4', 'one-5', 'one-6'];
// DAY's lane minimum (160px, MIN_LANE_PX on #2601) less a card's margin.
const CARD_MIN = 160 - 4;

function seedPileUp() {
  const day = '2026-07-02';
  const ids = ['one-1', 'one-2', 'one-3', 'one-4', 'one-5', 'one-6'];
  const titles = ['整理课程资料', '修复同步问题', '询问成绩', '等待回复', '买菜', 'Review the pull request'];
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  ids.forEach((id, i) => tasks.push({
    id, title: titles[i], date: day, startTime: '10:00', duration: 60, isAllDay: false,
    color: ['bg-blue-500', 'bg-orange-500', 'bg-teal-500', 'bg-red-500', 'bg-purple-500', 'bg-green-500'][i],
    completed: false, notes: '', subtasks: [],
  }));
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const STORAGE = { 'day-planner-default-view': '"one"' };

test('one column the width of the calendar, six tasks at once side by side · ONE · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0), storage: STORAGE, after: seedPileUp,
  });
  await expect(page.locator('[data-one-view] [data-task-id="one-1"]').first()).toBeAttached();
  await settle(page);
  await page.locator('[data-one-view] [data-task-id="one-1"]').first().scrollIntoViewIfNeeded();

  const m = await page.evaluate((taskIds) => {
    const shown = (el) => el.getClientRects().length > 0;
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
    const view = document.querySelector('[data-one-view]');
    return {
      view: rect(view),
      headers: [...document.querySelectorAll('[data-day-header]')].filter(shown).map((el) => ({ date: el.dataset.dayHeader, ...rect(el) })),
      cards: taskIds
        .map((id) => [...view.querySelectorAll(`[data-task-id="${id}"]`)].find(shown))
        .filter(Boolean)
        .map((el) => ({ id: el.dataset.taskId, ...rect(el) })),
    };
  }, IDS);

  // One date over one column, edge to edge with the view below it.
  expect(m.headers.map((h) => h.date), 'one date in the header').toEqual(['2026-07-02']);
  const [header] = m.headers;
  expect(Math.abs(header.left - m.view.left), 'the header starts where the column does').toBeLessThanOrEqual(1);
  expect(Math.abs(header.right - m.view.right), 'the header ends where the column does').toBeLessThanOrEqual(16);

  // Every task drawn, each a readable lane wide, side by side over 10:00.
  expect(m.cards.map((c) => c.id).sort(), 'all six drawn').toEqual(IDS);
  const byLeft = [...m.cards].sort((a, b) => a.left - b.left);
  for (const c of byLeft) {
    expect(c.width, `${c.id} is a lane wide`).toBeGreaterThanOrEqual(CARD_MIN);
    expect(c.left).toBeGreaterThanOrEqual(m.view.left);
    expect(c.right).toBeLessThanOrEqual(m.view.right);
    expect(Math.abs(c.top - byLeft[0].top), `${c.id} starts at 10:00 with the rest`).toBeLessThanOrEqual(1);
  }
  for (let i = 1; i < byLeft.length; i++) {
    expect(byLeft[i].left, `${byLeft[i].id} is beside ${byLeft[i - 1].id}`).toBeGreaterThanOrEqual(byLeft[i - 1].right - 0.5);
  }
  await context.close();
});

test('the header names the one day ONE shows · ONE · tablet1024', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.tablet1024, now: new Date(2026, 6, 2, 7, 0), storage: STORAGE, after: seedPileUp,
  });
  await page.locator('[data-one-view]').waitFor();
  await settle(page);
  const label = (await page.locator('.month-view-toggle').filter({ visible: true }).first().textContent()).trim();
  expect(label, 'one date, not a range').not.toMatch(/[–-]/);
  expect(label).toMatch(/2/);
  await expect(page.locator('[data-day-header]').filter({ visible: true })).toHaveCount(1);
  await context.close();
});

// ONE shares MULTI's key: 1 opens MULTI from any other view, and pressed
// again switches between the two (constants/views.js viewForShortcut). The
// cycler names the view on screen in its own label.
test('1 opens MULTI, and again switches between MULTI and ONE · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { 'day-planner-default-view': '"day"' }, after: seedPileUp,
  });
  const cycler = page.locator('button[aria-haspopup="menu"][title]').filter({ visible: true }).first();
  const showing = async () => (await cycler.innerText()).trim();
  await expect(cycler).toBeVisible();
  await settle(page);
  expect(await showing()).toBe('DAY');

  for (const expected of ['MULTI', 'ONE', 'MULTI', 'ONE']) {
    await page.keyboard.press('1');
    await expect.poll(showing, `1 → ${expected}`).toBe(expected);
  }
  await expect(page.locator('[data-one-view]')).toHaveCount(1);
  // From any other view, 1 is MULTI first.
  await page.keyboard.press('3');
  await expect.poll(showing).toBe('WEEK');
  await page.keyboard.press('1');
  await expect.poll(showing, 'from WEEK, 1 is MULTI').toBe('MULTI');
  // 7 is no view's key any more.
  await page.keyboard.press('7');
  await page.waitForTimeout(300);
  expect(await showing()).toBe('MULTI');
  // Each key listed once in the cycler's tooltip.
  expect(await cycler.getAttribute('title')).toContain('(1/2/3/4/5 ');
  await context.close();
});

// DAY can skip an 8-hour block, and says so in its header. ONE draws DAY's
// header over its own full day, which skips nothing, so the chip is DAY's
// alone: it once read "00:00–08:00 hidden" over ONE's whole day.
test('DAY\'s skipped block is not claimed over ONE\'s full day · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { ...STORAGE, 'day-planner-day-view-skip-block': '0' }, after: seedPileUp,
  });
  await page.locator('[data-one-view]').waitFor();
  await settle(page);
  const chip = page.locator('[data-testid="day-skipped-block-chip"]').filter({ visible: true });
  await expect(chip, 'no skipped block in ONE').toHaveCount(0);

  // DAY, set to skip the night, still says so.
  await page.keyboard.press('2');
  await expect(page.locator('[data-one-view]')).toHaveCount(0);
  await expect(chip, 'DAY names its skipped block').toHaveCount(1);
  await context.close();
});
