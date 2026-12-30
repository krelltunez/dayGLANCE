import { describe, it, expect, vi } from 'vitest';

// The calendar filter is a VIEW preference (#2307), both its parts: a task a
// hidden project or a deselected tag leaves off the calendar still occupies
// its time. App reads a day through useDayReads, and its filters come from
// useComputedViews, so both run here as App runs them; the consumers below
// (scheduling, the nudge, focus, the dial, the snapshots) are fed what App
// feeds them.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal()),
  useMemo: (fn) => fn(),
  useCallback: (fn) => fn,
}));

const { default: useDayReads } = await import('./useDayReads.js');
const { default: useComputedViews } = await import('./useComputedViews.js');
const { default: useTaskActions } = await import('./useTaskActions.js');
const { planFrameNudge } = await import('../utils/frameNudge.js');
const { focusBlockAt, focusModeAvailableAt } = await import('../utils/focusBlock.js');
const { computeDialModel } = await import('../utils/dayDial.js');
const { buildProjectedDay } = await import('../utils/widgetDayProjection.js');

const DAY = '2030-01-07';
const PREV = '2030-01-06';
const at = (dateStr) => new Date(`${dateStr}T12:00:00`);
const row = (id, extra = {}) => ({ id, title: id, date: DAY, startTime: '10:00', duration: 60, ...extra });

const tasksByDate = {
  [PREV]: [row('late-chore', { date: PREV, startTime: '23:00', duration: 120, projectId: 'household' })],
  [DAY]: [
    row('chore', { projectId: 'household' }),
    row('meeting', { startTime: '13:00' }),
    row('errand', { title: 'errand #errand', isAllDay: true, startTime: null }),
  ],
};
const PROJECTS = [{ id: 'household', title: 'Household' }, { id: 'work', title: 'Work' }];

function useReads({ hiddenProjects = [], selectedTags = ['errand'], dates = [DAY], byDate = tasksByDate, projects = PROJECTS, isEventSkipped, missedRowsOf, frameInstancesOf } = {}) {
  const { filterForCalendar, leaveOffCalendar, leaveHiddenSeries, seriesSummariesOf } = useComputedViews({
    tasks: [], unscheduledTasks: [], recurringTasks: [], selectedDate: at(DAY),
    selectedTags, hiddenProjects,
    inboxPriorityFilter: 0, hideCompletedInbox: false, hideProjectTasksInbox: true, hideStandaloneTasksInbox: false,
    inboxTagFilter: [], inboxProjectFilter: [], projects, goalsProjectsEnabled: true, isVisibleForUser: () => true,
  });
  return useDayReads({
    tasksByDate: byDate, filterForCalendar, leaveOffCalendar, leaveHiddenSeries, seriesSummariesOf, routineOccupancy: {}, calendarFilterDateStrs: dates, isEventSkipped, missedRowsOf, frameInstancesOf,
  });
}

const ids = (list) => list.map((t) => t.id);
const slots = (list) => list.map((s) => `${s.start}-${s.end}`);
const frame = { frameId: 'f', date: DAY, start: '09:00', end: '17:00' };
const nightFrame = { frameId: 'n', date: DAY, start: '00:00', end: '02:00' };

describe('a hidden project leaves the calendar', () => {
  it('is not among the day the calendar shows', () => {
    expect(ids(useReads({ hiddenProjects: ['household'] }).getCalendarTasksForDate(at(DAY))))
      .toEqual(['meeting', 'errand']);
  });

  it('shows again once unhidden', () => {
    expect(ids(useReads().getCalendarTasksForDate(at(DAY)))).toEqual(['chore', 'meeting', 'errand']);
  });
});

describe('a hidden task still occupies its time', () => {
  const hidden = useReads({ hiddenProjects: ['household'] });
  const shown = useReads();

  it('stays in the day the app schedules against', () => {
    expect(ids(hidden.getTasksForDate(at(DAY)))).toContain('chore');
    expect(ids(hidden.getPrevDayTasks(at(DAY)))).toContain('late-chore');
  });

  it('keeps a frame\'s free time as it was: the hidden task is busy time', () => {
    expect(slots(hidden.computeAvailableSlots(frame, at(DAY)))).toEqual(['09:00-10:00', '11:00-13:00', '14:00-17:00']);
    expect(hidden.computeAvailableSlots(frame, at(DAY))).toEqual(shown.computeAvailableSlots(frame, at(DAY)));
  });

  it('keeps last night\'s hidden task busy past midnight', () => {
    expect(slots(hidden.computeAvailableSlots(nightFrame, at(DAY)))).toEqual(['01:00-02:00']);
  });

  it('keeps the dial\'s frame slots as they were', () => {
    expect(hidden.dialFrameSlots(frame, at(DAY))).toEqual(shown.dialFrameSlots(frame, at(DAY)));
    expect(slots(hidden.dialFrameSlots(frame, at(DAY)))).toEqual(['09:00-10:00', '11:00-13:00', '14:00-17:00']);
  });
});

