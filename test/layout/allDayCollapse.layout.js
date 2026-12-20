// The all-day section's label is its collapse toggle in DAY, MULTI and ONE
// alike: "ALL DAY", in capitals, with a chevron; collapsed, the section draws
// counts (DayViewAllDaySection's GroupChips) in place of the cards, and each
// view remembers its own choice on the device.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  for (const [id, title] of [['adc-a', 'Pay the rent'], ['adc-b', 'Call the bank']]) {
    tasks.push({ id, title, date: day, isAllDay: true, startTime: null, duration: 30, color: 'bg-blue-500', completed: false, notes: '', subtasks: [] });
  }
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

// A card's title drawn in the all-day section (above the timeline's hours).
const cardShown = (page, title) => page.evaluate((text) => [...document.querySelectorAll('body *')]
  .some((n) => n.children.length === 0 && n.textContent.trim() === text && n.getClientRects().length > 0
    && n.getBoundingClientRect().top < 260), title);

const VIEWS = ['day', 'multi', 'one'];

for (const view of VIEWS) {
  test(`the all-day section collapses from its label · ${view.toUpperCase()}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
      storage: { 'day-planner-default-view': `"${view}"` }, after: seed,
    });
    const toggle = page.locator('[data-testid="all-day-collapse-toggle"]').filter({ visible: true });
    await expect(toggle).toHaveCount(1);
    await settle(page);
    expect(await toggle.innerText(), 'the label as DAY writes it').toBe('ALL DAY');
    expect(await toggle.locator('svg').count(), 'with its chevron').toBe(1);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await cardShown(page, 'Pay the rent')).toBe(true);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const count = page.locator('[data-testid="all-day-count"]').filter({ visible: true }).first();
    await expect(count).toBeVisible();
    await expect(count).toContainText('2');
    expect(await cardShown(page, 'Pay the rent'), 'the cards give way to a count').toBe(false);

    // Remembered on the device, per view.
    await page.reload();
    await expect(page.locator('[data-testid="all-day-collapse-toggle"]').filter({ visible: true })).toHaveAttribute('aria-expanded', 'false');
    for (const other of VIEWS.filter((v) => v !== view)) {
      expect(await page.evaluate((v) => localStorage.getItem(`day-planner-${v}-all-day-collapsed`), other), `${other} keeps its own`).not.toBe('true');
    }
    await context.close();
  });
}

// ONE draws DAY's all-day section over its one column, and still keeps its
// own choice: collapsed in ONE, DAY's section is open, and back again.
test('ONE and DAY each keep their own all-day choice', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0),
    storage: { 'day-planner-default-view': '"one"' }, after: seed,
  });
  const toggle = page.locator('[data-testid="all-day-collapse-toggle"]').filter({ visible: true });
  await page.locator('[data-one-view]').waitFor();
  await settle(page);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');

  await page.keyboard.press('2');
  await expect(page.locator('[data-one-view]')).toHaveCount(0);
  await expect(toggle, 'DAY is still open').toHaveAttribute('aria-expanded', 'true');
  expect(await cardShown(page, 'Pay the rent')).toBe(true);

  // Back to ONE by opening the app again (its default view here), so the
  // test does not lean on ONE's key.
  await page.reload();
  await page.locator('[data-one-view]').waitFor();
  await expect(toggle, 'ONE is still collapsed').toHaveAttribute('aria-expanded', 'false');
  await context.close();
});
