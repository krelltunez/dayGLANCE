// The phone's LIST opens at its top on today (MobileListView's scroll on
// mount): with the earlier items folded away, the ALL DAY row and the
// "Show N earlier items" row are all that sit above now, and scrolling to the
// now row tucked both under the date header.
//
// What it guards: the scroll to now applies only when the earlier items are
// shown. Remove that and the list opens a row or two down.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const day = '2026-12-18';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  const task = (id, title, startTime, duration, extra = {}) => ({
    id, title, date: day, startTime, duration, isAllDay: false, color: 'bg-blue-500', completed: false, notes: '', subtasks: [], ...extra,
  });
  tasks.push(
    task('top-allday', 'Daily habits', null, 0, { isAllDay: true }),
    task('top-early-1', 'Stretch', '07:00', 30),
    task('top-early-2', 'Breakfast', '08:00', 30),
    task('top-early-3', 'Emails', '09:00', 60),
    task('top-early-4', 'Standup', '10:30', 30),
    task('top-later-1', 'Holiday cheer', '14:00', 60),
    task('top-later-2', 'Tape and twine', '16:00', 30),
    // Enough after now that the list scrolls on a phone.
    ...[17, 18, 19, 20, 21, 22].map((h) => task(`top-evening-${h}`, `Evening ${h}`, `${h}:00`, 30)),
  );
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const scrollerOf = (page, text) => page.evaluate((label) => {
  const button = [...document.querySelectorAll('button')].find((b) => b.textContent.includes(label) && b.getClientRects().length);
  if (!button) return null;
  let el = button.parentElement;
  while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
  return el ? { scrollTop: el.scrollTop, scrolls: el.scrollHeight > el.clientHeight + 100 } : null;
}, text);

test('LIST opens at its top while the earlier items are folded · phone375', async ({ browser }) => {
  const { context, page } = await openApp(browser, {
    viewport: VIEWPORTS.phone375, // The layout browser runs in America/Denver (playwright.config.js), whatever
    // the zone of the process that runs the test.
    now: new Date('2026-12-18T13:02:00-07:00'),
    storage: { 'day-planner-mobile-default-view': '"list"' }, after: seed,
  });
  // The tab carries a badge for the earlier tasks left open ("4 Timeline").
  await page.getByRole('button', { name: /Timeline$/ }).click();
  const showEarlier = page.getByRole('button', { name: /Show 4 earlier items/ });
  await expect(showEarlier).toBeAttached();
  await settle(page);

  const s = await scrollerOf(page, 'Show 4 earlier items');
  expect(s, 'the list is in a scroll container').not.toBeNull();
  expect(s.scrolls, 'the list is taller than the screen').toBe(true);
  expect(s.scrollTop, 'the list opens at its top').toBe(0);
  await expect(showEarlier).toBeInViewport({ ratio: 1 });
  await expect(page.getByText('All Day', { exact: true }).first()).toBeInViewport();

  // Unfolding them leaves the list where it is: the earlier items open below.
  await showEarlier.click();
  await settle(page, 300);
  expect((await scrollerOf(page, 'Hide earlier items')).scrollTop).toBe(0);
  await context.close();
});
