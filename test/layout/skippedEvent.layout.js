// A calendar event marked as skipped, measured (#2554): the hatch
// (components/SkippedEventOverlay.jsx) covers the event's card whole, as a
// full card and as a rail under a task, and the title is struck through.
//
// What it guards: the overlay is positioned by the card it is drawn in. Put
// in a box that is itself positioned, it covers that box instead (a strip of
// the card, or nothing), and the event no longer reads as skipped.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const DAY = '2026-07-02';
// Two events, both skipped: one alone, one with a task over its first hour.
function seed() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  tasks.push(
    { id: 'skip-alone', title: 'Polnisch lesson', date: day, startTime: '08:00', duration: 90, imported: true, importSource: 'file', isAllDay: false, color: 'bg-gray-600', completed: false },
    { id: 'skip-under', title: 'Team review', date: day, startTime: '13:00', duration: 90, imported: true, importSource: 'file', isAllDay: false, color: 'bg-gray-600', completed: false },
    { id: 'skip-task', title: 'Write the report', date: day, startTime: '13:00', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-skipped-events', JSON.stringify({
    [`${day}|08:00|Polnisch lesson`]: { skipped: true, at: '2026-07-01T10:00:00.000Z' },
    [`${day}|13:00|Team review`]: { skipped: true, at: '2026-07-01T10:00:00.000Z' },
  }));
}

const measure = (page, id) => page.evaluate((taskId) => {
  const el = [...document.querySelectorAll(`[data-task-id="${taskId}"]`)].find((e) => e.getClientRects().length);
  if (!el) return null;
  el.scrollIntoView({ block: 'center' });
  const r = el.getBoundingClientRect();
  const hatch = el.querySelector('[data-skipped-event]');
  const h = hatch?.getBoundingClientRect();
  const struck = [...el.querySelectorAll('*')].some((n) => n.children.length === 0 && getComputedStyle(n).textDecorationLine.includes('line-through'));
  return {
    card: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
    hatch: h ? { left: h.left, right: h.right, top: h.top, bottom: h.bottom } : null,
    rail: !!el.querySelector('[data-event-rail]'),
    struck,
  };
}, id);

const covers = (hatch, card) => {
  for (const side of ['left', 'right', 'top', 'bottom']) expect(Math.abs(hatch[side] - card[side]), side).toBeLessThanOrEqual(1);
};

const CASES = [
  { name: 'MULTI', screen: 'desktop1600', storage: { 'day-planner-default-view': '"multi"' } },
  { name: 'DAY', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'WEEK', screen: 'desktop1600', storage: { 'day-planner-default-view': '"week"' } },
  { name: 'phone', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
];

for (const { name, screen, storage, tab } of CASES) {
  test(`a skipped event is hatched over whole · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
    });
    if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator('[data-task-id="skip-alone"]').first()).toBeAttached();
    await settle(page);

    const alone = await measure(page, 'skip-alone');
    expect(alone, `the event is drawn on ${DAY}`).not.toBeNull();
    expect(alone.rail).toBe(false);
    expect(alone.hatch, 'the skipped event is hatched').not.toBeNull();
    covers(alone.hatch, alone.card);
    expect(alone.struck, 'its title is struck through').toBe(true);

    const under = await measure(page, 'skip-under');
    expect(under.rail, 'a task over it still leaves it a rail').toBe(true);
    expect(under.hatch).not.toBeNull();
    covers(under.hatch, under.card);

    await context.close();
  });
}
