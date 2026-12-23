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
    textLeft: el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).paddingLeft),
    marks: [...el.closest('[data-notebook-line]').querySelectorAll('[data-notebook-mark]')].map(box),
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
    // One mark per written line, in the margin beside its FIRST ruled line,
    // and the text hangs clear of it: a wish on three lines reads as one.
    for (const line of m.lines) {
      expect(line.marks, `line ${line.id}`).toHaveLength(line.id === 'new' ? 0 : 1);
      for (const mark of line.marks) {
        expect(mark.right, `line ${line.id}: its text starts under its mark`).toBeLessThanOrEqual(line.textLeft - 4);
        expect(mark.left).toBeGreaterThanOrEqual(m.pages[line.kind].left);
        expect(mark.top).toBeGreaterThanOrEqual(line.top);
        expect(mark.bottom, `line ${line.id}: its mark is not on its first line`).toBeLessThanOrEqual(line.top + 36);
      }
    }
    // On a desktop the notebook is a spread, not a slip: two thirds of a
    // 1600px screen at the least.
    if (viewport.layout !== 'phone') expect(m.dialog.right - m.dialog.left).toBeGreaterThanOrEqual(1000);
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

// Step two (#1686): a goal's wish. The wish stands whole on the goal's card
// as its why, inside the card, and a wish line's count and buttons stand
// clear of its text. The notebook's "+" opens the goal form on that wish.
function seedLinkedGoal() {
  const goals = JSON.parse(localStorage.getItem('day-planner-goals') || '[]');
  goals[0].wishId = 'w2';
  localStorage.setItem('day-planner-goals', JSON.stringify(goals));
  localStorage.setItem('lr-linked-goal', goals[0].id);
}

for (const screen of ['phone375', 'desktop1600']) {
  test(`a goal shows its wish whole, inside its card, ${screen}`, async ({ browser }) => {
    const viewport = VIEWPORTS[screen];
    const { context, page } = await openApp(browser, { viewport, now: NOW, storage: STORAGE, after: seedLinkedGoal });
    if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="goals"]').click();
    else await page.locator('[data-space-switcher] button').nth(1).click();
    const goalId = await page.evaluate(() => localStorage.getItem('lr-linked-goal'));
    const row = page.locator(`[data-goal-row="${goalId}"]`);
    if (await row.count()) await row.first().click();
    const why = page.locator(`[data-goal-why="${goalId}"]`).first();
    await why.scrollIntoViewIfNeeded();
    await settle(page);
    const m = await why.evaluate((el) => {
      const text = el.querySelector('span');
      const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      // The card: the nearest ancestor that clips or rounds, up from the line.
      let card = el.parentElement;
      while (card.parentElement && getComputedStyle(card).borderTopLeftRadius === '0px' && getComputedStyle(card).overflow === 'visible') card = card.parentElement;
      return { why: box(el), text: box(text), card: box(card), cut: text.scrollWidth - text.clientWidth, shown: text.textContent, vw: window.innerWidth };
    });
    expect(m.shown).toBe(LONG);
    expect(m.cut, 'the wish is cut off').toBeLessThanOrEqual(1);
    expect(m.text.left).toBeGreaterThanOrEqual(m.card.left);
    expect(m.text.right).toBeLessThanOrEqual(m.card.right + 1);
    expect(m.text.right).toBeLessThanOrEqual(m.vw);
    expect(m.text.bottom).toBeLessThanOrEqual(m.card.bottom + 1);
    await context.close();
  });
}

test("a wish line's count and buttons stand clear of its text, and + opens the goal form on that wish", async ({ browser }) => {
  const goals = [{ id: 'lg1', title: 'Walk the Dolomites', status: 'active', color: 'bg-blue-500', wishId: 'w2', createdAt: AT, updatedAt: AT }];
  const { context, page } = await openNotebook(browser, 'desktop1600', 'en', { ...STORAGE, 'day-planner-goals': JSON.stringify(goals) });
  const line = page.locator('[data-notebook-line="w2"]');
  await line.hover();
  const m = await line.evaluate((el) => {
    const ta = el.querySelector('textarea');
    const style = getComputedStyle(ta);
    const textRight = ta.getBoundingClientRect().right - parseFloat(style.paddingRight);
    const actions = el.querySelector('[data-notebook-line-actions]').getBoundingClientRect();
    return { textRight, actionsLeft: actions.left, actionsRight: actions.right, lineRight: el.getBoundingClientRect().right, count: el.querySelector('[data-wish-goal-count]')?.dataset.wishGoalCount };
  });
  expect(m.count).toBe('1');
  expect(m.actionsLeft, 'the count and buttons stand on the text').toBeGreaterThanOrEqual(m.textRight - 1);
  expect(m.actionsRight).toBeLessThanOrEqual(m.lineRight + 1);

  await line.locator('[data-wish-add-goal]').click();
  await expect(page.locator('[data-aspire-modal]')).toHaveCount(0);
  const select = page.locator('#goal-form-wish');
  await expect(select).toHaveValue('w2');
  const title = page.locator('form').filter({ has: select }).locator('input').first();
  await title.fill('Run a 10K');
  await title.press('Enter');
  // The new goal carries the wish, and its card says why.
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('day-planner-goals')).find((g) => g.title === 'Run a 10K')?.wishId)).toBe('w2');
  await context.close();
});

// A removed line is one undo step: the toast offers Undo over the notebook,
// the line comes back where it was, and it is still there after a reload.
test('a removed wish comes back with Undo, and a line emptied does too', async ({ browser }) => {
  const { context, page } = await openNotebook(browser, 'desktop1600');
  const lines = () => page.locator('[data-notebook-page="wish"] [data-notebook-line] textarea').evaluateAll((els) => els.map((el) => el.value));
  const line = page.locator('[data-notebook-line="w1"]');
  await line.hover();
  await line.locator('[data-notebook-line-actions] button').last().click();
  expect(await lines()).toEqual([LONG, '']);

  const toast = page.locator('[data-undo-toast]');
  await expect(toast).toContainText('Become a published author');
  // The toast stands over the notebook, where it can be pressed.
  const hit = await toast.locator('[data-undo-action]').evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(hit).toBe(true);
  await toast.locator('[data-undo-action]').click();
  expect(await lines()).toEqual(['Become a published author', LONG, '']);

  // Emptying a line removes it; Cmd/Ctrl+Z outside a text field brings it back.
  await page.locator('[data-notebook-line="m1"] textarea').fill('');
  await page.locator('[data-aspire-modal] h2').click();
  await expect(page.locator('[data-notebook-line="m1"]')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('[data-notebook-line="m1"] textarea')).toHaveValue('Place the next stone well');

  await page.waitForTimeout(600);
  await page.reload();
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('day-planner-wishes')));
  expect(stored.w1).toMatchObject({ text: 'Become a published author' });
  expect(stored.w1.deleted).toBeUndefined();
  expect(stored.m1.deleted).toBeUndefined();
  await context.close();
});
