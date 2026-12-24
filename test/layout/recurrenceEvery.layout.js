// The Repeat popover's "Every [N] [period]" row: the spacing no preset has
// (every 3 months, every 10 days). It sits under the weekday grid, inside the
// popover and the screen, its number and its period side by side, on the
// desktop's form and the phone's, in every language.
import { test, expect } from '@playwright/test';
import { VIEWPORTS, LOCALES, openApp, settle } from './app.js';

// Thursday 24 December: a new task's day, so "monthly" is on the 24th.
const NOW = new Date(2026, 11, 24, 9, 0);

const measure = (page) => page.evaluate(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const picker = document.querySelector('[data-recurrence-picker]');
  const row = picker.querySelector('[data-recurrence-every]');
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    picker: rect(picker), row: rect(row),
    count: rect(row.querySelector('[data-recurrence-every-count]')),
    unit: rect(row.querySelector('[data-recurrence-every-unit]')),
    spills: picker.scrollWidth > picker.clientWidth,
  };
});

function expectInPlace(m) {
  expect(m.spills, 'the popover scrolls sideways').toBe(false);
  expect(m.picker.left).toBeGreaterThanOrEqual(0);
  expect(m.picker.top).toBeGreaterThanOrEqual(0);
  expect(m.picker.right).toBeLessThanOrEqual(m.viewport.width);
  expect(m.picker.bottom).toBeLessThanOrEqual(m.viewport.height);
  for (const box of [m.row, m.count, m.unit]) {
    expect(box.left).toBeGreaterThanOrEqual(m.picker.left);
    expect(box.right).toBeLessThanOrEqual(m.picker.right);
    expect(box.top).toBeGreaterThanOrEqual(m.picker.top);
    expect(box.bottom).toBeLessThanOrEqual(m.picker.bottom);
  }
  expect(m.count.right).toBeLessThanOrEqual(m.unit.left);
  // The period keeps room for its word.
  expect(m.unit.right - m.unit.left).toBeGreaterThanOrEqual(70);
}

async function openPicker(browser, viewport, locale = 'en') {
  const opened = await openApp(browser, { viewport, locale, now: NOW, storage: { 'day-planner-default-view': '"day"' } });
  const { page } = opened;
  if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="timeline"]').click();
  await settle(page);
  // The shortcut is not taken until the app has loaded its data.
  await expect(async () => {
    if (!(await page.locator('[data-repeat-trigger]').count())) await page.keyboard.press('n');
    await expect(page.locator('[data-repeat-trigger]')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await page.locator('[data-repeat-trigger]').click();
  await expect(page.locator('[data-recurrence-every]')).toBeVisible();
  return opened;
}

for (const name of ['desktop1600', 'phone375']) {
  test(`every 3 months is set from the row, and the form says so · ${name}`, async ({ browser }) => {
    const { context, page } = await openPicker(browser, VIEWPORTS[name]);
    const count = page.locator('[data-recurrence-every-count]');
    const unit = page.locator('[data-recurrence-every-unit]');
    const trigger = page.locator('[data-repeat-trigger]');

    // Nothing repeats yet: the number waits for a period.
    await expect(count).toBeDisabled();
    expectInPlace(await measure(page));

    await unit.selectOption('month');
    await expect(trigger).toHaveText('Monthly on the 24th');
    await count.fill('3');
    await expect(trigger).toHaveText('Every 3 months on the 24th');
    await expect(unit.locator('option:checked')).toHaveText('months');
    expectInPlace(await measure(page));

    // Another period takes its day from the task's date, and keeps the number.
    await unit.selectOption('day');
    await expect(trigger).toHaveText('Every 3 days');
    await count.fill('2');
    await unit.selectOption('week');
    await expect(trigger).toHaveText('Every 2 weeks on Thu');

    // A preset is every 1 of its period again.
    await page.locator('[data-recurrence-picker] button', { hasText: 'Every day' }).click();
    await trigger.click();
    await expect(count).toHaveValue('1');
    await context.close();
  });
}

for (const locale of LOCALES) {
  test(`the row keeps inside the popover and the screen · ${locale} · phone375`, async ({ browser }) => {
    const { context, page } = await openPicker(browser, VIEWPORTS.phone375, locale);
    await page.locator('[data-recurrence-every-unit]').selectOption('month');
    await page.locator('[data-recurrence-every-count]').fill('3');
    expectInPlace(await measure(page));
    await context.close();
  });
}
