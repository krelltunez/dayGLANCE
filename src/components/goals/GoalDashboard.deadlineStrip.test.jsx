import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { loaders } from '../../locales.js';
import { DayPlannerContext } from '../../context/DayPlannerContext.jsx';
import { FeaturesContext } from '../../context/FeaturesContext.jsx';
import { SyncContext } from '../../context/SyncContext.jsx';
import GoalDashboard from './GoalDashboard.jsx';
import { dateToString } from '../../utils/taskUtils.js';
import { DEADLINE_URGENT_TEXT_CLASS } from '../../utils/projectDeadlineStrip.js';

// The Projects tab's "upcoming deadlines" strip, on the real dashboard and
// the real cards: where it is drawn, what it lists, and that it is not drawn
// at all with nothing to list. What a click, the wheel and the arrows do
// needs a layout engine and is checked in a browser; the rules they follow
// are in utils/projectDeadlineStrip.test.js and utils/scrollCardRow.test.js.
vi.mock('./GoalTimeline.jsx', () => ({
  DEFAULT_PERIOD: '6m',
  default: () => <div data-goal-timeline />,
  GoalRangeToggle: ({ value }) => <div data-goal-range={value} />,
}));

async function i18nFor(language) {
  const bundle = await loaders[language]();
  const i18n = i18next.createInstance();
  await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: bundle } }, interpolation: { escapeValue: false } });
  return i18n;
}

// The clock the dashboard reads: noon, so the day is the same in any zone.
const NOW = new Date(2030, 2, 12, 12, 0, 0); // Tuesday 12 March 2030
const day = (offset) => dateToString(new Date(2030, 2, 12 + offset, 12));

const GOALS = [{ id: 'g1', title: 'Get fit', status: 'active', color: 'bg-blue-500' }];
const PROJECTS = [
  { id: 'web', title: 'Website relaunch', status: 'active', color: 'bg-blue-500', sortOrder: 0 },
  { id: 'tax', title: 'Taxes', status: 'active', color: 'bg-red-500', sortOrder: 10 },
  { id: 'paused', title: 'Podcast', status: 'on-hold', sortOrder: 20 },
  { id: 'done', title: 'Move house', status: 'completed', sortOrder: 30 },
  { id: 'linked', title: 'Goal project', goalId: 'g1', status: 'active' },
];
const task = (id, title, projectId, deadline, extra = {}) => ({ id, title, projectId, deadline, duration: 30, completed: false, ...extra });
const UNSCHEDULED = [
  task('far', 'Migrate DNS', 'web', day(20)),
  task('today', 'Pick a host', 'web', day(0)),
  // Due the same day as 'today', and ahead of it in the Inbox: the board has
  // Website relaunch before Taxes, so the strip has 'today' first.
  task('sameDay', 'Print the forms', 'tax', day(0)),
  task('late', 'Gather receipts', 'tax', day(-3)),
  task('edge', 'File the return', 'tax', day(28)),
  task('beyond', 'Next year', 'tax', day(29)),
  task('finished', 'Already filed', 'tax', day(1), { completed: true }),
  task('plain', 'No deadline', 'web', undefined),
  task('onhold', 'Record episode', 'paused', day(2)),
  task('closed', 'Return the keys', 'done', day(2)),
  task('goal', 'Goal task', 'linked', day(1)),
  task('inbox', 'Inbox deadline', undefined, day(1)),
];

