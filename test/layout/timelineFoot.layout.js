// The foot of a timeline and what is drawn over a card (#2668): nothing lies
// over the Trash while a task is dragged, the
// notes open on a completed card are not read through, and a finished task's
// recorded sessions hold its notes.
import { test, expect } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';
import { createDoRecord } from '../../src/jobo/core.js';

const LATE = new Date(Date.UTC(2026, 6, 2, 20, 30));
const SHOTS = process.env.FOOT_SHOTS;

function seed() {
  const task = (id, startTime, extra) => ({ id, title: id, date: '2026-07-02', startTime, duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [], ...extra });
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    task('late', '22:45'),
    task('done', '13:00', { completed: true, completedAt: '2026-07-02T14:00:00', notes: 'Read me tomorrow' }),
    task('next', '14:10', { color: 'bg-red-500' }),
    task('worked', '08:00', { completed: true, completedAt: '2026-07-02T09:00:00', notes: 'Copy this over' }),
    task('bare', '10:00', { completed: true, completedAt: '2026-07-02T11:00:00' }),
  ]));
}
const AT = '2026-07-02T14:00:00.000Z';
const record = (id, taskId, startTime, endTime, progress) => createDoRecord({
  id, taskId, title: taskId, source: 'manual', progress, timing: 'timed', date: '2026-07-02', startTime, endDate: '2026-07-02', endTime,
  planSnapshot: { date: '2026-07-02', startTime: '08:00', duration: 60 }, createdAt: AT, updatedAt: AT, observedAt: AT,
});
const RECORDS = [
  record('manual:a', 'worked', '08:00', '08:25', 'partial'), record('manual:b', 'worked', '08:30', '08:55', 'completed'),
  record('manual:c', 'bare', '10:00', '10:50', 'completed'),
];
// The ledger is in IndexedDB.
async function seedLedger() {
  const records = JSON.parse(localStorage.getItem('foot-ledger') || 'null');
  localStorage.removeItem('foot-ledger');
  if (!records) return;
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

async function openView(browser, view, ledger = [], screen = 'desktop1600') {
  const opened = await openApp(browser, {
    viewport: VIEWPORTS[screen], now: LATE, after: `(${seed})(); (${seedLedger})()`,
    storage: { 'day-planner-default-view': JSON.stringify(view), 'day-planner-jobo-enabled': 'true', 'foot-ledger': JSON.stringify(ledger) },
  });
  if (screen !== 'desktop1600') await opened.page.locator('[data-mobile-tab="timeline"]').click();
  await card(opened.page, 'next').waitFor();
  await settle(opened.page);
  return opened;
}
const card = (page, id) => page.locator(`[data-task-id="${id}"]`).filter({ visible: true }).first();
const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('day-planner-tasks')).map((t) => t.id));

