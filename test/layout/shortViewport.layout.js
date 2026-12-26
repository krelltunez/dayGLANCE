// The app on a screen a phone wide and half a phone tall (src/utils/viewport.js:
// a Clicks Communicator, a flip phone's cover), and through a fold.
//
// What it caught, at 360 x 427: the month popup ran under the tab bar with its
// last weeks, the time picker's buttons were off the screen, the Day Dial's
// legend left it 210px and its text lay over the ring, and its layers panel
// ran off the bottom with no way to scroll. On a flip phone's cover the "rotate
// your device" cover locked the whole app, since it is wider than tall held
// upright. Through a fold: a popover stayed where its button had been, and a
// half-typed goal was lost with the layout it was drawn in.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const NOW = new Date(2026, 7, 12, 11, 20); // August 2026: six rows of weeks
const SHORT = ['communicator360', 'flipCover412'];

const open = async (browser, screen, options = {}) => {
  const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], now: NOW, ...options });
  await page.locator('[data-mobile-tab="dayglance"], [data-goals-plus], [data-calendar-filter-button]').first().waitFor();
  await settle(page);
  return { context, page };
};
const tab = async (page, name) => {
  await page.locator(`[data-mobile-tab="${name}"]`).click();
  await settle(page, 300);
};
const fold = async (page, screen) => {
  const { width, height } = VIEWPORTS[screen];
  await page.setViewportSize({ width, height });
  await settle(page);
};
const box = (locator) => locator.evaluate((el) => {
  const { top, bottom, left, right, width, height } = el.getBoundingClientRect();
  return { top, bottom, left, right, width, height };
});
const inside = (b, screen, what) => {
  const { width, height } = VIEWPORTS[screen];
  expect(b.top, `${what}: top`).toBeGreaterThanOrEqual(-0.5);
  expect(b.left, `${what}: left`).toBeGreaterThanOrEqual(-0.5);
  expect(b.bottom, `${what}: bottom`).toBeLessThanOrEqual(height + 0.5);
  expect(b.right, `${what}: right`).toBeLessThanOrEqual(width + 0.5);
};
const openTaskForm = async (page) => {
  await tab(page, 'timeline');
  await page.locator('button[aria-label="New Scheduled Task"]').click();
  await expect(page.locator('[data-task-form]')).toBeVisible();
};

for (const screen of SHORT) {
  test(`the app opens, not the rotate cover · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    await expect(page.getByText('Please rotate your device')).toHaveCount(0);
    await tab(page, 'inbox');
    await context.close();
  });

  test(`the month popup is whole above the tab bar · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    await tab(page, 'timeline');
    await page.locator('.month-view-toggle').click();
    const popup = page.locator('.month-view-container');
    const last = popup.getByRole('button', { name: '31', exact: true });
    await last.scrollIntoViewIfNeeded();
    const bar = await box(page.locator('[data-mobile-tab="timeline"]'));
    expect((await box(popup)).bottom).toBeLessThanOrEqual(bar.top + 0.5);
    expect((await box(last)).bottom).toBeLessThanOrEqual(bar.top + 0.5);
    await context.close();
  });

  test(`the date and time pickers keep their buttons on screen · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    await openTaskForm(page);
    const form = page.locator('[data-task-form]');
    for (const [name, opener] of [
      ['time', form.getByRole('button', { name: /\d:\d\d/ }).first()],
      ['date', form.getByRole('button', { name: /Aug|2026/ }).first()],
    ]) {
      await opener.click();
      const cancel = page.locator('.fixed').getByRole('button', { name: 'Cancel', exact: true }).last();
      await expect(cancel).toBeVisible();
      await cancel.scrollIntoViewIfNeeded();
      inside(await box(cancel), screen, `${name} picker's Cancel`);
      if (name === 'time') {
        inside(await box(page.locator('[data-time-type-toggle]')), screen, 'time picker header');
      }
      await cancel.click();
    }
    await context.close();
  });

  test(`the Day Dial takes the height it can · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    await page.locator('button[aria-label="Day Dial"]').first().click();
    await settle(page);
    const area = await box(page.locator('[data-dial-area]'));
    const legend = await box(page.locator('[data-dial-legend]'));
    const dial = Math.min(area.width, area.height);
    // Two thirds of the screen's height at least (it was half).
    expect(dial).toBeGreaterThan(VIEWPORTS[screen].height * 0.66);
    inside(legend, screen, 'legend');
    expect(legend.top).toBeGreaterThanOrEqual(area.bottom - 0.5);
    // Each button is in a corner the round face leaves empty.
    const centre = { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 };
    const corners = await page.locator('[data-dial-corner] button').all();
    expect(corners.length).toBeGreaterThanOrEqual(3);
    for (const corner of corners) {
      const b = await box(corner);
      inside(b, screen, 'corner button');
      const dx = Math.max(b.left - centre.x, centre.x - b.right, 0);
      const dy = Math.max(b.top - centre.y, centre.y - b.bottom, 0);
      expect(Math.hypot(dx, dy), 'clear of the ring').toBeGreaterThan(dial * 0.44);
    }
    // The layers panel scrolls to its last row.
    await page.locator('button[aria-label="Layers (L)"]').click();
    const panel = page.getByRole('dialog', { name: 'Layers' });
    const lastRow = panel.getByRole('switch').last();
    await lastRow.scrollIntoViewIfNeeded();
    inside(await box(panel), screen, 'layers panel');
    inside(await box(lastRow), screen, 'last layer');
    await context.close();
  });

  test(`the inbox filter fits under its button · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    await tab(page, 'inbox');
    await page.getByRole('button', { name: 'Filter' }).first().click();
    const close = page.locator('.fixed').getByRole('button', { name: 'Close' }).last();
    await expect(close).toBeVisible();
    inside(await close.evaluate((el) => {
      const { top, bottom, left, right } = el.closest('.fixed').getBoundingClientRect();
      return { top, bottom, left, right };
    }), screen, 'filter');
    await context.close();
  });
}

