// The day window's START and END lines on the timelines of several days
// (#2692): WEEK draws them on every day, at their hour, under the tasks, and a
// line's label opens the menu for its own day, not for the first one shown.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const SHOTS = process.env.LAYOUT_SHOTS;
const NOW = new Date('2026-07-02T10:00:00-06:00');

function seed() {
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    { id: 'early', title: 'Early run', date: '2026-07-02', startTime: '06:30', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  ]));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-gtd-frames', '[]');
  localStorage.setItem('day-planner-day-windows', JSON.stringify({
    defaults: { start: '07:00', stop: '22:00', lastModified: '2026-06-01T00:00:00.000Z' },
    '2026-07-03': { start: '09:00', stop: '20:00', lastModified: '2026-06-01T00:00:00.000Z' },
  }));
}

const open = async (browser, view, storage = {}, screen = 'desktop1600') => {
  const opened = await openApp(browser, {
    viewport: VIEWPORTS[screen], now: NOW, after: seed,
    storage: { 'day-planner-default-view': `"${view}"`, ...storage },
  });
  await expect(opened.page.locator('[data-task-id="early"]').filter({ visible: true }).first()).toBeVisible({ timeout: 30000 });
  await settle(opened.page);
  return opened;
};

/** Each WEEK column's lines, as the hour each is drawn at, and its labels' fit. */
const weekLines = (page, startHour) => page.evaluate((first) => (
  [...document.querySelectorAll('[data-week-col]')].map((col) => {
    const box = col.getBoundingClientRect();
    const hour = col.querySelector('[data-week-slot]').getBoundingClientRect().height;
    const labels = [...col.querySelectorAll('button')].filter((b) => /^(start|end)$/i.test(b.textContent));
    return {
      date: col.dataset.weekCol,
      lines: labels.map((b) => [b.textContent.toLowerCase(), Math.round((first + (b.parentElement.getBoundingClientRect().top - box.top) / hour) * 10) / 10]),
      inside: labels.every((b) => { const r = b.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right; }),
    };
  })
), startHour);

for (const screen of ['desktop1600', 'desktop1280']) {
  test(`WEEK draws each day's START and END at their hours · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, 'week', { 'day-planner-week-timeline-start-hour': '0' }, screen);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/dayWindow-WEEK-${screen}.png` });
    const cols = await weekLines(page, 0);
    expect(cols).toHaveLength(7);
    for (const { date, lines, inside } of cols) {
      expect(lines, date).toEqual(date === '2026-07-03' ? [['start', 9], ['end', 20]] : [['start', 7], ['end', 22]]);
      expect(inside, date).toBe(true);
    }
    await context.close();
  });
}

test('WEEK leaves out a line in the hours it hides', async ({ browser }) => {
  const { context, page } = await open(browser, 'week', { 'day-planner-week-timeline-start-hour': '8' });
  const cols = await weekLines(page, 8);
  expect(cols).toHaveLength(7);
  for (const { date, lines } of cols) {
    expect(lines, date).toEqual(date === '2026-07-03' ? [['start', 9], ['end', 20]] : [['end', 22]]);
  }
  await context.close();
});

test('a line on the first or last hour shown keeps its whole label', async ({ browser }) => {
  const { context, page } = await open(browser, 'week', { 'day-planner-week-timeline-start-hour': '7', 'day-planner-week-timeline-end-hour': '22' });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/dayWindow-edges.png` });
  const labels = await page.locator('[data-week-col="2026-07-05"]').evaluate((col) => {
    const box = col.getBoundingClientRect();
    return [...col.querySelectorAll('button')].filter((b) => /^(start|end)$/i.test(b.textContent)).map((b) => {
      const r = b.getBoundingClientRect();
      const line = b.parentElement.getBoundingClientRect();
      return { name: b.textContent.toLowerCase(), whole: r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5, line: line.top >= box.top - 0.5 && line.bottom <= box.bottom + 0.5 };
    });
  });
  expect(labels).toEqual([{ name: 'start', whole: true, line: true }, { name: 'end', whole: true, line: true }]);
  await context.close();
});

test('a task lies over the line', async ({ browser }) => {
  const { context, page } = await open(browser, 'week');
  const onTop = await page.locator('[data-week-col="2026-07-02"] [data-task-id="early"]').evaluate((chip) => {
    const r = chip.getBoundingClientRect();
    return chip.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(onTop).toBe(true);
  await context.close();
});

for (const [view, column] of [['week', 'data-week-col'], ['multi', 'data-date-column']]) {
  test(`a line's label edits its own day · ${view}`, async ({ browser }) => {
    const { context, page } = await open(browser, view);
    await page.locator(`[${column}="2026-07-03"]`).getByRole('button', { name: 'end', exact: true }).click();
    await expect(page.locator('[data-day-window-date]')).toHaveAttribute('data-day-window-date', '2026-07-03');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/dayWindow-menu-${view}.png` });
    await page.getByRole('button', { name: 'Clear for this day' }).click();
    const cleared = () => page.evaluate(() => Object.entries(JSON.parse(localStorage.getItem('day-planner-day-windows')))
      .filter(([, e]) => e.start === null && e.stop === null).map(([d]) => d));
    await expect.poll(cleared).toEqual(['2026-07-03']);
    // No new-task form came up with it.
    await expect(page.locator(`[${column}="2026-07-03"]`).getByRole('button', { name: 'end', exact: true })).toHaveCount(0);
    await context.close();
  });
}