describe('a skipped calendar event leaves its time free (#2554)', () => {
  const byDate = {
    [PREV]: [row('gig', { date: PREV, startTime: '23:00', duration: 120, imported: true })],
    [DAY]: [row('standup', { imported: true }), row('meeting', { startTime: '13:00', imported: true })],
  };
  const reads = useReads({ byDate, isEventSkipped: (t) => t.id === 'standup' || t.id === 'gig' });

  it('in a frame, and in the dial\'s frame slots, while an event not skipped stays busy', () => {
    expect(slots(reads.computeAvailableSlots(frame, at(DAY)))).toEqual(['09:00-13:00', '14:00-17:00']);
    expect(slots(reads.dialFrameSlots(frame, at(DAY)))).toEqual(['09:00-13:00', '14:00-17:00']);
    expect(slots(useReads({ byDate }).computeAvailableSlots(frame, at(DAY)))).toEqual(['09:00-10:00', '11:00-13:00', '14:00-17:00']);
  });

  it('after midnight too, for one that began the night before', () => {
    expect(slots(reads.computeAvailableSlots(nightFrame, at(DAY)))).toEqual(['00:00-02:00']);
    expect(slots(reads.dialFrameSlots(nightFrame, at(DAY)))).toEqual(['00:00-02:00']);
  });

  it('but it stays in the day', () => {
    expect(ids(reads.getTasksForDate(at(DAY)))).toEqual(['standup', 'meeting']);
  });
});

describe('a busy frame', () => {
  it('has no free time, and takes its own out of a frame it overlaps, on the dial too', () => {
    const job = { frameId: 'job', date: DAY, start: '15:00', end: '18:00', busy: true };
    const reads = useReads({ byDate: {}, frameInstancesOf: () => [frame, job] });
    for (const read of [reads.computeAvailableSlots, reads.dialFrameSlots]) {
      expect(read(job, at(DAY))).toEqual([]);
      expect(slots(read(frame, at(DAY)))).toEqual(['09:00-15:00']);
    }
  });
});

describe('the count on the filter button', () => {
  it('counts what the tags and the hidden projects leave out, together', () => {
    // The errand is left out by its tag, the chore by its project.
    expect(useReads({ hiddenProjects: ['household'], selectedTags: [] }).calendarHiddenCount).toBe(2);
    expect(useReads({ hiddenProjects: ['household'] }).calendarHiddenCount).toBe(1);
    expect(useReads({ selectedTags: [] }).calendarHiddenCount).toBe(1);
  });

  it('is zero when nothing is left out, and counts only the dates on screen', () => {
    expect(useReads().calendarHiddenCount).toBe(0);
    expect(useReads({ hiddenProjects: ['household'], dates: [] }).calendarHiddenCount).toBe(0);
    expect(useReads({ hiddenProjects: ['household'], dates: [PREV, DAY] }).calendarHiddenCount).toBe(2);
  });

  it('ignores a stale id', () => {
    expect(useReads({ hiddenProjects: ['gone'] }).calendarHiddenCount).toBe(0);
  });
});

// ── The TAG filter is display-only too ───────────────────────────────────────
// It used to ride getTasksForDate by default, so a deselected tag took its
// tasks out of frames' free time, scheduling, the AI's slots, the snapshots,
// the nudge, focus and the in-app dial, which could then book over time that
// is taken. Each path below is fed the read App feeds it.

const tagged = {
  [PREV]: [row('late-deep', { title: 'Late deploy #deep', date: PREV, startTime: '23:00', duration: 120 })],
  [DAY]: [
    row('deep', { title: 'Deep work #deep', startTime: '10:00', duration: 60 }),
    row('meeting', { startTime: '13:00' }),
  ],
};

