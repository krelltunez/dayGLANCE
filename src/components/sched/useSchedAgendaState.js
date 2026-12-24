import { useMemo, useState } from 'react';
import { continuationsFromPreviousDay, hasTaskEnded } from '@glance-apps/agenda-core';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import { dateToString, extractTags } from '../../utils/taskUtils.js';
import { notBucketed } from '../../utils/bucketList.js';
import { EMPTY_SCHED_FILTERS, hasActiveSchedFilters, taskMatchesSchedFilters, limitRecurringToNextInstance, schedFiltersEqual, isPastEvent, schedRollingWindow } from '../../utils/schedAgenda.js';
import { readDefaultTaskDuration } from '../../utils/defaultTaskDuration.js';

export const INITIAL_DAYS = 14;
export const LOAD_MORE_DAYS = 14;

const PRESETS_KEY = 'day-planner-sched-filter-presets';

const byAllDayThenTime = (a, b) =>
  ((a.isAllDay ? 0 : 1) - (b.isAllDay ? 0 : 1)) || (a.startTime || '').localeCompare(b.startTime || '');

/**
 * Shared state for the SCHED agenda (mobile SchedView + desktop
 * SchedDashboard): the rolling day window anchored on selectedDate,
 * filter state, filter options derived from the visible window, the
 * empty-days preference, and the add-task-on-day helper.
 *
 * @param {{ dateRange?: { from: string, to: string } }} [options]
 *   dateRange (YYYY-MM-DD, inclusive) scopes the agenda to exactly those
 *   days instead of the rolling window: the month view's day sheet. A
 *   scoped agenda always shows its days (even empty ones), has no "show
 *   more days", and carries the overdue section only when its range starts
 *   today. Callers that pass nothing get the rolling window exactly as
 *   before.
 */
