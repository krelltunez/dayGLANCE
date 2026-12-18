// A repeating project's setting "On the calendar" (utils/calendarFilter.js),
// in the app. Three projects repeat daily:
//   Plants, not shown: its all-day series is drawn nowhere, not in the
//     calendar's all-day sections, the GLANCE agenda, its Overdue or SCHED;
//   Herbs, one chip a day: its two series are one chip, "0/2", which lists
//     them when pressed, kept on screen, as the project card's rows, long
//     titles whole (SeriesSummaryChip), and nowhere one by one;
//   Cat, each task: its series shows as itself.
// A one-off of the not-shown project stays.
//
// What it guards is the wiring in App.jsx and in every view (the calendar
// read, the summaries, the agenda, the context SCHED reads, Overdue), which
// the unit tests feed by hand, and where the chip's list lands on screen.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

// Longer than the list is wide, on a phone and on a desktop.
const BASIL = 'Pinch the basil back above a pair of leaves so it grows bushier';

function seed() {
  const day = '2026-07-02';
  const at = '2026-06-01T00:00:00.000Z';
  const cadence = { type: 'daily', startDate: '2026-06-01' };
  const projects = JSON.parse(localStorage.getItem('day-planner-projects') || '[]');
  projects.unshift(
    { id: 'psc-off', title: 'Plants', status: 'active', color: 'bg-emerald-500', recurrence: cadence, seriesOnCalendar: 'hidden', createdAt: at, updatedAt: at },
    { id: 'psc-sum', title: 'Herbs', status: 'active', color: 'bg-purple-500', recurrence: cadence, seriesOnCalendar: 'summary', createdAt: at, updatedAt: at },
    { id: 'psc-on', title: 'Cat', status: 'active', color: 'bg-amber-500', recurrence: cadence, createdAt: at, updatedAt: at },
  );
  localStorage.setItem('day-planner-projects', JSON.stringify(projects));
  localStorage.setItem('day-planner-goals-projects-enabled', 'true');
  const series = (id, title, projectId) => ({
    id, title, projectId, isAllDay: true, startTime: '00:00', duration: 30, color: 'bg-emerald-500',
    recurrence: cadence, completedDates: [], exceptions: {}, notes: '', subtasks: [],
  });
  localStorage.setItem('day-planner-recurring-tasks', JSON.stringify([
    series('psc-water', 'Water the plants', 'psc-off'),
    // BASIL, spelt out: this runs in the page.
    series('psc-basil', 'Pinch the basil back above a pair of leaves so it grows bushier', 'psc-sum'),
    series('psc-mint', 'Cut the mint', 'psc-sum'),
    series('psc-feed', 'Feed the cat', 'psc-on'),
  ]));
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  // A one-off of the not-shown project, all day: it stays.
  tasks.push({ id: 'psc-repot', title: 'Repot the fern', projectId: 'psc-off', date: day, isAllDay: true, startTime: null, duration: 30, color: 'bg-emerald-500', completed: false, notes: '', subtasks: [] });
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  // An Inbox task due that day: SCHED draws its deadline card for the day.
  const inbox = JSON.parse(localStorage.getItem('day-planner-unscheduled') || '[]').filter((t) => t.id !== 'psc-due');
  inbox.push({ id: 'psc-due', title: 'File the taxes', deadline: day, duration: 30, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] });
  localStorage.setItem('day-planner-unscheduled', JSON.stringify(inbox));
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const shown = (page, title) => page.evaluate((text) => [...document.querySelectorAll('body *')]
  .some((n) => n.children.length === 0 && n.textContent.trim() === text && n.getClientRects().length > 0), title);

const chips = (page) => page.evaluate(() => [...document.querySelectorAll('[data-series-summary]')]
  .filter((n) => n.getClientRects().length > 0)
  .map((n) => ({ id: n.dataset.seriesSummary, text: n.textContent.trim() })));

