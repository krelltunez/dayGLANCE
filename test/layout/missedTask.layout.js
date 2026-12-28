// A task logged as missed stays on the day it was planned for (#2261), drawn
// as a record on every surface: hatched and struck through as a skipped event
// is, labelled "Missed", with no checkbox and no drag. Pressed, it says why,
// and offers what can still be done.
//
// What it guards: each view gathers its own rows, so a view can leave the
// miss out with every unit test passing; and the hatch, positioned by the
// card it sits in, can cover a strip of it only.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

// Missed: a timed task alone, one under a task that is still planned, an
// all-day one, and an occurrence of a series. The bin holds the first alone.
function seed() {
  const day = '2026-07-02';
  const at = '2026-07-02T15:00:00.000Z';
  const miss = (taskId, title, plan, extra = {}) => [`${taskId}|${day}`, {
    taskId, date: day, title, color: 'bg-green-500', projectId: null, plan: { startTime: null, duration: 30, isAllDay: true, ...plan },
    at, updatedAt: at, ...extra,
  }];
  const rows = Object.fromEntries([
    miss('gone', 'Write to the landlord', { startTime: '08:00', duration: 90, isAllDay: false }, { reason: 'The office was closed' }),
    miss('under', 'Sort the photos', { startTime: '13:00', duration: 90, isAllDay: false }),
    miss('allday', 'Water the garden', {}),
  ]);
  localStorage.setItem('day-planner-missed-tasks', JSON.stringify(rows));
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    { id: 'kept', title: 'Write the report', date: day, startTime: '13:00', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  ]));
  localStorage.setItem('day-planner-recurring-tasks', JSON.stringify([{
    id: 'series', title: 'Run', startTime: '10:00', duration: 60, isAllDay: false, color: 'bg-blue-500', completedDates: [], notes: '', subtasks: [],
    recurrence: { type: 'daily', startDate: day, endDate: day },
    exceptions: { [day]: { skipped: true, skip: { at, plan: { startTime: '10:00', duration: 60, isAllDay: false }, reason: 'Raining' } } },
  }]));
  localStorage.setItem('day-planner-recycle-bin', JSON.stringify([
    { id: 'gone', title: 'Write to the landlord', date: day, startTime: '08:00', duration: 90, isAllDay: false, color: 'bg-green-500', completed: false, notes: '', subtasks: [], deletedAt: at, _deletedFrom: 'calendar' },
  ]));
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const TIMED = ['Write to the landlord', 'Sort the photos', 'Run'];
const ALL = [...TIMED, 'Water the garden'];
const shot = async (page, name) => { if (process.env.MISSED_SHOTS) await page.screenshot({ path: `${process.env.MISSED_SHOTS}/${name}.png` }); };
const open = (browser, screen, storage, now = new Date(2026, 6, 2, 7, 0)) => openApp(browser, { viewport: VIEWPORTS[screen], now, storage, after: seed });
const missed = (page, title) => page.locator('[data-missed]').filter({ hasText: title, visible: true }).first();

/** Hatched over the whole of what is drawn, struck through, and labelled. */
async function drawnAsMissed(page, title) {
  const host = missed(page, title);
  await expect(host, `${title} is drawn`).toBeVisible();
  const m = await host.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    const box = (node) => { const r = node.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom]; };
    const hatch = el.querySelector('[data-missed-overlay]');
    return {
      card: box(el), hatch: hatch && box(hatch), height: el.getBoundingClientRect().height,
      struck: [...el.querySelectorAll('*')].some((n) => getComputedStyle(n).textDecorationLine.includes('line-through')),
      checkbox: !!el.querySelector('input, [data-task-checkbox], [data-drag-handle], [data-resize-handle]'),
    };
  });
  expect(m.hatch, `${title} is hatched`).not.toBeNull();
  m.hatch.forEach((side, i) => expect(Math.abs(side - m.card[i]), `${title}: hatch side ${i}`).toBeLessThanOrEqual(2));
  expect(m.struck, `${title} is struck through`).toBe(true);
  expect(m.checkbox, `${title} has nothing to tick or drag`).toBe(false);
  expect(m.height).toBeGreaterThan(8);
}

