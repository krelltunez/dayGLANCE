// "Split…" (#2666): from a task's menu and from its editor, on a desktop and
// on a phone. The dialog fits the screen, the parts land where they should
// and list each other, and one undo makes the task whole again.
import { test, expect } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const NOON = new Date(Date.UTC(2026, 6, 2, 12, 0));
const SHOTS = process.env.SPLIT_SHOTS;

function seed() {
  const task = (id, extra) => ({ id, title: id, duration: 120, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [], ...extra });
  localStorage.setItem('day-planner-tasks', JSON.stringify([
    task('paper', { title: 'Paper draft #uni', date: '2026-07-02', startTime: '13:00', duration: 180, notes: 'Use the outline',
      subtasks: ['Intro', 'Body', 'End'].map((title) => ({ id: title, title, completed: false })) }),
  ]));
  localStorage.setItem('day-planner-unscheduled', JSON.stringify([task('read', { title: 'Read chapter' }), task('other', { title: 'Other' })]));
}
const stored = (page) => page.evaluate(() => ({
  tasks: JSON.parse(localStorage.getItem('day-planner-tasks')), inbox: JSON.parse(localStorage.getItem('day-planner-unscheduled')),
  bin: JSON.parse(localStorage.getItem('day-planner-recycle-bin') || '[]'),
}));
const dialog = (page) => page.locator('[data-split-dialog] [role="dialog"]');
async function expectFits(page, viewport) {
  const box = await dialog(page).boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
  expect(await dialog(page).evaluate((el) => el.scrollWidth - el.clientWidth), 'it scrolls sideways').toBeLessThanOrEqual(0);
}

test('from the menu, on a desktop', async ({ browser }) => {
  const { context, page } = await openApp(browser, { viewport: VIEWPORTS.desktop1600, now: NOON, after: seed, storage: { 'day-planner-default-view': '"multi"' } });
  const card = page.locator('[data-task-id="paper"]').first();
  await card.waitFor();
  await settle(page);
  await card.click({ button: 'right', position: { x: 60, y: 60 } });
  await page.locator('[data-menu-split]').click();
  await page.locator('[data-split-more]').click();
  await expect(page.locator('[data-split-count]')).toHaveText('3');
  // The planner's own keys are not the dialog's.
  await page.keyboard.press('2');
  await expect(card).toBeVisible();
  await page.locator('[data-split-subtask="Body"]').selectOption('2');
  await page.locator('[data-split-subtask="End"]').selectOption('3');
  await expectFits(page, VIEWPORTS.desktop1600);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/desktop.png` });
  await page.locator('[data-split-confirm]').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect.poll(async () => (await stored(page)).inbox.map((t) => t.title)).toEqual(['Read chapter', 'Other', 'Paper draft (2/3) #uni', 'Paper draft (3/3) #uni']);
  const after = await stored(page);
  expect(after.tasks[0]).toMatchObject({ id: 'paper', title: 'Paper draft (1/3) #uni', startTime: '13:00', duration: 60 });
  expect([after.tasks[0], ...after.inbox.slice(2)].map((t) => t.subtasks.map((s) => s.id))).toEqual([['Intro'], ['Body'], ['End']]);
  // Each lists the others.
  await card.locator('button[title="Notes & subtasks"]').first().click();
  await expect(page.locator('[data-task-thread-item]')).toHaveText([/\(1\/3\)/, /\(2\/3\)/, /\(3\/3\)/]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/thread.png` });
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await stored(page)).tasks[0].title).toBe('Paper draft #uni');
  const undone = await stored(page);
  expect(undone.tasks[0].subtasks.map((s) => s.id)).toEqual(['Intro', 'Body', 'End']);
  expect([undone.tasks[0].duration, undone.inbox.length, undone.bin.length]).toEqual([180, 2, 2]);
  await context.close();
});

for (const locale of ['en', 'de', 'uk']) {
  test(`the editor's buttons fit with Split among them · ${locale}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS.desktop1600, now: NOON, locale, after: seed, storage: { 'day-planner-default-view': '"multi"' } });
    const card = page.locator('[data-task-id="paper"]').first();
    await card.waitFor();
    await settle(page);
    await card.click({ button: 'right', position: { x: 60, y: 60 } });
    await page.locator('[data-menu-split]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('[data-panel-tab="inbox"], [data-tab="inbox"]').first().click({ timeout: 2000 }).catch(() => page.keyboard.press('.'));
    await page.getByText('Read chapter').first().click({ button: 'right' });
    await page.locator('[data-ctx-rename]').locator('xpath=preceding-sibling::button[1]').click();
    const button = page.locator('[data-editor-split]');
    await button.waitFor();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/editor-${locale}.png` });
    const form = page.locator('[data-task-form]');
    expect(await form.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    expect((await button.boundingBox()).height).toBeLessThan(50);
    await context.close();
  });
}

for (const screen of ['phone375', 'communicator360']) {
  test(`from the editor, on a phone, with an edit not saved yet · ${screen}`, async ({ browser }) => {
    const viewport = VIEWPORTS[screen];
    const { context, page } = await openApp(browser, { viewport, now: NOON, after: seed });
    await page.locator('[data-mobile-tab="inbox"]').click();
    const edit = async () => {
      // The phone opens a task's editor with a swipe left on its row.
      await settle(page);
      const row = await page.getByText(/^(Read|Study) chapter/).first().boundingBox();
      const touch = await context.newCDPSession(page);
      const at = (dx) => ({ touchPoints: [{ x: row.x + 200 + dx, y: row.y + row.height / 2 }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', ...at(0) });
      for (const dx of [-20, -60, -100, -140, -170]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', ...at(dx) });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.locator('[data-task-form] input[type="text"]').first().waitFor();
    };
    await edit();
    await page.locator('[data-task-form] input[type="text"]').first().fill('Study chapter');
    await page.locator('[data-editor-split]').click();
    await expect(dialog(page)).toContainText('Study chapter');
    await settle(page);
    await expect(dialog(page), 'the editor\'s back entry closed it').toBeVisible();
    await expectFits(page, viewport);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/${screen}.png` });
    // Back closes the dialog alone; the edit was saved.
    await page.goBack();
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('[data-mobile-tab="inbox"]')).toBeVisible();
    await edit();
    await page.locator('[data-editor-split]').click();
    await page.locator('[data-split-confirm]').click();
    await expect.poll(async () => (await stored(page)).inbox.map((t) => [t.title, t.duration])).toEqual([['Study chapter (1/2)', 60], ['Study chapter (2/2)', 60], ['Other', 120]]);
    await context.close();
  });
}
