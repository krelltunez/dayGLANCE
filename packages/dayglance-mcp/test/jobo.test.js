import { describe, it, expect } from 'vitest';
import { buildJoboDay, buildJoboTimeSummary, joboRange, JOBO_MAX_RANGE_DAYS } from '../src/jobo.js';
import { buildMcpReadState } from '../src/readState.js';
import { handleMcpRequest } from '../src/readModel.js';

// #1726: JOBO on the read surface. The records are the ledger's own shape,
// and the figures asserted are the ones the JOBO view shows for them.
const DAY = '2026-12-16'; // a Wednesday
const NOW = new Date('2026-12-16T18:00:00Z');
const STAMP = '2026-12-16T12:00:00.000Z';

const task = (id, startTime, duration, extra = {}) => ({ id, title: id, date: DAY, startTime, duration, ...extra });
const plan = (t) => ({ date: t.date, startTime: t.startTime, duration: t.duration });
const timed = (id, taskId, start, end, extra = {}) => ({
  id, taskId, title: extra.title ?? String(taskId ?? id), source: 'manual', progress: 'completed', timing: 'timed',
  date: DAY, startTime: start, endDate: DAY, endTime: end, planSnapshot: null, deleted: false,
  createdAt: STAMP, updatedAt: STAMP, observedAt: STAMP, ...extra,
});
const untimed = (id, taskId, extra = {}) => ({
  id, taskId, title: String(taskId), source: 'completion', progress: 'completed', timing: 'untimed',
  date: DAY, startTime: null, endDate: null, endTime: null, planSnapshot: null, deleted: false,
  createdAt: '2026-12-16T15:30:00+00:00', updatedAt: '2026-12-16T15:30:00+00:00', observedAt: STAMP, ...extra,
});

const WRITE = task('write', '09:00', 60, { projectId: 'p-book' });
const RUN = task('run', '07:00', 30, { projectId: 'p-fit', completed: true });
const CALL = task('call', '11:00', 30);
const LATER = task('later', '23:00', 30);
const TASKS = [WRITE, RUN, CALL, LATER];
const PROJECTS = [
  { id: 'p-book', title: 'First draft', goalId: 'g-book' },
  { id: 'p-fit', title: 'Couch to 5k' },
];
const GOALS = [{ id: 'g-book', title: 'Publish my first book', status: 'active' }];
const RECORDS = [
  // Planned 09:00 for an hour; done 09:30 to 11:00: late and longer.
  timed('do-write', 'write', '09:30', '11:00', { planSnapshot: plan(WRITE) }),
  // Planned 07:00 for 30 minutes and done so.
  timed('do-run', 'run', '07:00', '07:30', { planSnapshot: plan(RUN) }),
  // Nothing planned, no task.
  timed('do-walk', null, '13:00', '13:20', { title: 'A walk' }),
  untimed('do-call', 'call', { planSnapshot: plan(CALL) }),
];

const state = (data = {}, opts = {}) => buildMcpReadState(
  { tasks: TASKS, unscheduledTasks: [], recurringTasks: [], projects: PROJECTS, goals: GOALS, joboRecords: RECORDS, joboEnabled: true, ...data },
  { now: NOW, timeZone: 'UTC', ...opts },
);