const CASES = [
  { name: 'MULTI', screen: 'desktop1600', storage: { 'day-planner-default-view': '"multi"' } },
  { name: 'DAY', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'WEEK', screen: 'desktop1600', storage: { 'day-planner-default-view': '"week"' } },
  { name: 'SCHED', screen: 'desktop1600', storage: { 'day-planner-default-view': '"sched"' } },
  { name: 'TIMELINE', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
  { name: 'LIST', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"list"' }, tab: 'Timeline' },
  { name: 'phone SCHED', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"sched"' }, tab: 'Timeline' },
];
for (const { name, screen, storage, tab } of CASES) {
  test(`missed tasks stay on their day · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, storage);
    if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator('[data-missed]').filter({ visible: true }).first()).toBeVisible();
    await settle(page);
    for (const title of ALL) await drawnAsMissed(page, title);
    await shot(page, name.replace(' ', '-'));
    await context.close();
  });
}

for (const { screen, tab } of [{ screen: 'desktop1600' }, { screen: 'phone375', tab: 'dayglance' }]) {
  test(`missed tasks are listed in GLANCE, announcing nothing · ${screen}`, async ({ browser }) => {
    // 08:30, inside the first miss: the free time runs to the report at 13:00.
    const { context, page } = await open(browser, screen, { 'day-planner-default-view': '"day"' }, new Date(Date.UTC(2026, 6, 2, 14, 30)));
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    await settle(page);
    const rows = page.locator('[data-missed-row]').filter({ visible: true });
    await expect(rows).toHaveCount(ALL.length);
    for (const row of await rows.all()) {
      await expect(row).toHaveCSS('opacity', '0.5');
      await expect(row.locator('[data-missed-label]')).toHaveText('Missed');
    }
    await expect(page.getByText(/4h ?30m/).filter({ visible: true }).first()).toBeVisible();
    await shot(page, `glance-${screen}`);
    await context.close();
  });

  test(`a missed task is striped on the Day Dial, with its reason · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, {}, new Date(Date.UTC(2026, 6, 2, 14, 30)));
    await page.locator(screen === 'phone375' ? 'button[aria-label="Day Dial"]' : 'button[title="Calendar day (O)"]').first().click();
    const striped = page.locator('path[data-skipped-event]').filter({ visible: true });
    await expect(striped).toHaveCount(TIMED.length);
    await settle(page);
    await expect(page.getByText('next at 1:00 PM', { exact: false }).first()).toBeVisible();
    // The first press reads it in the hub, the second opens its sheet.
    await striped.first().dispatchEvent('click');
    await expect(page.locator('[data-skipped-label]').filter({ hasText: 'Missed', visible: true }).first()).toBeVisible();
    await striped.first().dispatchEvent('click');
    const sheet = page.getByRole('dialog', { name: 'Write to the landlord' });
    await expect(sheet.locator('[data-skipped-label]')).toHaveText('Missed');
    await expect(sheet.locator('[data-missed-reason]')).toHaveText('The office was closed');
    await expect(sheet.locator('[data-missed-action="restore"]')).toBeVisible();
    await expect(sheet.getByText('Mark complete')).toHaveCount(0);
    await shot(page, `dial-${screen}`);
    await context.close();
  });
}

// 14:10: the report is over, and only a miss planned until 14:30 is left. It is
// neither in progress nor ahead, so the day is done.
test('with only a miss left, GLANCE says the day is done · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(Date.UTC(2026, 6, 2, 20, 10)),
    storage: { 'day-planner-default-view': '"day"', 'day-planner-gtd-frames': '[]' }, after: seed,
  });
  await expect(page.locator('[data-missed-row]').filter({ visible: true })).toHaveCount(ALL.length);
  await expect(page.getByText('all done!').filter({ visible: true })).toHaveCount(1);
  await expect(page.getByText('of free time').filter({ visible: true })).toHaveCount(0);
  await context.close();
});

test('a missed task fades in MONTH', async ({ browser }) => {
  const { context, page } = await open(browser, 'desktop1600', { 'day-planner-default-view': '"month"' });
  const cell = page.locator('[data-month-cell="2026-07-02"]').first();
  await expect(cell.locator('[data-missed="true"]')).toHaveCount(4);
  for (const mark of await cell.locator('[data-missed="true"]').all()) await expect(mark).toHaveCSS('opacity', '0.5');
  await shot(page, 'month');
  await context.close();
});

