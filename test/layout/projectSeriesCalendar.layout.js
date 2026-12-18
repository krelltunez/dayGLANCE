// A repeating project's switch "Show its repeating tasks on the calendar"
// (utils/calendarFilter.js), in the app: off, the project's all-day series
// are not drawn in the calendar's all-day sections nor listed in the GLANCE
// agenda or its Overdue; a repeating project with the switch on still shows
// its own.
//
// What it guards is the wiring in App.jsx (the calendar read, the agenda and
// the context SCHED reads, Overdue), which the unit tests feed by hand.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const day = '2026-07-02';
  const at = '2026-06-01T00:00:00.000Z';
  const cadence = { type: 'daily', startDate: '2026-06-01' };
  const projects = JSON.parse(localStorage.getItem('day-planner-projects') || '[]');
  projects.unshift(
    { id: 'psc-off', title: 'Plants', status: 'active', color: 'bg-emerald-500', recurrence: cadence, hideSeriesOnCalendar: true, createdAt: at, updatedAt: at },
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
    series('psc-feed', 'Feed the cat', 'psc-on'),
  ]));
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  // A one-off of the same project, all day: it stays.
  tasks.push({ id: 'psc-repot', title: 'Repot the fern', projectId: 'psc-off', date: day, isAllDay: true, startTime: null, duration: 30, color: 'bg-emerald-500', completed: false, notes: '', subtasks: [] });
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const shown = (page, title) => page.evaluate((text) => [...document.querySelectorAll('body *')]
  .some((n) => n.children.length === 0 && n.textContent.trim() === text && n.getClientRects().length > 0), title);

const CASES = [
  { name: 'DAY', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'MULTI', screen: 'desktop1600', storage: { 'day-planner-default-view': '"multi"' } },
  { name: 'phone timeline', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'timeline' },
  { name: 'phone GLANCE', screen: 'phone375', storage: {}, tab: 'dayglance' },
  { name: 'phone LIST', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"list"' }, tab: 'timeline' },
  { name: 'phone SCHED', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"sched"' }, tab: 'timeline' },
];

for (const { name, screen, storage, tab } of CASES) {
  test(`a repeating project's series kept off the calendar · ${name}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
    });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    await expect.poll(() => shown(page, 'Feed the cat'), { message: 'the other repeating project shows its series' }).toBe(true);
    await settle(page);
    expect(await shown(page, 'Repot the fern'), 'a one-off of the project shows').toBe(true);

    expect(await shown(page, 'Water the plants'), 'the series is kept off, today and as overdue').toBe(false);
    await context.close();
  });
}
