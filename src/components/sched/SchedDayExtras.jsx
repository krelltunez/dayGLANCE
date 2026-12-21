import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarPlus, Circle, CheckCircle2 } from 'lucide-react';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import { useTranslation } from 'react-i18next';
import { taskColorToHex, hexToRgba } from '../../utils/colorUtils.js';
import { renderTitleWithoutTags } from '../../utils/textFormatting.jsx';
import { cardTitleTooltip } from '../../utils/cardTitle.js';
import { formatLocalizedDate } from '../../utils/localeFormatting.js';
import { DEADLINE_URGENT_TEXT_CLASS, deadlineRelativeLabel } from '../../utils/projectDeadlineStrip.js';
import ClockTimePicker from '../ClockTimePicker.jsx';
import SeriesSummaryChip from '../SeriesSummaryChip.jsx';

/**
 * Non-task rows in a SCHED day group: deadline tasks and (today only) routine
 * pills. Both are "not yet on the clock" items, so both offer a way to put
 * them on it: the deadline card's calendar button and a routine pill's
 * press-and-hold open a time picker that schedules them into the day, mirroring
 * what dragging them onto the timeline does in the MULTI views. The deadline
 * card itself opens the task for editing, like every other card in the view.
 */

/** A deadline task on its deadline day — all-day-task look with a dashed
    border and a calendar affordance. Tapping the card opens the task for
    editing, as every other card in the view does; the calendar button (and
    only it) opens the time picker that schedules the task into the day,
    mirroring what dragging it onto the timeline does. The project pill shows
    where the task belongs, matching the scheduled cards beside it (#2116).
    It leads with the task cards' checkbox, which completes the task where it
    stands: an Inbox task, as the desktop all-day row's deadline card completes
    it. A completed deadline leaves the day's list, as it does there. The
    dashed border and the "Deadline" label are what say it is one.

    The Projects tab's deadline strip (projects/ProjectDeadlineStrip.jsx) is a
    row of these same cards, away from any day group, so three things about
    the card can be asked for there:
      `relativeTo` (today, YYYY-MM-DD): the red "Deadline" label gives way to
        when the deadline falls, since no day heading says it, and the
        duration gives its place to that date: the strip is about when.
      `onOpen`: what a click on the card's body does instead of opening the
        editor; the card's tooltip is then its full title.
      `fixedWidth` (px): a card of that width, whatever its row would give
        it, with the project pill giving way before the title's row
        overflows. */
