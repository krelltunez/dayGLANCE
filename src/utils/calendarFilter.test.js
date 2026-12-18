import { describe, it, expect } from 'vitest';
import {
  calendarFilterDates, countHiddenOnDates, hiddenGroupState, isHiddenByProject, liveHiddenProjectIds,
  makeCalendarFilter, passesTagFilter, readHiddenProjects, toggleHiddenGroup, HIDDEN_PROJECTS_KEY,
  liveSeriesOffProjectIds, isSeriesOffCalendar, withoutSeriesOffCalendar, HIDE_SERIES_FIELD,
} from './calendarFilter.js';
import { recurringTaskInstance } from './expandRecurringTasks.js';

// The calendar filter (#2307): the tag filter and Hide projects, per device,
// view-only. The scheduling side of the line is held in useDayReads.test.js.

const DATE = '2026-11-09';
const task = (id, extra = {}) => ({ id, title: id, date: DATE, startTime: '10:00', duration: 60, ...extra });
const projects = [
  { id: 'household', title: 'Household' },
  { id: 'work', title: 'Work' },
  { id: 'old', title: 'Old', status: 'archived' },
  { id: 'done', title: 'Done', status: 'completed' },
  { id: 7, title: 'Numeric id' },
];
const ids = (list) => list.map((t) => t.id);

describe('liveHiddenProjectIds: stale ids are ignored, never pruned', () => {
  it('keeps the ids of active projects', () => {
    expect([...liveHiddenProjectIds(['household'], projects)]).toEqual(['household']);
  });

  it('ignores an archived, completed, deleted or unknown project', () => {
    const saved = ['old', 'done', 'deleted-long-ago', 'household'];
    expect([...liveHiddenProjectIds(saved, projects)]).toEqual(['household']);
    // The saved list itself is untouched: an unarchived project comes back hidden.
    expect(saved).toEqual(['old', 'done', 'deleted-long-ago', 'household']);
  });

  it('hides nothing while Goals & Projects is off', () => {
    expect(liveHiddenProjectIds(['household'], projects, { enabled: false }).size).toBe(0);
  });

  it('matches ids across number and string', () => {
    expect(liveHiddenProjectIds(['7'], projects).has('7')).toBe(true);
    expect(isHiddenByProject(task('n', { projectId: 7 }), liveHiddenProjectIds([7], projects))).toBe(true);
  });

  it('tolerates a list that is not one', () => {
    expect(liveHiddenProjectIds(null, projects).size).toBe(0);
    expect(liveHiddenProjectIds('household', projects).size).toBe(0);
  });
});

describe('a whole group at once (#2332)', () => {
  it('reads all, some or none of a group as hidden, ids as strings', () => {
    const live = new Set(['household', '7']);
    expect(hiddenGroupState(live, ['household', 7])).toBe('all');
    expect(hiddenGroupState(live, ['household', 'work'])).toBe('some');
    expect(hiddenGroupState(live, ['work'])).toBe('none');
    expect(hiddenGroupState(live, [])).toBe('none');
  });

  it('hides every project of a group that is not all hidden, keeping the rest of the list', () => {
    expect(toggleHiddenGroup(['old'], ['household', 'work'])).toEqual(['old', 'household', 'work']);
    // Partly hidden becomes all hidden, not none: the Inbox filter's rule.
    expect(toggleHiddenGroup(['old', 'work'], ['household', 'work'])).toEqual(['old', 'work', 'household']);
  });

  it('unhides a group that is all hidden, and nothing else', () => {
    expect(toggleHiddenGroup(['old', 'household', 'work'], ['household', 'work'])).toEqual(['old']);
    // A saved number matches the group's string id, and the other way round.
    expect(toggleHiddenGroup([7, 'old'], ['7'])).toEqual(['old']);
    expect(toggleHiddenGroup(['7'], [7])).toEqual([]);
  });

  it('is its own inverse on a group nothing of which was hidden', () => {
    const before = ['old'];
    expect(toggleHiddenGroup(toggleHiddenGroup(before, ['household', 'work']), ['household', 'work'])).toEqual(before);
  });

  it('leaves the list as it is for an empty group', () => {
    const hidden = ['old'];
    expect(toggleHiddenGroup(hidden, [])).toBe(hidden);
  });
});

describe('isHiddenByProject', () => {
  const live = liveHiddenProjectIds(['household', 'work'], projects);

  it('hides a task of a hidden project', () => {
    expect(isHiddenByProject(task('a', { projectId: 'household' }), live)).toBe(true);
  });

  it('never hides a task with no project', () => {
    for (const projectId of [undefined, null, '']) {
      expect(isHiddenByProject(task('a', { projectId }), live)).toBe(false);
    }
  });

  it('keeps a task whose project is hidden only by a stale id', () => {
    const stale = liveHiddenProjectIds(['old'], projects);
    expect(isHiddenByProject(task('a', { projectId: 'old' }), stale)).toBe(false);
  });

  it('hides a recurring occurrence through its template\'s project', () => {
    const template = { id: 'tmpl', title: 'Laundry', startTime: '18:00', duration: 30, projectId: 'household', recurrence: { type: 'daily' } };
    expect(isHiddenByProject(recurringTaskInstance(template, DATE), live)).toBe(true);
  });
});

