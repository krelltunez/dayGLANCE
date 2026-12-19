// GLANCE ends with GLANCEahead, tomorrow's preview: below today's Repeating
// projects and Routines, on the phone and in the desktop sidebar. It sat
// between the two once the Repeating projects section was added above it.
import { test, expect } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const at = '2026-06-01T00:00:00.000Z';
  const cadence = { type: 'daily', startDate: '2026-06-01' };
  const projects = JSON.parse(localStorage.getItem('day-planner-projects') || '[]');
  projects.unshift({ id: 'gso-plants', title: 'Plants', status: 'active', color: 'bg-emerald-500', recurrence: cadence, seriesOnCalendar: 'hidden', createdAt: at, updatedAt: at });
  localStorage.setItem('day-planner-projects', JSON.stringify(projects));
  localStorage.setItem('day-planner-goals-projects-enabled', 'true');
  localStorage.setItem('day-planner-recurring-tasks', JSON.stringify([{
    id: 'gso-water', title: 'Water the plants', projectId: 'gso-plants', isAllDay: true, startTime: '00:00', duration: 30,
    color: 'bg-emerald-500', recurrence: cadence, completedDates: [], exceptions: {}, notes: '', subtasks: [],
  }]));
  localStorage.setItem('day-planner-routines-enabled', 'true');
}

const CASES = [
  { name: 'desktop sidebar', screen: 'desktop1600', storage: { 'day-planner-default-view': '"day"' } },
  { name: 'phone GLANCE', screen: 'phone375', storage: {}, tab: 'dayglance' },
];

for (const { name, screen, storage, tab } of CASES) {
  test(`GLANCEahead is the last section of GLANCE · ${name}`, async ({ browser }) => {
    // 20:00 in the browser's zone (the harness runs it in Mountain time): the
    // evening, when GLANCEahead shows.
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date('2026-07-02T20:00:00-06:00'), storage, after: seed,
    });
    if (tab) await page.locator(`[data-mobile-tab="${tab}"]`).click();
    const visible = (sel) => page.locator(sel).filter({ visible: true }).first();
    const ahead = visible('[data-glance-ahead]');
    await expect(ahead).toBeVisible();
    await settle(page);
    const top = async (loc) => (await loc.boundingBox()).y;
    const bottom = async (loc) => { const b = await loc.boundingBox(); return b.y + b.height; };
    const aheadTop = await top(ahead);
    for (const sel of ['[data-glance-repeating]', '[data-glance-routines]']) {
      const section = visible(sel);
      await expect(section, sel).toBeVisible();
      expect(aheadTop, `GLANCEahead below ${sel}`).toBeGreaterThanOrEqual(await bottom(section));
    }
    await context.close();
  });
}