// `chip`: the view draws one for the summed-up project. GLANCE reports on the
// day and has none; there the summed-up tasks are simply not listed.
const CASES = [
  { name: 'DAY', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' }, chip: true },
  { name: 'MULTI', screen: 'desktop1600', storage: { 'day-planner-default-view': '"multi"' }, chip: true },
  { name: 'WEEK', screen: 'desktop1600', storage: { 'day-planner-default-view': '"week"' }, chip: true, oneOff: false },
  { name: 'SCHED', screen: 'desktop1600', storage: { 'day-planner-default-view': '"sched"' }, chip: true },
  { name: 'phone timeline', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'timeline', chip: true },
  { name: 'phone GLANCE', screen: 'phone375', storage: {}, tab: 'dayglance', chip: false },
  { name: 'phone LIST', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"list"' }, tab: 'timeline', chip: true },
  { name: 'phone SCHED', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"sched"' }, tab: 'timeline', chip: true },
];

for (const { name, screen, storage, tab, chip, oneOff = true } of CASES) {
  test(`a repeating project's series on the calendar · ${name}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
    });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    if (chip) await expect(page.locator('[data-series-summary="psc-sum"]').first()).toBeVisible();
    await settle(page);

    // WEEK's all-day row draws counts, not titles: the chips are its test.
    if (name !== 'WEEK') expect(await shown(page, 'Feed the cat'), 'a project set to each task shows its series').toBe(true);
    if (oneOff) expect(await shown(page, 'Repot the fern'), 'a one-off of the project shows').toBe(true);
    expect(await shown(page, 'Water the plants'), 'a series set to not shown is drawn nowhere, today or as overdue').toBe(false);
    for (const title of [BASIL, 'Cut the mint']) {
      expect(await shown(page, title), `${title} is in its chip, not drawn by itself`).toBe(false);
    }

    const drawn = await chips(page);
    if (!chip) {
      expect(drawn).toEqual([]);
      await context.close();
      return;
    }
    // One chip a day for the summed-up project (a view of several days has
    // one on each), none for the others.
    expect([...new Set(drawn.map((c) => c.id))], 'chips for the summed-up project alone').toEqual(['psc-sum']);
    expect(drawn.length, 'one a day').toBeLessThanOrEqual(name.includes('SCHED') ? 14 : 7);
    expect(drawn[0].text).toContain('Herbs');
    expect(drawn[0].text).toContain('0/2');

    // Pressed, it lists the day's tasks, on screen; ticking one counts it.
    await page.locator('[data-series-summary="psc-sum"]').first().click();
    const list = page.locator('[data-series-summary-list="psc-sum"]');
    await expect(list).toBeVisible();
    await expect(list.locator('[data-series-summary-row]')).toHaveCount(2);
    const box = await list.boundingBox();
    const vp = page.viewportSize();
    expect(box.x, 'the list is inside the window').toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    // Each task as its project card draws it (the card's row, its repeat
    // icon), and every title whole: a long one runs onto a second line.
    const titles = await list.locator('[data-series-summary-row]').evaluateAll((rows) => rows.map((row) => {
      const title = row.querySelector('[data-row-title]');
      return {
        icon: !!row.querySelector('[data-row-status-icon]'),
        text: title.textContent.trim(),
        whole: title.scrollWidth <= title.clientWidth + 1,
        lines: Math.round(title.getBoundingClientRect().height / parseFloat(getComputedStyle(title).lineHeight)),
      };
    }));
    expect(titles.map((x) => x.text).sort()).toEqual([BASIL, 'Cut the mint'].sort());
    for (const x of titles) {
      expect(x.icon, `${x.text}: the card's row`).toBe(true);
      expect(x.whole, `${x.text}: not cut off`).toBe(true);
    }
    expect(titles.find((x) => x.text === BASIL).lines, 'the long title wraps').toBeGreaterThan(1);
    await list.locator('[data-series-summary-row] button').first().click();
    await expect(page.locator('[data-series-summary="psc-sum"]').first()).toContainText('1/2');
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await context.close();
  });
}

test("a repeating project's series on the calendar · MONTH", async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { 'day-planner-default-view': '"month"' }, after: seed,
  });
  // One mark for the summed-up project on its day, none per task.
  await expect(page.locator('[data-allday-marker="series-psc-sum-2026-07-02"]').first()).toBeAttached();
  await settle(page);
  expect(await page.locator('[data-allday-marker="recurring-psc-basil-2026-07-02"]').count()).toBe(0);
  expect(await page.locator('[data-allday-marker="recurring-psc-water-2026-07-02"]').count()).toBe(0);
  expect(await page.locator('[data-allday-marker="recurring-psc-feed-2026-07-02"]').count()).toBeGreaterThan(0);
  await context.close();
});