const planner = (overrides = {}) => ({
  tasks: [], unscheduledTasks: UNSCHEDULED, recurringTasks: [],
  setTasks: vi.fn(), setUnscheduledTasks: vi.fn(),
  getTodayStr: () => day(0), currentTime: NOW, currentTimeMinutes: 720,
  showAddTask: false, setShowAddTask: vi.fn(), setShowNewTaskDeadlinePicker: vi.fn(),
  isMobile: false, isTablet: false, darkMode: false, use24HourClock: false,
  cardBg: 'bg-white', borderClass: 'border-stone-200', textPrimary: 'text-stone-900', textSecondary: 'text-stone-500', hoverBg: 'hover:bg-stone-100',
  expandedNotesTaskId: null, setExpandedNotesTaskId: vi.fn(),
  spaceCardSize: 'normal', setSpaceCardSize: vi.fn(),
  scheduleDeadlineTaskAt: vi.fn(), openMobileEditTask: vi.fn(),
  ...overrides,
});
const features = (overrides = {}) => ({
  goals: GOALS, projects: PROJECTS, setProjects: vi.fn(),
  areas: [], goalsAreaFilter: 'all', setGoalsAreaFilter: vi.fn(), goalsViewMode: 'list', setGoalsViewMode: vi.fn(),
  goalsDashboardFocusId: null, setGoalsDashboardFocusId: vi.fn(),
  addGoal: vi.fn(), updateGoal: vi.fn(), deleteGoal: vi.fn(),
  addProject: vi.fn(), updateProject: vi.fn(), moveProject: vi.fn(),
  plannerProjectId: null, setPlannerProjectId: vi.fn(),
  isVisibleForUser: () => true, multiUserEnabled: false, users: [],
  goalsProjectsEnabled: true,
  ...overrides,
});

let i18n;
beforeEach(async () => { i18n = i18n || await i18nFor('en'); });

const html = (props = { desktop: true, initialSidebarTab: 'projects' }, { plannerOverrides, featureOverrides } = {}) => renderToStaticMarkup(
  <I18nextProvider i18n={i18n}>
    <DayPlannerContext.Provider value={planner(plannerOverrides)}>
      <FeaturesContext.Provider value={features(featureOverrides)}>
        <SyncContext.Provider value={{ createProjectNote: vi.fn(), openInObsidian: vi.fn() }}>
          <GoalDashboard isActive {...props} />
        </SyncContext.Provider>
      </FeaturesContext.Provider>
    </DayPlannerContext.Provider>
  </I18nextProvider>,
);

// The strip's own markup, and its cards in order as [id, label].
const stripOf = (markup) => {
  const start = markup.indexOf('data-deadline-strip="true"');
  if (start === -1) return null;
  const from = markup.lastIndexOf('<div', start);
  const end = markup.indexOf('data-proj-id', start);
  const endMobile = markup.indexOf('data-standalone-list', start);
  const stops = [end, endMobile].filter((i) => i > start);
  return markup.slice(from, stops.length ? Math.min(...stops) : undefined);
};
const cards = (markup) => [...(stripOf(markup) || '').matchAll(/data-deadline-card="([^"]+)"[\s\S]*?data-deadline-when="[a-z]+"[^>]*>([^<]*)</g)]
  .map((m) => [m[1], m[2]]);

