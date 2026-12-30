// Opening the app for a layout test: a viewport, a language, a fixed clock and
// the demo data (scripts/seed-demo-data.js), with whatever a test adds to
// localStorage. Every layout in this harness reads from here, so a new screen
// shape (a foldable, a short phone) is one more entry in VIEWPORTS.
import { readFileSync } from 'node:fs';

const SEED = readFileSync(new URL('../../scripts/seed-demo-data.js', import.meta.url), 'utf8');

// `layout` is the one the app picks at that width (useDeviceType: below 721px
// is the phone's MobileLayout; above, DesktopLayout's panel).
export const VIEWPORTS = {
  phone375: { width: 375, height: 812, isMobile: true, layout: 'phone' },
  phone440: { width: 440, height: 849, isMobile: true, layout: 'phone' },
  // The short ones (src/utils/viewport.js): a Clicks Communicator, and a
  // flip phone's cover, wider than tall held upright.
  communicator360: { width: 360, height: 427, isMobile: true, layout: 'phone' },
  flipCover412: { width: 412, height: 365, isMobile: true, layout: 'phone' },
  // One foldable, closed and open: a fold is a resize from one to the other.
  foldClosed393: { width: 393, height: 873, isMobile: true, layout: 'phone' },
  foldOpen1092: { width: 1092, height: 984, isMobile: true, layout: 'panel' },
  tablet1024: { width: 1024, height: 768, isMobile: true, layout: 'panel' },
  tabletPortrait1024: { width: 1024, height: 1366, isMobile: true, layout: 'panel' },
  desktop1280: { width: 1280, height: 800, isMobile: false, layout: 'panel' },
  desktop1600: { width: 1600, height: 1000, isMobile: false, layout: 'panel' },
};

// Every language the app ships (public/locales).
export const LOCALES = ['de', 'en', 'es', 'fr', 'it', 'ja', 'pl', 'pt-BR', 'pt-PT', 'uk', 'zh-CN', 'zh-TW'];

const BASE_STORAGE = {
  'day-planner-darkmode': 'true',
  gettingStartedDismissed: 'true',
  // No network for the daily quote and the like.
  'day-planner-daily-content-enabled': 'false',
};

/**
 * @param browser  Playwright's browser fixture
 * @param viewport a VIEWPORTS entry
 * @param locale   the app language
 * @param now      the clock's start; it runs from there
 * @param storage  localStorage entries set after the seed, as strings
 * @param after    a function run in the page after the seed, before the
 *                 reload (to reshape seeded data)
 */
export async function openApp(browser, { viewport, locale = 'en', now, storage = {}, after }) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    isMobile: viewport.isMobile,
    hasTouch: viewport.isMobile,
    deviceScaleFactor: 1,
    // Against a built app (LAYOUT_PORT at a `vite preview`), its worker reloads
    // the page as it takes over, in the middle of a test.
    serviceWorkers: 'block',
  });
  // Not paused: the app's timers have to run for it to render.
  await context.clock.install({ time: now });
  const page = await context.newPage();
  await page.goto('/');
  await page.evaluate(SEED);
  await page.evaluate((entries) => {
    for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v);
  }, { ...BASE_STORAGE, i18nextLng: locale, ...storage });
  if (after) await page.evaluate(after);
  await page.reload();
  return { context, page };
}

/** Let CSS transitions (300ms, plus a 100ms stagger) finish. */
export const settle = (page, ms = 600) => page.waitForTimeout(ms);
