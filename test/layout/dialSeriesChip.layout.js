// The Day Dial's All Day pill draws a repeating project's all-day series
// (one chip a day, or not shown) as ONE chip with its count, "Herbs 0/2"
// (utils/dayDial.js dialSeriesChips), in place of its occurrences; a project
// set to each task stays task by task. The count is never cut: a long project
// title gives way first. Pressed, the chip lists the day's tasks, and a tick
// there counts at once, the sheet staying open.
import { expect, test } from '@playwright/test';
import { VIEWPORTS, openApp, settle } from './app.js';

function seed() {
  const day = '2026-07-02';
  const at = '2026-06-01T00:00:00.000Z';
  const cadence = { type: 'daily', startDate: '2026-06-01' };
  const projects = JSON.parse(localStorage.getItem('day-planner-projects') || '[]');
  projects.unshift(
    { id: 'dsc-off', title: 'Plants', status: 'active', color: 'bg-emerald-500', recurrence: cadence, seriesOnCalendar: 'hidden', createdAt: at, updatedAt: at },
    // Longer than the pill: its title is cut, never its count.
    { id: 'dsc-sum', title: 'Herbs on the kitchen windowsill and the balcony boxes', status: 'active', color: 'bg-purple-500', recurrence: cadence, seriesOnCalendar: 'summary', createdAt: at, updatedAt: at },
    { id: 'dsc-on', title: 'Cat', status: 'active', color: 'bg-amber-500', recurrence: cadence, createdAt: at, updatedAt: at },
  );
  localStorage.setItem('day-planner-projects', JSON.stringify(projects));
  localStorage.setItem('day-planner-goals-projects-enabled', 'true');
  const series = (id, title, projectId) => ({
    id, title, projectId, isAllDay: true, startTime: '00:00', duration: 30, color: 'bg-emerald-500',
    recurrence: cadence, completedDates: [], exceptions: {}, notes: '', subtasks: [],
  });
  localStorage.setItem('day-planner-recurring-tasks', JSON.stringify([
    series('dsc-water', 'Water the plants', 'dsc-off'),
    series('dsc-basil', 'Pinch the basil', 'dsc-sum'),
    series('dsc-mint', 'Cut the mint', 'dsc-sum'),
    series('dsc-feed', 'Feed the cat', 'dsc-on'),
  ]));
  const tasks = JSON.parse(localStorage.getItem('day-planner-tasks') || '[]').filter((t) => t.date !== day);
  localStorage.setItem('day-planner-tasks', JSON.stringify(tasks));
  localStorage.setItem('day-planner-routines-enabled', 'false');
}

for (const screen of ['desktop1600', 'phone375']) {
  test(`the dial's All Day pill counts a repeating project · ${screen}`, async ({ browser }) => {
    const { context, page } = await openApp(browser, {
      viewport: VIEWPORTS[screen], now: new Date(2026, 6, 2, 7, 0),
      after: seed,
    });
    // The header's dial button: the desktop's, or the phone's GLANCE header.
    await page.locator(screen === 'phone375' ? 'button[aria-label="Day Dial"]' : 'button[title="Calendar day (O)"]').first().click();
    const herbs = page.locator('[data-dial-series="dsc-sum"]');
    const plants = page.locator('[data-dial-series="dsc-off"]');
    await expect(herbs).toBeVisible();
    await settle(page);

    // One chip per project not drawn task by task, none for the project
    // drawn task by task, whose series is its own chip. The desktop's pill
    // keeps to one row, so what does not fit is in its "+N".
    const drawn = await page.locator('[data-dial-series]').evaluateAll((n) => n.map((x) => x.dataset.dialSeries).sort());
    if (screen === 'phone375') {
      expect(drawn).toEqual(['dsc-off', 'dsc-sum']);
      await expect(plants).toContainText('0/1');
    } else {
      expect(drawn).toEqual(['dsc-sum']);
      await expect(page.getByTitle('1 more')).toBeVisible();
    }
    await expect(page.locator('[data-dial-allday]', { hasText: 'Feed the cat' })).toBeVisible();
    for (const title of ['Pinch the basil', 'Cut the mint', 'Water the plants']) {
      await expect(page.locator('[data-dial-allday]', { hasText: title }), `${title} is in its chip`).toHaveCount(0);
    }

    // The long title is cut, the count is whole and inside its chip.
    const geo = await herbs.evaluate((chip) => {
      const count = chip.querySelector('[data-dial-count]');
      const title = chip.querySelector('.truncate');
      const c = count.getBoundingClientRect();
      const b = chip.getBoundingClientRect();
      return {
        text: count.textContent,
        whole: count.scrollWidth <= count.clientWidth + 1,
        inside: c.left >= b.left - 0.5 && c.right <= b.right + 0.5,
        visible: c.width > 0,
        titleCut: title.scrollWidth > title.clientWidth,
      };
    });
    expect(geo.text).toBe('0/2');
    expect(geo.visible && geo.whole && geo.inside, 'the count is drawn whole').toBe(true);
    expect(geo.titleCut, 'the long title gives way first').toBe(true);

    // Pressed: the day's tasks, ticked in place; the sheet stays open.
    await herbs.click();
    const list = page.locator('[data-dial-series-list="dsc-sum"]');
    await expect(list).toBeVisible();
    await expect(list.locator('button')).toHaveCount(2);
    const box = await list.boundingBox();
    const vp = page.viewportSize();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width);
    expect(box.y + box.height).toBeLessThanOrEqual(vp.height);
    await list.locator('button', { hasText: 'Cut the mint' }).click();
    await expect(list).toBeVisible();
    await expect(list.locator('button[aria-pressed="true"]')).toHaveCount(1);
    await expect(page.getByRole('dialog').filter({ has: list })).toContainText('1/2');
    await context.close();
  });
}
