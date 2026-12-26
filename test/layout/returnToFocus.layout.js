// Focus from the calendar and back (#2629), driven and measured: the current
// task's menu starts a session, "Pause and go to calendar" leaves it, and the
// pill that brings it back meets none of the round buttons, the toast slot or
// the screen's edges, in the language with the longest words and in English.
// A hyperGLANCE session left goes on from the time it had.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  tasks.push(
    { id: 'now-task', title: 'Short task', date: day, startTime: '10:00', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
    { id: 'later-task', title: 'Later task', date: day, startTime: '14:00', duration: 60, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] },
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}
// Twenty minutes left in the task: less than Focus Mode used to ask for.
// In the page's own zone (playwright.config.js), whatever the runner's is.
const now = new Date('2026-07-02T10:40:00-06:00');
const openMenu = (page, id) => page.locator(`[data-task-id="${id}"][data-ctx-menu], [data-task-id="${id}"]`).first().dispatchEvent('contextmenu', { clientX: 200, clientY: 200, bubbles: true });

const VIEWS = ['multi', 'day', 'week', 'one'];
for (const view of VIEWS) {
  test(`the current task's menu starts a session, another's does not · ${view}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS.desktop1600, now, storage: { 'day-planner-default-view': `"${view}"` }, after: seed });
    await expect(page.locator('[data-task-id="now-task"]').first()).toBeAttached();
    await settle(page);
    await openMenu(page, 'later-task');
    await expect(page.locator('[data-ctx-rename]')).toBeVisible();
    await expect(page.locator('[data-start-focus]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await openMenu(page, 'now-task');
    await page.locator('[data-start-focus]').click();
    await expect(page.getByRole('button', { name: 'Start Focus Session' })).toBeVisible();
    await context.close();
  });
}

for (const screen of ['phone375', 'tablet1024', 'desktop1600']) {
  for (const locale of ['en', 'fr', 'uk']) {
    test(`a session is left and come back to · ${screen} · ${locale}`, async ({ browser }) => {
      const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], locale, now, storage: { 'day-planner-default-view': '"day"' }, after: seed });
      await settle(page);
      await page.locator('button:has(.lucide-target.animate-pulse)').first().click();
      await page.locator('button.bg-blue-600.w-full').click();
      const leave = page.locator('[data-leave-focus]');
      await expect(leave).toBeVisible();
      const l = await leave.boundingBox();
      const x = await page.locator('button:has(.lucide-x)').last().boundingBox();
      expect(l.x + l.width, 'the way out to the calendar clears the close button').toBeLessThanOrEqual(x.x);
      const phase = await page.locator('[data-focus-phase]').boundingBox();
      expect(l.y + l.height, 'and the phase under it').toBeLessThanOrEqual(phase.y);
      await leave.click();

      const pill = page.locator('[data-return-to-focus]');
      await expect(pill).toBeVisible();
      await expect(leave).toHaveCount(0);
      await settle(page);
      const problems = await page.evaluate(() => {
        const el = document.querySelector('[data-return-to-focus]');
        const p = el.getBoundingClientRect();
        const out = [];
        if (p.left < 0 || p.right > innerWidth || p.bottom > innerHeight) out.push('off screen');
        for (const b of document.querySelectorAll('button.rounded-full')) {
          if (b === el) continue;
          const r = b.getBoundingClientRect();
          const s = getComputedStyle(b);
          if (r.width < 40 || s.opacity === '0' || !b.checkVisibility()) continue;
          if (r.left < p.right && p.left < r.right && r.top < p.bottom && p.top < r.bottom) out.push(b.outerHTML.slice(0, 120));
        }
        // The slot of the toasts and the Refocus timeline pill, one line tall.
        const slotTop = innerHeight - (innerWidth < 721 ? 80 : 24) - 44;
        if (p.bottom > slotTop) out.push('over the toast slot');
        return out;
      });
      expect(problems).toEqual([]);
      if (locale === 'en') expect(await pill.locator('.truncate').evaluate((e) => e.scrollWidth <= e.clientWidth), 'the words are whole').toBe(true);

      await pill.click();
      await expect(leave).toBeVisible();
      await expect(pill).toHaveCount(0);
      await context.close();
    });
  }
}

test('Close and the way out are clear of the status bar', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: VIEWPORTS.phone375, now, storage: { 'day-planner-default-view': '"day"' }, after: seed });
  const BAR = 62; // an iPhone's
  await page.evaluate((px) => document.documentElement.style.setProperty('--dg-status-bar', `${px}px`), BAR);
  await settle(page);
  await page.locator('button:has(.lucide-target.animate-pulse)').first().click();
  await page.locator('button.bg-blue-600.w-full').click();
  const leave = await page.locator('[data-leave-focus]').boundingBox();
  const close = await page.locator('button:has(.lucide-x)').last().boundingBox();
  const phase = await page.locator('[data-focus-phase]').boundingBox();
  expect(leave.y).toBeGreaterThanOrEqual(BAR);
  expect(close.y).toBeGreaterThanOrEqual(BAR);
  expect(leave.y + leave.height).toBeLessThanOrEqual(phase.y);
  await context.close();
});

test('a completed task can be taken up again', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: VIEWPORTS.desktop1600, now, storage: { 'day-planner-default-view': '"day"' }, after: seed });
  await settle(page);
  await openMenu(page, 'now-task');
  await page.locator('[data-start-focus]').click();
  await page.getByRole('button', { name: 'Start Focus Session' }).click();
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await openMenu(page, 'now-task');
  await page.locator('[data-start-focus]').click();
  await page.getByRole('button', { name: 'Start Focus Session' }).click();
  await expect(page.locator('[data-leave-focus]')).toBeVisible();
  await context.close();
});

test('a hyperGLANCE session left goes on from the time it had, and a completed one opens again', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now, storage: { 'day-planner-default-view': '"day"' },
    after: () => {
      const id = 'hg-test';
      localStorage.setItem('day-planner-projects', JSON.stringify([{
        id, title: 'Study', createdAt: '2026-06-01T00:00:00.000Z', updatedAt: '2026-06-01T00:00:00.000Z',
        hyperglance: { enabled: true, isRecurring: false, scheduledDate: '2026-07-02', scheduledTime: '10:00', scheduledDuration: 180, createdAt: '2026-06-01T00:00:00.000Z', completions: [], color: '#4f46e5', icon: 'Brain' },
      }]));
      const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== '2026-07-02');
      tasks.push({ id: 'hg-task', title: 'Read chapter', projectId: id, date: '2026-07-02', startTime: '16:00', duration: 30, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] });
      localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
      localStorage.setItem('day-planner-goals-projects-enabled', 'true');
    },
  });
  await settle(page);
  const enter = page.locator('button[title="Start Focus Session"]').first();
  await enter.click();
  await page.getByRole('button', { name: 'Start hyperGLANCE' }).click();
  const timer = page.locator('.text-7xl');
  await page.clock.runFor(120_000);
  await expect(timer).toHaveText(/^2[23]:/);
  await page.getByRole('button', { name: 'End Session' }).click();
  await page.getByRole('button', { name: /come back/ }).click();
  await enter.click();
  await expect(timer).toHaveText(/^2[23]:/);

  // Every task done completes it; entered again it stays open.
  await page.getByRole('button', { name: 'Mark complete' }).last().click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('.line-through', { hasText: 'Study' }).first().dispatchEvent('contextmenu', { clientX: 300, clientY: 300, bubbles: true });
  await page.locator('[data-enter-hyperglance]').click();
  await page.getByRole('button', { name: 'Start hyperGLANCE' }).click();
  await expect(timer).toBeVisible();
  await page.clock.runFor(2000);
  await expect(timer).toBeVisible();
  await context.close();
});
