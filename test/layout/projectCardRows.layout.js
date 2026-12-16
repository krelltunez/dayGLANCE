// A project card's task rows, measured: whatever a row carries (a deadline
// with its date, the scheduled clock, a done task's nothing, a repeating
// task's time and repeat icon), its title, status icon, notes button and grip
// stand in one column each down the list (src/components/projects/
// taskRowSlots.js). And the PLANNER draws a repeating task as the SCHED card
// every other task there is (SchedTaskCard), not a line of its own.
//
// What it caught: a repeating row had no notes button and no sign it
// repeats; a scheduled row had no grip slot and a narrower marker, so its
// notes button sat right of the others; a done row's notes went to the
// edge; and a deadline's date pushed its row's notes button left. In the
// PLANNER the repeating tasks were thin lines above full cards.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

// A Wednesday.
const NOW = new Date(2026, 11, 16, 9, 0);

function seedRows() {
  const day = '2026-12-16';
  const projects = JSON.parse(localStorage.getItem('day-planner-projects') || '[]');
  projects.unshift({ id: 'lr-p', title: 'Row columns', status: 'active', color: 'bg-emerald-500', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' });
  localStorage.setItem('day-planner-projects', JSON.stringify(projects));
  const base = { projectId: 'lr-p', color: 'bg-emerald-500', notes: '', subtasks: [], duration: 30, priority: 0 };
  const unscheduled = JSON.parse(localStorage.getItem('day-planner-unscheduled') || '[]');
  unscheduled.push(
    { ...base, id: 'lr-open', title: 'Open task', completed: false, isAllDay: false },
    { ...base, id: 'lr-deadline', title: 'Task with a deadline', deadline: '2026-12-30', completed: false, isAllDay: false },
    { ...base, id: 'lr-done', title: 'Done task', completed: true, completedAt: '2026-12-15T10:00:00Z', isAllDay: false },
  );
  localStorage.setItem('day-planner-unscheduled', JSON.stringify(unscheduled));
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]');
  tasks.push({ ...base, id: 'lr-dated', title: 'Dated task', date: day, isAllDay: true, startTime: '00:00', completed: false });
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  const recurring = JSON.parse(localStorage.getItem('day-planner-recurring-tasks') || '[]');
  recurring.push(
    { ...base, id: 'lr-daily', title: 'Daily task', isAllDay: true, startTime: '00:00', recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [], exceptions: {} },
    // Mondays at nine: not today, with a time.
    { ...base, id: 'lr-weekly', title: 'Weekly task', isAllDay: false, startTime: '09:00', recurrence: { type: 'weekly', daysOfWeek: [1], startDate: '2026-12-07' }, completedDates: [], exceptions: {} },
  );
  localStorage.setItem('day-planner-recurring-tasks', JSON.stringify(recurring));
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

const ROWS = ['lr-open', 'lr-deadline', 'lr-done', 'lr-dated', 'lr-daily', 'lr-weekly'];

// Each row's columns: the title's left edge and the centres of its status
// icon, notes button and grip slot (its last child).
const measureRows = (page, ids) => page.evaluate((rowIds) => rowIds.map((id) => {
  const row = document.querySelector(`[data-project-task="${id}"], [data-project-series="${id}"]`);
  if (!row) return { id, missing: true };
  row.scrollIntoView({ block: 'center' });
  const rect = (sel) => row.querySelector(sel)?.getBoundingClientRect() ?? null;
  const mid = (r) => (r ? r.left + r.width / 2 : null);
  const title = rect('[data-row-title]');
  return {
    id,
    title: title?.left ?? null,
    status: mid(rect('[data-row-status-icon]')),
    notes: mid(rect('[data-row-notes]')),
    end: mid(row.lastElementChild?.getBoundingClientRect()),
    right: row.getBoundingClientRect().right,
  };
}), ids);

const CASES = [
  { name: 'phone', screen: 'phone375' },
  { name: 'desktop', screen: 'desktop1600' },
];

// The seeded project's card: the one holding its repeating row and a PLANNER button.
const projectCard = (page) => page.locator('[data-project-series="lr-daily"]')
  .locator('xpath=ancestor::*[.//button[contains(translate(., "planer", "PLANER"), "PLANNER")]][1]');

async function openProjects(page, screen) {
  if (VIEWPORTS[screen].layout === 'phone') {
    await page.getByRole('button', { name: /(^|\s)Goals$/ }).click();
    await page.getByRole('tab', { name: /Projects/ }).click();
  } else {
    await page.locator('[data-space-switcher] button').nth(1).click();
    const tab = page.getByRole('tab', { name: /Projects/ });
    if (await tab.count()) await tab.first().click();
  }
  await expect(page.locator('[data-project-series="lr-daily"]')).toBeAttached();
  // The phone's card folds its list after three rows: open it.
  const more = projectCard(page).getByRole('button', { name: /^\d+ more$/i });
  if (await more.count()) await more.click();
  await settle(page);
}

for (const { name, screen } of CASES) {
  test(`a project card's rows keep one column per control · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], now: NOW, after: seedRows });
    await openProjects(page, screen);
    const rows = await measureRows(page, ROWS);

    for (const row of rows) {
      expect(row.missing, `${row.id} is on the card`).toBeUndefined();
      expect(row.status, `${row.id} has a status icon`).not.toBeNull();
      expect(row.notes, `${row.id} has a notes button`).not.toBeNull();
    }
    const [first] = rows;
    for (const row of rows) {
      expect(Math.abs(row.right - first.right), `${row.id}: the rows are one width`).toBeLessThan(0.5);
      expect(Math.abs(row.title - first.title), `${row.id}: title column`).toBeLessThan(0.5);
      expect(Math.abs(row.status - first.status), `${row.id}: status column`).toBeLessThan(0.5);
      expect(Math.abs(row.notes - first.notes), `${row.id}: notes column`).toBeLessThan(0.5);
      expect(Math.abs(row.end - first.end), `${row.id}: grip column`).toBeLessThan(0.5);
    }
    // In that order, the status icon left of the notes, the grip last.
    expect(first.status).toBeLessThan(first.notes);
    expect(first.notes).toBeLessThan(first.end);

    await context.close();
  });

  test(`the PLANNER draws a repeating task as a SCHED card · ${name} · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport: VIEWPORTS[screen], now: NOW, after: seedRows });
    await openProjects(page, screen);
    await projectCard(page).getByRole('button', { name: /planner/i }).first().click();
    const daily = page.locator('[data-sched-task="recurring-lr-daily-2026-12-16"]');
    // Not today: on its next day, which the card names.
    const weekly = page.locator('[data-sched-task="recurring-lr-weekly-2026-12-21"]');
    const dated = page.locator('[data-sched-task="lr-dated"]');
    await expect(daily).toBeVisible();
    await expect(weekly).toBeVisible();
    await expect(dated).toBeVisible();
    await settle(page);

    const box = async (loc) => loc.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, width: r.width, height: r.height };
    });
    const [d, w, s] = [await box(daily), await box(weekly), await box(dated)];
    for (const [label, b] of [['daily', d], ['weekly', w]]) {
      expect(Math.abs(b.left - s.left), `${label}: in the column with the other cards`).toBeLessThan(0.5);
      expect(Math.abs(b.width - s.width), `${label}: as wide as the other cards`).toBeLessThan(0.5);
      expect(Math.abs(b.height - s.height), `${label}: as tall as the other cards`).toBeLessThan(1);
    }
    await expect(daily.locator('[data-sched-repeat]')).toHaveAttribute('title', 'Every day');
    await expect(weekly.locator('[data-sched-date]')).toHaveText('Mon, Dec 21');
    await expect(daily.locator('[data-sched-date]')).toHaveCount(0);

    await context.close();
  });
}