// An unfolded iPhone Duo in landscape: the keyboard takes half the page, and
// what is left is as wide as a phone on its side.
test('the keyboard does not bring up the cover that asks to turn the phone', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: { width: 867, height: 669, isMobile: true }, now: NOW,
  });
  await page.evaluate(() => {
    for (const [key, value] of [['width', 466], ['height', 678]]) {
      Object.defineProperty(window.screen, key, { configurable: true, get: () => value });
    }
  });
  await page.setViewportSize({ width: 866, height: 337 });
  await page.setViewportSize({ width: 867, height: 337 });
  await expect(page.locator('.mobile-timeline-layout').first()).toBeVisible();
  await expect(page.getByText('Please rotate your device')).toHaveCount(0);
  await context.close();
});

test('a phone on its side is still asked to turn', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: { width: 812, height: 375, isMobile: true }, now: NOW });
  await expect(page.getByText('Please rotate your device')).toBeVisible();
  await context.close();
});

test('a half-typed task survives a fold, open and closed again', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393');
  await openTaskForm(page);
  const title = page.locator('[data-task-form] input[type="text"]').first();
  await title.fill('Half a thought');
  for (const screen of ['foldOpen1092', 'foldClosed393']) {
    await fold(page, screen);
    await expect(title).toHaveValue('Half a thought');
    inside(await box(title), screen, 'title');
  }
  await context.close();
});

test('a half-typed goal survives a fold, and the layout follows once it closes', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393');
  await tab(page, 'goals');
  await page.locator('[data-goals-plus]').click();
  await page.getByRole('menuitem').first().click();
  const title = page.getByPlaceholder(/Launch v2/);
  await title.fill('Learn to sail');
  await fold(page, 'foldOpen1092');
  await expect(title).toHaveValue('Learn to sail');
  await page.keyboard.press('Escape');
  await settle(page);
  await expect(title).toHaveCount(0);
  // The panel layout has no tab bar.
  await expect(page.locator('[data-mobile-tab]')).toHaveCount(0);
  await context.close();
});