describe('a deselected tag leaves the calendar', () => {
  // #deep is not selected, so the calendar leaves "Deep work" out.
  const tagHidden = useReads({ byDate: tagged, selectedTags: ['errand'] });
  const tagShown = useReads({ byDate: tagged, selectedTags: ['deep'] });

  it('is not among the day the calendar shows, and the button counts it', () => {
    expect(ids(tagHidden.getCalendarTasksForDate(at(DAY)))).toEqual(['meeting']);
    expect(tagHidden.calendarHiddenCount).toBe(1);
    expect(ids(tagShown.getCalendarTasksForDate(at(DAY)))).toEqual(['deep', 'meeting']);
  });
});

describe('a task hidden by its tag still occupies its time', () => {
  const tagHidden = useReads({ byDate: tagged, selectedTags: ['errand'] });
  const tagShown = useReads({ byDate: tagged, selectedTags: ['deep'] });

  it('stays in the day the app holds, whatever is passed after the date', () => {
    expect(ids(tagHidden.getTasksForDate(at(DAY)))).toEqual(['deep', 'meeting']);
    // There is no filtered variant of the held day to ask for.
    expect(ids(tagHidden.getTasksForDate(at(DAY), true))).toEqual(['deep', 'meeting']);
    expect(ids(tagHidden.getPrevDayTasks(at(DAY)))).toEqual(['late-deep']);
  });

  it('is busy time in a frame\'s free time (the "N min free" readouts)', () => {
    expect(slots(tagHidden.computeAvailableSlots(frame, at(DAY)))).toEqual(['09:00-10:00', '11:00-13:00', '14:00-17:00']);
    expect(tagHidden.computeAvailableSlots(frame, at(DAY))).toEqual(tagShown.computeAvailableSlots(frame, at(DAY)));
  });

  it('keeps last night\'s tagged task busy past midnight', () => {
    expect(slots(tagHidden.computeAvailableSlots(nightFrame, at(DAY)))).toEqual(['01:00-02:00']);
  });

  it('is not offered to the AI schedulers as a free slot', () => {
    // App's auto-schedule and reschedule list computeAvailableSlots per frame
    // per date as the slot context the model may book into.
    const offered = tagHidden.computeAvailableSlots(frame, at(DAY));
    expect(offered.some((s) => s.start < '11:00' && s.end > '10:00')).toBe(false);
    expect(offered.reduce((sum, s) => sum + s.minutes, 0)).toBe(360);
  });

  it('is not where an Inbox task is scheduled into a frame', () => {
    const writes = [];
    const actions = useTaskActions({
      tasks: [], setTasks: (u) => writes.push(u),
      unscheduledTasks: [{ id: 'inbox', title: 'Write the brief', duration: 60 }],
      setUnscheduledTasks: () => {},
      frameScheduleModal: { frameId: 'f', dateStr: DAY, frame: { start: '10:00', end: '12:00', label: 'Focus', bufferMinutes: 0 } },
      setFrameScheduleModal: () => {},
      computeAvailableSlots: tagHidden.computeAvailableSlots,
      pushUndo: () => '', playUISound: () => {}, setSyncNotification: () => {},
    });
    actions.manuallyScheduleTask('inbox');
    const placed = writes.reduce((acc, u) => u(acc), []);
    expect(placed).toMatchObject([{ id: 'inbox', date: DAY, startTime: '11:00' }]);
  });

  it('counts in the snapshots\' frameAvailableMinutes', () => {
    // App's projected widget and launcher days, and the widget's today, wrap
    // computeAvailableSlots the same way (buildScheduleSections).
    const day = buildProjectedDay({
      date: at(DAY), dateStr: DAY, dateLabel: DAY,
      dayTasks: tagHidden.getTasksForDate(at(DAY)),
      prevDayTasks: tagHidden.getPrevDayTasks(at(DAY)),
      frames: [{ ...frame, label: 'Work', color: 'bg-indigo-200' }],
      frameAvailableMinutes: (f) => tagHidden.computeAvailableSlots(f, at(DAY)).reduce((sum, s) => sum + s.minutes, 0),
    });
    const section = day.sections.find((s) => s.type === 'frame');
    expect(section.availableMinutes).toBe(360);
    expect(section.tasks.map((t) => t.id)).toEqual(['deep', 'meeting']);
  });

  it('is a candidate for the frame nudge once its slot has passed', () => {
    const plan = planFrameNudge({
      nowMin: 12 * 60, frames: [frame], gapMinutes: 60, inboxTasks: [],
      todayTasks: tagHidden.getTasksForDate(at(DAY)),
    });
    expect(plan.status).toBe('ok');
    expect(plan.candidates.map((c) => c.task.id)).toEqual(['deep']);
  });

  it('is in the focus block, and makes focus available', () => {
    const dayTasks = tagHidden.getTasksForDate(at(DAY));
    expect(ids(focusBlockAt(dayTasks, 10 * 60 + 10).tasks)).toEqual(['deep']);
    expect(focusModeAvailableAt(dayTasks, 10 * 60 + 10)).toBe(true);
  });

  it('is on the Day Dial\'s ring and in its totals', () => {
    const dial = (reads) => computeDialModel(reads.getTasksForDate(at(DAY)), null, reads.getPrevDayTasks(at(DAY)));
    const model = dial(tagHidden);
    expect(model.blocks.map((b) => b.id)).toEqual(expect.arrayContaining(['deep', 'meeting', 'late-deep']));
    // The day's own blocks: "Deep work" and the meeting.
    expect(model.effortMinutes + model.restoreMinutes).toBe(60 + 60);
    expect(model).toEqual(dial(tagShown));
  });

  it('keeps the dial\'s frame slots as they were', () => {
    expect(tagHidden.dialFrameSlots(frame, at(DAY))).toEqual(tagShown.dialFrameSlots(frame, at(DAY)));
    expect(slots(tagHidden.dialFrameSlots(frame, at(DAY)))).toEqual(['09:00-10:00', '11:00-13:00', '14:00-17:00']);
  });
});

