// Aspire's notebook (#1686), measured: the dialog stays on the screen, the two
// pages stand side by side on the desktop and one over the other on a phone,
// and a line holds all of its text however long the wish, in every language's
// headings. A line is a textarea sized to its content (AspireModal's
// NotebookLine): left at one row, a long wish showed its first line only.
//
// It also writes: a wish typed on the blank line is a row after Enter, with a
// new blank line under it, and it is still there after a reload.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, LOCALES, openApp, settle } from './app.js';

const NOW = new Date(2026, 11, 16, 9, 0);
const LONG = 'Be strong enough to hike hut to hut through the Dolomites with my children and their children when I am sixty, and to enjoy every single day of it';
const AT = '2026-12-01T00:00:00.000Z';
const row = (id, kind, text, order) => ({ id, kind, text, order, createdAt: AT, updatedAt: AT });
const SEEDED = {
  w1: row('w1', 'wish', 'Become a published author', 1),
  w2: row('w2', 'wish', LONG, 2),
  m1: row('m1', 'motto', 'Place the next stone well', 1),
};
const STORAGE = {
  'day-planner-aspire-enabled': 'true',
  'day-planner-goals-projects-enabled': 'true',
  'day-planner-wishes': JSON.stringify(SEEDED),
};

async function openNotebook(browser, screen, locale = 'en', storage = STORAGE) {
  const viewport = VIEWPORTS[screen];
  const { context, page } = await openApp(browser, { viewport, locale, now: NOW, storage });
  if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="goals"]').click();
  else await page.locator('[data-space-switcher] button').nth(1).click();
  await page.locator('[data-aspire-fab]').click();
  await page.locator('[data-aspire-modal] [role="dialog"]').waitFor();
  await settle(page);
  return { context, page, viewport };
}

const measure = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const dialog = document.querySelector('[data-aspire-modal] [role="dialog"]');
  const pages = Object.fromEntries([...dialog.querySelectorAll('[data-notebook-page]')].map((el) => [el.dataset.notebookPage, box(el)]));
  const lines = [...dialog.querySelectorAll('[data-notebook-line] textarea')].map((el) => ({
    id: el.closest('[data-notebook-line]').dataset.notebookLine,
    kind: el.closest('[data-notebook-page]').dataset.notebookPage,
    ...box(el),
    clipped: el.scrollHeight - el.clientHeight,
    wide: el.scrollWidth - el.clientWidth,
    rows: Math.round(el.clientHeight / 36),
  }));
  const headings = [...dialog.querySelectorAll('h3')].map((el) => ({ ...box(el), wide: el.scrollWidth - el.clientWidth }));
  return { dialog: box(dialog), pages, lines, headings, vw: window.innerWidth, vh: window.innerHeight };
});

for (const screen of ['phone375', 'desktop1600']) {
  test(`the notebook holds every line whole, ${screen}`, async ({ browser }) => {
    const { context, page, viewport } = await openNotebook(browser, screen);
    const m = await measure(page);

    expect(m.dialog.left).toBeGreaterThanOrEqual(0);
    expect(m.dialog.right).toBeLessThanOrEqual(m.vw);
    expect(m.dialog.top).toBeGreaterThanOrEqual(0);
    expect(m.dialog.bottom).toBeLessThanOrEqual(m.vh);

    if (viewport.layout === 'phone') {
      expect(m.pages.motto.top).toBeGreaterThanOrEqual(m.pages.wish.bottom - 1);
    } else {
      expect(m.pages.motto.left).toBeGreaterThanOrEqual(m.pages.wish.right - 1);
      expect(Math.abs(m.pages.motto.top - m.pages.wish.top)).toBeLessThanOrEqual(1);
    }

    expect(m.lines.map((l) => `${l.kind}:${l.id}`)).toEqual(['wish:w1', 'wish:w2', 'wish:new', 'motto:m1', 'motto:new']);
    for (const line of m.lines) {
      expect(line.clipped, `line ${line.id} is cut off`).toBeLessThanOrEqual(1);
      expect(line.wide, `line ${line.id} runs past its page`).toBeLessThanOrEqual(1);
      expect(line.left).toBeGreaterThanOrEqual(m.pages[line.kind].left);
      expect(line.right).toBeLessThanOrEqual(m.pages[line.kind].right + 1);
    }
    // The long wish wraps onto more ruled lines; a short one keeps to one.
    expect(m.lines.find((l) => l.id === 'w2').rows).toBeGreaterThan(1);
    expect(m.lines.find((l) => l.id === 'w1').rows).toBe(1);
    // No line stands on another.
    const wishes = m.lines.filter((l) => l.kind === 'wish');
    for (let i = 1; i < wishes.length; i++) expect(wishes[i].top).toBeGreaterThanOrEqual(wishes[i - 1].bottom - 1);
    await context.close();
  });
}

test('a wish written on the blank line is kept, with a new blank line under it', async ({ browser }) => {
  const { context, page } = await openNotebook(browser, 'desktop1600', 'en', { ...STORAGE, 'day-planner-wishes': '{}' });
  const blank = page.locator('[data-notebook-page="wish"] [data-notebook-line="new"] textarea');
  await blank.fill('Speak Italian with my grandmother');
  await blank.press('Enter');
  const lines = page.locator('[data-notebook-page="wish"] [data-notebook-line] textarea');
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toHaveValue('Speak Italian with my grandmother');
  await expect(lines.nth(1)).toHaveValue('');
  // Enter leaves the cursor on the blank line, for the next wish.
  await expect(lines.nth(1)).toBeFocused();

  // Emptied, a line is removed.
  await lines.nth(1).fill('A second wish');
  await lines.nth(1).press('Enter');
  await expect(lines).toHaveCount(3);
  await lines.nth(1).fill('');
  await lines.nth(1).blur();
  await expect(lines).toHaveCount(2);

  await page.reload();
  await page.locator('[data-space-switcher] button').nth(1).click();
  await page.locator('[data-aspire-fab]').click();
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toHaveValue('Speak Italian with my grandmother');
  await context.close();
});

test('the page headings fit in every language, on a phone', async ({ browser }) => {
  for (const locale of LOCALES) {
    const { context, page } = await openNotebook(browser, 'phone375', locale);
    const m = await measure(page);
    expect(m.headings).toHaveLength(2);
    for (const h of m.headings) {
      expect(h.wide, `${locale}: a heading is cut off`).toBeLessThanOrEqual(1);
      expect(h.right, `${locale}: a heading leaves the dialog`).toBeLessThanOrEqual(m.dialog.right);
    }
    await context.close();
  }
});
