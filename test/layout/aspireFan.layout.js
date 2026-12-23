// The Aspire fan (#1686), measured: the Goals space's third view. On the
// desktop the wishes, the goals in their bands and each goal's projects stand
// in three columns that never meet, every title whole, and every thread runs
// from the middle of its source's right edge to the middle of its target's
// left edge: the threads are drawn from measured boxes (AspireFan.jsx), so a
// wish that wraps or a window that changes size must move them. On a phone
// the same model is an outline with no threads, inside the screen, and the
// List | Roadmap | Aspire row fits in every language.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, LOCALES, openApp, settle } from './app.js';

const NOW = new Date(2026, 11, 16, 9, 0);
const AT = '2026-12-01T00:00:00.000Z';
const LONG_WISH = 'Be strong enough to hike hut to hut through the Dolomites with my children and their children when I am sixty';
const LONG_GOAL = 'Walk the whole Alta Via 1 from Lago di Braies to Belluno without a single rest day in between';
const wish = (id, text, order) => ({ id, kind: 'wish', text, order, createdAt: AT, updatedAt: AT });
const goal = (id, title, color, extra = {}) => ({ id, title, status: 'active', color, createdAt: AT, updatedAt: AT, ...extra });
const project = (id, title, goalId, extra = {}) => ({ id, title, goalId, status: 'active', createdAt: AT, updatedAt: AT, ...extra });

const GOALS = [
  goal('draft', 'Finish the first draft', 'bg-emerald-500', { wishId: 'w1', targetDate: '2027-05-01' }),
  goal('book', 'Publish my first book', 'bg-emerald-500', { wishId: 'w1', targetDate: '2029-03-01' }),
  goal('walk', LONG_GOAL, 'bg-orange-500', { wishId: 'w2', targetDate: '2034-07-01' }),
  goal('fit', 'Run a half marathon', 'bg-orange-500', { wishId: 'w2', targetDate: '2027-09-01' }),
  goal('sail', 'Learn to sail', 'bg-pink-500'),
];
const PROJECTS = [
  project('p1', 'Outline the chapters', 'draft', { status: 'completed' }),
  project('p2', 'Write 500 words a day', 'draft'),
  project('p3', 'Read three books on structure and take notes on each of them', 'draft'),
  project('p4', 'Find three agents to query', 'book'),
  project('p5', 'Couch to 10K', 'fit'),
];
const LINKS = GOALS.length + PROJECTS.length;
const STORAGE = {
  'day-planner-aspire-enabled': 'true',
  'day-planner-goals-projects-enabled': 'true',
  'day-planner-goals-view-mode': 'aspire',
  'day-planner-wishes': JSON.stringify({ w1: wish('w1', 'Become a published author', 1), w2: wish('w2', LONG_WISH, 2), w3: wish('w3', 'Speak Italian', 3) }),
  'day-planner-goals': JSON.stringify(GOALS),
  'day-planner-projects': JSON.stringify(PROJECTS),
};

async function openFan(browser, screen, locale = 'en') {
  const viewport = VIEWPORTS[screen];
  const { context, page } = await openApp(browser, { viewport, locale, now: NOW, storage: STORAGE });
  if (viewport.layout === 'phone') await page.locator('[data-mobile-tab="goals"]').click();
  else await page.locator('[data-space-switcher] button').nth(1).click();
  await page.locator('[data-aspire-fan]').waitFor();
  await settle(page);
  return { context, page, viewport };
}

const measure = (page) => page.evaluate(() => {
  const root = document.querySelector('[data-aspire-fan]');
  const base = root.getBoundingClientRect();
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left - base.left, right: r.right - base.left, top: r.top - base.top, bottom: r.bottom - base.top }; };
  const nodes = (attr, kind) => [...root.querySelectorAll(`[${attr}]`)].map((el) => {
    const text = el.querySelector('[data-fan-goal-title]') || el.querySelector('span.break-words') || el;
    return { kind, id: el.getAttribute(attr), ...box(el), cut: text.scrollWidth - text.clientWidth, opacity: Number(getComputedStyle(el).opacity) };
  });
  const threads = [...root.querySelectorAll('[data-fan-thread]')].map((el) => {
    const n = el.getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number);
    return { key: el.dataset.fanThread, kind: el.dataset.fanThreadKind, x1: n[0], y1: n[1], x2: n[6], y2: n[7] };
  });
  return {
    shape: root.dataset.aspireFan,
    width: base.width, rootLeft: base.left, rootRight: base.right,
    wishes: nodes('data-fan-wish', 'wish'), goals: nodes('data-fan-goal', 'goal'), projects: nodes('data-fan-project', 'project'),
    threads, vw: window.innerWidth,
  };
});