// A repeating project set away from each task (its own setting, "On the
// calendar"): its all-day series leave the calendar's list of tasks, still
// held by the day. Not shown, the filter button does not count them: they are
// the project's setting, not the device's filter. One chip a day, they are
// summed up per date, over the rows the filter leaves.
describe("a repeating project's series not drawn task by task", () => {
  const cadence = { type: 'daily', startDate: DAY };
  const chores = { id: 'chores', title: 'Chores', recurrence: cadence, seriesOnCalendar: 'hidden' };
  const sweep = { id: 'recurring-s-' + DAY, title: 'Sweep', date: DAY, isAllDay: true, isRecurring: true, recurringTemplateId: 's', projectId: 'chores' };
  const dust = { id: 'recurring-d-' + DAY, title: 'Dust #deep', date: DAY, isAllDay: true, isRecurring: true, recurringTemplateId: 'd', projectId: 'chores', completed: true };
  const standup = { id: 'recurring-t-' + DAY, title: 'Stand-up', date: DAY, startTime: '09:00', duration: 15, isRecurring: true, recurringTemplateId: 't', projectId: 'chores' };
  const once = row('once', { projectId: 'chores', isAllDay: true, startTime: null });
  const byDate = { [DAY]: [sweep, dust, standup, once, row('meeting', { startTime: '13:00' })] };
  // Its one tagged task shows with its tag selected.
  const useChoresReads = (over = {}, extra = {}) => useReads({ byDate, selectedTags: ['deep'], projects: [...PROJECTS, { ...chores, ...over }], ...extra });

  it('leaves the all-day occurrences off the calendar, and only them', () => {
    const hidden = useChoresReads({ seriesOnCalendar: 'hidden' });
    const summed = useChoresReads({ seriesOnCalendar: 'summary' });
    for (const reads of [hidden, summed]) {
      expect(ids(reads.getCalendarTasksForDate(at(DAY)))).toEqual([standup.id, 'once', 'meeting']);
      // Asked without the device's filter, they stay off too: it is not that filter.
      expect(ids(reads.getCalendarTasksForDate(at(DAY), false))).toEqual([standup.id, 'once', 'meeting']);
    }
    // The switch the setting grew from still hides them.
    expect(ids(useChoresReads({ seriesOnCalendar: undefined, hideSeriesOnCalendar: true }).getCalendarTasksForDate(at(DAY)))).not.toContain(sweep.id);
  });

  it('shows them task by task, and once the project stops repeating', () => {
    expect(ids(useChoresReads({ seriesOnCalendar: undefined }).getCalendarTasksForDate(at(DAY)))).toContain(sweep.id);
    expect(ids(useChoresReads({ recurrence: undefined }).getCalendarTasksForDate(at(DAY)))).toContain(sweep.id);
    expect(useChoresReads({ seriesOnCalendar: undefined }).getSeriesSummariesForDate(at(DAY))).toEqual([]);
  });

  it('is still in the day the app holds', () => {
    expect(ids(useChoresReads().getTasksForDate(at(DAY)))).toContain(sweep.id);
  });

  it('sums them up per project for one chip a day, and only then', () => {
    const [summary, ...rest] = useChoresReads({ seriesOnCalendar: 'summary' }).getSeriesSummariesForDate(at(DAY));
    expect(rest).toEqual([]);
    expect(summary).toMatchObject({ projectId: 'chores', done: 1, total: 2 });
    expect(ids(summary.tasks)).toEqual([sweep.id, dust.id]);
    expect(useChoresReads().getSeriesSummariesForDate(at(DAY))).toEqual([]);
  });

  it("sums up a hidden series too when asked, for GLANCE's Repeating projects", () => {
    const [summary] = useChoresReads().getSeriesSummariesForDate(at(DAY), true, { include: ['summary', 'hidden'] });
    expect(summary).toMatchObject({ projectId: 'chores', mode: 'hidden', done: 1, total: 2 });
  });

  it("lists in the chip what the device's filter leaves", () => {
    const useSummed = (extra) => useChoresReads({ seriesOnCalendar: 'summary' }, extra).getSeriesSummariesForDate(at(DAY));
    expect(ids(useSummed({ selectedTags: ['other'] })[0].tasks)).toEqual([sweep.id]);
    expect(useSummed({ hiddenProjects: ['chores'] })).toEqual([]);
    // Unless asked for the day without it.
    expect(useChoresReads({ seriesOnCalendar: 'summary' }, { hiddenProjects: ['chores'] }).getSeriesSummariesForDate(at(DAY), false)).toHaveLength(1);
  });

  it('counts on the filter button what the filter takes out of a chip, never a hidden series', () => {
    expect(useChoresReads().calendarHiddenCount).toBe(0);
    expect(useChoresReads({}, { hiddenProjects: ['household', 'chores'] }).calendarHiddenCount).toBe(2);
    expect(useChoresReads({ seriesOnCalendar: 'summary' }).calendarHiddenCount).toBe(0);
    expect(useChoresReads({ seriesOnCalendar: 'summary' }, { hiddenProjects: ['chores'] }).calendarHiddenCount).toBe(4);
  });
});

