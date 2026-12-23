// The Goals space's floating buttons, measured: "+" alone, or Aspire above it
// with the Experimental switch on. Whatever the space shows under them (a
// goal's page in the List, the Roadmap, the Projects tab), its last row
// scrolls clear of the top of the stack: the scroll area takes its bottom
// padding from goalsFabClearance and the number of buttons drawn, so a second
// button cannot stand on the last row. (The Aspire fan's own check is in
// aspireFan.layout.js.)
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const NOW = new Date(2026, 11, 16, 9, 0);
const AT = '2026-12-01T00:00:00.000Z';
const COLORS = ['bg-emerald-500', 'bg-orange-500', 'bg-pink-500', 'bg-blue-500'];
// Enough of each that every view is taller than a 1000px window.
const GOALS = Array.from({ length: 24 }, (_, i) => ({
  id: `g${i}`, title: `Goal number ${i + 1}`, status: 'active', color: COLORS[i % COLORS.length], order: i + 1,
  startDate: '2026-11-01', targetDate: `2027-${String((i % 12) + 1).padStart(2, '0')}-01`, createdAt: AT, updatedAt: AT,
}));
const project = (id, title, goalId, order) => ({ id, title, goalId, status: 'active', order, createdAt: AT, updatedAt: AT });
const PROJECTS = [
  ...Array.from({ length: 30 }, (_, i) => project(`p${i}`, `Project number ${i + 1}`, 'g0', i + 1)),
  ...Array.from({ length: 30 }, (_, i) => project(`s${i}`, `Standalone number ${i + 1}`, null, i + 1)),
];
const storage = (aspire, mode) => ({
  'day-planner-aspire-enabled': String(aspire),
  'day-planner-goals-projects-enabled': 'true',
  'day-planner-goals-view-mode': mode,
  'day-planner-goals': JSON.stringify(GOALS),
  'day-planner-projects': JSON.stringify(PROJECTS),
  'day-planner-tasks': '[]',
});

async function openGoals(browser, screen, { aspire, mode = 'list' }) {
  const viewport = VIEWPORTS[screen];
  const { context, page } = await openApp(browser, { viewport, now: NOW, storage: storage(aspire, mode) });
  if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="goals"]').click();
  else await page.locator('[data-space-switcher] button').nth(1).click();
  await page.locator('[data-goals-fabs]').waitFor();
  await settle(page);
  return { context, page };
}

// Scroll the area to its end and say where its content stops and where the
// buttons start. The marked element holds the padding; the one that scrolls
// is it or the nearest ancestor that does.
async function atTheBottom(page, name) {
  const area = page.locator(`[data-goals-scroll="${name}"]`).first();
  await area.waitFor();
  const m = await area.evaluate((el) => {
    let scroller = el;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    scroller.scrollTop = scroller.scrollHeight;
    const fabs = document.querySelector('[data-goals-fabs]');
    return {
      scrolls: scroller.scrollHeight - scroller.clientHeight,
      content: Math.max(...[...el.children].map((child) => child.getBoundingClientRect().bottom)),
      fabsTop: fabs.getBoundingClientRect().top,
      buttons: fabs.querySelectorAll('button').length,
      padding: parseFloat(getComputedStyle(el).paddingBottom),
    };
  });
  return m;
}

function expectClear(m, buttons, what) {
  expect(m.buttons, `${what}: the buttons drawn`).toBe(buttons);
  expect(m.scrolls, `${what}: long enough to scroll`).toBeGreaterThan(100);
  expect(m.content, `${what}: the last row stays under the buttons`).toBeLessThanOrEqual(m.fabsTop + 1);
  // Clear, and no more than a little air: not a padding sized for the tallest stack.
  expect(m.fabsTop - m.content, `${what}: too much room left under the last row`).toBeLessThanOrEqual(32);
}

for (const screen of ['phone375', 'desktop1600']) {
  for (const aspire of [true, false]) {
    const buttons = aspire ? 2 : 1;
    const name = `${screen}, Aspire ${aspire ? 'on' : 'off'}`;
    const phone = VIEWPORTS[screen].layout === 'phone';

    test(`the List's last row scrolls clear of the Goals buttons, ${name}`, async ({ browser }) => {
      const { context, page } = await openGoals(browser, screen, { aspire });
      expectClear(await atTheBottom(page, phone ? 'list' : 'space'), buttons, 'List');
      await context.close();
    });

    test(`the Roadmap's last row scrolls clear of the Goals buttons, ${name}`, async ({ browser }) => {
      const { context, page } = await openGoals(browser, screen, { aspire, mode: 'timeline' });
      expectClear(await atTheBottom(page, phone ? 'roadmap' : 'space'), buttons, 'Roadmap');
      await context.close();
    });

    test(`the Projects tab's last card scrolls clear of the Goals buttons, ${name}`, async ({ browser }) => {
      const { context, page } = await openGoals(browser, screen, { aspire });
      await page.locator('[data-goals-tabs] [role="tab"]:visible, [data-goals-sidebar] [role="tab"]:visible').nth(1).click();
      await settle(page);
      expectClear(await atTheBottom(page, phone ? 'projects' : 'space'), buttons, 'Projects');
      await context.close();
    });
  }
}