describe('makeCalendarFilter: tags and hidden projects together', () => {
  const day = [
    task('plain'),
    task('household-chore', { projectId: 'household' }),
    task('work-tagged', { title: 'report #work', projectId: 'work' }),
    task('home-tagged', { title: 'fix #home' }),
    task('event', { title: 'meeting #home', imported: true }),
    task('archived-project', { projectId: 'old' }),
  ];

  it('is the tag filter alone when no project is hidden', () => {
    const filter = makeCalendarFilter({ selectedTags: ['home', 'work'] });
    expect(filter(day)).toBe(day);
    expect(ids(makeCalendarFilter({ selectedTags: ['home'] })(day)))
      .toEqual(['plain', 'household-chore', 'home-tagged', 'event', 'archived-project']);
  });

  it('leaves out a hidden project\'s tasks whatever their tags', () => {
    const filter = makeCalendarFilter({ selectedTags: ['home', 'work'], liveHidden: liveHiddenProjectIds(['household', 'work', 'old'], projects) });
    expect(ids(filter(day))).toEqual(['plain', 'home-tagged', 'event', 'archived-project']);
  });

  it('applies both at once', () => {
    const filter = makeCalendarFilter({ selectedTags: ['work'], liveHidden: liveHiddenProjectIds(['household'], projects) });
    expect(ids(filter(day))).toEqual(['plain', 'work-tagged', 'event', 'archived-project']);
  });

  it('keeps the tag filter\'s rule: imported events and untagged tasks always show', () => {
    expect(passesTagFilter(task('e', { title: 'x #a', imported: true }), [])).toBe(true);
    expect(passesTagFilter(task('u'), [])).toBe(true);
    expect(passesTagFilter(task('t', { title: 'x #a' }), [])).toBe(false);
    expect(passesTagFilter(task('t', { title: 'x #a' }), ['a'])).toBe(true);
  });
});

describe('the count', () => {
  const byDate = {
    '2026-11-09': [
      task('a', { projectId: 'household' }),
      task('b', { title: 'x #errand' }),
      // Hidden twice over (an unselected tag AND a hidden project): counted once.
      task('c', { title: 'y #errand', projectId: 'household' }),
      task('d'),
    ],
    '2026-11-10': [task('e', { date: '2026-11-10', projectId: 'household' })],
    '2026-11-11': [task('f', { date: '2026-11-11', projectId: 'household' })],
  };
  const rows = (dateStr) => byDate[dateStr];
  const filter = makeCalendarFilter({ selectedTags: [], liveHidden: liveHiddenProjectIds(['household'], projects) });

  it('counts what the tag filter and hidden projects leave out, together', () => {
    expect(countHiddenOnDates(['2026-11-09'], rows, filter)).toBe(3);
  });

  it('counts only the dates on screen', () => {
    expect(countHiddenOnDates(['2026-11-09', '2026-11-10'], rows, filter)).toBe(4);
    expect(countHiddenOnDates(['2026-11-12'], rows, filter)).toBe(0);
  });

  it('is zero with nothing filtered', () => {
    const none = makeCalendarFilter({ selectedTags: ['errand'] });
    expect(countHiddenOnDates(Object.keys(byDate), rows, none)).toBe(0);
  });
});

describe('calendarFilterDates: the dates the view on screen draws', () => {
  const at = (s) => new Date(`${s}T12:00:00`);
  const base = {
    selectedDate: at('2026-11-09'),
    visibleDates: [at('2026-11-09'), at('2026-11-10'), at('2026-11-11')],
    weekViewDates: ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14'].map(at),
    dayViewColumns: [
      { dateStr: '2026-11-09', date: at('2026-11-09') },
      { dateStr: '2026-11-10', date: at('2026-11-10') },
      { dateStr: '2026-11-10', date: at('2026-11-10') },
    ],
    monthViewRange: { from: '2026-10-26', to: '2026-12-06' },
  };

  it('MULTI and the phone grid: the visible columns', () => {
    expect(calendarFilterDates({ ...base, mode: 'multi' })).toEqual(['2026-11-09', '2026-11-10', '2026-11-11']);
    expect(calendarFilterDates({ ...base, mode: 'grid' })).toEqual(['2026-11-09', '2026-11-10', '2026-11-11']);
  });

  it('DAY: each date its columns reach, once', () => {
    expect(calendarFilterDates({ ...base, mode: 'day' })).toEqual(['2026-11-09', '2026-11-10']);
  });

  it('WEEK: the week strip', () => {
    expect(calendarFilterDates({ ...base, mode: 'week' })).toHaveLength(7);
  });

  it('MONTH: every cell of the grid', () => {
    const dates = calendarFilterDates({ ...base, mode: 'month' });
    expect(dates[0]).toBe('2026-10-26');
    expect(dates.at(-1)).toBe('2026-12-06');
    expect(dates).toHaveLength(42);
    expect(calendarFilterDates({ ...base, mode: 'month', monthViewRange: null })).toEqual([]);
  });

  it('LIST and JOBO: the selected date', () => {
    expect(calendarFilterDates({ ...base, mode: 'list' })).toEqual(['2026-11-09']);
    expect(calendarFilterDates({ ...base, mode: 'jobo' })).toEqual(['2026-11-09']);
  });

  it('SCHED: none, since it opts out of the calendar filter', () => {
    expect(calendarFilterDates({ ...base, mode: 'sched' })).toEqual([]);
  });
});

