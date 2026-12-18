import React from 'react';
import { CheckSquare, Repeat, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { renderTitle } from '../../utils/textFormatting.jsx';
import { formatDuration } from '../../utils/formatDuration.js';
import { getRecurrenceLabel } from '../../utils/taskUtils.js';
import { seriesDate, seriesInstance } from '../../utils/seriesInstance.js';
import { formatLocalizedDate } from '../../utils/localeFormatting.js';
import { ROW_CHECK_SLOT, ROW_ICON_BOX, ROW_GRIP_SLOT } from './taskRowSlots.js';

/**
 * RecurringSeriesRow — one row per recurring series in a project card's task
 * list (the Planner shows a series as a SCHED card instead). The series is listed ONCE no matter how
 * often it recurs — occurrences are never expanded here, so a daily task
 * can't flood the list.
 *
 * The checkbox appears only when the series actually occurs today and
 * toggles today's occurrence (on another day its slot stays, empty, so the
 * titles line up, and the row names the next day it occurs instead).
 * Tapping the title opens the task editor on that occurrence, today's or
 * the next (seriesDate; the recurring-id routing in openMobileEditTask /
 * saveMobileEditTask handles the rest).
 *
 * On the card it keeps the other rows' columns (taskRowSlots.js): the repeat
 * icon, with the cadence on hover, where a task's deadline or scheduled mark
 * is; `notes`, the card's notes button, beside it; and the grip's width.
 */
const RecurringSeriesRow = ({ template, projectHex, notes = null, reserveGrip = false }) => {
  const { getTodayStr } = useDayPlannerCtx();
  const todayStr = getTodayStr();
  const dateStr = seriesDate(template, todayStr);
  const { instance, occurs } = seriesInstance(template, dateStr);
  const occursToday = occurs && dateStr === todayStr;
  return (
    <SeriesTaskRow
      instance={instance}
      recurrence={template.recurrence}
      projectHex={projectHex}
      canTick={occursToday}
      nextDate={occursToday ? null : dateStr}
      notes={notes}
      reserveGrip={reserveGrip}
      data-project-series={template.id}
    />
  );
};

/**
 * One occurrence of a series as a project card draws it: the row above, and
 * the list a repeating project's day chip opens (SeriesSummaryChip), so the
 * two read alike. `canTick` false keeps the checkbox's place empty;
 * `nextDate` names the day it next occurs; `wrapTitle` lets a long title run
 * onto a second line where there is no card width to truncate to. `onToggle`
 * and `openTask` stand in for ticking and opening where those go elsewhere
 * (the tray tells the main window too). Any other prop (a data attribute)
 * goes on the row.
 */
export const SeriesTaskRow = ({
  instance, recurrence, projectHex, canTick = true, nextDate = null,
  wrapTitle = false, notes = null, reserveGrip = false, onOpen, onToggle, openTask, ...rest
}) => {
  const {
    toggleComplete, openMobileEditTask, formatTime,
    textSecondary, hoverBg,
  } = useDayPlannerCtx();
  const { t, i18n } = useTranslation();
  const { completed } = instance;
  // Not today: the day it next occurs, beside its length.
  const nextLabel = nextDate
    ? formatLocalizedDate(new Date(`${nextDate}T12:00:00`), { month: 'short', day: 'numeric' })
    : null;

  // An all-day series has no start, but it has a length: the time it takes
  // some time that day, which the project's Today bar adds up. Show it, so
  // the bar's figure can be read back from the rows.
  const timeLabel = instance.isAllDay
    ? (instance.duration > 0 ? formatDuration(instance.duration, t) : null)
    : instance.startTime
      ? `${formatTime(instance.startTime)}${instance.duration ? ` · ${instance.duration}m` : ''}`
      : null;
  const cadence = recurrence
    ? getRecurrenceLabel(recurrence, t, i18n.resolvedLanguage || i18n.language)
    : t('sched.recurring');

  return (
    <div
      {...rest}
      className={`flex ${wrapTitle ? 'items-start' : 'items-center'} rounded-lg select-none transition-colors ${hoverBg}`}
      style={{ borderLeft: `2px solid ${projectHex}99` }}
    >
      {canTick ? (
        <button
          onClick={() => (onToggle || toggleComplete)(instance.id)}
          className={ROW_CHECK_SLOT}
          aria-label={completed ? t('sched.markIncomplete') : t('sched.markComplete')}
          aria-pressed={!!completed}
        >
          {completed
            ? <CheckSquare size={12} className="text-green-500" />
            : <Square size={12} className={`${textSecondary} opacity-60`} />}
        </button>
      ) : (
        <span className={ROW_CHECK_SLOT} aria-hidden="true"><span className="w-3 h-3" /></span>
      )}
      <button
        onClick={() => { onOpen?.(); if (openTask) openTask(instance); else openMobileEditTask?.(instance, false); }}
        className="flex items-center gap-1 flex-1 min-w-0 py-1.5"
      >
        <span data-row-title className={`text-xs flex-1 min-w-0 text-left ${wrapTitle ? 'break-words' : 'truncate'} ${completed ? `line-through opacity-40 ${textSecondary}` : textSecondary}`}>
          {renderTitle(instance.title)}
        </span>
      </button>
      <span data-row-status className={`flex items-center flex-shrink-0 text-[10px] ${textSecondary} opacity-60 ${wrapTitle ? 'py-1 pl-1.5' : ''}`}>
        {nextLabel && <span data-row-next={nextDate} className="whitespace-nowrap mr-1.5">{nextLabel}</span>}
        {timeLabel && <span className="whitespace-nowrap">{timeLabel}</span>}
        <span
          data-row-status-icon
          className={ROW_ICON_BOX}
          title={cadence}
          aria-label={cadence}
          role="img"
        >
          <Repeat size={10} />
        </span>
      </span>
      {notes}
      {reserveGrip && <div className={ROW_GRIP_SLOT} aria-hidden="true"><div className="w-3 h-3" /></div>}
    </div>
  );
};

export default RecurringSeriesRow;
