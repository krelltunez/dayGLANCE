// Six tasks at the same hour, measured (#2598): a timeline column draws as
// many lanes as its width holds, each at least a minimum lane wide, and one
// "+N" for the rest (src/utils/conflictPosition.js laneCapacity and
// laneOverflows, components/LaneOverflowChip.jsx).
//
// What it caught: the lanes only grew narrower, so six tasks at once in
// DAY's 8-hour column left a card one character of title wide.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

const IDS = ['lo-1', 'lo-2', 'lo-3', 'lo-4', 'lo-5', 'lo-6'];
// The narrowest a lane may be (MIN_LANE_PX, MIN_CHIP_LANE_PX), less a card's
// 0.25rem of margin.
const CARD_MIN = 160 - 4;
const CHIP_MIN = 72 - 4;

function seedPileUp() {
  const day = '2026-07-02';
  const ids = ['lo-1', 'lo-2', 'lo-3', 'lo-4', 'lo-5', 'lo-6'];
  const titles = ['整理课程资料', '修复同步问题', '询问成绩', '等待回复', '买菜', 'Review the pull request'];
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  ids.forEach((id, i) => tasks.push({
    id, title: titles[i], date: day, startTime: '10:00', duration: 60, isAllDay: false,
    color: ['bg-blue-500', 'bg-orange-500', 'bg-teal-500', 'bg-red-500', 'bg-purple-500', 'bg-green-500'][i],
    completed: false, notes: '', subtasks: [],
  }));
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-routines-enabled', 'false');
  localStorage.setItem('day-planner-jobo-enabled', 'true');
}

const measure = (page, ids) => page.evaluate((taskIds) => {
  const shown = (el) => el.getClientRects().length > 0;
  const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; };
  const chip = [...document.querySelectorAll('[data-lane-overflow]')].find(shown);
  chip?.scrollIntoView({ block: 'center' });
  const cards = taskIds
    .map((id) => [...document.querySelectorAll(`[data-task-id="${id}"]`)].find(shown))
    .filter(Boolean)
    .map((el) => ({ id: el.dataset.taskId, ...rect(el) }));
  const chips = [...document.querySelectorAll('[data-lane-overflow]')].filter(shown);
  return {
    cards,
    chips: chips.map((el) => ({ count: Number(el.dataset.laneOverflow), ...rect(el) })),
  };
}, ids);

const CASES = [
  { name: 'DAY', storage: { 'day-planner-default-view': '"day"' }, min: CARD_MIN },
  { name: 'MULTI', storage: { 'day-planner-default-view': '"multi"' }, min: CARD_MIN },
  { name: 'WEEK', storage: { 'day-planner-default-view': '"week"' }, min: CHIP_MIN },
  { name: 'JOBO', storage: { 'day-planner-default-view': '"jobo"' }, min: CARD_MIN },
];

for (const { name, storage, min } of CASES) {
  test(`six tasks at once: lanes at least ${min + 4}px, the rest one "+N" · ${name} · desktop1600`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS.desktop1600, now: new Date(2026, 6, 2, 7, 0), storage, after: seedPileUp,
    });
    await expect(page.locator('[data-task-id="lo-1"]').first()).toBeAttached();
    await settle(page);
    const { cards, chips } = await measure(page, IDS);

    // One "+N", standing for exactly the cards not drawn.
    expect(chips, 'one "+N" for the pile-up').toHaveLength(1);
    const [chip] = chips;
    expect(cards.length, 'at least one card drawn').toBeGreaterThan(0);
    expect(cards.length + chip.count, 'every task drawn or counted').toBe(IDS.length);
    // Every card drawn is at least a lane wide.
    for (const c of cards) expect(c.width, `${c.id} is a lane wide`).toBeGreaterThanOrEqual(min);
    // The "+N" is beside the cards, over their hour, covering none of them.
    for (const c of cards) {
      expect(chip.left, `the "+N" is right of ${c.id}`).toBeGreaterThanOrEqual(c.right - 0.5);
      expect(chip.top).toBeLessThan(c.bottom);
      expect(c.top).toBeLessThan(chip.bottom);
    }

    // Pressed, it lists the cards it stands for.
    await page.locator('[data-lane-overflow]').filter({ visible: true }).first().click();
    const rows = page.locator('[data-lane-overflow-list] [data-lane-overflow-row]');
    await expect(rows).toHaveCount(chip.count);
    const listed = await rows.evaluateAll((els) => els.map((el) => el.dataset.laneOverflowRow));
    expect(new Set([...listed, ...cards.map((c) => c.id)]), 'drawn and listed are the six, once each').toEqual(new Set(IDS));

    await context.close();
  });
}
