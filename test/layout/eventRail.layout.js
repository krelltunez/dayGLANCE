// A task over a calendar event, measured (#2554): the event is a rail at the
// column's left edge and the task starts after it, so neither covers the
// other (src/utils/conflictPosition.js, components/EventRail.jsx).
//
// What it caught: tasks and events were packed as two layers drawn on top of
// each other at full width, so a task kept over an event ("Keep at 08:30" on
// the slide notice) hid the event whole, title included, in every timeline.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const DAY = '2026-07-02';
// A meeting 08:30-10:00 and a task over its first hour; nothing else timed
// on the day, so the two are the only cards that can meet.
function seedOverlap() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  tasks.push(
    { id: 'layout-event', title: 'Polnisch lesson', date: day, startTime: '08:30', duration: 90, imported: true, importSource: 'file', isAllDay: false, color: 'bg-gray-600', completed: false },
    { id: 'layout-task', title: 'Write the report', date: day, startTime: '08:30', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

// The two cards as drawn: their boxes, and the rail's label.
const measure = (page) => page.evaluate(() => {
  const box = (id) => {
    const el = [...document.querySelectorAll(`[data-task-id="${id}"]`)].find((e) => e.getClientRects().length);
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, rail: !!el.querySelector('[data-event-rail]') };
  };
  const event = box('layout-event');
  const task = box('layout-task');
  return { event, task };
});

const CASES = [
  { name: 'MULTI', screen: 'desktop1600', storage: { 'day-planner-default-view': '"multi"' } },
  { name: 'DAY', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'WEEK', screen: 'desktop1600', storage: { 'day-planner-default-view': '"week"' } },
  { name: 'tablet', screen: 'tablet1024', storage: { 'day-planner-default-view': '"multi"' } },
  // The phone opens on GLANCE: its timeline is the Timeline tab.
  { name: 'phone', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
];

for (const { name, screen, storage, tab } of CASES) {
  test(`a task over an event leaves the event a rail · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seedOverlap,
    });
    if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator('[data-task-id="layout-task"]').first()).toBeAttached();
    await settle(page);
    const { event, task } = await measure(page);

    expect(event, `the event is drawn on ${DAY}`).not.toBeNull();
    expect(task, `the task is drawn on ${DAY}`).not.toBeNull();
    // The two meet in time, so the test is about their overlap.
    expect(task.top).toBeLessThan(event.bottom);
    expect(event.top).toBeLessThan(task.bottom);
    // The event is a rail with its name on it, narrow but there.
    expect(event.rail, 'the event shows its name down the rail').toBe(true);
    expect(event.width).toBeGreaterThan(12);
    expect(event.width).toBeLessThan(40);
    // And the task starts after it: they share no pixel across the column.
    expect(task.left, 'the task starts after the rail').toBeGreaterThanOrEqual(event.right - 0.5);

    await context.close();
  });
}

// An event that crosses DAY's column edge with a task over its first part:
// a rail in one column, a full card in the next (the case reported after
// #2559). Each piece is measured on its own. With one width for both, the
// pieces overwrote each other on every frame and the full card flipped
// between its narrow and wide layouts without end, re-rendering each frame.
function seedAcrossColumns() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  tasks.push(
    { id: 'layout-event', title: 'Furniture delivery', date: day, startTime: '15:00', duration: 120, imported: true, importSource: 'file', isAllDay: false, color: 'bg-green-600', completed: false, calendarName: 'Personal' },
    { id: 'layout-task', title: 'Walk or bike', date: day, startTime: '15:00', duration: 60, isAllDay: false, color: 'bg-pink-500', completed: false, notes: '', subtasks: [] },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

test('an event across DAY\'s columns, a rail in one, holds still as a card in the other · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { 'day-planner-default-view': '"day"' }, after: seedAcrossColumns,
  });
  await expect(page.locator('[data-task-id="layout-event"]')).toHaveCount(2);
  await settle(page);
  // Sample the full card's contents across 30 frames: one layout, not two.
  const { rails, layouts } = await page.evaluate(() => new Promise((resolve) => {
    const pieces = [...document.querySelectorAll('[data-task-id="layout-event"]')];
    const rails = pieces.filter((el) => el.querySelector('[data-event-rail]')).length;
    const seen = new Set();
    let n = 0;
    const tick = () => {
      const card = [...document.querySelectorAll('[data-task-id="layout-event"]')].find((el) => !el.querySelector('[data-event-rail]'));
      seen.add(card ? card.innerHTML : 'none');
      if (++n < 30) requestAnimationFrame(tick); else resolve({ rails, layouts: seen.size });
    };
    requestAnimationFrame(tick);
  }));
  expect(rails, 'the piece beside the task is a rail').toBe(1);
  expect(layouts, 'the full card keeps one layout from frame to frame').toBe(1);
  await context.close();
});

// An event from the device's own calendar can be resized (nativeEventId), so
// a view draws its resize handles: a white bar some 48px wide, centred. On a
// rail, a strip about 20px wide, they were cut to a white dot or a short bar
// (the top one on hover). A rail has no handles; the same kind of event drawn
// as a card, with nothing over it, keeps them.
function seedNativeEvents() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  const native = { imported: true, nativeEventId: 'native-1', nativeCalendarColor: '#16a34a', isAllDay: false, color: 'bg-green-600', completed: false, calendarName: 'Home' };
  tasks.push(
    { ...native, id: 'layout-event', title: 'Dentist', date: day, startTime: '08:30', duration: 90 },
    { ...native, id: 'layout-card', nativeEventId: 'native-2', title: 'Lunch with Sam', date: day, startTime: '12:00', duration: 60 },
    { id: 'layout-task', title: 'Write the report', date: day, startTime: '08:30', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

// WEEK draws no resize handles at all.
for (const { name, screen, storage, tab } of CASES.filter((c) => c.name !== 'WEEK')) {
  test(`a rail has no resize handles · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seedNativeEvents,
    });
    if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator('[data-task-id="layout-task"]').first()).toBeAttached();
    await settle(page);
    const found = await page.evaluate(() => {
      const piece = (id) => [...document.querySelectorAll(`[data-task-id="${id}"]`)].find((e) => e.getClientRects().length);
      const handles = (el) => (el ? el.querySelectorAll('[data-resize-handle]').length : null);
      const rail = piece('layout-event');
      const card = piece('layout-card');
      return { isRail: !!rail?.querySelector('[data-event-rail]'), railHandles: handles(rail), cardHandles: handles(card) };
    });
    expect(found.isRail, 'the event under the task is a rail').toBe(true);
    expect(found.cardHandles, 'the same kind of event, as a card, can be resized').toBeGreaterThan(0);
    expect(found.railHandles, 'the rail draws no handle').toBe(0);
    await context.close();
  });
}

