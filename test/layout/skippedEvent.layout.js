// A calendar event marked as skipped, measured (#2554): the hatch
// (components/SkippedEventOverlay.jsx) covers the event's card whole, as a
// full card and as a rail under a task, and the title is struck through.
//
// What it guards: the overlay is positioned by the card it is drawn in. Put
// in a box that is itself positioned, it covers that box instead (a strip of
// the card, or nothing), and the event no longer reads as skipped.
//
// The phone's other views draw it too: the drag tab a phone's own calendar
// event carries on the timeline (drawn outside the card, so it needs a hatch
// of its own), and the cards of LIST and SCHED.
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

// One screen pixel as [r, g, b, a], read from a screenshot in the page.
async function pixelAt(page, { x, y }) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 1; c.height = 1;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    return [...g.getImageData(0, 0, 1, 1).data];
  }, `data:image/png;base64,${png.toString('base64')}`);
}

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

// The drag tab sticks out of the card, so the card's hatch does not reach it:
// a hatch of its own covers it, with its stripes running on from the card's
// (drawn from the tab's own corner, they stood out of step). The offset
// between tab and card differs between the phone's grid and the tablet's.
const TAB_CASES = [
  { screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
  { screen: 'tablet1024', storage: { 'day-planner-default-view': '"day"' } },
];
for (const { screen, storage, tab: tabButton } of TAB_CASES) {
  for (const dark of [true, false]) {
    test(`a skipped event's drag tab is hatched in step with its card · ${dark ? 'dark' : 'light'} · ${screen}`, async ({ browser }) => {
      const { context, page } = await openApp(browser, {
        viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0),
        storage: { ...storage, 'day-planner-darkmode': String(dark) }, after: seed,
      });
      if (tabButton) await page.getByRole('button', { name: tabButton, exact: true }).click();
      await expect(page.locator('[data-task-id="skip-native"]').first()).toBeAttached();
      await settle(page);
      const m = await page.evaluate(() => {
        const el = [...document.querySelectorAll('[data-task-id="skip-native"]')].find((e) => e.getClientRects().length);
        el.scrollIntoView({ block: 'center' });
        const handle = el.querySelector('[data-drag-handle]');
        if (!handle) return null;
        const hatch = handle.querySelector('[data-skipped-event]');
        const card = el.querySelector('[data-skipped-event]:not([data-skipped-tab])');
        const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        const cs = hatch && getComputedStyle(hatch);
        // The image's own box, where its stripes start.
        const img = cs ? {
          x: parseFloat(cs.backgroundPosition), w: parseFloat(cs.backgroundSize), h: parseFloat(cs.backgroundSize.split(' ')[1]),
          repeat: cs.backgroundRepeat,
        } : null;
        // The period, from the card hatch's last stop.
        const stops = [...getComputedStyle(card).backgroundImage.matchAll(/(\d+(?:\.\d+)?)px/g)].map((x) => Number(x[1]));
        // The card the hatch sits in, inside its border where it has one.
        const cardBorder = parseFloat(getComputedStyle(card.offsetParent).borderLeftWidth) > 0;
        return { handle: box(handle), hatch: hatch ? box(hatch) : null, card: box(card), cardBorder, img, period: Math.max(...stops) };
      });
      expect(m, 'the phone\'s own event has a drag tab').not.toBeNull();
      expect(m.hatch, 'the tab is hatched').not.toBeNull();
      // It leaves the tab's 1px border bare on the three sides the tab draws
      // one, as the card's hatch leaves the card's.
      for (const side of ['left', 'top']) expect(m.hatch[side] - m.handle[side], side).toBeCloseTo(1, 1);
      expect(m.handle.bottom - m.hatch.bottom, 'bottom').toBeCloseTo(1, 1);
      expect(m.hatch.right, 'right').toBeCloseTo(m.handle.right, 1);
      // And the border looks it: the same with the hatch as without, and on the
      // phone, whose card has a border, the same as the card's.
      const border = { x: Math.floor(m.handle.left), y: Math.floor((m.handle.top + m.handle.bottom) / 2) };
      const hatched = await pixelAt(page, border);
      await page.evaluate(() => { document.querySelector('[data-skipped-tab]').style.visibility = 'hidden'; });
      expect(hatched, 'the hatch does not cover the tab\'s border').toEqual(await pixelAt(page, border));
      await page.evaluate(() => { document.querySelector('[data-skipped-tab]').style.visibility = ''; });
      if (m.cardBorder) {
        const card = await pixelAt(page, { x: Math.floor(m.card.left) - 1, y: Math.floor(m.handle.bottom) + 12 });
        expect(hatched, 'the tab\'s border is the card\'s').toEqual(card);
      }
      // The one image covers the tab, so no seam runs through it.
      expect(m.img.repeat).toBe('no-repeat');
      expect(m.img.x).toBeLessThanOrEqual(0);
      expect(m.img.x + m.img.w).toBeGreaterThanOrEqual(m.handle.right - m.handle.left);
      expect(m.img.h).toBeGreaterThanOrEqual(m.handle.bottom - m.handle.top);
      // A 135° stripe's phase is (x + y) from its image's top-left corner,
      // repeating every period · √2: the two origins differ by a whole number.
      const xy = (m.card.left + m.card.top) - (m.hatch.left + m.img.x + m.hatch.top);
      const P = m.period * Math.SQRT2;
      const off = ((xy % P) + P) % P;
      expect(Math.min(off, P - off), 'the tab\'s stripes run on from the card\'s').toBeLessThanOrEqual(0.5);
      await context.close();
    });
  }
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
