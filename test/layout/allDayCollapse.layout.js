// The all-day section's label is its collapse toggle in DAY and in MULTI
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

for (const view of ['day', 'multi']) {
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
    const other = view === 'day' ? 'multi' : 'day';
    expect(await page.evaluate((v) => localStorage.getItem(`day-planner-${v}-all-day-collapsed`), other)).not.toBe('true');
    await context.close();
  });
}