describe('buildJoboDay', () => {
  const day = buildJoboDay(state(), { date: DAY });
  const planOf = (id) => day.plan.find((p) => p.task_id === id);

  it('lists the day\'s timed plan in order, each against its record', () => {
    expect(day).toMatchObject({ jobo_enabled: true, loaded: true, date: DAY, unreadable_records: 0 });
    expect(day.plan.map((p) => p.task_id)).toEqual(['run', 'write', 'call', 'later']);
    expect(planOf('write')).toMatchObject({
      title: 'write', start_time: '09:00', end_time: '10:00', duration_minutes: 60,
      labels: ['late', 'longer'], progress: 'completed', sessions: 1, recorded_minutes: 90,
    });
    expect(planOf('run')).toMatchObject({ labels: ['within_plan'], recorded_minutes: 30, completed: true });
  });

  it('says not_started only of a plan whose time has passed, and nothing of one still to come', () => {
    // 18:00 now: 23:00 has not come.
    expect(planOf('later')).toMatchObject({ labels: [], sessions: 0, recorded_minutes: null, progress: null });
    const noRecords = buildJoboDay(state({ joboRecords: [] }), { date: DAY });
    expect(noRecords.plan.find((p) => p.task_id === 'write').labels).toEqual(['not_started']);
    expect(noRecords.plan.find((p) => p.task_id === 'later').labels).toEqual([]);
  });

  it('a completion with no interval is listed apart and has no length', () => {
    expect(day.completed_without_time).toEqual([
      { id: 'do-call', task_id: 'call', title: 'call', time: '15:30', source: 'completion', progress: 'completed', planned: true },
    ]);
    expect(planOf('call').recorded_minutes).toBeNull();
    expect(day.done.some((d) => d.id === 'do-call')).toBe(false);
  });

  it('lists what was recorded, with a record of no task and no plan as such', () => {
    expect(day.done.map((d) => d.id)).toEqual(['do-run', 'do-write', 'do-walk']);
    expect(day.done[1]).toEqual({
      id: 'do-write', task_id: 'write', title: 'write', start_time: '09:30', end_time: '11:00', minutes: 90,
      source: 'manual', progress: 'completed', planned: true, labels: ['late', 'longer'],
    });
    expect(day.done[2]).toMatchObject({ task_id: null, title: 'A walk', minutes: 20, planned: false, labels: ['unplanned'] });
  });

  it('sums the day as the JOBO header does', () => {
    expect(day.summary).toEqual({
      planned_tasks: 4, planned_completed: 1, planned_minutes: 150, skipped: 0,
      recorded_minutes: 140, // 30 + 90 + 20, no overlap
      compared: 2,
      start: { early: 0, on_time: 1, late: 1 },
      finish: { early: 0, on_time: 1, late: 1 },
      duration: { shorter: 0, on_estimate: 1, longer: 1 },
    });
  });

  it('an interval given its plan\'s length is marked estimated and measures nothing', () => {
    const est = buildJoboDay(state({ joboRecords: [timed('do-est', 'write', '09:00', '10:00', { planSnapshot: plan(WRITE), timingBasis: 'planDuration' })] }), { date: DAY });
    expect(est.done[0]).toMatchObject({ id: 'do-est', estimated: true });
    expect(est.summary.recorded_minutes).toBeNull();
    expect(est.plan.find((p) => p.task_id === 'write').recorded_minutes).toBeNull();
  });

  it('nothing recorded is null minutes, not zero', () => {
    const empty = buildJoboDay(state({ joboRecords: [] }), { date: DAY });
    expect(empty).toMatchObject({ jobo_enabled: true, loaded: true, done: [], completed_without_time: [] });
    expect(empty.summary.recorded_minutes).toBeNull();
  });

  it('a removed record is not read', () => {
    const removed = RECORDS.map((r) => (r.id === 'do-walk' ? { ...r, deleted: true, updatedAt: '2026-12-16T13:00:00.000Z' } : r));
    expect(buildJoboDay(state({ joboRecords: removed }), { date: DAY }).done.map((d) => d.id)).toEqual(['do-run', 'do-write']);
  });

  it('an interval over midnight is cut to the day asked for', () => {
    const late = timed('do-late', null, '23:30', '00:45', { endDate: '2026-12-17', title: 'Late' });
    const first = buildJoboDay(state({ joboRecords: [late] }), { date: DAY }).done[0];
    expect(first).toMatchObject({ start_time: '23:30', end_time: '24:00', minutes: 30, continues_next_day: true });
    const second = buildJoboDay(state({ joboRecords: [late] }), { date: '2026-12-17' }).done[0];
    expect(second).toMatchObject({ start_time: '00:00', end_time: '00:45', minutes: 45, continues_from_previous_day: true });
  });

  it('a recurring occurrence is named by its series', () => {
    const series = { id: 'series', title: 'Stretch', startTime: '06:00', duration: 15, recurrence: { type: 'daily', startDate: '2026-12-01' } };
    const out = buildJoboDay(state({ tasks: [], recurringTasks: [series], joboRecords: [] }), { date: DAY });
    expect(out.plan).toHaveLength(1);
    expect(out.plan[0]).toMatchObject({ task_id: 'series', title: 'Stretch', start_time: '06:00' });
  });
});

