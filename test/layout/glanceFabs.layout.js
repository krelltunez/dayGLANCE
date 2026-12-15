// The GLANCE list against the buttons that float over its foot, measured:
// scrolled to the end, the last item must sit above every button showing, in
// each state the buttons have (collapsed, expanded, with and without the
// recycle bin's button), and after the handle is pressed, not only as the page
// first rendered (src/utils/glanceFabs.js, glanceFabClearance).
//
// What it caught: the phone's list reserved 16px under its last item, so the
// Daily Note button and the handle covered the last rows for good (the right
// column stands 188px above the list's edge, 252px with the bin), in English as
// in Japanese. The desktop and tablet panel reserved pb-44 (176px), worked out
// for 44px buttons when they are 56px: 84px short with the bin.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const SCREENS = ['phone375', 'phone440', 'tablet1024', 'desktop1600'];
const BIN = JSON.stringify([{
  id: 'layout-binned', title: 'A binned task', date: '2026-07-02', startTime: '09:00', duration: 30,
  deletedAt: '2026-07-02T08:00:00.000Z',
}]);

// Scrolled to the end of the GLANCE list: the lowest item's bottom edge, and
// the buttons over it that can be seen.
const measureEnd = (page) => page.evaluate(() => {
  const list = [...document.querySelectorAll('[data-glance-scroll]')].find((el) => el.getClientRects().length);
  let scroller = list;
  while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) {
    scroller = scroller.parentElement;
  }
  if (!scroller) return { scrolls: false };
  scroller.scrollTop = scroller.scrollHeight;
  let contentBottom = -Infinity;
  for (const el of list.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden') contentBottom = Math.max(contentBottom, r.bottom);
  }
  const buttons = [...document.querySelectorAll('[data-glance-fab], [data-glance-pill]')]
    .filter((el) => el.getClientRects().length && Number(getComputedStyle(el).opacity) > 0.5)
    .map((el) => ({ name: el.dataset.glanceFab || el.dataset.glancePill, top: el.getBoundingClientRect().top }));
  return { scrolls: true, contentBottom, buttons };
});

const coveredBy = (m) => m.buttons.filter((b) => b.top < m.contentBottom - 0.5)
  .map((b) => `${b.name} (${(m.contentBottom - b.top).toFixed(0)}px over the last item)`);

for (const screen of SCREENS) {
  for (const locale of ['en', 'ja']) {
    for (const bin of [false, true]) {
      test(`GLANCE end clears the buttons · ${locale} · ${screen} · ${bin ? 'bin in use' : 'empty bin'}`, async ({ browser }) => {
        const viewport = VIEWPORTS[screen];
        const { context, page } = await openApp(browser, {
          viewport, locale, now: new Date(2026, 6, 2, 11, 20),
          // Start collapsed: the expanded state is reached by the handle.
          storage: { 'day-planner-glance-fabs-collapsed': '1', ...(bin ? { 'day-planner-recycle-bin': BIN } : {}) },
        });
        const handle = page.locator('[data-glance-fab="handle"]:visible');
        await expect(handle).toBeVisible();
        await settle(page);

        const collapsed = await measureEnd(page);
        // The list has to scroll, or nothing here is being tested.
        expect(collapsed.scrolls, 'the GLANCE list scrolls').toBe(true);
        expect(collapsed.buttons.map((b) => b.name)).toEqual(['handle']);
        expect(coveredBy(collapsed), 'collapsed').toEqual([]);

        await handle.click();
        await settle(page);
        const expanded = await measureEnd(page);
        expect(expanded.buttons.map((b) => b.name)).toContain(bin ? 'recycleBin' : 'weeklyReview');
        expect(coveredBy(expanded), 'expanded').toEqual([]);

        await context.close();
      });
    }
  }
}