export const SchedDeadlineCard = ({ task, dateStr, relativeTo = null, onOpen = null, fixedWidth = null }) => {
  const {
    darkMode, cardBg, borderClass, textPrimary, textSecondary,
    scheduleDeadlineTaskAt, use24HourClock, isTablet,
    openMobileEditTask, toggleComplete,
  } = useDayPlannerCtx();
  const { projects, goalsProjectsEnabled } = useFeaturesCtx();
  const { t, i18n } = useTranslation();
  const [showPicker, setShowPicker] = useState(false);
  const hex = taskColorToHex(task.color);
  const project = goalsProjectsEnabled && task.projectId
    ? projects.find(p => p.id === task.projectId)
    : null;

  // When the deadline falls, for a card outside a day group: days overdue and
  // "Today" in the label's red, then "Tomorrow", the weekday with its date
  // within the next six days ("Tue, Dec 15": the board's rows under the
  // strip say "Dec 15", and the weekday alone left the two to be matched by
  // counting), and the short date beyond that (utils/projectDeadlineStrip.js).
  const relative = relativeTo && task.deadline ? deadlineRelativeLabel(task.deadline, relativeTo) : null;
  const relativeText = () => {
    const locale = i18n.resolvedLanguage || i18n.language;
    const due = new Date(`${task.deadline}T12:00:00`);
    if (relative.kind === 'overdue') return t('goals.daysOverdue', { count: -relative.days });
    if (relative.kind === 'today') return t('common.today');
    if (relative.kind === 'tomorrow') return t('common.tomorrow');
    if (relative.kind === 'weekday') return formatLocalizedDate(due, { weekday: 'short', month: 'short', day: 'numeric' }, locale);
    return formatLocalizedDate(due, { month: 'short', day: 'numeric' }, locale);
  };

  return (
    <>
      <div
        onClick={() => (onOpen ? onOpen(task) : openMobileEditTask(task, true))}
        data-deadline-card={task.id}
        className={`flex items-center gap-2 rounded-xl border border-dashed ${borderClass} ${cardBg} px-3 py-2 ${
          task.completed ? 'opacity-55' : 'cursor-pointer active:opacity-70'
        } ${fixedWidth ? 'flex-shrink-0' : ''}`}
        style={{ borderLeft: `4px solid ${hex}`, width: fixedWidth ? `${fixedWidth}px` : undefined }}
        title={onOpen ? cardTitleTooltip(task.title) : t('common.edit', 'Edit')}
      >
        {/* The task cards' checkbox, in their slot, so the rows line up and a
            deadline can be ticked off from SCHED, MONTH's day sheet and the
            Projects strip. Its own click: the card's opens the editor. */}
        <button
          type="button"
          data-deadline-complete={task.id}
          onClick={e => { e.stopPropagation(); toggleComplete?.(task.id, true); }}
          className="flex-shrink-0 p-1 -m-0.5"
          aria-label={task.completed ? t('sched.markIncomplete', 'Mark incomplete') : t('sched.markComplete', 'Mark complete')}
        >
          {task.completed
            ? <CheckCircle2 size={22} className="text-green-500" />
            : <Circle size={22} className={darkMode ? 'text-gray-600' : 'text-stone-300'} />}
        </button>
        <div className="flex flex-col min-w-0 flex-1 gap-0.5">
          <span className={`text-sm font-medium ${textPrimary} truncate ${task.completed ? 'line-through' : ''}`}>
            {renderTitleWithoutTags(task.title)}
          </span>
          <span className={`text-xs ${textSecondary} flex items-center gap-1.5 min-w-0`}>
            {relative ? (
              <span
                data-deadline-when={relative.kind}
                className={`font-medium flex-shrink-0 whitespace-nowrap ${relative.urgent ? DEADLINE_URGENT_TEXT_CLASS : ''}`}
              >
                {relativeText()}
              </span>
            ) : (
              <span className="font-medium text-red-400 flex-shrink-0">{t('sched.deadline', 'Deadline')}</span>
            )}
            {task.duration && !relative ? <span className="flex-shrink-0">{task.duration}m</span> : null}
            {project && (
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-medium truncate max-w-[12rem] ml-auto ${fixedWidth ? 'min-w-0' : 'flex-shrink-0'}`}
                style={{
                  backgroundColor: hexToRgba(hex, darkMode ? 0.22 : 0.12),
                  color: hex,
                }}
                title={project.title}
              >
                {project.title}
              </span>
            )}
          </span>
        </div>
        {!task.completed && (
          <button
            onClick={e => { e.stopPropagation(); setShowPicker(true); }}
            className={`flex-shrink-0 p-1 -m-1 rounded ${textSecondary} opacity-60 hover:opacity-100 hover:text-blue-500`}
            title={t('sched.deadlineTapToSchedule', 'Deadline — tap to pick a time')}
            // The same words as the tooltip: the button opens a time picker
            // for the day this row is on, which is not always today.
            aria-label={t('sched.deadlineTapToSchedule', 'Deadline — tap to pick a time')}
          >
            <CalendarPlus size={14} />
          </button>
        )}
      </div>
      {/* On the body, not beside the card: the picker covers the screen, and
          the deadline strip clips and fades what it holds. */}
      {showPicker && createPortal(
        <ClockTimePicker
          value="09:00"
          onChange={(time) => { setShowPicker(false); scheduleDeadlineTaskAt(task.id, dateStr, time); }}
          onClose={() => setShowPicker(false)}
          darkMode={darkMode} isTablet={isTablet} use24HourClock={use24HourClock}
        />,
        document.body
      )}
    </>
  );
};

/** How long a press must be held before it means "pick a time" instead of
    "toggle complete". Matches typical platform long-press timing. */
const LONG_PRESS_MS = 500;

/** Today's routines as the familiar teal pills. All-day (unplaced) pills come
    first; placed ones show their time. Tap toggles completion (like routine
    chips everywhere else); press-and-hold opens the time picker. */
export const SchedRoutinePills = () => {
  const {
    darkMode, scheduleRoutineAt, formatTime, use24HourClock, isTablet,
  } = useDayPlannerCtx();
  // Routine state lives in the FEATURES context (same as TimeGrid), not the
  // day-planner one — destructuring it from the wrong context reads undefined
  // and silently renders nothing.
  const { routinesEnabled, todayRoutines, routineCompletions, toggleRoutineCompletion } = useFeaturesCtx();
  const { t } = useTranslation();
  const [pickerFor, setPickerFor] = useState(null);
  // { timer, longFired } — longFired swallows the click that follows a
  // completed long-press so it doesn't ALSO toggle completion.
  const pressRef = useRef({ timer: null, longFired: false });

  if (!routinesEnabled || todayRoutines.length === 0) return null;

  const startPress = (routine) => {
    pressRef.current.longFired = false;
    clearTimeout(pressRef.current.timer);
    pressRef.current.timer = setTimeout(() => {
      pressRef.current.longFired = true;
      setPickerFor(routine);
    }, LONG_PRESS_MS);
  };
  const cancelPress = () => clearTimeout(pressRef.current.timer);

  const sorted = [...todayRoutines].sort((a, b) =>
    ((a.isAllDay || !a.startTime) ? 0 : 1) - ((b.isAllDay || !b.startTime) ? 0 : 1) ||
    (a.startTime || '').localeCompare(b.startTime || ''));

  return (
    <div className="flex flex-wrap gap-1.5">
      {sorted.map(r => (
        <button
          key={r.id}
          onPointerDown={() => startPress(r)}
          onPointerUp={cancelPress}
          onPointerLeave={cancelPress}
          onPointerCancel={cancelPress}
          onTouchMove={cancelPress}
          onContextMenu={e => e.preventDefault()}
          onClick={() => {
            if (pressRef.current.longFired) { pressRef.current.longFired = false; return; }
            cancelPress();
            toggleRoutineCompletion(r.id);
          }}
          className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-opacity select-none dnd-no-select ${
            darkMode ? 'bg-teal-700/80 text-teal-100' : 'bg-teal-600/80 text-white'
          } ${routineCompletions[r.id] ? 'line-through opacity-75' : ''}`}
          title={t('sched.routineTapHint', 'Tap to complete · hold to pick a time')}
        >
          {r.startTime && !r.isAllDay ? `${formatTime(r.startTime)} · ` : ''}{r.name}
        </button>
      ))}
      {pickerFor && (
        <ClockTimePicker
          value={(!pickerFor.isAllDay && pickerFor.startTime) || '09:00'}
          onChange={(time) => { const id = pickerFor.id; setPickerFor(null); scheduleRoutineAt(id, time); }}
          onClose={() => setPickerFor(null)}
          darkMode={darkMode} isTablet={isTablet} use24HourClock={use24HourClock}
        />
      )}
    </div>
  );
};

// A repeating project set to one chip a day: its tasks of the day, summed up
// in one chip each (SeriesSummaryChip), in place of a card per task.
export const SchedSeriesChips = ({ summaries = [] }) => (summaries.length === 0 ? null : (
  <div className="flex flex-wrap gap-1" data-sched-series>
    {summaries.map(summary => <SeriesSummaryChip key={`series-${summary.projectId}`} summary={summary} />)}
  </div>
));