for (const view of ['multi', 'one', 'jobo', 'day']) {
  test(`nothing lies over the Trash, and it takes a drop · ${view}`, async ({ browser }) => {
    const { context, page } = await openView(browser, view);
    await page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.clientWidth > 700 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = 1e6; });
    await settle(page);
    const from = await card(page, 'late').boundingBox();
    if (view !== 'day') await expect(page.locator('[data-refocus-timeline]')).toBeVisible();
    await page.mouse.move(from.x + 60, from.y + 14);
    await page.mouse.down();
    await page.mouse.move(from.x + 80, from.y + 30, { steps: 5 });
    const bin = page.locator('[data-drag-bin]');
    await expect(bin).toBeVisible();
    // It lay over the Trash and took the drop.
    await expect(page.locator('[data-refocus-timeline]')).toHaveCount(0);
    const at = await bin.boundingBox();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/foot-${view}.png` });
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 8 });
    // The last step only enters it; a held pointer keeps on sending.
    await page.mouse.move(at.x + at.width / 2 + 2, at.y + at.height / 2);
    await expect(bin).toHaveClass(/bg-red-600/);
    // The card in hand is the page's own, held at the point it was grabbed,
    // and the outline is on it, not beside it.
    const inHand = await page.locator('[data-drag-ghost]').boundingBox();
    const outline = page.locator('[data-drag-delete-outline]');
    await expect(outline).toBeVisible();
    const drawn = await outline.boundingBox();
    const pointer = { x: at.x + at.width / 2 + 2, y: at.y + at.height / 2 };
    for (const [got, want] of [[drawn.x + 4, pointer.x - 60], [drawn.y + 4, pointer.y - 14], [drawn.width - 8, from.width], [drawn.height - 8, from.height]]) {
      expect(Math.abs(got - want)).toBeLessThanOrEqual(2);
    }
    for (const [got, want] of [[drawn.x + 4, inHand.x], [drawn.y + 4, inHand.y], [drawn.width - 8, inHand.width], [drawn.height - 8, inHand.height]]) {
      expect(Math.abs(got - want)).toBeLessThanOrEqual(0.5);
    }
    await expect(page.locator('[data-drag-ghost]')).toContainText('late');
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/outline-${view}.png` });
    // Moved off, it is no longer to be deleted.
    await page.mouse.move(at.x - 60, at.y - 40, { steps: 4 });
    await expect(outline).toHaveCount(0);
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 4 });
    await page.mouse.move(pointer.x, pointer.y);
    await expect(outline).toBeVisible();
    await page.mouse.up();
    await expect.poll(() => saved(page)).not.toContain('late');
    await expect(bin).toHaveCount(0);
    await expect(page.locator('[data-drag-ghost]')).toHaveCount(0);
    await context.close();
  });
}

