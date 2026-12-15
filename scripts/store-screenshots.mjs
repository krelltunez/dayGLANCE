// dayGLANCE store screenshots, English and Japanese: the raw content renders.
//
// Boots the running dev server (http://localhost:5174), seeds the demo data in
// the language asked for (STORE_LANG=en, scripts/seed-demo-data.js, at 11:55 in
// Denver; STORE_LANG=ja, the default, scripts/seed-demo-data-ja.js, at 11:55 in
// Tokyo), turns that language on, freezes the day at Thursday 2 July 2026, and
// captures the store set's screens at the content-area sizes the GLANCE
// screenshot kit frames (no status bar, home indicator or window chrome: the
// framer grafts those).
//
//   iphone-*  1320 x 2547   (440 x 849 @ 3, the kit's 1:1.9284)
//   pixel-*   1320 x 2655   (440 x 885 @ 3, the kit's 1:2.012)
//   tablet-*  2048 x 2732   (1024 x 1366 @ 2, portrait)
//   tablet-month  2752 x 2064   (1376 x 1032 @ 2, landscape)
//   mac-*     2880 x 1800   (1600 x 1000 @ 1.8: three days beside the side panel)
//
// The home-screen widget frame is a device capture, not a render
// (screenshots/README.md).
//
// Usage:
//   npm run dev                                          # serves on 5174
//   STORE_LANG=en node scripts/store-screenshots.mjs [out-dir]
//
// The renders go to screenshots/store-renders/<lang>/ unless an out-dir is
// given; scripts/frame-store-screenshots.py frames them. ONLY=iphone,pixel,
// tablet,mac takes some of the sizes.
//
// Playwright is not a dependency here: set PLAYWRIGHT_MODULE to a resolvable
// playwright or playwright-core (lastGLANCE has playwright-core), and
// CHROME_PATH to a Chromium if it is not at /opt/pw-browsers/chromium.

import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
// The English seed is one lived-in day, which leaves the month views 28 empty
// cells around one busy Thursday; the Japanese seed carries a month of work
// of its own. This is the README generator's CALENDAR_FILL
// (scripts/gen-readme-screenshots.mjs), the same month the English store set
// has always shown: every past day completed, every future day scheduled, Jul
// 2 and 3 left to the seed.
const EN_MONTH_FILL = `(() => {
  const P = (n) => String(n).padStart(2, '0');
  const DAY = [
    ['Morning routine & coffee #health', '08:00', 30, 'bg-teal-500'],
    ['Review pull requests #work', '08:30', 60, 'bg-blue-500'],
    ['Write API documentation #work', '11:00', 90, 'bg-indigo-500'],
    ['Lunch & walk #health', '12:30', 60, 'bg-green-500'],
    ['Deep work: billing integration #work', '14:00', 90, 'bg-red-500'],
    ['Reply to community Discord questions #admin', '16:00', 30, 'bg-purple-500'],
    ['End-of-day review & plan tomorrow #admin', '17:00', 30, 'bg-yellow-500'],
  ];
  const WEEKEND = [['Grocery run #personal', '10:00', 45, 'bg-green-500']];
  const EXTRA = ['Client check-in call #work', '10:00', 45, 'bg-orange-500'];

  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]');
  let n = 0;
  for (let d = 1; d <= 31; d += 1) {
    // The seed owns Jul 2 and Jul 3; leave them exactly as they are.
    if (d === 2 || d === 3) continue;
    const date = '2026-07-' + P(d);
    const dow = new Date(2026, 6, d).getDay();
    const past = d < 2;
    const pool = (dow === 0 || dow === 6)
      ? WEEKEND
      : DAY.slice(0, 4 + (d % 4)).concat(d % 3 === 0 ? [EXTRA] : []);
    for (const [title, startTime, duration, color] of pool) {
      tasks.push({
        id: 'month-' + (++n), title, date, startTime, duration, color,
        completed: past, isAllDay: false, lastModified: new Date().toISOString(),
        ...(past ? { completedAt: date + 'T18:00:00.000Z' } : {}),
      });
    }
  }
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
})();`;

const LANG = process.env.STORE_LANG || 'ja';
const L = {
  ja: {
    seed: 'seed-demo-data-ja.js', locale: 'ja-JP', zone: 'Asia/Tokyo', offset: '+09:00',
    goal: 'クライアント向けSaaS v2.0をリリース',
    // Left out of the GLANCE shot only (below).
    dropFromGlance: 'コミュニティのDiscordに返信',
    monthFill: '',
  },
  en: {
    seed: 'seed-demo-data.js', locale: 'en-US', zone: 'America/Denver', offset: '-06:00',
    goal: 'Launch v2.0 client SaaS platform',
    dropFromGlance: 'Reply to community Discord questions',
    monthFill: EN_MONTH_FILL,
  },
}[LANG];
if (!L) throw new Error(`STORE_LANG=${LANG}: ja or en`);
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'screenshots', 'store-renders', LANG));
const SEED = fs.readFileSync(path.join(__dirname, L.seed), 'utf8');
const STRINGS = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'locales', LANG, 'translation.json'), 'utf8'));
const URL = process.env.DAYGLANCE_URL || 'http://localhost:5174/';
// Thursday late morning, in the zone the pages run in. The clock decides where
// the timeline's now line is drawn, and it is the one thing to choose with a
// ruler: the line runs through the 11:00-12:30 block in progress (it must stay
// inside it, so the block reads as in progress), whose subtasks fill its top
// third. At 11:20 it struck through the first subtask. At 11:55 it is in the
// empty part of the block below them, 46 CSS px clear on both phones. It
// stays in the 11 o'clock hour because the timeline opens scrolled to the
// current hour: from 12:00 the block's title and subtasks are off the top of
// the page. nowLineClearance() below measures it on every timeline shot.
const FIXED = new Date(`2026-07-02T11:55:00${L.offset}`);

