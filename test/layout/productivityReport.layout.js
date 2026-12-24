// The Weekly Review's productivity report: a link on the review's first page
// opens it in the sheet's place, with the period, the Markdown and Copy all
// inside the sheet and the screen, in every language; Copy puts the Markdown
// on the clipboard; Back returns to the review.
import { test, expect } from '@playwright/test';
import { VIEWPORTS, LOCALES, openApp, settle } from './app.js';

// Thursday 24 December, 10:00.
const NOW = new Date(2026, 11, 24, 10, 0);

const TASKS = [
  { id: 'rep-1', title: 'Write the launch brief', date: '2026-12-22', startTime: '09:00', duration: 60, completed: true, color: 'bg-blue-500' },
  { id: 'rep-2', title: 'Review the budget', date: '2026-12-23', startTime: '11:00', duration: 45, completed: false, color: 'bg-blue-500' },
  { id: 'rep-3', title: 'Plan the offsite', date: '2026-12-16', startTime: '11:00', duration: 30, completed: true, color: 'bg-blue-500' },
];
const STORAGE = {
  'day-planner-default-view': '"day"',
  'day-planner-tasks': JSON.stringify(TASKS),
  'day-planner-recurring-tasks': '[]',
};

async function openReport(browser, viewport, locale = 'en') {
  const opened = await openApp(browser, { viewport, locale, now: NOW, storage: STORAGE });
  const { page, context } = opened;
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('[data-glance-fab="weeklyReview"]').click();
  await page.locator('[data-open-productivity-report]').click();
  await expect(page.locator('[data-productivity-report]')).toBeVisible();
  await settle(page);
  return opened;
}

const measure = (page) => page.evaluate(() => {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const panel = document.querySelector('[data-productivity-report]');
  const text = panel.querySelector('[data-report-text]');
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    panel: rect(panel),
    text: rect(text),
    copy: rect(panel.querySelector('[data-report-copy]')),
    hint: rect(panel.querySelector('[data-report-hint]')),
    back: rect(panel.querySelector('[data-report-back]')),
    periods: [...panel.querySelectorAll('[data-report-period]')].map((el) => ({ ...rect(el), clipped: el.scrollWidth > el.clientWidth })),
    textHeight: text.clientHeight,
  };
});

function expectInPlace(m) {
  const boxes = [m.text, m.copy, m.hint, m.back, ...m.periods];
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(m.panel.left);
    expect(box.right).toBeLessThanOrEqual(m.panel.right + 0.5);
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(m.viewport.height);
  }
  // Top to bottom: back, the periods, the text, then Copy.
  expect(m.back.bottom).toBeLessThanOrEqual(m.periods[0].top);
  expect(m.periods[0].bottom).toBeLessThanOrEqual(m.text.top);
  expect(m.text.bottom).toBeLessThanOrEqual(m.copy.top);
  expect(m.copy.right).toBeLessThanOrEqual(m.hint.left);
  // The periods stand side by side, none cut, and the text has room to read.
  expect(m.periods).toHaveLength(3);
  for (let i = 1; i < m.periods.length; i++) expect(m.periods[i - 1].right).toBeLessThanOrEqual(m.periods[i].left);
  for (const p of m.periods) expect(p.clipped, 'a period label is cut').toBe(false);
  expect(m.textHeight).toBeGreaterThanOrEqual(200);
}

for (const name of ['desktop1600', 'phone375']) {
  test(`the report lists the period's tasks and is copied as Markdown · ${name}`, async ({ browser }) => {
    const { context, page } = await openReport(browser, VIEWPORTS[name]);
    const text = page.locator('[data-report-text]');
    expectInPlace(await measure(page));

    await expect(text).toHaveValue(/^# Productivity report\n/);
    await expect(text).toHaveValue(/- Scheduled tasks done: 1 of 2 \(50%\)/);
    await expect(text).toHaveValue(/- \[x\] Write the launch brief · 1h/);
    await expect(text).toHaveValue(/- \[ \] Review the budget · 45m/);
    await expect(text).not.toHaveValue(/Plan the offsite/);

    await page.locator('[data-report-copy]').click();
    await expect(page.locator('[data-report-copy]')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await text.inputValue());

    // Last week (Monday 14 to Sunday 20, weeks starting on the app's default
    // day or Monday alike) holds the offsite and not this week's tasks.
    await page.locator('[data-report-period="lastWeek"]').click();
    await expect(text).toHaveValue(/- \[x\] Plan the offsite/);
    await expect(text).not.toHaveValue(/launch brief/);
    await expect(page.locator('[data-report-copy]')).toHaveText('Copy');

    await page.locator('[data-report-back]').click();
    await expect(page.locator('[data-productivity-report]')).toHaveCount(0);
    await expect(page.locator('[data-open-productivity-report]')).toBeVisible();
    await context.close();
  });
}

for (const locale of LOCALES) {
  test(`the report keeps inside the sheet and the screen · ${locale} · phone375`, async ({ browser }) => {
    const { context, page } = await openReport(browser, VIEWPORTS.phone375, locale);
    expectInPlace(await measure(page));
    await context.close();
  });
  test(`the report keeps inside the sheet and the screen · ${locale} · desktop1600`, async ({ browser }) => {
    const { context, page } = await openReport(browser, VIEWPORTS.desktop1600, locale);
    expectInPlace(await measure(page));
    await context.close();
  });
}
