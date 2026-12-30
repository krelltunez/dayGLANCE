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
import { createDoRecord } from '../../src/jobo/core.js';

const NOW = new Date(2026, 11, 16, 9, 0);
const AT = '2026-12-01T00:00:00.000Z';
const LONG_WISH = 'Be strong enough to hike hut to hut through the Dolomites with my children and their children when I am sixty';
const LONG_MOTTO = 'Place the next stone well, and then the one after it, and do not look up at the whole wall until the day is done';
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
  'day-planner-wishes': JSON.stringify({
    w1: wish('w1', 'Become a published author', 1), w2: wish('w2', LONG_WISH, 2), w3: wish('w3', 'Speak Italian', 3),
    m1: { ...wish('m1', 'Done beats perfect', 1), kind: 'motto' },
    m2: { ...wish('m2', LONG_MOTTO, 2), kind: 'motto' },
  }),
  'day-planner-goals': JSON.stringify(GOALS),
  'day-planner-projects': JSON.stringify(PROJECTS),
};

// Step four: time. Tasks in the projects, and JOBO records of work on them
// inside the last four weeks (and one in March, for the year). The ledger
// lives in IndexedDB, so the records ride in on a storage key and are put
// there before the reload.
const task = (id, projectId) => ({ id, title: id, projectId, date: '2026-12-10', startTime: '09:00', duration: 60, completed: false, lastModified: AT });
const TASKS = [task('t1', 'p2'), task('t2', 'p1'), task('t3', 'p4'), task('t4', 'p5'), task('t5', undefined)];
const record = (n, taskId, date, startTime, endTime) => createDoRecord({
  id: `do:fan:${n}`, taskId, timing: 'timed', date, startTime, endDate: date, endTime, title: taskId, planSnapshot: null,
  source: 'manual', progress: 'completed', createdAt: AT, updatedAt: AT, observedAt: AT, deleted: false,
});
const RECORDS = [
  record(1, 't1', '2026-12-08', '09:00', '13:00'),   // p2 (draft): 4h
  record(2, 't1', '2026-12-09', '09:00', '11:00'),   // p2: 2h more
  record(3, 't2', '2026-12-09', '14:00', '15:00'),   // p1 (draft): 1h
  record(4, 't3', '2026-12-10', '09:00', '10:30'),   // p4 (book): 1h 30m
  record(5, 't4', '2026-12-11', '07:00', '07:30'),   // p5 (fit): 30m
  record(6, 't5', '2026-12-11', '12:00', '12:45'),   // no project: outside
  record(7, 't3', '2026-03-02', '09:00', '17:00'),   // p4, in March: the year only
];
const MINUTES = { goals: { draft: 420, book: 90, fit: 30, walk: 0, sail: 0 }, total: 585 };
const TIME_STORAGE = {
  ...STORAGE,
  'day-planner-jobo-enabled': 'true',
  'day-planner-tasks': JSON.stringify(TASKS),
  'lr-jobo-seed': JSON.stringify(RECORDS),
};
async function seedLedger() {
  const records = JSON.parse(localStorage.getItem('lr-jobo-seed'));
  localStorage.removeItem('lr-jobo-seed');
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('dayglance-jobo', 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('kv')) request.result.createObjectStore('kv'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction(db.objectStoreNames[0], 'readwrite');
    tx.objectStore(db.objectStoreNames[0]).put(records, 'records');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

async function openFan(browser, screen, locale = 'en', { time = false, storage = time ? TIME_STORAGE : STORAGE } = {}) {
  const viewport = VIEWPORTS[screen];
  const { context, page } = await openApp(browser, { viewport, locale, now: NOW, storage, after: time ? seedLedger : undefined });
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
    const time = el.querySelector('[data-fan-time]');
    return {
      kind, id: el.getAttribute(attr), ...box(el), cut: text.scrollWidth - text.clientWidth, opacity: Number(getComputedStyle(el).opacity),
      minutes: time ? Number(time.dataset.fanTime) : null,
      time: time ? box(time) : null,
      title: box(text),
    };
  });
  const threads = [...root.querySelectorAll('[data-fan-thread]')].map((el) => {
    const n = el.getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number);
    return { key: el.dataset.fanThread, kind: el.dataset.fanThreadKind, x1: n[0], y1: n[1], x2: n[6], y2: n[7], width: Number(el.getAttribute('stroke-width')) };
  });
  return {
    shape: root.dataset.aspireFan,
    width: base.width, rootLeft: base.left, rootRight: base.right,
    wishes: nodes('data-fan-wish', 'wish'), goals: nodes('data-fan-goal', 'goal'), projects: nodes('data-fan-project', 'project'),
    threads, vw: window.innerWidth,
    total: Number(root.querySelector('[data-fan-time-total]')?.dataset.fanTimeTotal ?? NaN),
    summary: root.querySelector('[data-fan-time-summary]') ? box(root.querySelector('[data-fan-time-summary]')) : null,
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

// Step four (#1686): with JOBO on, a thread is as wide as the time recorded
// on it, and every box says its hours where they can be read.
const wishThread = (m, goalId) => m.threads.find((t) => t.kind === 'wish' && t.key.endsWith(`>${goalId}`));
function expectHoursReadable(m) {
  for (const n of [...m.wishes, ...m.goals, ...m.projects]) {
    expect(n.minutes, `${n.kind} ${n.id} says no hours`).not.toBeNull();
    expect(n.time.left, `${n.kind} ${n.id}: its hours leave the box`).toBeGreaterThanOrEqual(n.left - 1);
    expect(n.time.right, `${n.kind} ${n.id}: its hours leave the box`).toBeLessThanOrEqual(n.right + 1);
    expect(n.time.bottom, `${n.kind} ${n.id}: its hours leave the box`).toBeLessThanOrEqual(n.bottom + 1);
    expect(n.time.right - n.time.left, `${n.kind} ${n.id}: its hours are squeezed away`).toBeGreaterThan(8);
  }
}

test('a thread is as wide as its hours, and every box says its hours', async ({ browser }) => {
  const { context, page } = await openFan(browser, 'desktop1600', 'en', { time: true });
  const m = await measure(page);
  expect(m.total).toBe(MINUTES.total);
  expect(Object.fromEntries(m.goals.map((n) => [n.id, n.minutes]))).toEqual(MINUTES.goals);
  expect(Object.fromEntries(m.wishes.map((n) => [n.id, n.minutes]))).toEqual({ w1: 510, w2: 30, w3: 0, __none__: 0 });
  // Widths follow the hours: the most time is the widest, none is a hairline.
  const width = (goalId) => wishThread(m, goalId).width;
  expect(width('draft')).toBe(14);
  expect(width('book')).toBeGreaterThan(width('fit'));
  expect(width('fit')).toBeGreaterThan(width('walk'));
  expect(width('walk')).toBeLessThan(2);
  expect(width('sail')).toBe(width('walk'));
  // In proportion: 90 of 420 minutes sits between the least and the most by that share.
  expect((width('book') - 2.5) / (14 - 2.5)).toBeCloseTo(90 / 420, 1);
  expectHoursReadable(m);
  expectColumnsApart(m);
  expectThreadsMeetTheirBoxes(m);
  // The summary stands in the wishes' column, above the first wish.
  expect(m.summary.bottom).toBeLessThanOrEqual(m.wishes[0].top + 1);
  expect(m.summary.right).toBeLessThanOrEqual(Math.max(...m.wishes.map((n) => n.right)) + 1);

  // The year takes in March: the book's goal is now the widest.
  await page.locator('[data-fan-range="year"]').click();
  await settle(page, 400);
  const year = await measure(page);
  expect(year.total).toBe(MINUTES.total + 480);
  expect(wishThread(year, 'book').width).toBe(14);
  expect(wishThread(year, 'draft').width).toBeLessThan(14);
  expectThreadsMeetTheirBoxes(year);
  await context.close();
});

test('with JOBO off the fan says no hours and its threads are one width', async ({ browser }) => {
  const { context, page } = await openFan(browser, 'desktop1600');
  const m = await measure(page);
  expect(m.summary).toBeNull();
  expect([...m.wishes, ...m.goals, ...m.projects].every((n) => n.minutes === null)).toBe(true);
  expect(new Set(m.threads.filter((t) => t.kind === 'wish').map((t) => t.width)).size).toBe(1);
  await context.close();
});

test('on a phone every box says its hours beside its title, in every language', async ({ browser }) => {
  for (const locale of LOCALES) {
    const { context, page } = await openFan(browser, 'phone375', locale, { time: true });
    const m = await measure(page);
    expect(m.shape).toBe('outline');
    expect(m.total, locale).toBe(MINUTES.total);
    expectHoursReadable(m);
    for (const n of [...m.wishes, ...m.goals, ...m.projects]) {
      expect(n.right + m.rootLeft, `${locale}: ${n.kind} ${n.id} leaves the screen`).toBeLessThanOrEqual(m.vw);
      expect(n.cut, `${locale}: ${n.kind} ${n.id} is cut off`).toBeLessThanOrEqual(1);
    }
    // A project's hours stand to the right of its title, never on it.
    for (const n of m.projects) expect(n.time.left, `${locale}: ${n.id}`).toBeGreaterThanOrEqual(n.title.right - 1);
    // The range switch and the summary stay inside the screen.
    const range = await page.locator('[data-fan-range]').evaluateAll((els) => els.map((el) => ({ right: el.getBoundingClientRect().right, cut: el.scrollWidth - el.clientWidth })));
    for (const r of range) { expect(r.right, `${locale}: the range leaves the screen`).toBeLessThanOrEqual(m.vw); expect(r.cut, locale).toBeLessThanOrEqual(1); }
    await context.close();
  }
});

// A project's box says what it holds: its tasks, today's repeating ones and
// its nearest deadline, inside the box, under the title and clear of the hours.
const FACTS_STORAGE = {
  ...TIME_STORAGE,
  'day-planner-unscheduled': JSON.stringify([{ id: 'u1', title: 'Send the pages', projectId: 'p3', duration: 30, completed: false, deadline: '2026-12-13', lastModified: AT }]),
  'day-planner-recurring-tasks': JSON.stringify([{ id: 's1', title: 'Read', projectId: 'p3', isAllDay: true, duration: 30, completedDates: [], recurrence: { type: 'daily', startDate: '2026-12-01' }, lastModified: AT }]),
};
for (const [screen, locales] of [['desktop1600', ['en']], ['phone375', LOCALES]]) {
  test(`a project's box holds its counts and its deadline, ${screen}`, async ({ browser }) => {
    for (const locale of locales) {
      const { context, page } = await openFan(browser, screen, locale, { time: true, storage: FACTS_STORAGE });
      const boxes = await page.locator('[data-fan-project]').evaluateAll((els) => els.map((el) => {
        const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        return {
          id: el.dataset.fanProject, ...box(el), title: box(el.querySelector('[data-fan-project-title]')), time: box(el.querySelector('[data-fan-time]')),
          count: el.querySelector('[data-fan-task-count]')?.dataset.fanTaskCount,
          facts: [...el.querySelector('[data-fan-project-facts]').children].map(box),
        };
      }));
      expect(boxes).toHaveLength(PROJECTS.length);
      for (const b of boxes) {
        for (const f of b.facts) {
          expect(f.left, `${locale} ${b.id}`).toBeGreaterThanOrEqual(b.left);
          expect(f.right, `${locale} ${b.id}: a fact runs into the hours`).toBeLessThanOrEqual(b.time.left + 1);
          expect(f.top, `${locale} ${b.id}: a fact stands on the title`).toBeGreaterThanOrEqual(b.title.bottom - 2);
          expect(f.bottom, `${locale} ${b.id}`).toBeLessThanOrEqual(b.bottom + 1);
        }
      }
      expect(boxes.find((b) => b.id === 'p2').count).toBe('0/1');
      expect(boxes.find((b) => b.id === 'p3').facts).toHaveLength(3);
      if (screen === 'desktop1600') expectThreadsMeetTheirBoxes(await measure(page));
      if (process.env.SHOT && locale === 'en') await page.screenshot({ path: `${process.env.SHOT}/${screen}.png` });
      await context.close();
    }
  });
}

// The notebook's mottos stand in a strip over the fan, where the Projects
// tab's deadline strip stands: under the view toggle, over what scrolls,
// every motto whole. It opens the notebook.
const measureStrip = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
  const strip = document.querySelector('[data-motto-strip]');
  if (!strip) return null;
  return {
    strip: box(strip),
    clipped: strip.scrollHeight - strip.clientHeight,
    mottos: [...strip.querySelectorAll('[data-motto-text]')].map((el) => ({ ...box(el), text: el.textContent, wide: el.scrollWidth - el.clientWidth, mark: box(el.previousElementSibling) })),
    toggle: box(document.querySelector('[data-goals-view-toggle]')),
    fan: box(document.querySelector('[data-aspire-fan]')),
    vw: window.innerWidth,
  };
});