// A missed task is a record the views draw (#2261), never a task the day holds.
describe('missed tasks', () => {
  const miss = (id, extra = {}) => ({ ...row(id, extra), missed: true });
  const byDay = {
    [PREV]: [miss('late', { date: PREV, startTime: '23:30', duration: 60 })],
    [DAY]: [miss('letter', { startTime: '09:00', duration: 120 }), miss('mop', { projectId: 'household' }), miss('sweep', { projectId: 'chores', isAllDay: true, startTime: null, isRecurring: true })],
  };
  const missedRowsOf = (dateStr) => byDay[dateStr] || [];
  const useMisses = (extra) => useReads({ missedRowsOf, ...extra });

  it('are given to the views by name, held to the calendar filter', () => {
    expect(ids(useMisses().getMissedForDate(at(DAY)))).toEqual(['letter', 'mop', 'sweep']);
    const hidden = useMisses({ hiddenProjects: ['household'] });
    expect(ids(hidden.getMissedForDate(at(DAY)))).toEqual(['letter', 'sweep']);
    expect(ids(hidden.getMissedForDate(at(DAY), false))).toEqual(['letter', 'mop', 'sweep']);
  });

  it('leave out what a repeating project keeps off the calendar, asked with the filter or without', () => {
    const projects = [...PROJECTS, { id: 'chores', title: 'Chores', recurrence: { type: 'daily', startDate: PREV }, seriesOnCalendar: 'hidden' }];
    const reads = useMisses({ projects });
    expect(ids(reads.getMissedForDate(at(DAY)))).toEqual(['letter', 'mop']);
    expect(ids(reads.getMissedForDate(at(DAY), false))).toEqual(['letter', 'mop']);
  });

  it('run on past midnight as a task does', () => {
    const [piece, ...rest] = useMisses().getMissedContinuationsForDate(at(DAY));
    expect(rest).toEqual([]);
    expect(piece).toMatchObject({ minutes: 30, task: { id: 'late' } });
  });

  it('are in no read of the day as it is held or shown, and take none of a frame', () => {
    const reads = useMisses();
    expect(reads.getTasksForDate(at(DAY)).some((t) => t.missed)).toBe(false);
    expect(reads.getCalendarTasksForDate(at(DAY)).some((t) => t.missed)).toBe(false);
    expect(slots(reads.computeAvailableSlots(frame, at(DAY)))).toEqual(slots(useReads().computeAvailableSlots(frame, at(DAY))));
    expect(reads.calendarHiddenCount).toBe(useReads().calendarHiddenCount);
  });
});
