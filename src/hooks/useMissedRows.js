import { useMemo } from 'react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';

const NONE = () => [];

/**
 * The tasks missed on a date, for a view to draw beside the day's own
 * (docs/missed-tasks-log.md, "Staying on the timeline"; #2261), held to the
 * project the views are narrowed to: `on` all of a date's, `timedOn` and
 * `allDayOn` its two kinds, `continuationsOn` the pieces the night before left
 * after midnight, as getContinuationsForDate gives a task's.
 *
 * Every surface that draws a day takes its misses from here and adds them to
 * what it draws, never to what it counts, drags or announces.
 * src/missedTasks.guard.test.js lists the surfaces.
 */
export default function useMissedRows() {
  const { getMissedForDate = NONE, getMissedContinuationsForDate = NONE, projectFilter: planner } = useDayPlannerCtx() ?? {};
  const { projectFilter: features } = useFeaturesCtx() ?? {};
  const projectFilter = features ?? planner ?? null;
  return useMemo(() => {
    const kept = (row) => !projectFilter || row.projectId === projectFilter;
    const on = (date) => getMissedForDate(date).filter(kept);
    const isTimed = (row) => !row.isAllDay && !!row.startTime;
    return {
      on,
      timedOn: (date) => on(date).filter(isTimed),
      allDayOn: (date) => on(date).filter((row) => !isTimed(row)),
      continuationsOn: (date) => getMissedContinuationsForDate(date).filter((c) => kept(c.task)),
    };
  }, [getMissedForDate, getMissedContinuationsForDate, projectFilter]);
}