// Every thread meets the two boxes it joins, at the middle of the facing edges.
function expectThreadsMeetTheirBoxes(m) {
  expect(m.threads).toHaveLength(LINKS);
  for (const thread of m.threads) {
    const [from, to] = thread.key.split('>');
    const source = (thread.kind === 'wish' ? m.wishes : m.goals).find((n) => n.id === from);
    const target = (thread.kind === 'wish' ? m.goals : m.projects).find((n) => n.id === to);
    expect(source, thread.key).toBeTruthy();
    expect(target, thread.key).toBeTruthy();
    expect(Math.abs(thread.x1 - source.right), `${thread.key} leaves its source's edge`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(thread.y1 - (source.top + source.bottom) / 2), `${thread.key} leaves its source's middle`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(thread.x2 - target.left), `${thread.key} misses its target's edge`).toBeLessThanOrEqual(1.5);
    expect(Math.abs(thread.y2 - (target.top + target.bottom) / 2), `${thread.key} misses its target's middle`).toBeLessThanOrEqual(1.5);
  }
}

function expectColumnsApart(m) {
  const stacked = (list, name) => {
    const sorted = [...list].sort((a, b) => a.top - b.top);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].top, `${name} ${sorted[i].id} stands on ${sorted[i - 1].id}`).toBeGreaterThanOrEqual(sorted[i - 1].bottom - 1);
  };
  stacked(m.wishes, 'wish'); stacked(m.goals, 'goal'); stacked(m.projects, 'project');
  const wishesRight = Math.max(...m.wishes.map((n) => n.right));
  const goalsLeft = Math.min(...m.goals.map((n) => n.left));
  const goalsRight = Math.max(...m.goals.map((n) => n.right));
  const projectsLeft = Math.min(...m.projects.map((n) => n.left));
  // Room for a thread to be read between the columns.
  expect(goalsLeft - wishesRight).toBeGreaterThanOrEqual(40);
  expect(projectsLeft - goalsRight).toBeGreaterThanOrEqual(40);
  for (const n of [...m.wishes, ...m.goals, ...m.projects]) {
    expect(n.left, `${n.kind} ${n.id} leaves the view`).toBeGreaterThanOrEqual(-1);
    expect(n.right, `${n.kind} ${n.id} leaves the view`).toBeLessThanOrEqual(m.width + 1);
    expect(n.cut, `${n.kind} ${n.id} is cut off`).toBeLessThanOrEqual(1);
  }
}

for (const screen of ['desktop1600']) {
  test(`the fan's columns stand apart and its threads meet their boxes, ${screen}`, async ({ browser }) => {
    const { context, page } = await openFan(browser, screen);
    const m = await measure(page);
    expect(m.shape).toBe('fan');
    expect(m.wishes.map((n) => n.id)).toEqual(['w1', 'w2', 'w3', '__none__']);
    expectColumnsApart(m);
    expectThreadsMeetTheirBoxes(m);
    // A project stands beside its own goal, not above it.
    const draft = m.goals.find((n) => n.id === 'draft');
    expect(m.projects.find((n) => n.id === 'p1').top).toBeGreaterThanOrEqual(draft.top - 1);
    await context.close();
  });
}

// A tablet takes whichever shape its width gives the view; either way it holds.
for (const screen of ['tablet1024', 'tabletPortrait1024']) {
  test(`the fan holds on a tablet, ${screen}`, async ({ browser }) => {
    const { context, page } = await openFan(browser, screen);
    const m = await measure(page);
    for (const n of [...m.wishes, ...m.goals, ...m.projects]) {
      expect(n.left + m.rootLeft, `${n.kind} ${n.id} leaves the screen`).toBeGreaterThanOrEqual(0);
      expect(n.right + m.rootLeft, `${n.kind} ${n.id} leaves the screen`).toBeLessThanOrEqual(m.vw);
      expect(n.cut, `${n.kind} ${n.id} is cut off`).toBeLessThanOrEqual(1);
    }
    if (m.shape === 'fan') { expectColumnsApart(m); expectThreadsMeetTheirBoxes(m); }
    else expect(m.threads).toHaveLength(0);
    await context.close();
  });
}