for (const view of ['multi', 'jobo', 'day']) {
  test(`the notes open on a completed card are not faded · ${view}`, async ({ browser }) => {
    const { context, page } = await openView(browser, view);
    const done = card(page, 'done');
    expect(await done.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.5');
    await done.locator('button[title="Notes & subtasks"]').first().click();
    const notes = done.getByText('Read me tomorrow');
    await expect(notes).toBeVisible();
    await expect.poll(() => notes.evaluate((el) => { let o = 1; for (let n = el; n; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; })).toBe(1);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/notes-${view}.png` });
    await context.close();
  });
}

for (const [view, screen] of [['multi', 'desktop1600'], ['day', 'desktop1600'], ['week', 'desktop1600'], ['grid', 'phone375']]) {
  test(`a finished task's recorded session holds its notes · ${view} · ${screen}`, async ({ browser }) => {
    const { context, page } = await openView(browser, view, RECORDS, screen);
    const session = page.locator('[data-jobo-past-do="manual:b"]').filter({ visible: true }).first();
    await session.waitFor();
    // A scroll of the timeline closes the popup, so it is in view first.
    await session.scrollIntoViewIfNeeded();
    await settle(page);
    await session.click();
    const details = page.locator('[data-jobo-past-do-details]');
    await expect(details).toContainText('Copy this over');
    // Its popup stays on the screen, notes and all.
    const box = await details.boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(VIEWPORTS[screen].height);
    expect(box.x + box.width).toBeLessThanOrEqual(VIEWPORTS[screen].width);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/session-${view}.png` });
    // Written there, it is the task's note.
    await details.getByText('Copy this over').click();
    await details.locator('textarea').first().fill('Copied');
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('day-planner-tasks')).find((t) => t.id === 'worked').notes)).toBe('Copied');
    // A task with none offers them, closed.
    await page.locator('[data-jobo-past-do="manual:c"]').filter({ visible: true }).first().click();
    await expect(details.locator('textarea')).toHaveCount(0);
    await details.locator('[data-jobo-past-do-add-notes]').click();
    await expect(details.locator('[data-jobo-past-do-notes]')).toBeVisible();
    await context.close();
  });
}

const LAST_DO = [
  createDoRecord({ id: 'manual:n', taskId: 'noon', title: 'noon', source: 'manual', progress: 'partial', timing: 'timed', date: '2026-07-02', startTime: '12:00', endDate: '2026-07-02', endTime: '13:00', planSnapshot: null, createdAt: AT, updatedAt: AT, observedAt: AT }),
  ...['l', 'm'].map((id, i) => createDoRecord({ id: `manual:${id}`, taskId: 'late', title: 'late', source: 'manual', progress: 'partial', timing: 'timed', date: '2026-07-02', startTime: `23:${20 + 10 * i}`, endDate: '2026-07-02', endTime: '23:59', planSnapshot: null, createdAt: AT, updatedAt: AT, observedAt: AT })),
];
const scrollDown = (page) => page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.clientWidth > 300 && e.clientHeight > 300 && /auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = 1e6; });

for (const [view, side] of [['multi', 0], ['one', 0], ['day', 0], ['multi', 1], ['day', 1], ['one', 1], ['jobo', 1]]) {
  test(`the last cards of the last column are clear of the Add buttons · ${view} · ${side ? 'side by side' : 'alone'}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      // Six in the morning: DAY's last column runs to midnight.
      viewport: VIEWPORTS.desktop1600, now: new Date(Date.UTC(2026, 6, 2, 12, 0)),
      storage: { 'day-planner-default-view': JSON.stringify(view), 'day-planner-jobo-enabled': 'true', 'foot-ledger': JSON.stringify(view === 'jobo' ? LAST_DO : []) },
      after: `(${(last, two) => {
        const task = (id, startTime, duration) => ({ id, title: id, date: last, startTime, duration, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] });
        localStorage.setItem('day-planner-tasks', JSON.stringify([task('noon', '16:30', 30), task('late', '23:20', 40), ...(two ? [task('night', '23:30', 30)] : [])]));
      }})('${view === 'multi' ? '2026-07-04' : '2026-07-02'}', ${side}); (${seedLedger})()`,
    });
    const at = (id) => (view === 'jobo' ? page.locator(`[data-jobo-record="manual:${id[0] === 'n' && id !== 'noon' ? 'm' : id[0]}"]`).first() : card(page, id));
    await at('late').waitFor({ state: 'attached' });
    await settle(page);
    const wide = (await at('noon').boundingBox()).width;
    await scrollDown(page);
    await settle(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/fabs-${view}-${side}.png` });
    const fabs = await page.locator('button.fixed.w-14.h-14').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    expect(fabs).toHaveLength(2);
    for (const id of side ? ['late', 'night'] : ['late']) {
      const box = await at(id).boundingBox();
      expect(box.width, id).toBeGreaterThan(100);
      for (const f of fabs) expect(box.x + box.width, `${id} is under a button`).toBeLessThanOrEqual(f.left);
    }
    // A card higher up keeps the column's width.
    if (!side) expect(wide).toBeGreaterThan((await at('late').boundingBox()).width + 75);
    // The notes, which could not be reached (#2668).
    const notes = at('late').locator(view === 'jobo' ? '[data-jobo-notes-toggle]' : 'button[title="Notes & subtasks"]').first();
    if (!await notes.count()) await at('late').locator('.task-menu-container').first().click();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/fabs-${view}-${side}-menu.png` });
    // Whole on the screen where it is, with nothing over it: Playwright's own
    // click would scroll what a person cannot.
    const spot = await notes.boundingBox();
    expect(await notes.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
    if (await page.locator('[data-card-menu] > div').count()) {
      const menu = await page.locator('[data-card-menu] > div').boundingBox();
      expect(menu.y + menu.height).toBeLessThanOrEqual(1000);
    }
    await page.mouse.click(spot.x + spot.width / 2, spot.y + spot.height / 2);
    await expect(at('late').locator('textarea').first()).toBeVisible();
    await expect(page.locator('[data-card-menu] > div')).toHaveCount(0);
    await context.close();
  });
}

