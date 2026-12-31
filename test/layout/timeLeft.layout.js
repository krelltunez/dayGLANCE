// The countdown on tasks (#2696): "42m left" on the one running, "in 1h 12m"
// on the next one today, and nothing on the rest; in every view that draws
// cards, whole and inside its card, and in GLANCE.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const SHOTS = process.env.LEFT_SHOTS;
function seed() {
  const day = '2026-07-02';
  const task = (id, title, startTime, duration, color, extra) => ({ id, title, date: day, startTime, duration, color, isAllDay: false, completed: false, notes: '', subtasks: [], ...extra });
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    task('done', 'Morning review', '08:00', 30, 'bg-teal-600', { completed: true }),
    task('run', 'Write the quarterly report', '09:30', 90, 'bg-blue-600', { projectId: 'left-project' }),
    task('next', 'Design review with the team', '11:30', 60, 'bg-gray-600', { imported: true, importSource: 'file', calendarName: 'Work', location: 'Meeting room 4' }),
    task('later', 'Plan the workshop', '14:00', 90, 'bg-purple-600'),
  ]));
  const projects = JSON.parse(localStorage.getItem('day-planner-projects') || '[]');
  localStorage.setItem('day-planner-projects', JSON.stringify([...projects, { id: 'left-project', title: 'Quarterly report for the whole department', color: 'bg-blue-500', status: 'active' }]));
  for (const k of ['recurring-tasks', 'unscheduled']) localStorage.setItem(`day-planner-${k}`, '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-goals-projects-enabled', 'true');
}
const desktop = (view) => ({ 'day-planner-default-view': JSON.stringify(view), 'day-planner-jobo-enabled': 'true' });
const phone = (view) => ({ 'day-planner-mobile-default-view': JSON.stringify(view), 'day-planner-jobo-enabled': 'true' });
const NOW = new Date(Date.UTC(2026, 6, 2, 16, 18)); // 10:18 in Denver
const card = (id) => `[data-task-id="${id}"]`;
const sched = (id) => `[data-sched-task="${id}"]`;
const CASES = [
  { name: 'DAY', screen: 'desktop1600', storage: desktop('day'), at: card },
  { name: 'MULTI', screen: 'desktop1600', storage: desktop('multi'), at: card },
  { name: 'ONE', screen: 'desktop1600', storage: desktop('one'), at: card },
  { name: 'JOBO', screen: 'desktop1600', storage: desktop('jobo'), at: card },
  { name: 'SCHED', screen: 'desktop1600', storage: desktop('sched'), at: sched },
  { name: 'phone GRID', screen: 'phone375', storage: phone('grid'), at: card },
  { name: 'phone JOBO', screen: 'phone375', storage: phone('jobo'), at: card },
  { name: 'phone SCHED', screen: 'phone375', storage: phone('sched'), at: sched },
];

