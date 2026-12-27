// A task of the task calendar feed is not moved (#2661): a sync replaces it
// with the server's copy, so a drag lasted until the next one. Each view that
// lets a task be dragged is asked in the real app: the feed's task offers no
// drag, one from an imported file, which no sync replaces, still does.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const task = (id, title, startTime, importSource) => ({
    id, title, date: '2026-07-02', startTime, duration: 60, imported: true, isTaskCalendar: true, importSource,
    isAllDay: false, color: 'task-calendar', completed: false,
  });
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    task('held', 'From the server', '09:00', 'sync'), task('filed', 'From a file', '11:00', 'file'),
  ]));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const open = async (browser, screen, storage, tab) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
  });
  if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
  return { context, page };
};

const CASES = [
  ...['multi', 'day', 'week'].map((view) => ({ name: view, screen: 'desktop1600', storage: { 'day-planner-default-view': `"${view}"` } })),
  { name: 'multi', screen: 'tablet1024', storage: { 'day-planner-default-view': '"multi"' } },
  { name: 'timeline', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
];
for (const { name, screen, storage, tab } of CASES) {
  test(`a task calendar task offers no drag · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, storage, tab);
    await expect(page.locator('[data-task-id="held"]').first()).toBeAttached();
    await settle(page);
    const drags = await page.evaluate(() => Object.fromEntries(['held', 'filed'].map((id) => {
      const el = [...document.querySelectorAll(`[data-task-id="${id}"]`)].find((e) => e.getClientRects().length);
      return [id, el ? el.draggable || !!el.querySelector('[data-drag-handle]') : null];
    })));
    expect(drags).toEqual({ held: false, filed: true });
    await context.close();
  });
}

// LIST has a long press of its own, not the timelines' handler.
test('a long press in LIST does not pick up a task calendar task · phone375', async ({ browser }) => {
  const { context, page } = await open(browser, 'phone375', { 'day-planner-mobile-default-view': '"list"' }, 'Timeline');
  await expect(page.locator('[data-list-card="held"]').first()).toBeAttached();
  await settle(page);
  const cdp = await context.newCDPSession(page);
  const picked = async (id) => {
    const card = page.locator(`[data-list-card="${id}"]`).first();
    await card.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await card.boundingBox();
    const title = page.getByText(id === 'held' ? 'From the server' : 'From a file', { exact: true });
    const before = await title.count();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] });
    await page.clock.runFor(600).catch(() => {});
    await page.waitForTimeout(600);
    const during = await title.count(); // the ghost carries the title too
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return during > before;
  };
  expect(await picked('held')).toBe(false);
  expect(await picked('filed')).toBe(true);
  await context.close();
});
