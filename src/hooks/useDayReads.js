import { useCallback, useMemo } from 'react';
import { continuationsFromPreviousDay } from '@glance-apps/agenda-core';
import { dateToString } from '../utils/taskUtils.js';
import { computeAvailableSlots as computeAvailableSlotsPure } from '../utils/dayOccupancy.js';
import { countHiddenOnDates } from '../utils/calendarFilter.js';

/**
 * How App reads one date's tasks, in two kinds that must not be confused
 * (#2307):
 *
 * - what the day HOLDS: getTasksForDate, getPrevDayTasks, computeAvailableSlots
 *   and dialFrameSlots. No filter of any kind: everything that schedules,
 *   measures free time or occupancy, nudges, runs focus or snapshots the day
 *   reads this;
 * - what the CALENDAR SHOWS: getCalendarTasksForDate, the tag filter and the
 *   hidden projects together (utils/calendarFilter.js). The views take it,
 *   directly or through App's getDayDisplayForDate and continuations.
 *
 * The calendar filter is DISPLAY-ONLY, both its parts: a task it leaves off the
 * calendar still occupies its time, so nothing of the first kind may read it.
 * The tag filter used to ride getTasksForDate by default and so reached frames'
 * free time, scheduling, the nudge, focus and the in-app Day Dial; this hook no
 * longer takes the tag filter on its own, so the held day cannot reach it.
 *
 * Moved out of App.jsx with the hide-projects filter, so the line between the
 * two is tested (useDayReads.test.js, useDayReads.wiring.test.js) rather than
 * kept by convention.
 *
 * @param {object} deps
 * @param {Record<string, object[]>} deps.tasksByDate  the visible rows by date
 * @param {(list: object[]) => object[]} deps.filterForCalendar  tags and hidden projects
 * @param {(list: object[]) => object[]} [deps.leaveOffCalendar]  the rows a
 *   repeating project's own setting keeps from being drawn task by task (its
 *   all-day series, summed up or hidden, utils/calendarFilter.js): left out of
 *   what the calendar shows, but not counted as the filter's, being the
 *   project's setting and not this device's
 * @param {(list: object[]) => object[]} [deps.leaveHiddenSeries]  the hidden
 *   ones alone, for the count: a summed-up task the filter hides leaves the
 *   chip's list, so it is the filter's
 * @param {(list: object[], options?: object) => object[]} [deps.seriesSummariesOf]
 *   a day's rows summed up per project set to one chip a day (`options` as
 *   seriesSummaries takes them)
 * @param {object} deps.routineOccupancy  dayOccupancy's routine state
 * @param {string[]} deps.calendarFilterDateStrs  the dates the view on screen draws
 * @param {(task: object) => boolean} [deps.isEventSkipped]  the user marked this
 *   calendar event as skipped (#2554, hooks/useSkippedEvents.js): it stays in the
 *   day, but holds none of a frame's free time
 * @param {(dateStr: string) => object[]} [deps.missedRowsOf]  the tasks planned
 *   on a date that were missed (#2261, jobo-core missedRowsReader)
 * @param {(date: Date) => object[]} [deps.frameInstancesOf]  a date's frame
 *   instances: a busy one's time is not free in a frame it overlaps
 */
const KEEP_ALL = (list) => list;
const NO_SUMMARIES = () => [];
const NONE_SKIPPED = () => false;
const NO_FRAMES = () => [];
const NO_MISSES = () => [];

