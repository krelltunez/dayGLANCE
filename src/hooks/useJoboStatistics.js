import { useCallback, useMemo } from 'react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { dateToString } from '../utils/taskUtils.js';
import { buildJoboDayModel } from '../jobo/viewModel.js';
import { summarizeJoboDayModel } from '../jobo/dayStats.js';
import { buildStatisticsReports, statisticsEvidenceDates, statisticsReportFromModel } from '../jobo/checkStatistics.js';
import { daySkips } from '@glance-apps/jobo-core/src/missedRows.js';

/**
 * What JOBO's statistics read for the selected date, shared by the desktop's
 * date-row tiles (JoboStatsHeader) and the phone's statistics sheet (slice
 * 8): the day's model and its summary, and for the full panel the week
 * setting, the dates with evidence (only while `open`, since All time walks
 * the whole ledger) and the report builder. The pure day model, without
 * estimates, drag previews, ledger state or a writer. Not loaded is not an
 * empty ledger: the model is null until the ledger is.
 */
export default function useJoboStatistics({ open = false } = {}) {
  const planner = useDayPlannerCtx();
  const features = useFeaturesCtx();
  const { selectedDate, getTasksForDate, tasks, unscheduledTasks, expandedRecurringTasks, recurringTasks, missedOneOffs } = planner;
  const { joboLoaded, joboRecords, joboError } = features;
  const isVisibleForUser = planner.isVisibleForUser || features.isVisibleForUser;
  const date = dateToString(selectedDate);
  const currentTime = planner.currentTime instanceof Date ? planner.currentTime : new Date();
  const nowDate = dateToString(currentTime);
  const nowTime = `${String(currentTime.getHours()).padStart(2, '0')}:${String(currentTime.getMinutes()).padStart(2, '0')}`;
  const model = useMemo(() => {
    if (!joboLoaded || !Array.isArray(joboRecords)) return null;
    const dayTasks = getTasksForDate(selectedDate).filter(task => !task.isAllDay && task.startTime);
    return buildJoboDayModel({
      date, tasks: dayTasks,
      taskLookup: [...(tasks || []), ...(unscheduledTasks || []), ...(expandedRecurringTasks || []), ...dayTasks],
      recurringTasks, records: joboRecords, isVisibleForUser, now: { date: nowDate, time: nowTime },
    });
  }, [date, selectedDate, getTasksForDate, tasks, unscheduledTasks, expandedRecurringTasks, recurringTasks,
    joboLoaded, joboRecords, isVisibleForUser, nowDate, nowTime]);
  // Occurrences skipped from the Check on this date, and one-off tasks logged
  // as missed: not on the day, so not in the model, but still planned, so
  // still in the denominator.
  const skips = useMemo(() => (Array.isArray(joboRecords)
    ? daySkips(recurringTasks, date, { records: joboRecords, isVisibleForUser, oneOffs: missedOneOffs }) : []),
  [recurringTasks, date, joboRecords, isVisibleForUser, missedOneOffs]);
  const stats = useMemo(() => summarizeJoboDayModel(model, { skips }), [model, skips]);
  // What the panel needs to find a week for whichever day it has stepped to:
  // the WEEK view's own setting, so its Week tab and that view agree.
  const week = useMemo(() => ({
    weekViewMode: planner.weekViewMode, weekStartDay: planner.weekStartDay, today: nowDate,
  }), [planner.weekViewMode, planner.weekStartDay, nowDate]);
  const evidenceDates = useMemo(() => open ? statisticsEvidenceDates({
    records: joboRecords, tasks: [...(tasks || []), ...(unscheduledTasks || [])],
    recurringTasks, missedOneOffs, anchorDate: date, throughDate: nowDate, isVisibleForUser,
  }) : [], [open, joboRecords, tasks, unscheduledTasks, recurringTasks, missedOneOffs, date, nowDate, isVisibleForUser]);
  const buildReports = useCallback((reportDates, scope) => {
    if (!joboLoaded || joboError || !Array.isArray(joboRecords)) return [];
    // Day uses the selected header's actual model, including now/notStarted.
    // Wider scopes reconstruct only saved history, independently of whatever
    // recurrence dates App currently has expanded for its visible window.
    // The panel can step to another day: that one is saved history too.
    if (scope === 'day' && reportDates[0] === date) return [statisticsReportFromModel(model, {
      date: reportDates[0], inboxTasks: unscheduledTasks, isVisibleForUser, skips,
    })];
    return buildStatisticsReports({
      dates: reportDates, tasks, inboxTasks: unscheduledTasks, recurringTasks,
      records: joboRecords, missedOneOffs, isVisibleForUser, now: { date: nowDate, time: nowTime },
    });
  }, [date, joboLoaded, joboError, joboRecords, model, skips, tasks, unscheduledTasks, recurringTasks, missedOneOffs, isVisibleForUser, nowDate, nowTime]);
  return { date, model, stats, week, evidenceDates, buildReports, loaded: joboLoaded, error: joboError };
}