describe('the Projects tab deadline strip', () => {
  // MUTATION: feed the strip `standaloneProjects` instead of `shownStandalone`
  // and the on-hold and completed projects' tasks join the Open tab's strip.
  it('lists the open tab\'s deadline tasks, overdue first, through today + 28 days', () => {
    expect(cards(html())).toEqual([
      ['late', '3d overdue'],
      ['today', 'Today'],
      ['sameDay', 'Today'],
      ['far', expect.stringMatching(/Apr\s*1/)],
      ['edge', expect.stringMatching(/Apr\s*9/)],
    ]);
  });

  it('sits between the Open | On hold | Completed toggle and the board', () => {
    const markup = html();
    const toggle = markup.indexOf('aria-pressed="true"');
    const strip = markup.indexOf('data-deadline-strip="true"');
    const board = markup.indexOf('data-proj-id');
    expect(toggle).toBeGreaterThan(-1);
    expect(strip).toBeGreaterThan(toggle);
    expect(board).toBeGreaterThan(strip);
    expect(markup).toContain('aria-label="Upcoming deadlines"');
  });

  it('is one row of fixed-width cards that scrolls sideways and never wraps', () => {
    const strip = stripOf(html());
    const scroller = strip.match(/<div data-deadline-strip-scroller="true"[^>]*>/)[0];
    expect(scroller).toContain('overflow-x-auto');
    expect(scroller).not.toContain('flex-wrap');
    expect(scroller).toMatch(/height:\d+px/);
    for (const card of strip.match(/<div data-deadline-card="[^"]+"[^>]*>/g)) {
      expect(card).toContain('width:340px');
      expect(card).toContain('flex-shrink-0');
    }
  });

  // The cards start and stop where the board's columns do: the row is inset
  // by the board's margin on both sides, rather than padded inside (which let
  // the cards run to the window's right edge).
  it('insets the row by the board\'s margin on both sides', () => {
    const scroller = stripOf(html()).match(/<div data-deadline-strip-scroller="true"[^>]*>/)[0];
    expect(scroller).toMatch(/class="[^"]*\bmx-6\b/);
    expect(scroller).not.toMatch(/\bp[xlr]-\d/);
  });

  // By half the project cards' step: at the full step (1.3 at Larger) a strip
  // card's title was as big as a project's own, and the pinned row took that
  // much more of the board's height.
  // MUTATION: stop passing `scale` and the strip stays at Normal beside a
  // board of Larger cards; pass the space's scale straight through and it is
  // back at the full step.
  it('follows the space\'s card size, by half the step the project cards take', () => {
    const normal = stripOf(html());
    expect(normal).not.toContain('zoom:');
    expect(normal).toMatch(/data-card-scale="1"[^>]*style="[^"]*height:78px/);
    // Each card is zoomed (not the row, whose margins stay the board's).
    const larger = stripOf(html(undefined, { plannerOverrides: { spaceCardSize: 'larger' } }));
    expect(larger.match(/<div class="flex-shrink-0" style="zoom:1.15">/g)).toHaveLength(5);
    expect(larger).toMatch(/data-card-scale="1.15"[^>]*style="[^"]*height:90px/);
    const small = stripOf(html(undefined, { plannerOverrides: { spaceCardSize: 'small' } }));
    expect(small.match(/<div class="flex-shrink-0" style="zoom:0.95">/g)).toHaveLength(5);
    expect(small).toMatch(/data-card-scale="0.95"[^>]*style="[^"]*height:74px/);
  });

  it('reuses SCHED\'s deadline card: checkbox, project pill, schedule button', () => {
    const strip = stripOf(html());
    expect(strip.match(/data-deadline-complete="/g)).toHaveLength(5);
    expect(strip.match(/aria-label="Mark complete"/g)).toHaveLength(5);
    expect(strip.match(/aria-label="Deadline: tap to pick a time"/g)).toHaveLength(5);
    expect(strip).toContain('title="Website relaunch"');
    expect(strip).not.toContain('30m');
    expect(strip).not.toContain('>Deadline<');
  });

  // MUTATION: render the strip unconditionally and an empty bordered band
  // sits above the board.
  it('is not drawn at all when nothing qualifies', () => {
    const none = html(undefined, { plannerOverrides: { unscheduledTasks: UNSCHEDULED.filter((t) => !['far', 'today', 'sameDay', 'late', 'edge'].includes(t.id)) } });
    expect(none).not.toContain('data-deadline-strip');
    // The board is still there.
    expect(none).toContain('data-proj-id="web"');
  });

  it('is on the Projects tab only', () => {
    expect(html({ desktop: true, initialSidebarTab: 'goals' })).not.toContain('data-deadline-strip');
  });

  it('follows the multi-user filter the cards follow', () => {
    const mine = html(undefined, { featureOverrides: { isVisibleForUser: (item) => item.id !== 'late' } });
    expect(cards(mine).map(([id]) => id)).toEqual(['today', 'sameDay', 'far', 'edge']);
  });

  it('rolls over with the app\'s clock', () => {
    const tomorrow = html(undefined, { plannerOverrides: { currentTime: new Date(2030, 2, 13, 12) } });
    expect(cards(tomorrow).slice(0, 2)).toEqual([['late', '4d overdue'], ['today', '1d overdue']]);
    // …and the horizon moves with it: day 29 is now day 28.
    expect(cards(tomorrow).map(([id]) => id)).toContain('beyond');
  });

  it('the phone\'s Projects tab has the same strip, above its list', () => {
    const markup = html({ embedded: true, initialSidebarTab: 'projects' }, { plannerOverrides: { isMobile: true } });
    expect(cards(markup).map(([id]) => id)).toEqual(['late', 'today', 'sameDay', 'far', 'edge']);
    expect(markup.indexOf('data-deadline-strip="true"')).toBeLessThan(markup.indexOf('data-standalone-list'));
    // A narrower card than the desktop's, so the next one shows at the edge.
    expect(stripOf(markup).match(/width:300px/g)).toHaveLength(5);
    // No hover arrows on the phone; they are rendered by the desktop space only.
    expect(markup).not.toContain('data-deadline-strip-arrow');
  });

  it('every strip task has its row on a project card of the board', () => {
    const markup = html();
    for (const [id] of cards(markup)) expect(markup).toContain(`data-project-task="${id}"`);
  });
});