for (const screen of ['desktop1600', 'phone375']) {
  test(`the mottos stand in a strip over the fan, every one whole, ${screen}`, async ({ browser }) => {
    const { context, page } = await openFan(browser, screen);
    const m = await measureStrip(page);
    expect(m.mottos.map((x) => x.text)).toEqual(['Done beats perfect', LONG_MOTTO]);
    expect(m.strip.top).toBeGreaterThanOrEqual(m.toggle.bottom - 1);
    expect(m.strip.bottom).toBeLessThanOrEqual(m.fan.top + 1);
    expect(m.clipped, 'the strip cuts a motto off').toBeLessThanOrEqual(1);
    for (const motto of m.mottos) {
      expect(motto.left, motto.text).toBeGreaterThanOrEqual(m.strip.left);
      expect(motto.right, motto.text).toBeLessThanOrEqual(Math.min(m.strip.right, m.vw) + 1);
      expect(motto.top).toBeGreaterThanOrEqual(m.strip.top - 1);
      expect(motto.bottom).toBeLessThanOrEqual(m.strip.bottom + 1);
      expect(motto.wide, `${motto.text} is cut off`).toBeLessThanOrEqual(1);
      // Its mark stands beside its first line, however many it runs to.
      expect(motto.mark.bottom, `${motto.text}: its mark`).toBeLessThanOrEqual(motto.top + 20);
      expect(motto.mark.right).toBeLessThanOrEqual(motto.left);
    }
    // The strip stays put while the fan scrolls under it.
    await page.locator('[data-motto-strip]').click();
    await expect(page.locator('[data-aspire-modal] [role="dialog"]')).toBeVisible();
    await context.close();
  });
}