test('the threads follow their boxes when the window changes size', async ({ browser }) => {
  const { context, page, viewport } = await openFan(browser, 'desktop1600');
  const before = await measure(page);
  await page.setViewportSize({ width: 1180, height: viewport.height });
  await settle(page);
  const after = await measure(page);
  expect(after.shape).toBe('fan');
  expect(after.width).toBeLessThan(before.width - 100);
  expectColumnsApart(after);
  expectThreadsMeetTheirBoxes(after);
  await context.close();
});

test('a wish in focus dims the rest, and a goal opens in the List', async ({ browser }) => {
  const { context, page } = await openFan(browser, 'desktop1600');
  await page.locator('[data-fan-wish="w1"]').click();
  await settle(page, 400);
  const m = await measure(page);
  const dim = (list) => Object.fromEntries(list.map((n) => [n.id, n.opacity < 0.6]));
  expect(dim(m.wishes)).toEqual({ w1: false, w2: true, w3: true, __none__: true });
  expect(dim(m.goals)).toEqual({ draft: false, book: false, walk: true, fit: true, sail: true });
  expect(dim(m.projects)).toEqual({ p1: false, p2: false, p3: false, p4: false, p5: true });

  await page.locator('[data-fan-open-goal="book"]').click();
  await expect(page.locator('[data-aspire-fan]')).toHaveCount(0);
  await expect(page.locator('[data-goals-view="list"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-goal-row="book"]')).toHaveAttribute('aria-pressed', 'true');
  await context.close();
});

test('on a phone the fan is an outline inside the screen, with no threads', async ({ browser }) => {
  const { context, page } = await openFan(browser, 'phone375');
  const m = await measure(page);
  expect(m.shape).toBe('outline');
  expect(m.threads).toHaveLength(0);
  expect(m.goals).toHaveLength(GOALS.length);
  expect(m.projects).toHaveLength(PROJECTS.length);
  for (const n of [...m.wishes, ...m.goals, ...m.projects]) {
    expect(n.left + m.rootLeft, `${n.kind} ${n.id} leaves the screen`).toBeGreaterThanOrEqual(0);
    expect(n.right + m.rootLeft, `${n.kind} ${n.id} leaves the screen`).toBeLessThanOrEqual(m.vw);
    expect(n.cut, `${n.kind} ${n.id} is cut off`).toBeLessThanOrEqual(1);
  }
  // The outline's last line scrolls clear of the floating buttons.
  await page.locator('[data-fan-scroll]').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const [box, fabs] = await Promise.all([page.locator('[data-aspire-fan]').boundingBox(), page.locator('[data-goals-fabs]').boundingBox()]);
  expect(box.height, 'the outline is long enough to scroll').toBeGreaterThan(600);
  expect(box.y + box.height, 'the last line stays under the buttons').toBeLessThanOrEqual(fabs.y + 1);
  await context.close();
});

test('the List | Roadmap | Aspire row fits a phone in every language', async ({ browser }) => {
  for (const locale of LOCALES) {
    const { context, page } = await openFan(browser, 'phone375', locale);
    const m = await page.evaluate(() => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
      const row = document.querySelector('[data-goal-controls]');
      return {
        buttons: [...row.querySelectorAll('[data-goals-view]')].map((el) => ({ ...box(el), cut: el.scrollWidth - el.clientWidth })),
        select: box(row.querySelector('select')),
        toggle: box(row.querySelector('[data-goals-view-toggle]')),
        headings: [...document.querySelectorAll('[data-aspire-fan] h3')].map((el) => el.scrollWidth - el.clientWidth),
        vw: window.innerWidth,
      };
    });
    expect(m.buttons).toHaveLength(3);
    for (const b of m.buttons) {
      expect(b.right, `${locale}: a view button leaves the screen`).toBeLessThanOrEqual(m.vw);
      expect(b.left, `${locale}: a view button leaves the screen`).toBeGreaterThanOrEqual(0);
      expect(b.cut, `${locale}: a view button is cut off`).toBeLessThanOrEqual(1);
    }
    // The area select keeps its 9rem, beside the switch or above it.
    expect(m.select.right - m.select.left, `${locale}: the area select is squeezed`).toBeGreaterThanOrEqual(143);
    for (const cut of m.headings) expect(cut, `${locale}: a heading is cut off`).toBeLessThanOrEqual(1);
    await context.close();
  }
});