describe('occurrences skipped from the Check', () => {
  const AT = '2026-12-16T05:00:00.000Z';
  const skip = (plan) => ({ skipped: true, skip: { at: AT, plan } });
  const stretch = {
    id: 'stretch', title: 'Stretch', startTime: '06:00', duration: 15, recurrence: { type: 'daily', startDate: '2026-12-01' },
    exceptions: { [DAY]: skip({ startTime: '06:00', duration: 15, isAllDay: false }) },
  };
  const read = (recurringTasks, data = {}, opts) => buildJoboDay(state({ tasks: [], recurringTasks, joboRecords: [], ...data }, opts), { date: DAY });

  it('leave the plan, are listed with the plan they had, and stay counted as planned and not done', () => {
    const day = read([stretch]);
    expect(day.plan).toEqual([]);
    expect(day.skipped).toEqual([
      { task_id: 'stretch', title: 'Stretch', all_day: false, start_time: '06:00', duration_minutes: 15, skipped_at: AT, reason: null, state: 'skipped' },
    ]);
    expect(day.summary).toMatchObject({ planned_tasks: 1, planned_completed: 0, planned_minutes: 15, skipped: 1 });
  });

  it('a day with none says so: an empty list and a zero', () => {
    const day = buildJoboDay(state(), { date: DAY });
    expect(day.skipped).toEqual([]);
    expect(day.summary.skipped).toBe(0);
  });

  it('one completed after the skip counts as completed, not as skipped', () => {
    const day = read([{ ...stretch, completedDates: [DAY] }]);
    expect(day.skipped[0].state).toBe('completed');
    expect(day.summary).toMatchObject({ planned_tasks: 1, planned_completed: 1, skipped: 0 });
  });

  it('one with time recorded on it after is worked, and no longer counted as skipped', () => {
    const work = timed('do-stretch', 'stretch', '18:00', '18:15', { planSnapshot: { date: DAY, startTime: '06:00', duration: 15 } });
    const day = read([stretch], { joboRecords: [work] });
    expect(day.skipped[0].state).toBe('worked');
    expect(day.summary.skipped).toBe(0);
  });

  it('a moved occurrence is not a skip, and an all-day skip is listed but is no timed plan', () => {
    const moved = { ...stretch, id: 'moved', exceptions: { [DAY]: { skipped: true } } };
    const allDay = { ...stretch, id: 'vitamins', title: 'Vitamins', isAllDay: true, exceptions: { [DAY]: skip({ startTime: null, duration: 0, isAllDay: true }) } };
    const day = read([moved, allDay]);
    expect(day.skipped).toEqual([
      { task_id: 'vitamins', title: 'Vitamins', all_day: true, start_time: null, duration_minutes: null, skipped_at: AT, reason: null, state: 'skipped' },
    ]);
    expect(day.summary).toMatchObject({ planned_tasks: 0, planned_minutes: 0, skipped: 0 });
  });

  // MUTATION: read the skips alone and a one-off task logged as missed leaves
  // the count, so logging it raises the day's rate.
  it('a one-off task logged as missed is listed with them as missed, and counted as planned', () => {
    const missedTasks = { [`call|${DAY}`]: {
      taskId: 'call', date: DAY, title: 'Call the bank', plan: { startTime: '14:00', duration: 20, isAllDay: false }, reason: 'no time', at: AT, updatedAt: AT,
    } };
    const day = read([stretch], { missedTasks });
    expect(day.skipped.map((row) => [row.task_id, row.state])).toEqual([['stretch', 'skipped'], ['call', 'missed']]);
    expect(day.skipped[1]).toEqual({
      task_id: 'call', title: 'Call the bank', all_day: false, start_time: '14:00', duration_minutes: 20, skipped_at: AT, reason: 'no time', state: 'missed',
    });
    expect(day.summary).toMatchObject({ planned_tasks: 2, planned_completed: 0, planned_minutes: 35, skipped: 2 });
  });

  it("leaves another member's skip out", () => {
    const theirs = { ...stretch, assignedUserSyncIds: ['you'] };
    const day = read([theirs], { multiUserEnabled: true }, { userSyncId: 'me' });
    expect(day.skipped).toEqual([]);
    expect(day.summary).toMatchObject({ planned_tasks: 0, skipped: 0 });
  });
});

