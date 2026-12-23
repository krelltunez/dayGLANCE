// JOBO's statistics panel steps between periods from inside the panel: an
// earlier and a later arrow either side of the period it names, by the tab's
// own period, in the desktop's dialog and the phone's sheet. The arrows never
// meet the label, the label is never cut, and All time has none.
import { test, expect } from '@playwright/test';
import { VIEWPORTS, LOCALES, openApp, settle } from './app.js';

// A Thursday. Under the rolling week it starts a week of its own (Jul 2-8),
// which holds no day already lived: the case the arrows are for.
const NOW = new Date(2026, 6, 2, 7, 0);
const STORAGE = {
  'day-planner-default-view': '"jobo"',
  'day-planner-mobile-default-view': '"jobo"',
  'day-planner-jobo-enabled': 'true',
  'day-planner-week-view-mode': '"rolling"',
};

const measure = (page) => page.evaluate(() => {
  const shown = (el) => el && el.getClientRects().length > 0;
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const row = [...document.querySelectorAll('[data-jobo-statistics-range]')].find(shown);
  if (!row) return null;
  const label = row.querySelector('p');
  const step = (name) => { const el = row.querySelector(`[data-jobo-statistics-step="${name}"]`); return shown(el) ? rect(el) : null; };
  return {
    text: label.textContent, row: rect(row), label: rect(label),
    cut: label.scrollWidth > label.clientWidth,
    previous: step('previous'), next: step('next'),
  };
});

async function openPanel(browser, viewport, locale = 'en') {
  const opened = await openApp(browser, { viewport, locale, now: NOW, storage: STORAGE });
  const { page } = opened;
  const phone = viewport.layout === 'phone';
  // The phone opens on GLANCE; JOBO is behind the Timeline tab.
  if (phone) await page.locator('[data-mobile-tab="timeline"]').click();
  const toggle = phone ? '[data-jobo-header-action="statistics"]' : '[data-jobo-statistics-toggle]';
  await page.locator(toggle).first().click();
  await expect(page.locator('[data-jobo-statistics-range]')).toBeVisible();
  await settle(page);
  return opened;
}

const tab = (page, scope) => page.locator(`[data-jobo-statistics-scope="${scope}"]`).click();
const press = (page, name) => page.locator(`[data-jobo-statistics-step="${name}"]`).click();
const label = (page) => page.locator('[data-jobo-statistics-range] p');

function expectApart(m) {
  expect(m.previous, 'an earlier arrow').not.toBeNull();
  expect(m.next, 'a later arrow').not.toBeNull();
  expect(m.cut, `"${m.text}" is cut`).toBe(false);
  expect(m.previous.left).toBeGreaterThanOrEqual(m.row.left);
  expect(m.previous.right).toBeLessThanOrEqual(m.label.left + 0.5);
  expect(m.label.right).toBeLessThanOrEqual(m.next.left + 0.5);
  expect(m.next.right).toBeLessThanOrEqual(m.row.right);
}

for (const name of ['desktop1600', 'phone375']) {
  test(`the arrows step by the tab's period, inside the panel · ${name}`, async ({ browser }) => {
    const { context, page } = await openPanel(browser, VIEWPORTS[name]);
    await expect(label(page)).toHaveText('Jul 2, 2026');
    await press(page, 'previous');
    await expect(label(page)).toHaveText('Jul 1, 2026');
    await press(page, 'next');
    await expect(label(page)).toHaveText('Jul 2, 2026');

    // The rolling week runs forward from today; one step back is the days
    // just before it, and the next a whole week further.
    await tab(page, 'week');
    await expect(label(page)).toHaveText('Jul 2, 2026 – Jul 8, 2026');
    await press(page, 'previous');
    await expect(label(page)).toHaveText('Jun 28, 2026 – Jul 4, 2026');
    expectApart(await measure(page));
    await press(page, 'previous');
    await expect(label(page)).toHaveText('Jun 21, 2026 – Jun 27, 2026');

    // The other tabs follow the panel's day, not the timeline's.
    await tab(page, 'month');
    await expect(label(page)).toHaveText('Jun 1, 2026 – Jun 30, 2026');
    await press(page, 'next');
    await expect(label(page)).toHaveText('Jul 1, 2026 – Jul 31, 2026');
    expectApart(await measure(page));

    await tab(page, 'allTime');
    const all = await measure(page);
    expect(all.previous).toBeNull();
    expect(all.next).toBeNull();
    await context.close();
  });
}

// The longest label is a week or a month across two dates; on the narrowest
// phone it has to fit between the arrows in every language.
for (const locale of LOCALES) {
  test(`a week's and a month's dates fit between the arrows · ${locale} · phone375`, async ({ browser }) => {
    const { context, page } = await openPanel(browser, VIEWPORTS.phone375, locale);
    for (const scope of ['week', 'month']) {
      await tab(page, scope);
      await press(page, 'previous');
      expectApart(await measure(page));
    }
    await context.close();
  });
}