test('there is no strip with no motto written, and none on the List', async ({ browser }) => {
  const viewport = VIEWPORTS.desktop1600;
  const wishes = JSON.parse(STORAGE['day-planner-wishes']);
  delete wishes.m1; delete wishes.m2;
  const { context, page } = await openApp(browser, { viewport, now: NOW, storage: { ...STORAGE, 'day-planner-wishes': JSON.stringify(wishes) } });
  await page.locator('[data-space-switcher] button').nth(1).click();
  await page.locator('[data-aspire-fan]').waitFor();
  expect(await page.locator('[data-motto-strip]').count()).toBe(0);
  await context.close();

  const o = await openFan(browser, 'desktop1600');
  expect(await o.page.locator('[data-motto-strip]').count()).toBe(1);
  await o.page.locator('[data-goals-view="list"]').click();
  await expect(o.page.locator('[data-motto-strip]')).toHaveCount(0);
  await o.context.close();
});

// 'A' opens the notebook: in the Goals space it opens and closes it; from the
// Calendar it goes to the Goals space first.
test("A opens the notebook, from the Calendar too", async ({ browser }) => {
  const viewport = VIEWPORTS.desktop1600;
  const { context, page } = await openApp(browser, { viewport, now: NOW, storage: STORAGE });
  const dialog = page.locator('[data-aspire-modal] [role="dialog"]');
  // The app's key listener is up once the header is drawn and settled.
  await page.locator('[data-space-switcher]').waitFor();
  await settle(page, 1000);
  await page.locator('body').press('a');
  await expect(dialog).toBeVisible();
  await expect(page.locator('[data-aspire-fan]')).toHaveCount(1);
  // Typing an "a" on a line is typing, not the shortcut.
  await page.locator('[data-notebook-page="wish"] [data-notebook-line="new"] textarea').fill('a walk a day');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.locator('body').press('a');
  await expect(dialog).toBeVisible();
  await page.locator('[data-aspire-modal] h2').click();
  await page.keyboard.press('a');
  await expect(dialog).toHaveCount(0);
  await context.close();

  // With Aspire off the key does nothing.
  const off = await openApp(browser, { viewport, now: NOW, storage: { ...STORAGE, 'day-planner-aspire-enabled': 'false' } });
  await off.page.locator('[data-space-switcher]').waitFor();
  await settle(off.page, 1000);
  await off.page.locator('body').press('a');
  await off.page.waitForTimeout(400);
  await expect(off.page.locator('[data-aspire-modal]')).toHaveCount(0);
  await expect(off.page.locator('[data-goals-view-toggle]')).toHaveCount(0);
  await off.context.close();
});
