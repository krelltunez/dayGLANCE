import React from 'react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { formatDuration } from '../utils/formatDuration.js';
import { dateToString } from '../utils/taskUtils.js';
import { timeLeft } from '../utils/timeLeft.js';

/** "42m left". */
export const timeLeftLabel = (minutes, t) => t('dial.timeLeft', { left: formatDuration(minutes, t) });
/** "in 1h 12m". */
export const startsInLabel = (minutes, t) => t('dial.startsIn', { in: formatDuration(minutes, t) });

/**
 * A task's countdown as it reads now (utils/timeLeft.js): `{ running, text }`
 * for the one running and the next one today, null for any other. "Next" is
 * the next one the calendar shows: with it filtered away, no card would say so.
 */
export function useTimeLeft(task) {
  const { t } = useTranslation();
  const { currentTime, getCalendarTasksForDate, isEventSkipped } = useDayPlannerCtx();
  if (!(currentTime instanceof Date)) return null;
  const left = timeLeft(task, {
    todayStr: dateToString(currentTime),
    nowMinutes: currentTime.getHours() * 60 + currentTime.getMinutes(),
    todayRows: () => getCalendarTasksForDate?.(currentTime) || [],
    isEventSkipped,
  });
  return left && { running: left.running, text: (left.running ? timeLeftLabel : startsInLabel)(left.minutes, t) };
}

/**
 * The countdown after a card's time (#2696), bold while the task runs. Nothing
 * for the rest of the day's tasks: a number on each would be noise. `lead`
 * leaves out the dot that parts it from the time.
 */
export default function TimeLeft({ task, lead = false }) {
  const left = useTimeLeft(task);
  if (!left) return null;
  return (
    <span data-time-left={left.running ? 'running' : 'next'} className={`whitespace-nowrap ${left.running ? 'font-semibold' : ''}`}>
      {lead ? '' : ' · '}{left.text}
    </span>
  );
}