// On iOS an empty date field is blank, and src/index.css draws an icon in it by
// the value attribute. Chromium has no such field; this holds the attribute.
test('a date field says in its markup whether it is empty', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393');
  await tab(page, 'goals');
  await page.locator('[data-goals-plus]').click();
  await page.getByRole('menuitem').first().click();
  const target = page.locator('input[type="date"]').last();
  await expect(target).toHaveAttribute('value', '');
  await target.fill('2026-12-26');
  await expect(target).toHaveAttribute('value', '2026-12-26');
  await target.fill('');
  await expect(target).toHaveAttribute('value', '');
  await context.close();
});

test('the goal on screen is still the goal on screen after a fold', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393');
  await tab(page, 'goals');
  const chip = page.locator('[data-goal-chip]').last();
  const id = await chip.getAttribute('data-goal-chip');
  await chip.click();
  await settle(page, 1200);
  const onScreen = () => page.locator('[data-goal-page]').evaluateAll((pages) => pages
    .filter((el) => { const r = el.getBoundingClientRect(); return r.left > -5 && r.right < window.innerWidth + 5; })
    .map((el) => el.dataset.goalPage));
  expect(await onScreen()).toEqual([id]);
  // Both of these are the phone layout: a foldable's outer and inner screens.
  for (const size of [{ width: 626, height: 890 }, { width: 393, height: 873 }]) {
    await page.setViewportSize(size);
    await settle(page);
    expect(await onScreen()).toEqual([id]);
  }
  await context.close();
});

// Android WebView before 144 leaves env(safe-area-inset-top) at 0 and draws the
// status bar over the page; the shell then sets --dg-status-bar (MainActivity).
for (const screen of ['communicator360', 'foldClosed393']) {
  test(`nothing to press is under the status bar · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    const BAR = 48;
    await page.evaluate((px) => document.documentElement.style.setProperty('--dg-status-bar', `${px}px`), BAR);
    await settle(page);
    const clear = async (locator, what) => expect((await box(locator)).top, what).toBeGreaterThanOrEqual(BAR - 0.5);
    const dial = page.locator('button[aria-label="Day Dial"]').first();
    await clear(dial, 'Day Dial button');
    await dial.click();
    await settle(page);
    for (const button of await page.locator('[data-dial-area]').locator('xpath=ancestor::*[contains(@class,"fixed")][1]').getByRole('button').all()) {
      if (await button.isVisible()) await clear(button, 'dial button');
    }
    await page.keyboard.press('Escape');
    await settle(page);
    await openTaskForm(page);
    await clear(page.locator('[data-task-form]'), 'task form');
    await context.close();
  });

  test(`the search field is clear of the status bar · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    const BAR = 62; // an iPhone's, the tallest
    await page.evaluate((px) => document.documentElement.style.setProperty('--dg-status-bar', `${px}px`), BAR);
    await page.getByRole('button', { name: 'Search' }).first().click();
    const field = page.getByPlaceholder('Search');
    await expect(field).toBeVisible();
    expect((await box(field)).top).toBeGreaterThanOrEqual(BAR);
    await context.close();
  });
}

// Focusing the title scrolled the sheet, and Close went off its top with it.
for (const screen of SHORT) {
  test(`the task form keeps Close and the field in view over the keyboard · ${screen}`, async ({ browser }) => {
    const { context, page } = await open(browser, screen);
    await page.evaluate(() => document.documentElement.style.setProperty('--dg-status-bar', '24px'));
    await openTaskForm(page);
    const sheet = page.locator('.sheet-scroll');
    const close = sheet.locator('.sheet-head button');
    const check = async (field, when) => {
      const [s, c, h, f] = [await box(sheet), await box(close), await box(sheet.locator('.sheet-head')), await box(field)];
      expect(c.top, `Close, ${when}`).toBeGreaterThanOrEqual(s.top - 0.5);
      expect(c.bottom, `Close, ${when}`).toBeLessThanOrEqual(s.bottom + 0.5);
      expect(f.top, `field, ${when}`).toBeGreaterThanOrEqual(h.bottom - 0.5);
      expect(f.bottom, `field, ${when}`).toBeLessThanOrEqual(s.bottom + 0.5);
    };
    const title = page.getByPlaceholder(/title/i).first();
    await title.focus();
    await page.evaluate(() => window.__dayglanceKeyboardInset(220));
    await settle(page);
    await check(title, 'keyboard up');
    // Down to the last field and back up, as Shift+Tab does.
    await sheet.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await title.evaluate((el) => { el.blur(); el.scrollIntoView({ block: 'nearest' }); });
    await settle(page);
    await check(title, 'scrolled back');
    await page.evaluate(() => window.__dayglanceKeyboardInset(0));
    await settle(page);
    await check(title, 'keyboard down');
    await context.close();
  });
}

