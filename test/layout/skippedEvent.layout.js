// A calendar event marked as skipped, measured (#2554): the hatch
// (components/SkippedEventOverlay.jsx) covers the event's card whole, as a
// full card and as a rail under a task, and the title is struck through.
//
// What it guards: the overlay is positioned by the card it is drawn in. Put
// in a box that is itself positioned, it covers that box instead (a strip of
// the card, or nothing), and the event no longer reads as skipped.
//
// The phone's other views draw it too: the cards of LIST and SCHED. On the
// timelines a skipped event has no drag tab.
// The Day Dial stripes its wedge, and MONTH fades its bar.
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
    // From the phone's own calendar: it carries the timeline's drag tab.
    { id: 'skip-native', title: 'Hold', date: day, startTime: '10:00', duration: 60, imported: true, nativeEventId: 'native-hold', nativeCalendarColor: '#6b7280', calendarName: 'Personal', isAllDay: false, completed: false },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-skipped-events', JSON.stringify({
    [`${day}|08:00|Polnisch lesson`]: { skipped: true, at: '2026-07-01T10:00:00.000Z' },
    [`${day}|13:00|Team review`]: { skipped: true, at: '2026-07-01T10:00:00.000Z' },
    [`${day}|10:00|Hold`]: { skipped: true, at: '2026-07-01T10:00:00.000Z' },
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

// A skipped event has no drag tab on the timeline: a drag would move its
// start, which the skip is keyed on, and the tab's outline, drawn over the
// hatch, could not be made to meet the card's. The phone's own calendar event
// carries the tab otherwise, as one not skipped shows.
function seedTabs() {
  const day = '2026-07-02';
  const event = (id, title, startTime) => ({
    id, title, date: day, startTime, duration: 60, imported: true, nativeEventId: `native-${id}`,
    nativeCalendarColor: '#6b7280', calendarName: 'Personal', isAllDay: false, completed: false,
  });
  localStorage.setItem('day-planner-tasks', JSON.stringify([event('tab-skipped', 'Hold', '10:00'), event('tab-kept', 'Standup', '15:00')]));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-skipped-events', JSON.stringify({
    [`${day}|10:00|Hold`]: { skipped: true, at: '2026-07-01T10:00:00.000Z' },
  }));
}
const TAB_CASES = [
  { screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
  { screen: 'tablet1024', storage: { 'day-planner-default-view': '"day"' } },
];
for (const { screen, storage, tab: tabButton } of TAB_CASES) {
  test(`a skipped event has no drag tab · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seedTabs,
    });
    if (tabButton) await page.getByRole('button', { name: tabButton, exact: true }).click();
    await expect(page.locator('[data-task-id="tab-skipped"]').first()).toBeAttached();
    await settle(page);
    const tabs = await page.evaluate(() => Object.fromEntries(['tab-skipped', 'tab-kept'].map((id) => {
      const el = [...document.querySelectorAll(`[data-task-id="${id}"]`)].find((e) => e.getClientRects().length);
      return [id, el ? { tab: !!el.querySelector('[data-drag-handle]'), hatch: !!el.querySelector('[data-skipped-event]') } : null];
    })));
    expect(tabs['tab-kept'], 'the event not skipped is drawn').not.toBeNull();
    expect(tabs['tab-kept'].tab, 'an event not skipped keeps its tab').toBe(true);
    expect(tabs['tab-kept'].hatch).toBe(false);
    expect(tabs['tab-skipped'].hatch, 'the skipped event is hatched').toBe(true);
    expect(tabs['tab-skipped'].tab, 'a skipped event has no tab').toBe(false);
    await context.close();
  });
}

// On the desktop a skipped event has no top edge to pull either: it moves the
// start, which the skip is keyed on (useDragDrop refuses it as well). MULTI
// draws the timeline with TimeGrid, DAY with DayView.
for (const view of ['multi', 'day']) {
  test(`a skipped event has no top resize handle · ${view} · desktop1600`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
      storage: { 'day-planner-default-view': `"${view}"` }, after: seedTabs,
    });
    await expect(page.locator('[data-task-id="tab-skipped"]').first()).toBeAttached();
    await settle(page);
    const top = await page.evaluate(() => Object.fromEntries(['tab-skipped', 'tab-kept'].map((id) => {
      const el = [...document.querySelectorAll(`[data-task-id="${id}"]`)].find((e) => e.getClientRects().length);
      return [id, el ? !!el.querySelector('[data-resize-handle="top"]') : null];
    })));
    expect(top['tab-kept'], 'an event not skipped keeps its top handle').toBe(true);
    expect(top['tab-skipped'], 'a skipped event has none').toBe(false);
    await context.close();
  });
}

// LIST and SCHED draw the event as skipped, hatched whole, struck through and
// labelled. LIST also counts its time as free: the task over Team review is
// not an overlap.
const CARD_VIEWS = [
  { name: 'LIST', view: 'list', card: (id) => `[data-list-card="${id}"]` },
  { name: 'SCHED', view: 'sched', card: (id) => `[data-sched-task="${id}"]` },
];
for (const { name, view, card } of CARD_VIEWS) {
  test(`a skipped event is drawn as skipped · ${name} · phone375`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS.phone375, now: new Date(2026, 6, 2, 7, 0),
      storage: { 'day-planner-mobile-default-view': `"${view}"` }, after: seed,
    });
    await page.getByRole('button', { name: 'Timeline', exact: true }).click();
    await expect(page.locator(card('skip-alone')).first()).toBeAttached();
    await settle(page);
    for (const id of ['skip-alone', 'skip-under', 'skip-native']) {
      const m = await page.evaluate((sel) => {
        const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length);
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        const h = el.querySelector('[data-skipped-event]')?.getBoundingClientRect();
        return {
          card: { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
          hatch: h ? { left: h.left, right: h.right, top: h.top, bottom: h.bottom } : null,
          struck: [...el.querySelectorAll('*')].some((n) => n.children.length === 0 && getComputedStyle(n).textDecorationLine.includes('line-through')),
          label: el.querySelector('[data-skipped-label]')?.textContent || null,
        };
      }, card(id));
      expect(m, `${id} is drawn`).not.toBeNull();
      expect(m.hatch, `${id} is hatched`).not.toBeNull();
      covers(m.hatch, m.card);
      expect(m.struck, `${id}'s title is struck through`).toBe(true);
      expect(m.label).toBe('Skipped');
    }
    if (view === 'list') {
      await expect(page.getByText(/overlap$/)).toHaveCount(0);
    }
    await context.close();
  });
}