const require = createRequire(process.env.PLAYWRIGHT_MODULE_FROM || '/home/user/lastGLANCE/package.json');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const t = (key) => key.split('.').reduce((o, k) => o?.[k], STRINGS);

fs.mkdirSync(OUT, { recursive: true });

// The store set's polish: no getting-started card, no daily content, project
// tasks in the inbox, and no goal whose target date has passed.
const PREFS = (extra) => `
  localStorage.setItem('i18nextLng', '${LANG}');
  localStorage.setItem('day-planner-darkmode', 'true');
  localStorage.setItem('gettingStartedDismissed', 'true');
  localStorage.setItem('day-planner-daily-content-enabled', 'false');
  localStorage.setItem('hideProjectTasksInbox', 'false');
  // The English set's Settings shot reads "AI On": switched on, no key.
  localStorage.setItem('day-planner-ai-config', JSON.stringify({ enabled: true, provider: 'anthropic' }));
  try {
    const goals = JSON.parse(localStorage.getItem('day-planner-goals') || '[]');
    for (const g of goals) {
      if (g.targetDate && g.targetDate < '2026-07-02') g.targetDate = '2026-09-30';
    }
    localStorage.setItem('day-planner-goals', JSON.stringify(goals));
  } catch (e) {}
  ${extra || ''}
`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/opt/pw-browsers/chromium',
  args: ['--no-sandbox'],
});

const PHONE_IOS = { w: 440, h: 849, dsf: 3, mobile: true };
const PHONE_ANDROID = { w: 440, h: 885, dsf: 3, mobile: true };
const TABLET = { w: 1024, h: 1366, dsf: 2, mobile: true };
const TABLET_LAND = { w: 1376, h: 1032, dsf: 2, mobile: true };
const MAC = { w: 1600, h: 1000, dsf: 1.8, mobile: false };

// A fresh context with the seed applied. The clock is installed but not
// paused: a paused clock leaves the page blank.
async function seeded(size, { extra = '', query = '' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: size.w, height: size.h },
    deviceScaleFactor: size.dsf,
    isMobile: size.mobile,
    hasTouch: size.mobile,
    locale: L.locale,
    timezoneId: L.zone,
    colorScheme: 'dark',
  });
  await ctx.clock.install({ time: FIXED });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('  pageerror:', e.message));
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.evaluate(SEED);
  await p.evaluate(PREFS(extra));
  await p.goto(URL + query, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(5000);
  return { ctx, p };
}

const settle = (p, ms = 1200) => p.waitForTimeout(ms);

// How far the now line is from the nearest text drawn across it, in CSS px
// (negative: it crosses a line of text). Logged with each timeline shot, so a
// reseed that puts the line on a task's text says so. A clearance under
// NOW_LINE_MIN fails the shot.
const NOW_LINE_MIN = 8;
async function nowLineClearance(p) {
  return p.evaluate(() => {
    const bars = [...document.querySelectorAll('[data-now-line] > :last-child')]
      .map((e) => e.getBoundingClientRect())
      .filter((b) => b.width > 0 && b.bottom > 0 && b.top < innerHeight);
    if (!bars.length) return null;
    let worst = Infinity;
    let near = '';
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      if (!n.textContent.trim() || n.parentElement.closest('[data-now-line]')) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const t of r.getClientRects()) {
        for (const b of bars) {
          if (t.right <= b.left || t.left >= b.right) continue;
          const gap = b.top >= t.bottom ? b.top - t.bottom : t.top >= b.bottom ? t.top - b.bottom : -Math.min(b.bottom - t.top, t.bottom - b.top);
          if (gap < worst) { worst = gap; near = n.textContent.trim().slice(0, 40); }
        }
      }
    }
    return { px: Math.round(worst * 10) / 10, near };
  });
}

async function timelineShot(p, name) {
  const c = await nowLineClearance(p);
  if (c) {
    console.log(`  now line: ${c.px}px from "${c.near}"`);
    if (c.px < NOW_LINE_MIN) throw new Error(`the now line is ${c.px}px from "${c.near}": move FIXED`);
  }
  await shot(p, name);
}

async function shot(p, name) {
  await p.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log('ok', name);
}

async function attempt(name, fn) {
  try { await fn(); } catch (e) { console.log('FAIL', name, e.message.split('\n')[0]); }
}

// The phone's bottom navigation: the last element with the tab's label.
async function tab(p, label) {
  await p.getByText(label, { exact: true }).last().click();
  await settle(p);
}