// DAY shows 8 hours a column and does not scroll: a panel past its edge was
// cut, its subtasks out of reach.
for (const [screen, height] of [['desktop1600', 1000], ['desktop1600', 640]]) {
  test(`a card's notes open whole inside the column · ${screen} · ${height}px high`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: { ...VIEWPORTS[screen], height }, now: new Date(Date.UTC(2026, 6, 2, 12, 0)), storage: { 'day-planner-default-view': '"day"' },
      after: () => {
        const task = (id, startTime, duration, notes = '') => ({ id, title: id, date: '2026-07-02', startTime, duration, isAllDay: false, color: 'bg-blue-500', completed: false, notes, subtasks: [] });
        localStorage.setItem('day-planner-tasks', JSON.stringify([
          task('early', '08:15', 30), task('noon', '12:30', 30), task('mid', '18:00', 45), task('evening', '20:15', 30), task('ten', '22:00', 30),
          task('last', '23:15', 45), task('long', '00:15', 450, 'line\n'.repeat(60)),
        ]));
      },
    });
    await card(page, 'ten').waitFor();
    await settle(page);
    const top = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.sticky.top-0')].filter((e) => e.clientWidth > 500).map((e) => e.getBoundingClientRect().bottom)));
    for (const id of ['early', 'noon', 'mid', 'evening', 'ten', 'last', 'long']) {
      const on = card(page, id);
      // The last one is narrow, beside the Add buttons: its icons are in its menu.
      if (await on.locator('[data-card-menu]').count()) await on.locator('[data-card-menu]').click();
      await on.locator('button[title="Notes & subtasks"]').first().click();
      const panel = page.locator('[data-card-notes]').filter({ visible: true }).first();
      await panel.waitFor();
      const box = await panel.boundingBox();
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/room-${screen}-${height}-${id}.png` });
      expect(box.y, `${id}: under the header`).toBeGreaterThanOrEqual(top - 1);
      expect(box.y + box.height, `${id}: past the foot`).toBeLessThanOrEqual(height - 30);
      expect(box.height, id).toBeGreaterThan(200);
      // The last field can be reached.
      const field = panel.locator('input').last();
      await field.scrollIntoViewIfNeeded();
      const at = await field.boundingBox();
      expect(at.y + at.height, `${id}: its last field`).toBeLessThanOrEqual(box.y + box.height + 1);
      // A card that fills the column keeps its title in sight.
      if (id === 'long' && height === 1000) expect(box.y).toBeGreaterThan((await on.boundingBox()).y + 60);
      await page.keyboard.press('Escape');
      await page.mouse.click(5, height / 2);
      await expect(panel).toHaveCount(0);
    }
    await context.close();
  });
}

// The card in hand is the page's own copy, whichever list it came from: it
// follows the pointer, takes no drop itself, and goes with the drop.
test('an Inbox card is carried to the timeline and dropped there', async ({ browser }) => {
  const { context, page } = await openView(browser, 'multi');
  await page.mouse.click(254, 102);
  await settle(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-open.png` });
  const row = await page.locator('[draggable="true"]').evaluateAll((els) => els.map((e) => ({ ...e.getBoundingClientRect().toJSON(), text: e.innerText })).find((r) => r.right < 345 && r.width > 200 && r.top > 120 && r.bottom < 900));
  const before = (await saved(page)).length;
  await page.mouse.move(row.x + 120, row.y + 6);
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 8 });
  await page.mouse.move(702, 400);
  const inHand = await page.locator('[data-drag-ghost]').boundingBox();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/inbox-drag.png` });
  expect(Math.abs(inHand.x + 120 - 702)).toBeLessThanOrEqual(2);
  // Held by its top edge, which is where the task starts.
  expect(Math.abs(inHand.y - 400)).toBeLessThanOrEqual(2);
  await page.mouse.up();
  await expect(page.locator('[data-drag-ghost]')).toHaveCount(0);
  await expect.poll(async () => (await saved(page)).length).toBe(before + 1);
  await context.close();
});