// GLANCE's Repeating projects: the series its agenda leaves out (summed up or
// not shown), one line per project, opening to the card's rows. A project done
// for the day leaves once closed; with all done, one quiet line stays.
const GLANCE_CASES = [
  { name: 'desktop sidebar', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'phone GLANCE', screen: 'phone375', storage: {}, tab: 'dayglance' },
];

for (const { name, screen, storage, tab } of GLANCE_CASES) {
  test(`GLANCE's Repeating projects · ${name}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
    });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    const section = page.locator('[data-glance-repeating]').filter({ visible: true }).first();
    await expect(section).toBeVisible();
    await settle(page);
    const projectLines = () => section.locator('[data-glance-repeating-project]')
      .evaluateAll((els) => els.map((el) => [el.dataset.glanceRepeatingProject, el.querySelector('button').textContent.trim()]));
    // Herbs (one chip a day) and Plants (not shown), by title; never Cat
    // (each task), whose series is in the agenda.
    expect(await projectLines()).toEqual([['psc-sum', 'Herbs0/2'], ['psc-off', 'Plants0/1']]);
    expect(await section.locator('[data-glance-repeating-row]').count(), 'closed').toBe(0);

    // Opened: the card's rows, each title whole, on screen.
    const herbs = section.locator('[data-glance-repeating-project="psc-sum"]');
    await herbs.locator('button').first().click();
    const rows = herbs.locator('[data-glance-repeating-row]');
    await expect(rows).toHaveCount(2);
    const vp = page.viewportSize();
    for (const row of await rows.all()) {
      const fit = await row.evaluate((el) => {
        const title = el.querySelector('[data-row-title]');
        const r = el.getBoundingClientRect();
        return { icon: !!el.querySelector('[data-row-status-icon]'), whole: title.scrollWidth <= title.clientWidth + 1, right: r.right };
      });
      expect(fit.icon, "the card's row").toBe(true);
      expect(fit.whole, 'not cut off').toBe(true);
      expect(fit.right).toBeLessThanOrEqual(vp.width);
    }

    // Both ticked: it stays while open, then leaves.
    for (const row of await rows.all()) await row.locator('button').first().click();
    await expect(herbs.locator('button').first()).toContainText('2/2');
    await herbs.locator('button').first().click();
    await expect(herbs).toHaveCount(0);
    expect(await projectLines()).toEqual([['psc-off', 'Plants0/1']]);

    // The last one done: one quiet line.
    const plants = section.locator('[data-glance-repeating-project="psc-off"]');
    await plants.locator('button').first().click();
    await plants.locator('[data-glance-repeating-row] button').first().click();
    await plants.locator('button').first().click();
    const quiet = page.locator('[data-glance-repeating-all-done]').filter({ visible: true });
    await expect(quiet).toHaveCount(1);
    await expect(page.locator('[data-glance-repeating]').filter({ visible: true })).toHaveCount(0);
    await context.close();
  });
}

// SCHED's day, and MONTH's day panel (SCHED's day again): a repeating
// project's chip sits right under the date, above the day's deadlines.
const ORDER_CASES = [
  { name: 'SCHED', screen: 'desktop1600', storage: { 'day-planner-default-view': '"sched"' } },
  { name: 'phone SCHED', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"sched"' }, tab: 'timeline' },
  { name: 'MONTH day panel', screen: 'desktop1600', storage: { 'day-planner-default-view': '"month"' }, within: '[data-month-panel]' },
];

for (const { name, screen, storage, tab, within } of ORDER_CASES) {
  test(`a repeating project's chip comes before the deadlines · ${name}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
    });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    const scope = within ? page.locator(within).first() : page;
    const chip = scope.locator('[data-series-summary="psc-sum"]').filter({ visible: true }).first();
    const deadline = scope.locator('[data-deadline-card="psc-due"]').filter({ visible: true }).first();
    await expect(chip).toBeVisible();
    await expect(deadline).toBeVisible();
    await settle(page);
    const [c, d] = [await chip.boundingBox(), await deadline.boundingBox()];
    expect(c.y + c.height, 'the chip ends above the deadline card').toBeLessThanOrEqual(d.y + 1);
    await context.close();
  });
}