// GLANCE draws a row, not a card: faded, struck through and labelled, on the
// phone and in the desktop sidebar.
const GLANCE_CASES = [
  { screen: 'phone375', storage: {}, tab: 'dayglance' },
  { screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
];
for (const { screen, storage, tab } of GLANCE_CASES) {
  test(`a skipped event is drawn as skipped · GLANCE · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0), storage, after: seed,
    });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    // Of the rows in view: a hidden layout may hold another copy.
    const rows = page.locator('[data-ctx-menu][data-skipped="true"]').filter({ visible: true });
    await expect(rows).toHaveCount(3);
    await settle(page);
    for (const title of ['Polnisch lesson', 'Team review', 'Hold']) {
      const row = rows.filter({ hasText: title });
      await expect(row.locator('[data-skipped-label]')).toHaveText('Skipped');
      await expect(row).toHaveCSS('opacity', '0.5');
      await expect(row.locator('.line-through')).toHaveCount(1);
    }
    const task = page.locator('[data-ctx-menu]').filter({ hasText: 'Write the report' }).filter({ visible: true }).first();
    await expect(task).toHaveCSS('opacity', '1');
    await context.close();
  });
}

// The Day Dial keeps the event on its ring, striped, one stripe layer per
// wedge; pointed at, the hub says it is skipped, and at rest it speaks for
// the next task instead. Its hours are in no total.
for (const screen of ['desktop1600', 'phone375']) {
  test(`a skipped event is striped on the Day Dial · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(Date.UTC(2026, 6, 2, 14, 30)), after: seed,
    });
    await page.locator(screen === 'phone375' ? 'button[aria-label="Day Dial"]' : 'button[title="Calendar day (O)"]').first().click();
    const striped = page.locator('[data-skipped-event]').filter({ visible: true }).and(page.locator('path'));
    await expect(striped).toHaveCount(3);
    await settle(page);
    // 08:30 in the harness's zone, inside the skipped lesson: next is the report, not "in progress".
    await expect(page.getByText('next at 1:00 PM', { exact: false }).first()).toBeVisible();
    await expect(striped.first()).toHaveAttribute('fill', 'url(#dial-skipped)');
    await striped.first().dispatchEvent('click');
    await expect(page.locator('[data-skipped-label]').filter({ hasText: 'Skipped', visible: true }).first()).toBeVisible();
    if (process.env.SKIPPED_SHOTS) await page.screenshot({ path: `${process.env.SKIPPED_SHOTS}/dial-${screen}.png` });
    await context.close();
  });
}

test('a skipped event fades in MONTH', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { 'day-planner-default-view': '"month"' }, after: seed,
  });
  const band = (id) => page.locator(`[data-month-cell="2026-07-02"] [data-band="${id}"]`).first();
  await expect(band('skip-alone')).toHaveCSS('opacity', '0.5');
  await expect(band('skip-task')).toHaveCSS('opacity', '1');
  if (process.env.SKIPPED_SHOTS) await page.screenshot({ path: `${process.env.SKIPPED_SHOTS}/month.png` });
  await context.close();
});
