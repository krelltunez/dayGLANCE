// A busy frame (src/utils/busyFrames.js) in every view that draws frames: its
// band is hatched and no free slot is outlined in it, while an ordinary frame
// beside it is drawn as before. And a task dropped into it stays there.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const SHOTS = process.env.LAYOUT_SHOTS;

function seed() {
  const frame = (id, label, start, end, extra) => ({
    id, label, start, end, days: [0, 1, 2, 3, 4, 5, 6], color: 'bg-blue-200', enabled: true,
    tagAffinity: [], exceptions: {}, bufferMinutes: 5, energyLevel: 'medium', ...extra,
  });
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    { id: 'errand', title: 'Errand', date: '2026-07-02', startTime: '15:30', duration: 30, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  ]));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-day-windows', JSON.stringify({ '2026-07-02': { start: '07:00', stop: '22:00', lastModified: '2026-07-01T00:00:00.000Z' } }));
  localStorage.setItem('day-planner-gtd-frames', JSON.stringify([
    frame('job', 'Office', '09:00', '15:00', { busy: true }),
    frame('open', 'Deep work', '15:00', '18:00'),
  ]));
}

const open = (browser, screen, storage, now = new Date('2026-07-02T10:00:00-06:00')) => openApp(browser, { viewport: VIEWPORTS[screen], now, storage, after: seed });
const bands = (page) => page.evaluate(() => Object.fromEntries(['job', 'open'].map((id) => {
  const el = [...document.querySelectorAll(`[data-frame-band="${id}"]`)].find((e) => e.getClientRects().length);
  if (!el) return [id, null];
  return [id, {
    hatched: getComputedStyle(el).backgroundImage.includes('repeating-linear-gradient'),
    text: el.innerText,
    slots: [...el.parentElement.children].filter((n) => n !== el && getComputedStyle(n).borderTopStyle === 'dashed').length,
  }];
})));

const CASES = [
  { name: 'MULTI', screen: 'desktop1600', storage: { 'day-planner-default-view': '"multi"' } },
  { name: 'DAY', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'WEEK', screen: 'desktop1600', storage: { 'day-planner-default-view': '"week"' }, chips: true },
  { name: 'phone', screen: 'phone375', storage: { 'day-planner-mobile-default-view': '"grid"' }, tab: 'Timeline' },
];
for (const { name, screen, storage, tab, chips } of CASES) {
  test(`a busy frame is hatched and offers no slot · ${name}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, storage);
    if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.locator('[data-frame-band="job"]').first()).toBeAttached();
    await settle(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/busy-${name}.png` });
    const { job, open: free } = await bands(page);
    expect(job.hatched).toBe(true);
    expect(free.hatched).toBe(false);
    if (!chips) {
      expect(job.text).toBe('Office · Busy');
      expect(free.text).toBe('Deep work');
      expect(job.slots).toBe(0);
      expect(free.slots).toBeGreaterThan(0);
    }
    await context.close();
  });
}

// 07:00 to 22:00 less the six busy hours and the half-hour task.
for (const [screen, storage, tab] of [['desktop1600', { 'day-planner-default-view': '"multi"' }], ['phone375', { 'day-planner-mobile-default-view': '"grid"' }, 'Timeline']]) {
  test(`busy hours are not unblocked time · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, storage);
    if (tab) await page.getByRole('button', { name: tab, exact: true }).click();
    await settle(page);
    await expect(page.getByText('8h 30m', { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await context.close();
  });
}

test('the phone\'s LIST says Busy, not how much of it is free', async ({ browser }) => {
  const { context, page } = await open(browser, 'phone375', { 'day-planner-mobile-default-view': '"list"' });
  await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await expect(page.getByText('Office', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Busy', { exact: true }).first()).toBeVisible();
  // No stretch of it reads as free, and each is still a place to drop a task.
  const gaps = await page.locator('[data-gap-from]').evaluateAll((n) => n.map((g) => ({
    from: +g.dataset.gapFrom, to: +g.dataset.gapTo, busy: g.dataset.gapBusy === 'true', text: g.innerText,
  })));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/busy-LIST.png` });
  const inside = gaps.filter((g) => g.from < 900 && g.to > 540);
  expect(inside.length).toBeGreaterThan(0);
  for (const g of inside) {
    expect(g.busy).toBe(true);
    expect(g.to).toBeLessThanOrEqual(900);
    expect(g.text).not.toContain('free');
  }
  expect(gaps.filter((g) => g.from >= 900).every((g) => !g.busy)).toBe(true);
  await context.close();
});

for (const screen of ['desktop1600', 'phone375']) {
  test(`GLANCE lists a busy frame and says until when, not how much is free · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, {});
    await settle(page);
    const now = page.locator('[data-glance-now]').filter({ visible: true });
    await expect(now).toHaveCount(1);
    await now.scrollIntoViewIfNeeded();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/busy-GLANCE-${screen}.png` });
    await expect(now).toHaveAttribute('data-glance-now', 'busy');
    await expect(now).toContainText(/busy until (3:00|15:00)/);
    await expect(page.locator('[data-glance-frame-busy]').filter({ visible: true })).toHaveText('Busy');
    await context.close();
  });

  test(`the Day Dial hatches a busy frame · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen, {});
    await settle(page);
    await page.locator(screen === 'phone375' ? 'button[aria-label="Day Dial"]' : 'button[title="Calendar day (O)"]').first().click();
    await expect(page.locator('[data-busy-frame]')).toHaveCount(1);
    await expect(page.locator('[data-dial-busy]')).toHaveText('Busy');
    await settle(page);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/busy-DIAL-${screen}.png` });
    await context.close();
  });
}

test('a task dropped into a busy frame stays where it was put', async ({ browser }) => {
  const { context, page } = await open(browser, 'desktop1600', { 'day-planner-default-view': '"multi"' });
  const card = page.locator('[data-task-id="errand"]').first();
  await expect(card).toBeAttached();
  await settle(page);
  await card.scrollIntoViewIfNeeded();
  const band = await page.locator('[data-frame-band="job"]').first().boundingBox();
  const from = await card.boundingBox();
  const hour = band.height / 6;
  // Two hours up: 13:30, inside the busy frame.
  const x = from.x + 60;
  const y = from.y + 6;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - hour / 2, { steps: 5 });
  await page.mouse.move(x, y - hour * 2, { steps: 10 });
  await page.mouse.up();
  const start = () => page.evaluate(() => JSON.parse(localStorage.getItem('day-planner-tasks')).find((t) => t.id === 'errand')?.startTime);
  await expect.poll(start).not.toBe('15:30');
  const at = await start();
  expect(at >= '13:00' && at <= '14:00', at).toBe(true);
  await context.close();
});

test('a busy frame\'s menu does not offer to schedule into it', async ({ browser }) => {
  const { context, page } = await open(browser, 'desktop1600', { 'day-planner-default-view': '"day"' });
  await settle(page);
  await page.locator('[data-frame-band="job"]').first().click({ button: 'right', position: { x: 200, y: 60 } });
  await expect(page.getByText('Adjust time')).toBeVisible();
  await expect(page.getByText('Manually schedule')).toHaveCount(0);
  await context.close();
});