// The same past midnight: an event from 23:00 the night before is drawn on
// the next date from 00:00 (#2278), and a task over that piece makes it a
// rail there too (ContinuationCard).
function seedNativeOvernight() {
  const day = '2026-07-02';
  const before = '2026-07-01';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day && t.date !== before);
  tasks.push(
    { id: 'layout-event', title: 'Night shift', date: before, startTime: '23:00', duration: 180, imported: true, nativeEventId: 'native-1', nativeCalendarColor: '#16a34a', isAllDay: false, color: 'bg-green-600', completed: false, calendarName: 'Home' },
    { id: 'layout-task', title: 'Check the backups', date: day, startTime: '00:30', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

test('an overnight event\'s rail after midnight has no resize handle · DAY · desktop1600', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { 'day-planner-default-view': '"day"' }, after: seedNativeOvernight,
  });
  await expect(page.locator('[data-task-id="layout-task"]').first()).toBeAttached();
  await settle(page);
  const found = await page.evaluate(() => {
    const rail = [...document.querySelectorAll('[data-event-rail]')].find((e) => e.getClientRects().length && e.textContent.includes('Night shift'));
    const piece = rail?.closest('[data-continuation-from]');
    return { rail: !!rail, handles: piece ? piece.querySelectorAll('[data-resize-handle]').length : null };
  });
  expect(found.rail, 'the piece after midnight is a rail').toBe(true);
  expect(found.handles, 'the rail draws no handle').toBe(0);
  await context.close();
});
