// A timeline card's title row stays in view while the card is scrolled off
// the top (`.card-head` in src/index.css), and an event's calendar and
// location sit beside its title with the time under it.
//
// What it caught: a timeline opens at the current hour, so a task begun an
// hour earlier was a block of colour with no name. And why it is measured:
// one box with `overflow: hidden` between the title and the timeline is
// enough for the title to stick to that box instead, silently.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';
import { createDoRecord } from '../../src/jobo/core.js';

const SHOTS = process.env.TITLE_SHOTS;

function seed() {
  const day = '2026-07-02';
  const task = (id, title, startTime, duration, extra) => ({ id, title, date: day, startTime, duration, isAllDay: false, color: 'bg-blue-600', completed: false, notes: '', subtasks: [], ...extra });
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    task('night', 'Night train', '22:00', 420, { date: '2026-07-01' }),
    task('plain', 'Write the quarterly report', '08:00', 120),
    task('subs', 'Pack for the trip', '10:30', 120, { color: 'bg-purple-600', subtasks: ['Passport', 'Charger', 'Tickets', 'Books'].map((title, i) => ({ id: `s${i}`, title, completed: false })) }),
    task('event', 'Design review', '13:00', 120, { color: 'bg-gray-600', imported: true, importSource: 'file', calendarName: 'Work', location: 'Meeting room 4' }),
    task('long', 'Quarterly planning with the whole department and guests', '20:00', 60, { color: 'bg-gray-600', imported: true, importSource: 'file', calendarName: 'Work', location: 'Meeting room 4 on the second floor, east wing' }),
    task('short', 'Standup', '15:30', 15, { color: 'bg-gray-600', imported: true, importSource: 'file', calendarName: 'Work', location: 'Meeting room 4' }),
    task('beside-1', 'Call the bank', '16:00', 120, { color: 'bg-teal-600' }),
    task('beside-2', 'Water the plants', '16:00', 120, { color: 'bg-green-600' }),
    // Room to scroll the ones above off the top.
    task('last', 'Read', '22:30', 60),
  ]));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}
const AT = '2026-07-02T11:00:00.000Z';
const RECORDS = [createDoRecord({
  id: 'manual:a', taskId: 'plain', title: 'Write the quarterly report', source: 'manual', progress: 'partial', timing: 'timed',
  date: '2026-07-02', startTime: '08:00', endDate: '2026-07-02', endTime: '10:00',
  planSnapshot: { date: '2026-07-02', startTime: '08:00', duration: 120 }, createdAt: AT, updatedAt: AT, observedAt: AT,
})];
// The ledger is in IndexedDB.
async function seedLedger() {
  const records = JSON.parse(localStorage.getItem('titles-ledger'));
  localStorage.removeItem('titles-ledger');
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('dayglance-jobo', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('kv')) request.result.createObjectStore('kv'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(db.objectStoreNames[0], 'readwrite');
    tx.objectStore(db.objectStoreNames[0]).put(records, 'records');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

const desktop = (view, extra) => ({ 'day-planner-default-view': JSON.stringify(view), ...extra });
const phone = (view) => ({ 'day-planner-mobile-default-view': JSON.stringify(view) });
const ALL = ['night', 'plain', 'subs', 'event', 'beside-1', 'beside-2'];
const CASES = [
  { name: 'phone GRID', screen: 'phone375', storage: phone('grid'), ids: ALL },
  { name: 'phone JOBO', screen: 'phone440', storage: phone('jobo'), ids: ALL },
  { name: 'MULTI', screen: 'desktop1600', storage: desktop('multi'), ids: ALL },
  { name: 'MULTI at 150%', screen: 'desktop1600', storage: desktop('multi', { 'dg-timeline-zoom': '{"multi":1.5}' }), ids: ALL, zoom: '1.5' },
  { name: 'MULTI on a tablet', screen: 'tablet1024', storage: desktop('multi'), ids: ALL },
  { name: 'ONE', screen: 'desktop1600', storage: desktop('one'), ids: ALL },
  { name: 'JOBO', screen: 'desktop1600', storage: desktop('jobo'), ids: [...ALL, 'do'] },
];

async function openView(browser, { screen, storage }) {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS[screen], now: new Date(Date.UTC(2026, 6, 2, 17, 0)), after: `(${seed})(); (${seedLedger})()`,
    storage: { 'day-planner-jobo-enabled': 'true', 'titles-ledger': JSON.stringify(RECORDS), ...storage },
  });
  if (VIEWPORTS[screen].layout === 'phone') await page.locator('[data-mobile-tab="timeline"]').click();
  await page.locator('[data-task-id="plain"]').first().waitFor();
  await settle(page);
  return { context, page };
}

