// The "Manually Schedule" modal of a frame: narrow on a phone, held either
// way up, and twice that width on a tablet or desktop, always on screen.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const day = '2026-07-02';
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-recurring-tasks', '[]');
  localStorage.setItem('day-planner-gtd-frames', JSON.stringify([{
    id: 'layout-frame', label: 'Deep work', start: '13:00', end: '16:00', days: [0, 1, 2, 3, 4, 5, 6],
    color: 'bg-blue-500', enabled: true, tagAffinity: [], exceptions: {}, createdAt: '2026-06-01T00:00:00.000Z',
  }]));
}

const SCREENS = [
  ['phone375', VIEWPORTS.phone375, 320],
  ['phone on its side', { width: 812, height: 375, isMobile: true }, 320],
  ['desktop at its narrowest', { width: 721, height: 800, isMobile: false }, 640],
  ['tablet1024', VIEWPORTS.tablet1024, 640],
  ['desktop1600', VIEWPORTS.desktop1600, 640],
];
for (const [name, viewport, width] of SCREENS) {
  test(`a frame's Manually Schedule modal is ${width}px wide · ${name}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, { viewport, now: new Date('2026-07-02T10:00:00-06:00'), after: seed });
    await settle(page);
    await page.locator('button[aria-label="Manually Schedule"]').first().dispatchEvent('click');
    const modal = page.locator('[data-frame-schedule]');
    await expect(modal).toBeVisible();
    const box = await modal.boundingBox();
    expect(box.width).toBe(width);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    await context.close();
  });
}
