// Entering the day's Energy score (components/EnergyDialog.jsx) with a finger
// and with a mouse, at the sizes it has to work at. What it guards: a phone
// opens it with no field focused, so no keyboard comes up; a swipe anywhere on
// the slider moves it, not only one that catches the thumb; every control is
// big enough to press and on screen, on the shortest screens too; and the page
// behind does not take the swipe for one of its own.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const NOW = new Date(2026, 8, 16, 7, 0);
const TODAY = '2026-09-16';

async function openEntry(browser, screen, locale = 'en') {
  const phone = VIEWPORTS[screen].layout === 'phone';
  const opened = await openApp(browser, {
    viewport: VIEWPORTS[screen], locale, now: NOW,
    storage: { 'day-planner-default-view': '"day"', 'day-planner-mobile-default-view': '"grid"' },
  });
  const { page } = opened;
  if (phone) await page.getByRole('button', { name: 'Timeline', exact: true }).click();
  await page.locator('[data-day-energy="empty"]').first().click();
  await settle(page, 300);
  return opened;
}

/** A finger, as the browser delivers it: pointer events, scrolling and all. */
async function swipe(context, page, from, to, y) {
  const cdp = await context.newCDPSession(page);
  const send = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await send('touchStart', from);
  for (let i = 1; i <= 8; i++) await send('touchMove', from + ((to - from) * i) / 8);
  await send('touchEnd');
}

for (const screen of ['phone375', 'communicator360', 'flipCover412']) {
  test(`a swipe sets the score with no keyboard · ${screen}`, async ({ browser }) => {
    const { context, page } = await openEntry(browser, screen);
    const field = page.locator('[data-energy-input]');
    const save = page.locator('[data-energy-save]');
    expect(await page.evaluate(() => document.activeElement?.type), 'a text field would raise the keyboard').toBe('range');
    await expect(field).toHaveValue('');
    await expect(save).toBeDisabled();

    const view = VIEWPORTS[screen];
    for (const sel of ['[data-energy-step="-1"]', '[data-energy-step="1"]', '[data-energy-slider]', '[data-energy-input]', '[data-energy-save]']) {
      const b = await page.locator(sel).boundingBox();
      expect(b.y, sel).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, sel).toBeLessThanOrEqual(view.height);
      expect(b.height, sel).toBeGreaterThanOrEqual(sel.includes('save') ? 34 : 44);
    }

    // Started at the left end, far from where a thumb would rest.
    const track = await page.locator('[data-energy-slider]').boundingBox();
    const inner = (share) => track.x + 14 + (track.width - 28) * share;
    await swipe(context, page, inner(0.1), inner(0.8), track.y + track.height / 2);
    await expect(field).toHaveValue('80');
    await page.locator('[data-energy-step="-1"]').click();
    await expect(field).toHaveValue('79');
    const thumb = await page.locator('[data-energy-thumb]').boundingBox();
    expect(Math.abs(thumb.x + thumb.width / 2 - inner(0.79))).toBeLessThanOrEqual(1.5);

    await save.click();
    await expect(page.locator(`[data-day-header-actions="${TODAY}"] [data-day-energy="present"]`).first()).toHaveText('79');
    await context.close();
  });
}

test('a desktop types it, or drags, and Enter saves either way', async ({ browser }) => {
  const { context, page } = await openEntry(browser, 'desktop1280');
  const field = page.locator('[data-energy-input]');
  await expect(field).toBeFocused();
  await page.keyboard.type('30');
  const track = await page.locator('[data-energy-slider]').boundingBox();
  const y = track.y + track.height / 2;
  await page.mouse.move(track.x + 40, y);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width / 2, y, { steps: 4 });
  await page.mouse.up();
  await expect(field).toHaveValue('50');
  await page.keyboard.press('ArrowRight');
  await expect(field).toHaveValue('51');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-energy-dialog]')).toHaveCount(0);
  await expect(page.locator('[data-day-energy="present"]').first()).toHaveText('51');
  await context.close();
});