export default function useDayReads({
  tasksByDate, filterForCalendar, leaveOffCalendar = KEEP_ALL, leaveHiddenSeries = KEEP_ALL,
  seriesSummariesOf = NO_SUMMARIES, routineOccupancy, calendarFilterDateStrs = [],
  isEventSkipped = NONE_SKIPPED, missedRowsOf = NO_MISSES, frameInstancesOf = NO_FRAMES,
}) {
  // A date's tasks as the day HOLDS them: every visible row, no filter. It
  // takes the date alone; there is no filtered variant of it to ask for.
  // Memoized so downstream useCallback/useMemo consumers stay stable; only
  // re-created when the date-grouped task map changes.
  const getTasksForDate = useCallback(
    (date) => tasksByDate[dateToString(date)] || [],
    [tasksByDate],
  );

  // A date's tasks as the CALENDAR shows them: the tag filter and the hidden
  // projects together, after the series a repeating project keeps off the
  // calendar. View-only: see above.
  const getCalendarTasksForDate = useCallback((date, applyViewFilter = true) => {
    const dayTasks = leaveOffCalendar(tasksByDate[dateToString(date)] || []);
    return applyViewFilter ? filterForCalendar(dayTasks) : dayTasks;
  }, [filterForCalendar, leaveOffCalendar, tasksByDate]);

  // The chips of a date: one per repeating project set to one chip a day, over
  // the same rows the calendar shows (the filter applies to what each lists).
  // `options.include` widens it, for GLANCE's Repeating projects.
  const getSeriesSummariesForDate = useCallback((date, applyViewFilter = true, options) => {
    const dayTasks = tasksByDate[dateToString(date)] || [];
    return seriesSummariesOf(applyViewFilter ? filterForCalendar(dayTasks) : dayTasks, options);
  }, [filterForCalendar, seriesSummariesOf, tasksByDate]);

  // A date's missed tasks (#2261), for the views to draw beside its own: the
  // records of what was planned and did not happen, never tasks. Of the second
  // kind above, and kept apart from both reads on purpose: a view asks for
  // them by name, so one that forgets shows nothing, and nothing that
  // schedules, measures or reminds can meet one. Held to the calendar's filter
  // and to a repeating project's own setting, as the tasks were. Cached per
  // date: a view asks for the same days on every render.
  const missedCache = useMemo(
    () => ({ rows: new Map(), read: (dateStr) => leaveOffCalendar(missedRowsOf(dateStr)), filter: filterForCalendar }),
    [missedRowsOf, leaveOffCalendar, filterForCalendar],
  );
  const getMissedForDate = useCallback((date, applyViewFilter = true) => {
    const { rows, read, filter } = missedCache;
    const dateStr = dateToString(date);
    const key = `${dateStr}|${applyViewFilter}`;
    if (!rows.has(key)) rows.set(key, applyViewFilter ? filter(read(dateStr)) : read(dateStr));
    return rows.get(key);
  }, [missedCache]);

  // What the previous date's misses leave on `date` after midnight, as
  // getContinuationsForDate gives for its tasks.
  const getMissedContinuationsForDate = useCallback((date, applyViewFilter = true) => {
    const prev = new Date(date);
    prev.setDate(prev.getDate() - 1);
    return continuationsFromPreviousDay(getMissedForDate(prev, applyViewFilter));
  }, [getMissedForDate]);

  // How many tasks the calendar filter (tags and hidden projects together)
  // leaves off the dates the view on screen draws, for the filter button's
  // count. Over the date-grouped map the views already read, and recomputed
  // only when it, the filter or the dates change.
  // A project's series it hides are not the filter's to count; a summed-up
  // one the filter takes out of its chip is.
  const calendarHiddenCount = useMemo(
    () => countHiddenOnDates(calendarFilterDateStrs, (dateStr) => leaveHiddenSeries(tasksByDate[dateStr] || []), filterForCalendar),
    [calendarFilterDateStrs, tasksByDate, filterForCalendar, leaveHiddenSeries],
  );

  // The previous date's rows, for what they leave on `date` after midnight
  // (#2278, agenda-core overnight.js). The previous date owns those tasks; the
  // timelines draw their continuation and occupancy counts it as busy, but
  // getTasksForDate(date) never lists it. As the day holds them, unfiltered.
  const getPrevDayTasks = useCallback((date) => {
    const prev = new Date(date);
    prev.setDate(prev.getDate() - 1);
    return getTasksForDate(prev);
  }, [getTasksForDate]);

  // What a date's and the night before's rows take from a frame: the timed
  // ones, less the calendar events the user skipped (#2554). A skip is not a
  // view preference: the user will not be there, so the time is theirs, as it
  // is for a task placed over the event (utils/eventObstacles.js).
  const getFrameOccupants = useCallback((date) => {
    const holds = (t) => !t.isAllDay && t.startTime && !isEventSkipped(t);
    return { tasks: getTasksForDate(date).filter(holds), prevDayTasks: getPrevDayTasks(date).filter(holds) };
  }, [getTasksForDate, getPrevDayTasks, isEventSkipped]);

  // Free time inside a frame instance, subtracting tasks, routines, and (for
  // today) elapsed time. The arithmetic, the buffer
  // merging, and the now-floor all live in src/utils/dayOccupancy.js, which is
  // pure and tested; this only resolves the date and supplies the task list.
  //
  // Over the day as it HOLDS, unfiltered: a view preference does not change
  // how much time the user has. A task the calendar leaves out, by its tag or
  // its project, is still busy time for the frames' "N min free" readouts,
  // scheduling into a frame, the AI's slot context and the snapshots'
  // frameAvailableMinutes.
  const computeAvailableSlots = useCallback((frameInstance, date) => {
    const slotDate = date instanceof Date ? date : new Date(frameInstance.date + 'T12:00:00');
    const now = new Date();
    return computeAvailableSlotsPure(frameInstance, {
      state: routineOccupancy,
      // Last night's task still running after midnight is busy time (#2278).
      ...getFrameOccupants(slotDate),
      dayFrames: frameInstancesOf(slotDate),
      dateStr: dateToString(slotDate),
      todayStr: dateToString(now),
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
    });
  }, [getFrameOccupants, frameInstancesOf, routineOccupancy]);

  // A frame's free time as the Day Dial ships it: the same rule over the same
  // unfiltered day, with one difference on purpose. No now floor (todayStr is
  // the day itself and now is 00:00), because each widget entry floors the
  // slots at its own minute (dialFrameAvailableMinutes).
  const dialFrameSlots = useCallback((frameInstance, date) => {
    const dateStr = dateToString(date);
    return computeAvailableSlotsPure(frameInstance, {
      state: routineOccupancy,
      ...getFrameOccupants(date),
      dayFrames: frameInstancesOf(date),
      dateStr,
      todayStr: dateStr,
      nowMinutes: 0,
    });
  }, [getFrameOccupants, frameInstancesOf, routineOccupancy]);

  return {
    getTasksForDate, getCalendarTasksForDate, getSeriesSummariesForDate, calendarHiddenCount,
    getMissedForDate, getMissedContinuationsForDate,
    getPrevDayTasks, computeAvailableSlots, dialFrameSlots,
  };
}