// Enter Focus Mode on the task in progress and start a session, a minute in.
async function focusActive(ctx, p) {
  await p.locator(`button[title="${t('shortcuts.focusMode')}"]`).first().click();
  await settle(p, 1500);
  await p.getByRole('button', { name: t('focus.startSession') }).click();
  await settle(p, 800);
  await ctx.clock.runFor(60000);
  await settle(p, 400);
}

// From an open goals view, the Roadmap with the v2.0 goal selected.
async function roadmapSelect(p) {
  await p.getByRole('button', { name: t('goals.roadmap') }).click();
  await settle(p);
  await p.getByText(L.goal, { exact: false }).first().click();
  await settle(p, 1500);
}

async function phoneSet(prefix, size) {
  {
    // The GLANCE buttons folded into their handle, so the shot shows the
    // list and not the buttons floating over its last rows, and one task of
    // the afternoon left out, so the Routines row clears the handle on the
    // shorter iPhone page. A page of its own: the other shots keep the task.
    const { ctx, p } = await seeded(size, { extra: `
      localStorage.setItem('day-planner-glance-fabs-collapsed', '1');
      const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]');
      localStorage.setItem('day-planner-tasks', JSON.stringify(
        tasks.filter((x) => !String(x.title || '').startsWith(${JSON.stringify(L.dropFromGlance)}))));
    ` });
    await attempt(`${prefix}-glance`, () => shot(p, `${prefix}-01-glance`));
    await ctx.close();
  }
  {
    const { ctx, p } = await seeded(size);
    await attempt(`${prefix}-timeline`, async () => { await tab(p, t('common.timeline')); await timelineShot(p, `${prefix}-02-timeline`); });
    await attempt(`${prefix}-inbox`, async () => { await tab(p, t('settings.inbox')); await shot(p, `${prefix}-07-inbox`); });
    await attempt(`${prefix}-roadmap`, async () => {
      await tab(p, t('app.goalsLabel'));
      await roadmapSelect(p);
      await shot(p, `${prefix}-09-roadmap`);
    });
    await attempt(`${prefix}-privacy`, async () => {
      await tab(p, t('common.settings'));
      await shot(p, `${prefix}-06-privacy`);
    });
    await ctx.close();
  }
  {
    const { ctx, p } = await seeded(size, { extra: `localStorage.setItem('day-planner-mobile-default-view', JSON.stringify('month')); ${L.monthFill}` });
    await attempt(`${prefix}-month`, async () => { await tab(p, t('common.timeline')); await shot(p, `${prefix}-04-month`); });
    await ctx.close();
  }
  {
    const { ctx, p } = await seeded(size);
    await attempt(`${prefix}-focus`, async () => { await focusActive(ctx, p); await shot(p, `${prefix}-05-focus`); });
    await ctx.close();
  }
  // The Daily Summary is an iPhone frame only: Google Play takes eight phone
  // screenshots, and the Play gallery leaves this one out.
  if (prefix === 'iphone') {
    const { ctx, p } = await seeded(size);
    await attempt(`${prefix}-summary`, async () => {
      await p.locator('button:has(svg[viewBox="0 0 36 36"])').first().click();
      await settle(p, 1500);
      await shot(p, `${prefix}-08-summary`);
    });
    await ctx.close();
  }
}

const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (k) => !only || only.includes(k);

if (want('iphone')) await phoneSet('iphone', PHONE_IOS);
if (want('pixel')) await phoneSet('pixel', PHONE_ANDROID);

if (want('tablet')) {
  {
    const { ctx, p } = await seeded(TABLET);
    await attempt('tablet-timeline', () => timelineShot(p, 'tablet-01-timeline'));
    await attempt('tablet-goals', async () => {
      await p.getByRole('button', { name: t('goals.dashboardTitle') }).first().click();
      await settle(p, 1500);
      await shot(p, 'tablet-02-goals');
    });
    await ctx.close();
  }
  {
    const { ctx, p } = await seeded(TABLET);
    await attempt('tablet-focus', async () => { await focusActive(ctx, p); await shot(p, 'tablet-03-focus'); });
    await ctx.close();
  }
  {
    const { ctx, p } = await seeded(TABLET_LAND, { query: '?view=month', extra: L.monthFill });
    await attempt('tablet-month', () => shot(p, 'tablet-04-month'));
    await ctx.close();
  }
}

if (want('mac')) {
  {
    const { ctx, p } = await seeded(MAC, { query: '?view=multi' });
    await attempt('mac-timeline', () => timelineShot(p, 'mac-01-timeline'));
    await attempt('mac-roadmap', async () => {
      await p.getByRole('button', { name: t('goals.dashboardTitle') }).first().click();
      await settle(p, 1500);
      await roadmapSelect(p);
      await shot(p, 'mac-03-roadmap');
    });
    await ctx.close();
  }
  {
    const { ctx, p } = await seeded(MAC, { query: '?view=month', extra: L.monthFill });
    await attempt('mac-month', () => shot(p, 'mac-02-month'));
    await ctx.close();
  }
}

await browser.close();