for (const c of CASES) {
  // In French too, whose words are longer: "Reste 42min", "dans 1h 12min".
  for (const locale of ['en', 'fr']) {
    test(`the running and the next task say so · ${c.name} · ${locale}`, async ({ browser }) => {
      const { context, page } = await openApp(browser, { viewport: VIEWPORTS[c.screen], now: NOW, locale, storage: c.storage, after: seed });
      if (VIEWPORTS[c.screen].layout === 'phone') await page.locator('[data-mobile-tab="timeline"]').click();
      await page.locator(c.at('run')).first().waitFor();
      await settle(page);
      const read = (id) => page.evaluate((selector) => {
        const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length && e.querySelector('[data-card-head], span'));
        el.scrollIntoView({ block: 'center' });
        const left = el.querySelector('[data-time-left]');
        if (!left) return null;
        const box = (e) => e.getBoundingClientRect();
        const [r, l] = [box(el), box(left)];
        const hit = document.elementFromPoint(l.right - 3, l.top + l.height / 2);
        return {
          kind: left.dataset.timeLeft, text: left.textContent.replace(/\s+/g, ' ').replace(/^[\s·]+/, ''),
          inside: l.left >= r.left && l.right <= r.right && l.bottom <= r.bottom, lines: Math.round(l.height / 16), seen: el.contains(hit),
        };
      }, c.at(id));
      const words = locale === 'en' ? { run: '42m left', next: 'in 1h 12m' } : { run: 'Reste 42 min', next: 'dans 1 h 12 min' };
      expect(await read('run')).toEqual({ kind: 'running', text: words.run, inside: true, lines: 1, seen: true });
      if (c.at === card) {
        // The project on a line of its own under the title, from the same
        // edge as the time under it.
        const lines = await page.evaluate((selector) => {
          const el = [...document.querySelectorAll(selector)].find((e) => e.getClientRects().length && e.querySelector('[data-card-head]'));
          const box = (e) => e.getBoundingClientRect();
          const chip = box([...el.querySelectorAll('button')].find((b) => b.textContent.startsWith('Quarterly report for')));
          const time = box(el.querySelector('[data-time-left]').parentElement);
          return { apart: time.top >= chip.bottom - 1, indent: chip.left - time.left };
        }, card('run'));
        expect(lines).toEqual({ apart: true, indent: 0 });
      }
      if (c.at === sched) {
        const [row, pill] = await Promise.all([page.locator(sched('run')), page.locator(`${sched('run')} [data-sched-project]`)].map((l) => l.first().boundingBox()));
        expect(pill.x + pill.width, 'the project stays in its card').toBeLessThanOrEqual(row.x + row.width);
        const time = await page.locator(`${sched('run')} [data-time-left]`).first().boundingBox();
        expect(pill.y, 'on a line of its own').toBeGreaterThanOrEqual(time.y + time.height - 1);
        expect(pill.width, 'and can be read').toBeGreaterThan(120);
      }
      expect(await read('next')).toEqual({ kind: 'next', text: words.next, inside: true, lines: 1, seen: true });
      expect(await read('later')).toBeNull();
      expect(await read('done')).toBeNull();
      await page.evaluate((selector) => document.querySelector(selector)?.scrollIntoView({ block: 'center' }), c.at('run'));
      if (SHOTS && locale === 'en') await page.screenshot({ path: `${SHOTS}/${c.name.replace(' ', '-')}.png` });
      await context.close();
    });
  }
}

for (const screen of ['desktop1600', 'phone375']) {
  test(`GLANCE counts in hours and minutes · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], now: NOW, storage: desktop('day'), after: seed });
    await page.locator('body').getByText('42m left').first().waitFor();
    // Unlike a card's, GLANCE's own list says it of every task to come.
    await expect(page.getByText('in 3h 42m')).toHaveCount(1);
    await expect(page.getByText(/in \d+ min/)).toHaveCount(0);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/glance-${screen}.png` });
    await context.close();
  });
}

// Just past midnight the task running is the night before's, drawn as its
// piece on today (ContinuationCard.jsx).
function seedNight() {
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    { id: 'night', title: 'Night train', date: '2026-07-01', startTime: '23:00', duration: 180, color: 'bg-blue-600', isAllDay: false, completed: false, notes: '', subtasks: [] },
  ]));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}
for (const c of CASES.filter((x) => ['MULTI', 'phone GRID', 'phone SCHED'].includes(x.name))) {
  test(`a task from the night before counts down to its end · ${c.name}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS[c.screen], now: new Date(Date.UTC(2026, 6, 2, 6, 8)), storage: c.storage, after: seedNight });
    if (VIEWPORTS[c.screen].layout === 'phone') await page.locator('[data-mobile-tab="timeline"]').click();
    await expect(page.locator(`${c.at('night')} [data-time-left="running"]`).filter({ visible: true }).first()).toHaveText('1h 52m left');
    await context.close();
  });
}

// The shortest card that shows the project: a quarter of an hour in MULTI.
test('the project fits in a 15-minute card · MULTI', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: VIEWPORTS.desktop1600, now: NOW, storage: desktop('multi'), after: seed });
  await page.evaluate(() => {
    const tasks = JSON.parse(localStorage.getItem('day-planner-tasks'));
    localStorage.setItem('day-planner-tasks', JSON.stringify(tasks.map((t) => (t.id === 'run' ? { ...t, duration: 15 } : t))));
  });
  await page.reload();
  await page.locator(`${card('run')} [data-card-meta]`).waitFor();
  await settle(page);
  await page.locator(card('run')).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const [box, meta] = await Promise.all([page.locator(card('run')).boundingBox(), page.locator(`${card('run')} [data-card-meta]`).boundingBox()]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/short.png`, clip: { x: box.x, y: box.y - 20, width: box.width, height: 90 } });
  expect(meta.y + meta.height).toBeLessThanOrEqual(box.y + box.height + 1);
  await context.close();
});