test('the panel tells why, and puts back or takes off', async ({ browser }) => {
  const { context, page } = await open(browser, 'desktop1600', { 'day-planner-default-view': '"day"' });
  await settle(page);
  const cards = (title) => page.locator('[data-missed-card]').filter({ hasText: title, visible: true });
  const panel = page.locator('[data-missed-panel]');

  // Still in the Recycle Bin: Restore, and the bin says why it is there.
  await cards('Write to the landlord').click();
  await expect(panel).toContainText('The office was closed');
  await expect(panel.locator('[data-missed-add-again]')).toHaveCount(0);
  await shot(page, 'panel');
  await panel.locator('[data-missed-restore]').click();
  await expect(cards('Write to the landlord')).toHaveCount(0);
  await expect(page.locator('[data-task-id="gone"]').filter({ visible: true }).first()).toBeVisible();

  // Let go of by the bin: Add again opens the form on today, filled in.
  await cards('Sort the photos').click();
  await expect(panel.locator('[data-missed-restore]')).toHaveCount(0);
  await panel.locator('[data-missed-add-again]').click();
  await expect(page.locator('input:focus, textarea:focus').first()).toHaveValue(/Sort the photos/);
  await shot(page, 'add-again');
  await page.keyboard.press('Escape');
  await expect(cards('Sort the photos'), 'the record of the day stays').toHaveCount(1);

  // Off the timeline, and back with Undo.
  await cards('Sort the photos').click();
  await panel.locator('[data-missed-remove]').click();
  await expect(cards('Sort the photos')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).filter({ visible: true }).first().click();
  await expect(cards('Sort the photos')).toHaveCount(1);

  // An occurrence is restored at any time, and only restored.
  await cards('Run').click();
  await expect(panel).toContainText('Raining');
  await expect(panel.locator('[data-missed-remove]')).toHaveCount(0);
  await panel.locator('[data-missed-restore]').click();
  await expect(cards('Run')).toHaveCount(0);
  await context.close();
});

// The figures and the review are fed through the app's contexts, which a unit
// test of the arithmetic cannot see: unfed, the review simply shows no misses.
for (const screen of ['desktop1600', 'phone375']) {
  test(`the Weekly Review counts and lists what was missed, with its reasons · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, { 'day-planner-default-view': '"day"' }, new Date(Date.UTC(2026, 6, 2, 22, 0)));
    await page.locator('[data-glance-fab="weeklyReview"]').click();
    const group = page.locator('[data-review-missed]');
    await expect(group).toContainText('4 missed');
    await expect(page.getByText('0/5', { exact: true }), 'four misses and the report, none done').toBeVisible();
    await expect(page.getByText('1 incomplete')).toBeVisible();
    await group.scrollIntoViewIfNeeded();
    await settle(page);
    await expect(group.locator('[data-review-missed-reason]')).toHaveText(['The office was closed', 'Raining']);
    const m = await group.evaluate((el) => {
      const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right }; };
      return { group: box(el), rows: [...el.querySelectorAll('[data-review-missed-row], [data-review-missed-reason]')].map(box) };
    });
    for (const row of m.rows) {
      expect(row.left).toBeGreaterThanOrEqual(m.group.left);
      expect(row.right).toBeLessThanOrEqual(m.group.right);
    }
    await shot(page, `review-${screen}`);
    await page.locator('[data-open-productivity-report]').click();
    await expect(page.locator('[data-report-text]')).toHaveValue(/0 of 5 \(0%\)[^]*- \[ \] Write to the landlord/);
    await expect(page.locator('[data-report-text]')).not.toHaveValue(/office was closed|Raining/);
    await context.close();
  });
}

test('the Check lists them as Missed, and Restore puts one back', async ({ browser }) => {
  const { context, page } = await open(browser, 'desktop1600', {
    'day-planner-default-view': '"jobo"', 'day-planner-jobo-enabled': 'true',
  }, new Date(Date.UTC(2026, 6, 2, 22, 0)));
  await page.locator('[data-jobo-check-toggle]').first().click();
  const group = page.locator('[data-check-skipped-group]');
  await expect(group.locator('[data-check-skip-state="missed"]')).toHaveCount(3);
  await expect(group.locator('[data-check-skip-state="skipped"]')).toHaveCount(1);
  await shot(page, 'check');
  await group.locator('li').filter({ hasText: 'Write to the landlord' }).locator('[data-check-restore]').click();
  await expect(group.locator('[data-check-skip-state="missed"]')).toHaveCount(2);
  await expect(page.locator('[data-check-not-started="gone"]')).toBeVisible();
  await group.locator('li').filter({ hasText: 'Sort the photos' }).locator('[data-check-add-again]').click();
  await expect(page.locator('input:focus, textarea:focus').first()).toHaveValue(/Sort the photos/);
  await context.close();
});

// The prompt says both where the task goes and that its day still shows it:
// in the longest wording, on the smallest phone, it still fits with its button.
for (const locale of ['de', 'ja', 'uk', 'en']) {
  test(`the prompt says the day still shows the task, and fits a small phone · ${locale}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS.phone375, locale, now: new Date(Date.UTC(2026, 6, 2, 20, 30)), after: seed });
    await page.locator('[data-mobile-tab="dayglance"]').click();
    await page.locator('[data-log-missed="kept"]').filter({ visible: true }).first().click();
    const dialog = page.locator('[data-missed-log-dialog] [role="dialog"]');
    await expect(dialog).toBeVisible();
    const words = JSON.parse(readFileSync(new URL(`../../public/locales/${locale}/translation.json`, import.meta.url), 'utf8')).missedLog;
    await expect(dialog).toContainText(words.hintStays);
    await expect(dialog.locator('[data-missed-log-reschedule]')).toHaveText(words.confirmReschedule);
    await shot(page, `prompt-${locale}`);
    const m = await dialog.evaluate((el) => {
      const button = el.querySelector('[data-missed-log-confirm]').getBoundingClientRect();
      return { over: el.scrollWidth - el.clientWidth, scrolls: el.scrollHeight - el.clientHeight, bottom: button.bottom, screen: window.innerHeight };
    });
    expect(m.over).toBeLessThanOrEqual(0);
    expect(m.scrolls).toBeLessThanOrEqual(0);
    expect(m.bottom).toBeLessThanOrEqual(m.screen);
    await context.close();
  });
}