describe('readHiddenProjects', () => {
  const storage = (value) => ({ getItem: (key) => (key === HIDDEN_PROJECTS_KEY ? value : null) });

  it('reads the saved list', () => {
    expect(readHiddenProjects(storage('["household"]'))).toEqual(['household']);
  });

  it('reads anything unreadable as no list', () => {
    expect(readHiddenProjects(storage(null))).toEqual([]);
    expect(readHiddenProjects(storage('{oops'))).toEqual([]);
    expect(readHiddenProjects(storage('{"a":1}'))).toEqual([]);
    expect(readHiddenProjects({ getItem: () => { throw new Error('blocked'); } })).toEqual([]);
  });
});

// A repeating project's switch (Show its repeating tasks on the calendar):
// the project's own setting, synced, not the device's filter.
describe('a repeating project whose series stay off the calendar', () => {
  const cadence = { type: 'daily', startDate: '2026-11-01' };
  const chores = { id: 'chores', title: 'Chores', recurrence: cadence, [HIDE_SERIES_FIELD]: true };
  const series = { id: 's', title: 'Sweep', projectId: 'chores', isAllDay: true, recurrence: cadence };
  const timedSeries = { id: 't', title: 'Stand-up', projectId: 'chores', startTime: '09:00', duration: 15, recurrence: cadence };

  it('names only an active repeating project with the switch off', () => {
    expect([...liveSeriesOffProjectIds([chores])]).toEqual(['chores']);
    expect(liveSeriesOffProjectIds([{ ...chores, [HIDE_SERIES_FIELD]: undefined }]).size).toBe(0);
    // Its repeat turned off: its series show again.
    expect(liveSeriesOffProjectIds([{ ...chores, recurrence: undefined }]).size).toBe(0);
    expect(liveSeriesOffProjectIds([{ ...chores, status: 'archived' }]).size).toBe(0);
    expect(liveSeriesOffProjectIds([{ ...chores, status: 'completed' }]).size).toBe(0);
    // Goals and projects off: nothing is left out.
    expect(liveSeriesOffProjectIds([chores], { enabled: false }).size).toBe(0);
    expect(liveSeriesOffProjectIds([{ ...chores, id: 7 }]).has('7')).toBe(true);
  });

  it("leaves out the project's all-day occurrences, and nothing else", () => {
    const off = liveSeriesOffProjectIds([chores]);
    expect(isSeriesOffCalendar(recurringTaskInstance(series, DATE), off)).toBe(true);
    // A timed occurrence, a one-off of the project and another project's series show.
    expect(isSeriesOffCalendar(recurringTaskInstance(timedSeries, DATE), off)).toBe(false);
    expect(isSeriesOffCalendar(task('once', { projectId: 'chores', isAllDay: true, startTime: null }), off)).toBe(false);
    expect(isSeriesOffCalendar(recurringTaskInstance({ ...series, projectId: 'work' }, DATE), off)).toBe(false);
    expect(isSeriesOffCalendar(recurringTaskInstance({ ...series, projectId: undefined }, DATE), off)).toBe(false);
    // An occurrence moved to a time is timed, and shows.
    const moved = { ...series, exceptions: { [DATE]: { isAllDay: false, startTime: '08:00' } } };
    expect(isSeriesOffCalendar(recurringTaskInstance(moved, DATE), off)).toBe(false);
  });

  it('hands back the same list when nothing is left out', () => {
    const list = [task('a'), recurringTaskInstance(timedSeries, DATE)];
    expect(withoutSeriesOffCalendar(list, liveSeriesOffProjectIds([chores]))).toBe(list);
    expect(withoutSeriesOffCalendar(list)).toBe(list);
    const withSeries = [...list, recurringTaskInstance(series, DATE)];
    expect(ids(withoutSeriesOffCalendar(withSeries, liveSeriesOffProjectIds([chores])))).toEqual(ids(list));
  });
});