// The board under the strip: a task row whose deadline is behind us shows
// its date in the strip's overdue red. Same check, same token; the date's
// own format stays, and today's deadline stays blue.
describe('an overdue deadline on a project card\'s task row', () => {
  // The row's deadline button: [class, text, overdue marker].
  const rowDeadline = (markup, id) => {
    const start = markup.indexOf(`data-project-task="${id}"`);
    expect(start, id).toBeGreaterThan(-1);
    const next = markup.indexOf('data-project-task="', start + 1);
    const row = markup.slice(start, next === -1 ? undefined : next);
    const button = row.match(/<div class="deadline-picker-container[^"]*"><button([^>]*)>[\s\S]*?<\/button>/);
    expect(button, id).toBeTruthy();
    return {
      cls: button[1].match(/class="([^"]*)"/)[1],
      text: button[0].match(/<span class="[^"]*whitespace-nowrap[^"]*">([^<]*)<\/span>/)?.[1] ?? '',
      overdue: /data-deadline-overdue="true"/.test(button[1]),
    };
  };
  const stripLabelClass = (markup, id) => stripOf(markup).match(new RegExp(`data-deadline-card="${id}"[\\s\\S]*?data-deadline-when="[a-z]+" class="([^"]*)"`))[1];

  // MUTATION: put the blue back for every dated row and this fails.
  it('is in the strip\'s overdue red, in light and in dark', () => {
    for (const darkMode of [false, true]) {
      const markup = html(undefined, { plannerOverrides: { darkMode } });
      const row = rowDeadline(markup, 'late');
      expect(row.overdue).toBe(true);
      expect(row.cls.split(' ')).toContain(DEADLINE_URGENT_TEXT_CLASS);
      expect(row.cls).not.toMatch(/text-blue-/);
      // The very class the strip's "3d overdue" wears.
      expect(stripLabelClass(markup, 'late').split(' ')).toContain(DEADLINE_URGENT_TEXT_CLASS);
    }
  });

  it('keeps the board\'s own date format', () => {
    expect(rowDeadline(html(), 'late').text).toMatch(/^Mar\s*9$/);
  });

  // MUTATION: use the strip's `urgent` (overdue or today) instead of the
  // overdue check and today's row turns red.
  it('leaves today\'s deadline, and later ones, the blue they had', () => {
    const light = html();
    for (const id of ['today', 'far', 'edge']) {
      const row = rowDeadline(light, id);
      expect(row.overdue).toBe(false);
      expect(row.cls).toContain('text-blue-600');
      expect(row.cls).not.toMatch(/text-red-/);
    }
    expect(rowDeadline(html(undefined, { plannerOverrides: { darkMode: true } }), 'today').cls).toContain('text-blue-400');
  });

  it('leaves a row with no deadline its dimmed button', () => {
    const row = rowDeadline(html(), 'plain');
    expect(row.overdue).toBe(false);
    expect(row.cls).toContain('opacity-40');
    expect(row.cls).not.toMatch(/text-red-/);
  });

  // The row and the strip read one clock: a deadline is overdue on both the
  // moment the day turns.
  it('turns with the app\'s clock, together with the strip', () => {
    const tomorrow = html(undefined, { plannerOverrides: { currentTime: new Date(2030, 2, 13, 12) } });
    expect(rowDeadline(tomorrow, 'today').overdue).toBe(true);
    expect(cards(tomorrow).find(([id]) => id === 'today')[1]).toBe('1d overdue');
  });
});