describe('the three answers', () => {
  const figures = ['plan', 'done', 'completed_without_time', 'skipped', 'summary', 'projects', 'goals', 'total_minutes'];
  const none = (answer) => figures.forEach((key) => expect(answer, key).not.toHaveProperty(key));

  it('JOBO off, or never said: jobo_enabled false and nothing of the ledger', () => {
    for (const joboEnabled of [false, undefined, 'yes', 1]) {
      const s = state({ joboEnabled });
      expect(buildJoboDay(s, { date: DAY })).toEqual({ jobo_enabled: false, loaded: false });
      expect(buildJoboTimeSummary(s, { from: DAY, to: DAY })).toEqual({ jobo_enabled: false, loaded: false });
    }
    expect(buildJoboDay(null, { date: DAY })).toEqual({ jobo_enabled: false, loaded: false });
    // A state built by hand, not by buildMcpReadState: still only `true` is on.
    expect(buildJoboDay({ joboEnabled: 'yes', joboRecords: RECORDS, tasks: TASKS }, { date: DAY })).toEqual({ jobo_enabled: false, loaded: false });
  });

  it('JOBO on and the ledger not loaded: loaded false and no figures, never zeros', () => {
    for (const joboRecords of [undefined, null, {}]) {
      const s = state({ joboRecords });
      const day = buildJoboDay(s, { date: DAY });
      expect(day).toEqual({ jobo_enabled: true, loaded: false, date: DAY });
      none(day);
      const sum = buildJoboTimeSummary(s, { from: DAY, to: DAY });
      expect(sum).toEqual({ jobo_enabled: true, loaded: false, from: DAY, to: DAY });
      none(sum);
    }
  });

  it('the read state never turns an unread ledger into an empty one', () => {
    expect(state({ joboRecords: undefined }).joboRecords).toBeUndefined();
    expect(state({ joboRecords: [] }).joboRecords).toEqual([]);
  });
});