// An iPhone Duo unfolded upright has 82px of status bar; a tall dialog centred
// on the whole screen stood under it.
test('a centred dialog stays clear of the status bar', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: { width: 669, height: 951 }, now: NOW });
  await settle(page);
  for (const [height, bar] of [[951, 82], [427, 24]]) {
    await page.setViewportSize({ width: 669, height });
    const top = await page.evaluate((px) => {
      document.documentElement.style.setProperty('--dg-status-bar', `${px}px`);
      const dialog = document.createElement('div');
      dialog.className = 'fixed inset-0 flex items-center justify-center p-4';
      dialog.innerHTML = '<div class="max-h-[90vh] overflow-y-auto"><div style="height: 2000px">x</div></div>';
      document.body.append(dialog);
      const { top: y } = dialog.firstChild.getBoundingClientRect();
      dialog.remove();
      return y;
    }, bar);
    expect(top, `${height}px tall`).toBeGreaterThanOrEqual(bar);
  }
  await context.close();
});

// The iPhone Duo folded, beside its camera strip (466 - 84) and above its
// keyboard: the iOS shell shrinks the page to this (ContentView.swift).
test('the task form can be finished above an iPhone Duo keyboard', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: { width: 382, height: 678 }, now: NOW });
  await settle(page);
  await openTaskForm(page);
  const title = page.getByPlaceholder(/title/i).first();
  await title.fill('Half a thought');
  await page.setViewportSize({ width: 382, height: 357 });
  await settle(page);
  const sheet = page.locator('.sheet-scroll');
  const seen = async (locator, what) => {
    const b = await box(locator);
    expect(b.top, what).toBeGreaterThanOrEqual(0);
    expect(b.bottom, what).toBeLessThanOrEqual(357);
  };
  await seen(title, 'title');
  await seen(sheet.locator('.sheet-head button'), 'Close');
  await sheet.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await seen(sheet.locator('button[type="submit"]'), 'Add to Schedule');
  await seen(sheet.locator('.sheet-head button'), 'Close, at the end');
  await expect(title).toHaveValue('Half a thought');
  await context.close();
});

test('the month day sheet leaves no dead Back press behind when a fold closes it', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393', { storage: { 'day-planner-mobile-default-view': '"month"' } });
  await tab(page, 'timeline');
  await page.locator('[data-month-cell="2026-08-12"]').click();
  await expect(page.locator('[data-month-day-sheet]')).toHaveCount(1);
  const marked = () => page.evaluate(() => !!window.history.state?.monthDaySheet);
  expect(await marked()).toBe(true);
  await fold(page, 'foldOpen1092');
  await expect(page.locator('[data-month-day-sheet]')).toHaveCount(0);
  await expect.poll(marked).toBe(false);
  await context.close();
});

test('the view menu does not stay behind where its button was', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393');
  await tab(page, 'timeline');
  await page.locator('button[aria-haspopup="menu"]').first().click({ button: 'right' });
  await expect(page.locator('[data-view-menu-backdrop]')).toHaveCount(1);
  await page.setViewportSize({ width: 466, height: 678 });
  await expect(page.locator('[data-view-menu-backdrop]')).toHaveCount(0);
  await context.close();
});

test('the Day Dial is drawn again to the size it folds to', async ({ browser }) => {
  const { context, page } = await open(browser, 'foldClosed393');
  await page.locator('button[aria-label="Day Dial"]').first().click();
  await settle(page);
  const face = page.locator('[data-dial-area]');
  const closed = await box(face);
  await fold(page, 'foldOpen1092');
  const opened = await box(face);
  expect(Math.min(opened.width, opened.height)).toBeGreaterThan(Math.min(closed.width, closed.height) * 1.5);
  inside(await box(page.locator('[data-dial-legend]')), 'foldOpen1092', 'legend');
  await context.close();
});