// Log and reschedule (#2667), through the real app: the miss is logged, the
// form opens on the same work for tomorrow, and the task it saves is a new one,
// so the day still shows the miss.
const readJson = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
function withWork() {
  const key = 'day-planner-tasks';
  const [kept] = JSON.parse(localStorage.getItem(key));
  localStorage.setItem(key, JSON.stringify([{ ...kept, notes: 'Outline is done', deadline: '2026-07-10', subtasks: [{ id: 's1', title: 'Figures', completed: false }] }]));
}
const LATE = new Date(Date.UTC(2026, 6, 2, 20, 30));
for (const { screen, tab } of [{ screen: 'desktop1600' }, { screen: 'phone375', tab: 'dayglance' }]) {
  test(`Log and reschedule logs the miss and plans the work again · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], now: LATE, storage: { 'day-planner-default-view': '"day"' }, after: `(${seed})(); (${withWork})();` });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    await page.locator('[data-log-missed="kept"]').filter({ visible: true }).first().click();
    await page.locator('[data-missed-log-reason]').fill('Power cut');
    await page.locator('[data-missed-log-reschedule]').click();
    // The phone's form does not take the focus.
    const title = page.locator('form input[type="text"], form textarea').filter({ visible: true }).first();
    await expect(title).toHaveValue('Write the report');
    await shot(page, `reschedule-${screen}`);
    await title.press('Enter');
    await expect.poll(async () => (await readJson(page, 'day-planner-tasks')).length).toBe(1);
    const [task] = await readJson(page, 'day-planner-tasks');
    expect(task).toMatchObject({ title: 'Write the report', date: '2026-07-03', startTime: '13:00', duration: 60, deadline: '2026-07-10', completed: false });
    expect(task.id).not.toBe('kept');
    expect(task.notes).toMatch(/^Outline is done\n\n.*dayglance:\/\/task\?id=kept/);
    expect(task.subtasks).toHaveLength(1);
    expect(task.subtasks[0]).toMatchObject({ title: 'Figures', completed: false });
    expect(task.subtasks[0].id).not.toBe('s1');
    expect((await readJson(page, 'day-planner-missed-tasks'))['kept|2026-07-02']).toMatchObject({ title: 'Write the report', reason: 'Power cut' });
    if (!tab) await expect(missed(page, 'Write the report')).toBeVisible();
    await context.close();
  });
}

// From JOBO's Check, which lies over the form: it has to close first.
test('Log and reschedule from the Check leaves the Check for its form · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: LATE,
    storage: { 'day-planner-default-view': '"jobo"', 'day-planner-jobo-enabled': 'true' }, after: seed,
  });
  await page.locator('[data-jobo-check-toggle]').first().click();
  await page.locator('[data-check-log-missed]').filter({ visible: true }).first().click();
  await page.locator('[data-missed-log-reschedule]').click();
  const title = page.locator('input:focus, textarea:focus').first();
  await expect(title).toHaveValue('Write the report');
  await expect(page.locator('[data-check-log-missed], [data-check-not-started]')).toHaveCount(0);
  await context.close();
});