describe('buildJoboTimeSummary', () => {
  it('sums measured minutes by project and by goal, and says what it could not place', () => {
    expect(buildJoboTimeSummary(state(), { from: DAY, to: DAY })).toEqual({
      jobo_enabled: true, loaded: true, from: DAY, to: DAY,
      total_minutes: 140,
      projects: [
        { project_id: 'p-book', title: 'First draft', goal_id: 'g-book', minutes: 90 },
        // A project with no goal: listed, and in no goal's minutes.
        { project_id: 'p-fit', title: 'Couch to 5k', goal_id: null, minutes: 30 },
      ],
      goals: [{ goal_id: 'g-book', title: 'Publish my first book', minutes: 90 }],
      no_project_minutes: 0,
      no_task_minutes: 20,
    });
  });

  it('counts overlapping records of one task once, and only the days asked for', () => {
    const records = [
      timed('a', 'write', '09:00', '10:00'), timed('b', 'write', '09:30', '10:30'), // 90 covered, not 120
      timed('c', 'write', '09:00', '10:00', { date: '2026-12-15', endDate: '2026-12-15' }),
      timed('d', 'call', '12:00', '12:10'), // a task in no project
      timed('e', 'write', '14:00', '15:00', { timingBasis: 'planDuration' }), // estimated: not time
      untimed('f', 'write'),
    ];
    const one = buildJoboTimeSummary(state({ joboRecords: records }), { from: DAY, to: DAY });
    expect(one.projects).toEqual([{ project_id: 'p-book', title: 'First draft', goal_id: 'g-book', minutes: 90 }]);
    expect(one).toMatchObject({ total_minutes: 100, no_project_minutes: 10, no_task_minutes: 0 });
    const two = buildJoboTimeSummary(state({ joboRecords: records }), { from: '2026-12-15', to: DAY });
    expect(two.projects[0].minutes).toBe(150);
  });

  it('nothing recorded in the range is a loaded answer of zero minutes', () => {
    expect(buildJoboTimeSummary(state(), { from: '2026-11-01', to: '2026-11-30' })).toMatchObject({
      loaded: true, total_minutes: 0, projects: [], goals: [], no_project_minutes: 0, no_task_minutes: 0,
    });
  });

  it("leaves another member's task's time out whole, and does not name a project the user cannot see", () => {
    const tasks = [
      task('mine', '09:00', 60, { projectId: 'p-book', assignedUserSyncIds: ['me'] }),
      task('theirs', '10:00', 60, { projectId: 'p-book', assignedUserSyncIds: ['you'] }),
      task('shared-work', '11:00', 60, { projectId: 'p-secret', assignedUserSyncIds: ['me'] }),
    ];
    const projects = [...PROJECTS, { id: 'p-secret', title: 'Their surprise', assignedUserSyncIds: ['you'] }];
    const records = [timed('a', 'mine', '09:00', '10:00'), timed('b', 'theirs', '10:00', '11:00'), timed('c', 'shared-work', '11:00', '11:30')];
    const out = buildJoboTimeSummary(state({ tasks, projects, joboRecords: records, multiUserEnabled: true }, { userSyncId: 'me' }), { from: DAY, to: DAY });
    expect(out.projects).toEqual([{ project_id: 'p-book', title: 'First draft', goal_id: 'g-book', minutes: 60 }]);
    expect(out).toMatchObject({ total_minutes: 90, no_project_minutes: 30 });
    expect(JSON.stringify(out)).not.toContain('surprise');
    const day = buildJoboDay(state({ tasks, projects, joboRecords: records, multiUserEnabled: true }, { userSyncId: 'me' }), { date: DAY });
    expect(day.done.map((d) => d.id)).toEqual(['a', 'c']);
    expect(day.plan.map((p) => p.task_id)).toEqual(['mine', 'shared-work']);
  });
});