/** Scroll until `id`'s card has `left` px below the timeline's header, or starts `below` px under it; and measure. */
const at = (page, id, { left, below }) => page.evaluate(async ({ id, left, below }) => {
  const find = () => [...document.querySelectorAll(id === 'do' ? '[data-jobo-record="manual:a"]' : `[data-task-id="${id}"]`)]
    .find((el) => el.getClientRects().length && el.querySelector('[data-card-head]'));
  const card = find();
  if (!card) return null;
  let scroller = card.parentElement;
  while (!/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  const top = scroller.getBoundingClientRect().top;
  // The header(s) the timeline scrolls under, not the cards' own titles.
  const heads = [...scroller.querySelectorAll('.sticky')].filter((el) => el.getClientRects().length && getComputedStyle(el).top !== 'auto' && el.getBoundingClientRect().top < top + 200);
  const line = () => Math.max(top, ...heads.map((el) => el.getBoundingClientRect().bottom));
  for (let i = 0; i < 2; i++) {
    const r = card.getBoundingClientRect();
    scroller.scrollTop += left === undefined ? r.top - line() - below : r.bottom - line() - left;
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  }
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
  const head = card.querySelector('[data-card-head]');
  const tab = card.querySelector('[data-drag-handle]');
  // The title's own text, and whether it is what is seen there.
  const text = [...head.querySelectorAll('*')].find((el) => !el.children.length && /train|report|trip|review|bank|plants/.test(el.textContent)) || head;
  const t = text.getBoundingClientRect();
  const hit = document.elementFromPoint(t.left + 6, t.top + t.height / 2);
  return { line: line(), card: box(card), head: box(head), title: box(text), tab: tab && box(tab), seen: !!hit && head.contains(hit) };
}, { id, left, below });

for (const c of CASES) {
  test(`a card scrolled off the top keeps its title in view · ${c.name}`, async ({ browser }) => {
    const { context, page } = await openView(browser, c);
    if (c.zoom) await expect(page.locator(`[data-card-zoom="${c.zoom}"]`).first()).toBeAttached();
    for (const id of c.ids) {
      const whole = await at(page, id, { below: 20 });
      expect(whole, `${id} is drawn`).not.toBeNull();
      const rest = whole.head.top - whole.card.top;
      expect(rest, `${id}: at rest the title is at the card's top`).toBeLessThanOrEqual(4);

      const cut = await at(page, id, { left: 100 });
      if (SHOTS && id === 'subs') await page.screenshot({ path: `${SHOTS}/${c.name.replace(/\W+/g, '-')}.png` });
      expect(cut.card.top, `${id}: the card's top is off the screen`).toBeLessThan(cut.line - 30);
      expect(Math.abs(cut.head.top - cut.line), `${id}: its title stands under the header`).toBeLessThanOrEqual(2);
      expect(cut.seen, `${id}: and is what is seen there`).toBe(true);
      if (cut.tab) expect(Math.abs(cut.tab.top - cut.line), `${id}: its drag tab beside it`).toBeLessThanOrEqual(5);

      const going = await at(page, id, { left: 12 });
      expect(going.head.bottom, `${id}: the title leaves with the card`).toBeLessThanOrEqual(going.card.bottom + 1);
    }
    await context.close();
  });
}

const EVENT_CASES = [
  { name: 'DAY', screen: 'desktop1600', storage: desktop('day'), beside: true },
  { name: 'ONE', screen: 'desktop1600', storage: desktop('one'), beside: true },
  { name: 'phone GRID', screen: 'phone375', storage: phone('grid'), beside: false },
];
for (const c of EVENT_CASES) {
  test(`an event's time is under its title · ${c.name}`, async ({ browser }) => {
    const { context, page } = await openView(browser, c);
    const read = (id) => page.evaluate((id) => {
      const card = [...document.querySelectorAll(`[data-task-id="${id}"]`)].find((el) => el.getClientRects().length);
      card.scrollIntoView({ block: 'center' });
      const mid = (el) => { const r = el.getBoundingClientRect(); return { y: (r.top + r.bottom) / 2, left: r.left, right: r.right, bottom: r.bottom }; };
      const leaf = (re) => [...card.querySelectorAll('*')].find((el) => re.test(el.textContent) && ![...el.children].some((k) => re.test(k.textContent)));
      const place = card.querySelector('[data-event-place]');
      return { card: mid(card), title: mid(leaf(/Design review|Standup|Quarterly planning/)), time: mid(leaf(/[•·] ?(2h|1h|15 ?m)/)), place: place && { ...mid(place), text: place.textContent, cut: [...place.querySelectorAll('.truncate')].some((el) => el.scrollWidth > el.clientWidth) } };
    }, id);
    const event = await read('event');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/event-${c.name.replace(/\W+/g, '-')}.png` });
    expect(event.time.y, 'the time is on the second line').toBeGreaterThan(event.title.y + 8);
    expect(event.place.text).toBe('Work·Meeting room 4');
    expect(event.place.cut, 'whole, where there is room').toBe(false);
    if (c.beside) {
      const long = await read('long');
      expect(long.title.right - long.title.left, 'a long title has more of the row').toBeGreaterThan(long.place.right - long.place.left);
      expect(long.place.right - long.place.left, 'and leaves the place some').toBeGreaterThan(80);
      expect(long.place.left).toBeGreaterThanOrEqual(long.title.right);
      expect(Math.abs(event.place.y - event.title.y), 'the calendar and location beside the title').toBeLessThanOrEqual(4);
      expect(event.place.left).toBeGreaterThan(event.title.right);
      expect(event.card.right - event.place.right, 'at the right of the card').toBeLessThan(50);
    } else {
      expect(event.place.y, 'the calendar and location under the time').toBeGreaterThan(event.time.y + 8);
      expect(event.place.bottom).toBeLessThanOrEqual(event.card.bottom);
    }
    // Too short for a second line: the time stays beside the title.
    const short = await read('short');
    expect(Math.abs(short.time.y - short.title.y)).toBeLessThanOrEqual(4);
    await context.close();
  });
}

// The title row is a layer of its own, and the menu opens from it: over the
// card's bottom handle, which comes after it in the card.
for (const c of [CASES[0], CASES[2]]) {
  test(`a narrow card's menu lies over its resize handle · ${c.name}`, async ({ browser }) => {
    const { context, page } = await openView(browser, c);
    await page.evaluate(() => {
      const tasks = JSON.parse(localStorage.getItem('day-planner-tasks'));
      localStorage.setItem('day-planner-tasks', JSON.stringify(tasks.map((t) => (t.id.startsWith('beside') ? { ...t, duration: 30 } : t))));
    });
    await page.reload();
    if (VIEWPORTS[c.screen].layout === 'phone') await page.locator('[data-mobile-tab="timeline"]').click();
    await page.locator('[data-task-id="beside-1"]').first().waitFor();
    await settle(page);
    await at(page, 'beside-1', { below: 60 });
    await page.locator('[data-task-id="beside-1"] button.task-menu-container').first().click();
    const covered = await page.evaluate(() => {
      const menu = document.querySelector('[data-task-id="beside-1"] div.task-menu-container');
      const handle = document.querySelector('[data-task-id="beside-1"] [data-resize-handle="bottom"]').getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      const [left, right] = [Math.max(m.left, handle.left), Math.min(m.right, handle.right)];
      const [top, bottom] = [Math.max(m.top, handle.top), Math.min(m.bottom, handle.bottom)];
      return { overlap: right - left > 2 && bottom - top > 2, onTop: menu.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)) };
    });
    expect(covered.overlap, 'the menu reaches over the handle').toBe(true);
    expect(covered.onTop).toBe(true);
    await context.close();
  });
}
