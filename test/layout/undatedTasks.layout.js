// The task calendar's tasks with no date, at the foot of the Inbox (#2661):
// opened in the real app, a long list scrolls inside its own room, a long
// title is whole, and a tick is drawn. They are not Inbox tasks: the tab's
// count leaves them out, and nothing about a row can be dragged.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const URL = 'https://dav.example/tasks?export';
const LONG = 'Ask the housing association about the shared bicycle shed and who holds the spare keys to it';
const storage = {
  'day-planner-task-calendar-url': URL,
  'day-planner-undated-tasks-enabled': 'true',
  'day-planner-unscheduled': '[]',
  'day-planner-undated-tasks': JSON.stringify({
    url: URL,
    tasks: [{ uid: 'long', title: LONG, notes: 'Ring first' }, ...Array.from({ length: 40 }, (_, i) => ({ uid: `t${i}`, title: `Undated ${i}` }))],
  }),
};

for (const screen of ['desktop1600', 'tablet1024', 'phone375', 'communicator360']) {
  test(`undated tasks at the foot of the Inbox · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage });
    await page.getByRole('button', { name: /^Inbox/ }).first().click();
    const bar = page.locator('[data-undated-tasks]');
    await expect(bar).toContainText('From your task calendar (41)');
    await bar.getByRole('button').first().click();
    await settle(page);

    const m = await page.evaluate(() => {
      const list = document.querySelector('[data-undated-list]');
      const r = list.getBoundingClientRect();
      const row = list.querySelector('[data-undated-task="long"]');
      return {
        top: r.top, bottom: r.bottom, scrolls: list.scrollHeight > list.clientHeight, height: window.innerHeight,
        sideways: list.scrollWidth - list.clientWidth, draggable: !!list.querySelector('[draggable="true"], [data-drag-handle]'),
        // What is on top at the list's foot: the list, not the app's tab bar.
        clear: list.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 12)),
        title: row.textContent, titleWrapped: row.getBoundingClientRect().height > 30,
      };
    });
    expect(m.top).toBeGreaterThanOrEqual(0);
    expect(m.bottom).toBeLessThanOrEqual(m.height);
    expect(m.scrolls).toBe(true);
    expect(m.sideways).toBeLessThanOrEqual(0);
    expect(m.clear, 'nothing covers its last row').toBe(true);
    expect(m.draggable).toBe(false);
    expect(m.title).toContain(LONG);
    expect(m.titleWrapped).toBe(true);

    const box = page.getByRole('checkbox', { name: LONG });
    await box.click();
    await expect(box).toHaveAttribute('aria-checked', 'true');
    await expect(bar).toContainText('From your task calendar (40)');
    await page.locator('[data-undated-task="long"]').getByRole('button', { name: 'Notes' }).click();
    await expect(page.getByText('Ring first')).toBeVisible();
    await context.close();
  });
}