export default function useSchedAgendaState({ dateRange } = {}) {
  const scoped = !!(dateRange && dateRange.from && dateRange.to);
  const scopeFrom = scoped ? dateRange.from : null;
  const scopeTo = scoped ? dateRange.to : null;
  const {
    selectedDate, tasks, unscheduledTasks, expandedRecurringTasks,
    getTasksForDate, getDeadlineTasksForDate, getMissedForDate, getMissedContinuationsForDate,
    // A repeating project's all-day series it does not draw task by task
    // (utils/calendarFilter.js): the project's setting, so SCHED, which has
    // its own filter and not the calendar's, keeps them off its rows too, and
    // sums them up in a chip where the project says one chip a day.
    seriesOffCalendar, seriesSummariesOf,
    setNewTask, setShowAddTask,
    scheduleTaskAtNextSlot,
    currentTime,
    // Window length lives in App state so expandedRecurringTasks can expand
    // recurring occurrences across the agenda's whole rolling window.
    schedDaysShown: daysShown, setSchedDaysShown: setDaysShown,
  } = useDayPlannerCtx();
  // Routine state lives in the FEATURES context (same as TimeGrid).
  const { isVisibleForUser, routinesEnabled, todayRoutines } = useFeaturesCtx();
  const [filters, setFilters] = useState(EMPTY_SCHED_FILTERS);
  const [showEmptyDays, setShowEmptyDays] = useState(
    () => localStorage.getItem('day-planner-sched-show-empty') === 'true'
  );
  // Collapse each recurring series to its next incomplete occurrence so
  // daily/weekly tasks don't flood the agenda. View preference, not a filter —
  // it doesn't count toward the active-filter badge.
  const [nextInstanceOnly, setNextInstanceOnly] = useState(
    () => localStorage.getItem('day-planner-sched-next-instance-only') === 'true'
  );
  // Visibility preferences (same persistence pattern as nextInstanceOnly):
  // hide completed tasks, and hide imported calendar events that have ended.
  // View preferences, not filters — they don't count toward the filter badge.
  const [hideCompleted, setHideCompleted] = useState(
    () => localStorage.getItem('day-planner-sched-hide-completed') === 'true'
  );
  const [hidePastEvents, setHidePastEvents] = useState(
    () => localStorage.getItem('day-planner-sched-hide-past-events') === 'true'
  );

  // Saved filter presets — named color/tag/project combos, persisted across
  // sessions and shared by the mobile sheet and the desktop rail.
  const [filterPresets, setFilterPresets] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]');
      return Array.isArray(raw)
        ? raw
            .filter(p => p && p.id && p.name && p.filters)
            .map(p => ({ ...p, filters: { ...EMPTY_SCHED_FILTERS, ...p.filters } }))
        : [];
    } catch { return []; }
  });

  const persistPresets = (next) => {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    return next;
  };

  const saveFilterPreset = (name) => {
    const trimmed = (name || '').trim();
    if (!trimmed || !hasActiveSchedFilters(filters)) return;
    setFilterPresets(prev => persistPresets([...prev, { id: crypto.randomUUID(), name: trimmed, filters }]));
  };

  const deleteFilterPreset = (id) =>
    setFilterPresets(prev => persistPresets(prev.filter(p => p.id !== id)));

  // Tapping the already-active preset clears the filters (toggle semantics).
  const applyFilterPreset = (preset) =>
    setFilters(f => schedFiltersEqual(preset.filters, f)
      ? EMPTY_SCHED_FILTERS
      : { ...EMPTY_SCHED_FILTERS, ...preset.filters });

  const toggleEmptyDays = () => setShowEmptyDays(v => {
    localStorage.setItem('day-planner-sched-show-empty', String(!v));
    return !v;
  });

  const toggleNextInstanceOnly = () => setNextInstanceOnly(v => {
    localStorage.setItem('day-planner-sched-next-instance-only', String(!v));
    return !v;
  });

  const toggleHideCompleted = () => setHideCompleted(v => {
    localStorage.setItem('day-planner-sched-hide-completed', String(!v));
    return !v;
  });

  const toggleHidePastEvents = () => setHidePastEvents(v => {
    localStorage.setItem('day-planner-sched-hide-past-events', String(!v));
    return !v;
  });

  const showMoreDays = () => setDaysShown(n => n + LOAD_MORE_DAYS);

  // The dates the agenda covers: the scoped range, or the rolling window.
  const windowDates = useMemo(() => {
    const out = [];
    if (scoped) {
      const end = new Date(`${scopeTo}T12:00:00`);
      for (const d = new Date(`${scopeFrom}T12:00:00`); d <= end && out.length < 366; d.setDate(d.getDate() + 1)) out.push(new Date(d));
      return out;
    }
    // schedRollingWindow owns the window's extent: the recurring expansion
    // and the device-calendar fetch cover exactly this range, and a day this
    // loop renders past it arrives with nothing prepared for it.
    const { from, to } = schedRollingWindow(selectedDate, daysShown);
    const last = new Date(`${to}T12:00:00`);
    for (const d = new Date(`${from}T12:00:00`); d <= last; d.setDate(d.getDate() + 1)) {
      const date = new Date(d);
      date.setHours(0, 0, 0, 0);
      out.push(date);
    }
    return out;
  }, [scoped, scopeFrom, scopeTo, selectedDate, daysShown]);

  // Unfiltered agenda window (day → tasks), all-day first then by start time.
  // `missed` are the tasks missed on the day (#2261), which the held day does
  // not have: rows to draw, kept apart from the tasks. Without the calendar's
  // filter, as the tasks are.
  const rawDays = useMemo(() => {
    const out = [];
    for (const date of windowDates) {
      // The day as it holds, without the calendar's tag filter: SCHED has
      // its own filter panel, and the invisible global filter made
      // freshly-tagged tasks vanish from the agenda.
      const held = getTasksForDate(date).filter(task => !task.isExample);
      const seriesRows = held.filter(task => seriesOffCalendar?.(task));
      const dayTasks = held
        .filter(task => !seriesOffCalendar?.(task))
        .sort(byAllDayThenTime);
      const dateStr = dateToString(date);
      // The previous date's tasks still running after midnight (#2278): the
      // previous date owns them, so they are not among this day's tasks; the
      // day shows their piece, as the timelines draw it from 00:00.
      const prev = new Date(date);
      prev.setDate(prev.getDate() - 1);
      const continuations = continuationsFromPreviousDay(getTasksForDate(prev))
        .filter(c => !c.task.isExample);
      const missed = getMissedForDate?.(date, false) || [];
      const missedContinuations = getMissedContinuationsForDate?.(date, false) || [];
      out.push({ date, dateStr, tasks: dayTasks, seriesRows, continuations, missed, missedContinuations, deadlineTasks: getDeadlineTasksForDate(dateStr) });
    }
    return out;
    // getTasksForDate reads tasks + expandedRecurringTasks internally;
    // getDeadlineTasksForDate reads unscheduledTasks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowDates, tasks, unscheduledTasks, expandedRecurringTasks, seriesOffCalendar, getMissedForDate, getMissedContinuationsForDate]);

  // Filter options offered in the UI come from the visible window.
  const { availableColors, availableTags } = useMemo(() => {
    const colors = new Set();
    const tags = new Set();
    rawDays.forEach(d => d.tasks.forEach(task => {
      if (task.color) colors.add(task.color);
      extractTags(task.title || '').forEach(tag => tags.add(tag));
    }));
    return { availableColors: colors, availableTags: [...tags].sort() };
  }, [rawDays]);

  // Incomplete tasks scheduled before today AND before the visible window, so
  // they never duplicate a rendered day group. Plain tasks only: imported
  // events just passed (nothing actionable), and recurring occurrences are
  // generated per-day rather than lingering in the tasks list. A scoped
  // agenda (the month view's day sheet) shows them only when its range
  // starts today: today's sheet is today's agenda, overdue included, and any
  // other day's sheet is just that day.
  //
  // The section holds BOTH kinds of lateness the app knows: a scheduled task
  // whose day is behind us, and an Inbox task whose deadline has passed. The
  // second was missing here — the DAY view's overdue list has always had it
  // (utils/getOverdueTasks.js), so an Inbox deadline task nagged in DAY and
  // vanished from SCHED. The deadline is the Inbox's own late signal, and
  // `_overdueType` says which kind a row is, because the card reads it.
  //
  // A task is late from its REAL end (#2278, agenda-core's hasTaskEnded): a
  // 23:00 task of two hours is still running at 00:08 the next day, so it is
  // not overdue until 01:00. Until then the day shows it as a continuation.
  // todayStr is the wall clock's, the minute is currentTime's, as in
  // utils/getOverdueTasks.js.
  const overdueTasks = useMemo(() => {
    const todayStr = dateToString(new Date());
    if (scoped && scopeFrom !== todayStr) return [];
    const windowStartStr = scoped ? scopeFrom : dateToString(selectedDate);
    const clock = { todayStr, nowMinutes: currentTime.getHours() * 60 + currentTime.getMinutes() };
    const overdueScheduled = tasks
      .filter(task =>
        task.date && task.date < todayStr && task.date < windowStartStr &&
        !task.completed && !task.archived && !task.isExample && !task.imported &&
        isVisibleForUser(task) && hasTaskEnded(task, clock))
      .filter(task => taskMatchesSchedFilters(task, filters))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || '').localeCompare(b.startTime || ''));
    const overdueDeadlines = unscheduledTasks
      .filter(task =>
        notBucketed(task) && task.deadline && task.deadline < todayStr &&
        !task.completed && !task.archived && !task.isExample &&
        isVisibleForUser(task))
      .filter(task => taskMatchesSchedFilters(task, filters))
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .map(task => ({ ...task, _overdueType: 'deadline' }));
    return [...overdueScheduled, ...overdueDeadlines];
  }, [scoped, scopeFrom, tasks, unscheduledTasks, selectedDate, filters, isVisibleForUser, currentTime]);

  // A continuation is shown under the same filters as a task. One whose task
  // sits in the Overdue section (it ended unfinished) is listed there, once.
  const overdueIds = useMemo(() => new Set(overdueTasks.map(task => String(task.id))), [overdueTasks]);
  const days = useMemo(() => {
    const base = nextInstanceOnly ? limitRecurringToNextInstance(rawDays) : rawDays;
    const shows = (task) =>
      taskMatchesSchedFilters(task, filters) &&
      (!hideCompleted || !task.completed) &&
      (!hidePastEvents || !isPastEvent(task, currentTime));
    // A miss is not completed, so "hide completed" keeps it. "Next occurrence
    // only" drops a missed occurrence, as it drops every other past one.
    const showsMissed = (row) => taskMatchesSchedFilters(row, filters)
      && (!nextInstanceOnly || row.missedKind !== 'occurrence');
    return base.map(d => ({
      ...d,
      tasks: d.tasks.filter(shows),
      rows: [...d.tasks.filter(shows), ...d.missed.filter(showsMissed)].sort(byAllDayThenTime),
      continuations: [
        ...(d.continuations || []).filter(c => shows(c.task) && !overdueIds.has(String(c.task.id))),
        ...d.missedContinuations.filter(c => showsMissed(c.task)),
      ],
      deadlineTasks: d.deadlineTasks.filter(task =>
        taskMatchesSchedFilters(task, filters) &&
        (!hideCompleted || !task.completed)),
      // Its filters choose what each chip lists; "hide completed" drops a chip
      // whose tasks are all done.
      seriesSummaries: (seriesSummariesOf?.((d.seriesRows || []).filter(task => taskMatchesSchedFilters(task, filters))) || [])
        .filter(summary => !hideCompleted || summary.done < summary.total),
    }));
  }, [rawDays, filters, nextInstanceOnly, hideCompleted, hidePastEvents, currentTime, overdueIds, seriesSummariesOf]);

  const filtersActive = hasActiveSchedFilters(filters);
  // Today never counts as empty while routine pills are pending on it.
  const todayHasRoutines = routinesEnabled && todayRoutines.length > 0;
  const agendaTodayStr = dateToString(new Date());
  const visibleDays = days.filter(d =>
    scoped || showEmptyDays || d.rows.length > 0 || d.continuations.length > 0 || d.deadlineTasks.length > 0 || d.seriesSummaries.length > 0 ||
    (d.dateStr === agendaTodayStr && todayHasRoutines));

  // Moves an overdue/agenda task to today's next open quarter-hour slot. An
  // Inbox row (the deadline kind) has to be scheduled AS an inbox task, or the
  // write would look for it in the scheduled list and find nothing.
  const rescheduleToToday = (task) =>
    scheduleTaskAtNextSlot(task.id, task._overdueType === 'deadline');

  const addTaskOnDay = (dateStr) => {
    setNewTask({ title: '', startTime: '09:00', duration: readDefaultTaskDuration(), date: dateStr, isAllDay: false, recurrence: null });
    setShowAddTask(true);
  };

  return {
    scoped,
    days, visibleDays, filtersActive,
    overdueTasks, rescheduleToToday,
    filters, setFilters,
    filterPresets, saveFilterPreset, deleteFilterPreset, applyFilterPreset,
    availableColors, availableTags,
    showEmptyDays, toggleEmptyDays,
    nextInstanceOnly, toggleNextInstanceOnly,
    hideCompleted, toggleHideCompleted,
    hidePastEvents, toggleHidePastEvents,
    showMoreDays,
    addTaskOnDay,
  };
}