describe('hours per wish (#1686)', () => {
  const AT = '2026-12-01T00:00:00.000Z';
  const wish = (id, text, order, extra = {}) => ({ id, kind: 'wish', text, order, createdAt: AT, updatedAt: AT, ...extra });
  const WISHES = {
    author: wish('author', 'Become a published author', 1),
    italian: wish('italian', 'Speak Italian', 2),
    strong: wish('strong', 'Stay strong into old age', 3),
    motto: { ...wish('motto', 'Done beats perfect', 1), kind: 'motto' },
  };
  const goals = [
    { id: 'g-book', title: 'Publish my first book', status: 'active', wishId: 'author' },
    { id: 'g-fit', title: 'Run a 5k', status: 'active' },
  ];
  const projects = [PROJECTS[0], { id: 'p-fit', title: 'Couch to 5k', goalId: 'g-fit' }];
  const withWishes = (data = {}, opts) => state({ wishes: WISHES, aspireEnabled: true, goals, projects, ...data }, opts);

  it('sums the goals\' minutes by the wish each answers, every wish listed, and says what answers none', () => {
    const out = buildJoboTimeSummary(withWishes(), { from: DAY, to: DAY });
    expect(out.wishes).toEqual([
      { wish_id: 'author', text: 'Become a published author', minutes: 90 },
      // No time: listed at 0, in the user's order. A motto is not a wish.
      { wish_id: 'italian', text: 'Speak Italian', minutes: 0 },
      { wish_id: 'strong', text: 'Stay strong into old age', minutes: 0 },
    ]);
    // The 5k goal answers no wish: its 30 minutes are said, not shared out.
    expect(out.no_wish_minutes).toBe(30);
    // The same minutes, counted again: nothing is added to the total.
    expect(out.total_minutes).toBe(140);
    expect(out.wishes.reduce((n, w) => n + w.minutes, 0) + out.no_wish_minutes).toBe(out.goals.reduce((n, g) => n + g.minutes, 0));
  });

  it('puts the wish with the most time first', () => {
    const both = goals.map((g) => (g.id === 'g-fit' ? { ...g, wishId: 'strong' } : g));
    const records = [...RECORDS, timed('more-run', 'run', '17:00', '19:00')];
    const out = buildJoboTimeSummary(withWishes({ goals: both, joboRecords: records }), { from: DAY, to: DAY });
    expect(out.wishes.map((w) => [w.wish_id, w.minutes])).toEqual([['strong', 150], ['author', 90], ['italian', 0]]);
    expect(out.no_wish_minutes).toBe(0);
  });

  it('with Aspire off, or never said, the answer says nothing of wishes', () => {
    for (const aspireEnabled of [false, undefined, 'yes']) {
      const out = buildJoboTimeSummary(withWishes({ aspireEnabled }), { from: DAY, to: DAY });
      expect(out).not.toHaveProperty('wishes');
      expect(out).not.toHaveProperty('no_wish_minutes');
      expect(JSON.stringify(out)).not.toContain('published author');
      expect(out.goals).toHaveLength(2);
    }
  });

  it('a state built by hand: still only `true` turns the sum by wish on', () => {
    const out = buildJoboTimeSummary({ ...withWishes(), aspireEnabled: 'yes' }, { from: DAY, to: DAY });
    expect(out.loaded).toBe(true);
    expect(out).not.toHaveProperty('wishes');
    expect(out).not.toHaveProperty('no_wish_minutes');
  });

  it('with JOBO off or the ledger not loaded there are no hours on any wish', () => {
    expect(buildJoboTimeSummary(withWishes({ joboEnabled: false }), { from: DAY, to: DAY })).toEqual({ jobo_enabled: false, loaded: false });
    expect(buildJoboTimeSummary(withWishes({ joboRecords: undefined }), { from: DAY, to: DAY })).not.toHaveProperty('wishes');
  });

  it("a goal that names another member's wish, or one that is gone, answers none here", () => {
    const wishes = { ...WISHES, author: wish('author', 'Become a published author', 1, { owner: 'you' }) };
    const out = buildJoboTimeSummary(withWishes({ wishes, multiUserEnabled: true }, { userSyncId: 'me' }), { from: DAY, to: DAY });
    expect(out.wishes.map((w) => w.wish_id)).toEqual(['italian', 'strong']);
    expect(out.no_wish_minutes).toBe(120);
    expect(JSON.stringify(out)).not.toContain('published author');
  });

  it('an empty notebook is an empty list, with Aspire on', () => {
    const out = buildJoboTimeSummary(withWishes({ wishes: undefined }), { from: DAY, to: DAY });
    expect(out.wishes).toEqual([]);
    expect(out.no_wish_minutes).toBe(120);
  });
});

describe('joboRange', () => {
  it('defaults to the last 28 days, today included', () => {
    expect(joboRange({}, DAY)).toEqual({ from: '2026-11-19', to: DAY });
    expect(joboRange({ to: '2026-03-01' }, DAY)).toEqual({ from: '2026-02-02', to: '2026-03-01' });
    expect(joboRange({ from: '2026-12-01' }, DAY)).toEqual({ from: '2026-12-01', to: DAY });
  });

  it('refuses a range that runs backwards or is too long, and never cuts one short', () => {
    expect(joboRange({ from: '2026-12-17' }, DAY).invalid).toMatch(/after/);
    // 367 days, both ends inside, is the longest; one more is refused.
    expect(joboRange({ from: '2025-12-15', to: DAY }, DAY)).toEqual({ from: '2025-12-15', to: DAY });
    expect(joboRange({ from: '2025-12-14', to: DAY }, DAY).invalid).toMatch(new RegExp(`${JOBO_MAX_RANGE_DAYS} days`));
  });
});

describe('over the read model', () => {
  it('jobo_day and jobo_time_summary answer through handleMcpRequest', () => {
    const s = state();
    expect(handleMcpRequest(s, { method: 'jobo_day', params: { date: DAY } }).data.summary.recorded_minutes).toBe(140);
    expect(handleMcpRequest(s, { method: 'jobo_time_summary', params: { from: DAY, to: DAY } }).data.total_minutes).toBe(140);
  });
});
