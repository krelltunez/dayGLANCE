import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle, Calendar, Check, ChevronDown, ChevronRight, GripVertical, Inbox, MoreHorizontal,
  NotebookPen, Pencil, RefreshCw, Settings, SkipForward, Target, Trash2,
} from 'lucide-react';
import ViewCycler from './ViewCycler.jsx';
import MobileViewToggle from './MobileViewToggle.jsx';
import DayHeaderCell, { DayHeaderActions, DayHabitRings } from './DayHeader.jsx';
import MonthStats from './month/MonthStats.jsx';
import JoboStatsHeader from './jobo/JoboStatsHeader.jsx';
import MobileJoboHeaderActions from './jobo/MobileJoboHeaderActions.jsx';
import DayViewAllDaySection, { GroupChips } from './DayViewAllDaySection.jsx';
import DaySkippedBlockChip from './DaySkippedBlockChip.jsx';
import AllDayTaskCard from './AllDayTaskCard.jsx';
import SeriesSummaryChip from './SeriesSummaryChip.jsx';
import { MissedAllDayChips } from './MissedTask.jsx';
import useMissedRows from '../hooks/useMissedRows.js';
import { WEEK_GUTTER_W } from './WeekView.jsx';
import { isNativeAndroid, nativeUpdateEvent } from '../native.js';
import { renderTitle, hasNotesOrSubtasks, isLinkOnlyTask, openNoteAction, NoteIcon, noteActionTarget } from '../utils/textFormatting.jsx';
import { dateToString, extractWikilinks, formatDeadlineDate, formatShortDate, stripWikilinks } from '../utils/taskUtils.js';
import { notesOpenOn } from '../utils/notesOpenOn.js';
import { findRunningTask } from '../utils/runningTask.js';
import { HABIT_COLORS, HABIT_ICONS } from '../constants/habits.js';
import { MiniHabitRing } from './HabitRing.jsx';
import NotesSubtasksPanel from './NotesSubtasksPanel.jsx';
import DeadlinePickerPopover from './DeadlinePickerPopover.jsx';
import SuggestionAutocomplete from './SuggestionAutocomplete.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { useTranslation } from 'react-i18next';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { oneViewColumns } from '../utils/dayViewColumns.js';
import useViewportResize from '../hooks/useViewportResize.js';
import { starredOn } from '../utils/starredTasks.js';
import useStripDateFormat from '../hooks/useStripDateFormat.js';

const CalendarHeader = () => {
  const {
    isTablet, isLandscape,
    visibleDates,
    selectedDate,
    canShowViewCycler, schedOnlyCycler, effectiveViewMode,
    goToDate,
    mobileViewMode,
    use24HourClock, dayViewColumns,
    multiAllDayCollapsed = false, setMultiAllDayCollapsed,
    oneAllDayCollapsed = false, setOneAllDayCollapsed,
    weekViewDates,
    mobileDateHeaderRef, mobileAllDaySectionRef,
    autoScrollInterval,
    longPressTimerRef, longPressTriggeredRef,
    darkMode,
    tasks, setTasks,
    expandedRecurringTasks,
    editingTaskId, editingTaskText, setEditingTaskText,
    expandedNotesTaskId, setExpandedNotesTaskId,
    expandedTaskMenu, setExpandedTaskMenu,
    showDeadlinePicker, setShowDeadlinePicker,
    showSuggestions, suggestions, selectedSuggestionIndex, suggestionContext,
    taskContextMenu, setTaskContextMenu,
    draggedTask,
    dragOverAllDay, setDragOverAllDay,
    mobileDragPreviewTime,
    mobileDragTaskIdState,
    mobileDragPreviewDate,
    hoverTaskId, setHoverTaskId,
    dailyNotes,
    dailyNotesModalDate, setDailyNotesModalDate,
    taskWidths,
    scheduledNotifications,
    cardBg, borderClass, textPrimary, textSecondary, hoverBg,
    toggleComplete,
    startEditingTask, saveTaskTitle,
    handleEditInputChange, handleEditKeyDown,
    applySuggestionForEdit,
    handleDragStart, handleDragEnd,
    handleDropOnDateHeader,
    handleMobileTaskTouchStart, handleMobileTaskTouchMove, handleMobileTaskTouchEnd,
    openMobileEditTask,
    postponeTask, postponeDeadlineTask,
    moveToRecycleBin, moveToInbox,
    setInboxProjectFilter, setInboxPriorityFilter, setHideCompletedInbox,
    setHideProjectTasksInbox, setHideStandaloneTasksInbox,
    getTasksForDate, getCalendarTasksForDate, getDayDisplayForDate, getDeadlineTasksForDate, getSeriesSummariesForDate,
    getTaskCalendarStyle,
    setTaskRef,
    formatTime, minutesToTime,
    setEditingRecurrenceTaskId,
    updateDragAutoScroll,
    updateTaskNotes, addSubtask, toggleSubtask, deleteSubtask, updateSubtaskTitle,
    editingInputRef,
    playUISound,
    pushUndo,
    setDragPreviewTime,
    openNewAllDayTask,
    addTasksFromSelection,
    tabletJoboView,
  } = useDayPlannerCtx();
  // The WEEK and MULTI all-day rows read a past date as it was done (slice
  // 6): an all-day task whose Do was recorded that day steps aside.
  const readDay = getDayDisplayForDate || getTasksForDate;
  // A repeating project set to one chip a day (SeriesSummaryChip), in WEEK's
  // and MULTI's all-day rows.
  const weekSeriesSummaries = (date) => (getSeriesSummariesForDate?.(date) || [])
    .filter(s => !projectFilter || s.projectId === String(projectFilter));
  const missed = useMissedRows();
  const { t, i18n } = useTranslation();
  const { loadWikiNote, saveWikiNote, openInObsidian } = useSyncCtx();
  const {
    focusLog, setFocusLogModalDate,
    habitLogs, activeHabits, habitsEnabled,
    habitDayPopup, setHabitDayPopup,
    todayRoutines, routinesEnabled, routineCompletions,
    aiConfig, aiSubtasksLoadingForTask, generateAISubtasks,
    goalsProjectsEnabled, projects,
    projectFilter, setProjectFilter,
    openRoutinesDashboard,
    energyFor,
  } = useFeaturesCtx();
  // WEEK's and SCHED's seven days (useStripDateFormat): what their lines hold.
  const strip = useStripDateFormat(JSON.stringify([
    effectiveViewMode, i18n?.language, dateToString(new Date()),
    (weekViewDates || []).map((date) => [
      dateToString(date), energyFor?.(dateToString(date))?.value,
      starredOn((getCalendarTasksForDate || getTasksForDate)?.(date), dateToString(date)).length,
    ]),
  ]));

  // DAY's header and all-day strip draw ONE too (#2598), over its one
  // full-day column.
  const headerDayColumns = effectiveViewMode === 'one' ? oneViewColumns(selectedDate) : dayViewColumns;

  // Week view: all-day popover state
  const weekAllDayBtnRefs = useRef({});
  const [weekAllDayPopover, setWeekAllDayPopover] = useState(null); // { dateStr, tasks, anchor }
  const weekAllDayPopoverRef = useRef(null);

  useEffect(() => {
    if (!weekAllDayPopover) return;
    const onDown = (e) => {
      const btnEl = weekAllDayBtnRefs.current[weekAllDayPopover.dateStr];
      if (!weekAllDayPopoverRef.current?.contains(e.target) && !btnEl?.contains(e.target)) {
        setWeekAllDayPopover(null);
      }
    };
    const onKey = (e) => { if (e.key === 'Escape') setWeekAllDayPopover(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [weekAllDayPopover]);
  useViewportResize(!!weekAllDayPopover, () => setWeekAllDayPopover(null));

  // Week view: deadline tasks popover state
  const weekDeadlineBtnRefs = useRef({});
  const [weekDeadlinePopover, setWeekDeadlinePopover] = useState(null); // { dateStr, tasks, anchor }
  const weekDeadlinePopoverRef = useRef(null);

  useEffect(() => {
    if (!weekDeadlinePopover) return;
    const onDown = (e) => {
      const btnEl = weekDeadlineBtnRefs.current[weekDeadlinePopover.dateStr];
      // The deadline picker is portalled to the body, outside the popover.
      if (e.target?.closest?.('.deadline-picker-popover')) return;
      if (!weekDeadlinePopoverRef.current?.contains(e.target) && !btnEl?.contains(e.target)) {
        setWeekDeadlinePopover(null);
      }
    };
    const onKey = (e) => { if (e.key === 'Escape') setWeekDeadlinePopover(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [weekDeadlinePopover]);
  useViewportResize(!!weekDeadlinePopover, () => setWeekDeadlinePopover(null));

  // Helpers for day-mode date-group header labels
  const formatBoundHour = (h, use24h) => {
    const norm = h % 24;
    if (use24h) return `${norm.toString().padStart(2, '0')}:00`;
    if (norm === 0) return '12 AM';
    if (norm === 12) return '12 PM';
    return norm < 12 ? `${norm} AM` : `${norm - 12} PM`;
  };

  return (
    <>
{/* Date headers row */}
<div
  ref={(el) => { if (isTablet) mobileDateHeaderRef.current = el; }}
  className={`border-b ${borderClass} ${cardBg} flex`}
  style={effectiveViewMode === 'day' || effectiveViewMode === 'one' ? { display: 'grid', gridTemplateColumns: `repeat(${headerDayColumns.length}, 1fr)` } : undefined}
>
  {effectiveViewMode === 'sched' ? (
    /* SCHED view: gutter cell + 7 clickable dates. Tapping one anchors the
       agenda on that day AND opens the new-task form for it, all-day
       pre-selected — the same date-header gesture as every other view. */
    <>
      <div
        className={`flex-shrink-0 border-r ${borderClass} flex items-center justify-center`}
        style={{ width: WEEK_GUTTER_W, minHeight: 'var(--header-row-h)' }}
      >
        {isTablet && !isLandscape ? <MobileViewToggle /> : ((canShowViewCycler || schedOnlyCycler) && <ViewCycler />)}
      </div>
      {weekViewDates.map((date, idx) => {
        const dateStr = dateToString(date);
        const isDateToday = dateStr === dateToString(new Date());
        const isSelected = dateStr === dateToString(selectedDate);
        return (
          <div
            key={dateStr}
            onClick={() => { goToDate(date); openNewAllDayTask(dateStr); }}
            data-strip-day={dateStr}
            ref={idx === 0 ? strip.ref : undefined}
            className={`flex-1 min-w-0 flex items-center justify-center py-1.5 text-center cursor-pointer transition-colors ${idx > 0 ? `border-l ${borderClass}` : ''}
              ${isSelected ? (darkMode ? 'bg-blue-900/40' : 'bg-blue-100') : isDateToday ? (darkMode ? 'bg-blue-900/20' : 'bg-blue-50') : ''}`}
            style={{ minHeight: 'var(--header-row-h)' }}
            title={`${t('task.addTask')}: ${t('task.allDay')}`}
          >
            <div className={`font-bold flex items-center justify-center gap-1 whitespace-nowrap ${strip.textClass} ${isDateToday || isSelected ? 'text-blue-600' : textPrimary}`}>
              <span className={strip.weekdayClass}>{formatLocalizedDate(date, { weekday: 'short' })}</span>
              <span className={`font-normal ${isDateToday || isSelected ? 'text-blue-500' : textSecondary}`}>
                {formatLocalizedDate(date, strip.dateFormat)}
              </span>
              <DayHeaderActions dateStr={dateStr} energyIcon={strip.energyIcon} className="!gap-0" />
            </div>
          </div>
        );
      })}
    </>
  ) : effectiveViewMode === 'week' ? (
    /* Week view: gutter cell + 7 day-header cells */
    <>
      <div
        className={`flex-shrink-0 border-r ${borderClass} flex items-center justify-center`}
        style={{ width: WEEK_GUTTER_W, minHeight: 'var(--header-row-h)' }}
      >
        {isTablet && !isLandscape ? <MobileViewToggle /> : ((canShowViewCycler || schedOnlyCycler) && <ViewCycler />)}
      </div>
      {weekViewDates.map((date, idx) => {
        const dateStr = dateToString(date);
        const isDateToday = dateStr === dateToString(new Date());
        return (
          <div
            key={dateStr}
            data-strip-day={dateStr}
            ref={idx === 0 ? strip.ref : undefined}
            className={`flex-1 min-w-0 flex items-center justify-center py-1.5 text-center cursor-pointer transition-colors ${idx > 0 ? `border-l ${borderClass}` : ''}
              ${isDateToday ? (darkMode ? 'bg-blue-900/30 hover:bg-blue-900/50' : 'bg-blue-50 hover:bg-blue-100') : (darkMode ? 'hover:bg-gray-700' : 'hover:bg-stone-100')}`}
            style={{ minHeight: 'var(--header-row-h)' }}
            onClick={() => openNewAllDayTask(dateStr)}
            title={`${t('task.addTask')}: ${t('task.allDay')}`}
          >
            <div className={`font-bold flex items-center justify-center gap-1 whitespace-nowrap ${strip.textClass} ${isDateToday ? 'text-blue-600' : textPrimary}`}>
              <span className={strip.weekdayClass}>{formatLocalizedDate(date, { weekday: 'short' })}</span>
              <span className={`font-normal ${isDateToday ? 'text-blue-500' : textSecondary}`}>
                {formatLocalizedDate(date, strip.dateFormat)}
              </span>
              <DayHeaderActions dateStr={dateStr} energyIcon={strip.energyIcon} className="!gap-0" />
            </div>
          </div>
        );
      })}
    </>
  ) : effectiveViewMode === 'month' ? (
    /* MONTH view: the switcher's gutter cell and the selected day's header
       (daily note, focus log, tap for an all-day task on that day). The grid
       draws its own weekday row, aligned to its width-capped, centred
       columns, and the app chrome above pages months and names the month. */
    <>
      <div className={`w-16 flex-shrink-0 border-r ${borderClass} flex items-center justify-center`} style={{ minHeight: 'var(--header-row-h)' }}>
        {(canShowViewCycler || schedOnlyCycler) && <ViewCycler />}
      </div>
      {/* At the width DAY needs, MonthView docks the day's agenda beside the
          grid and the day's header sits at the top of that panel; the row
          here keeps the switcher and the month's numbers, which fill it.
          Narrower, the day's header shares the row with the numbers. */}
      {canShowViewCycler
        ? <MonthStats className="flex-1" />
        : <><DayHeaderCell date={selectedDate} className="flex-none px-6" /><MonthStats className="flex-1" dense /></>}
    </>
  ) : effectiveViewMode === 'multi' ? (
    <>
    {/* Top-left cell: hosts ViewCycler on large screens */}
    <div className={`w-16 flex-shrink-0 border-r ${borderClass} flex items-center justify-center`} style={{ minHeight: 'var(--header-row-h)' }}>
      {isTablet && !isLandscape ? <MobileViewToggle /> : ((canShowViewCycler || schedOnlyCycler) && <ViewCycler />)}
    </div>
    {visibleDates.map((date, idx) => {
    const isDateToday = dateToString(date) === dateToString(new Date());
    const dateStr = dateToString(date);
    const isDragOverThis = dragOverAllDay === dateStr;
    return (
      <DayHeaderCell
        key={dateStr}
        date={date}
        className={`flex-1 ${idx > 0 ? `border-l ${borderClass}` : ''} ${isDragOverThis ? (darkMode ? 'bg-green-700 ring-2 ring-inset ring-green-400' : 'bg-green-200 ring-2 ring-inset ring-green-500') : ''}`}
        onDragOver={(e) => { e.preventDefault(); if (autoScrollInterval.current) { clearInterval(autoScrollInterval.current); autoScrollInterval.current = null; } }}
        onDragEnter={(e) => {
          e.preventDefault();
          setDragOverAllDay(dateStr);
          setDragPreviewTime(null);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setDragOverAllDay(null);
          }
        }}
        onDrop={(e) => handleDropOnDateHeader(e, date)}
        title={draggedTask ? t('task.dropToAllDay') : undefined}
      />
    );
  })}
    {/* JOBO on a tablet held upright (the phone's JOBO, slice 8): its
        header buttons, as on the phone. */}
    {tabletJoboView && <MobileJoboHeaderActions className="pr-3" />}
    </>
  ) : effectiveViewMode === 'jobo' ? (
    /* JOBO: the selected date and read-only statistics share this row,
       like MONTH. The Plan/Do header and timeline keep their full height. */
    <>
    <div className={`w-16 flex-shrink-0 border-r ${borderClass} flex items-center justify-center`} style={{ minHeight: 'var(--header-row-h)' }}>
      {isTablet && !isLandscape ? <MobileViewToggle /> : ((canShowViewCycler || schedOnlyCycler) && <ViewCycler />)}
    </div>
    <DayHeaderCell date={selectedDate} className="flex-none px-6" />
    <JoboStatsHeader className="flex-1" />
    </>
  ) : (() => {
    // Day mode: build date groups from dayViewColumns — start at x=0 so column
    // boundaries align exactly with DayView's flex-1 columns below.
    const dateGroups = [];
    for (const col of headerDayColumns) {
      const last = dateGroups[dateGroups.length - 1];
      if (last && last.dateStr === col.dateStr) {
        last.count++;
        // With the middle block skipped (#2469) a date's columns are 00-08 and
        // 16-24: one group, two ranges, so it does not read as the full day.
        const range = last.ranges[last.ranges.length - 1];
        if (range.endHour === col.startHour) range.endHour = col.endHour;
        else last.ranges.push({ startHour: col.startHour, endHour: col.endHour });
      } else {
        dateGroups.push({ dateStr: col.dateStr, date: col.date, ranges: [{ startHour: col.startHour, endHour: col.endHour }], count: 1 });
      }
    }
    return dateGroups.map((group, idx) => {
      const isDateToday = group.dateStr === dateToString(new Date());
      const fullDay = group.ranges.length === 1 && group.ranges[0].startHour === 0 && group.ranges[0].endHour === 24;
      const timeRange = fullDay ? null : group.ranges
        .map(r => `${formatBoundHour(r.startHour, use24HourClock)} \u2013 ${formatBoundHour(r.endHour, use24HourClock)}`)
        .join(', ');
      const isDragOverThis = dragOverAllDay === group.dateStr;
      return (
        <div
          key={group.dateStr}
          data-day-header={group.dateStr}
          className={`relative flex flex-col items-center justify-center py-2 cursor-pointer transition-colors ${isDateToday ? (darkMode ? 'bg-blue-900/30' : 'bg-blue-50') : cardBg} ${idx > 0 ? `border-l ${borderClass}` : ''} ${isDragOverThis ? (darkMode ? 'bg-green-700' : 'bg-green-200') : ''}`}
          style={{ gridColumn: `span ${group.count}`, minHeight: 'var(--header-row-h)' }}
          onDragOver={(e) => { e.preventDefault(); if (autoScrollInterval.current) { clearInterval(autoScrollInterval.current); autoScrollInterval.current = null; } }}
          onDragEnter={(e) => { e.preventDefault(); setDragOverAllDay(group.dateStr); setDragPreviewTime(null); }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOverAllDay(null); }}
          onDrop={(e) => handleDropOnDateHeader(e, group.date)}
          onClick={() => openNewAllDayTask(group.dateStr)}
          title={draggedTask ? t('task.dropToAllDay') : `${t('task.addTask')}: ${t('task.allDay')}`}
        >
          {/* ViewCycler floats in the absolute-left of the first date group so
              column boundaries align: both header and DayView start at x=0. */}
          {idx === 0 && (isTablet || canShowViewCycler) && (
            <div
              className={`absolute left-0 top-0 w-16 h-full border-r ${borderClass} ${cardBg} cursor-default`}
              onClick={(e) => e.stopPropagation()}
            >
              {isTablet && !isLandscape ? <MobileViewToggle /> : <ViewCycler />}
            </div>
          )}
          {/* Ring overlay rendered after ViewCycler so it paints on top of it —
              box-shadow (ring) on the parent is covered by absolutely-positioned children */}
          {isDragOverThis && (
            <div className={`absolute inset-0 pointer-events-none ring-2 ring-inset ${darkMode ? 'ring-green-400' : 'ring-green-500'}`} />
          )}
          <div className={`font-bold flex items-center justify-center gap-1.5 ${isDateToday ? 'text-blue-600' : textPrimary} ${idx === 0 && canShowViewCycler ? 'pl-16' : ''}`}>
            {formatShortDate(group.date)}
            {timeRange && (
              <span className={`font-normal text-xs ${textSecondary}`}>· {timeRange}</span>
            )}
            <DayHeaderActions dateStr={group.dateStr} />
            {/* DAY's skipped 8-hour block is DAY's alone: ONE draws this
                header over its own full day, which skips nothing. */}
            {idx === dateGroups.length - 1 && effectiveViewMode === 'day' && <DaySkippedBlockChip />}
          </div>
          <DayHabitRings dateStr={group.dateStr} />
        </div>
      );
    });
  })()}
</div>

{/* Now bar - current running task (suppressed on Electron Mac where it shows in the title bar) */}
{(() => {
  if (window.electronAPI?.isElectron && window.electronAPI?.platform === 'darwin') return null;
  const runningTask = findRunningTask([...tasks, ...expandedRecurringTasks]);
  if (!runningTask) return null;
  return (
    <div className={`flex items-center gap-2 px-4 py-1.5 text-xs font-semibold ${darkMode ? 'bg-amber-900/40 text-amber-300 border-b border-amber-700/40' : 'bg-amber-50 text-amber-800 border-b border-amber-200'}`}>
      <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse flex-shrink-0" />
      <span className="truncate">{t('common.now')}: {renderTitle(runningTask.title)}</span>
    </div>
  );
})()}

{/* Day mode all-day chips strip */}
{effectiveViewMode === 'day' && <DayViewAllDaySection />}
{effectiveViewMode === 'one' && <DayViewAllDaySection columns={headerDayColumns} collapsed={oneAllDayCollapsed} setCollapsed={setOneAllDayCollapsed} />}

{/* Week view all-day count chips */}
{effectiveViewMode === 'week' && (weekViewDates.some(d => readDay(d).some(t => t.isAllDay) || getDeadlineTasksForDate(dateToString(d)).length > 0 || weekSeriesSummaries(d).length > 0 || missed.allDayOn(d).length > 0) || (routinesEnabled && todayRoutines.some(r => r.isAllDay))) && (
  <div className={`flex border-b ${borderClass} ${cardBg}`}>
    <div
      className={`flex-shrink-0 border-r ${borderClass} flex items-center justify-center`}
      style={{ width: WEEK_GUTTER_W, minHeight: '28px' }}
    >
      <span className={`text-[10px] font-semibold ${textSecondary} uppercase tracking-wide`}>{t('task.allDay')}</span>
    </div>
    {weekViewDates.map((date, idx) => {
      const dateStr = dateToString(date);
      const allDayTasks = readDay(date).filter(t => t.isAllDay && (!projectFilter || t.projectId === projectFilter));
      const weekDeadlineTasks = getDeadlineTasksForDate(dateStr).filter(t => !projectFilter || t.projectId === projectFilter);
      const seriesSummaries = weekSeriesSummaries(date);
      const isDateToday = dateStr === dateToString(new Date());
      return (
        <div
          key={dateStr}
          className={`flex-1 flex flex-wrap items-center justify-center gap-1 py-1 min-w-0 overflow-hidden ${idx > 0 ? `border-l ${borderClass}` : ''}
            ${isDateToday ? (darkMode ? 'bg-blue-900/10' : 'bg-blue-50/40') : ''}`}
        >
          {allDayTasks.length > 0 && (
            <button
              ref={el => { weekAllDayBtnRefs.current[dateStr] = el; }}
              onClick={(e) => {
                e.stopPropagation();
                if (weekAllDayPopover?.dateStr === dateStr) {
                  setWeekAllDayPopover(null);
                } else {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setWeekAllDayPopover({ dateStr, tasks: allDayTasks, anchor: rect });
                }
              }}
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors
                ${darkMode ? 'bg-blue-700/60 text-blue-200 hover:bg-blue-700' : 'bg-blue-100 text-blue-700 hover:bg-blue-200'}`}
            >
              {t('task.allDayCount', { count: allDayTasks.length })}
            </button>
          )}
          {weekDeadlineTasks.length > 0 && (
            <button
              ref={el => { weekDeadlineBtnRefs.current[dateStr] = el; }}
              onClick={(e) => {
                e.stopPropagation();
                if (weekDeadlinePopover?.dateStr === dateStr) {
                  setWeekDeadlinePopover(null);
                } else {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setWeekDeadlinePopover({ dateStr, tasks: weekDeadlineTasks, anchor: rect });
                }
              }}
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors
                ${darkMode ? 'bg-red-800/60 text-red-200 hover:bg-red-800' : 'bg-red-100 text-red-700 hover:bg-red-200'}`}
            >
              {t('sched.deadlineCount', { count: weekDeadlineTasks.length })}
            </button>
          )}
          {seriesSummaries.map(summary => (
            <SeriesSummaryChip key={`series-${summary.projectId}`} summary={summary} compact />
          ))}
          <MissedAllDayChips rows={missed.allDayOn(date)} compact />
          {routinesEnabled && isDateToday && todayRoutines.filter(r => r.isAllDay).map(routine => (
            <div
              key={`routine-${routine.id}`}
              draggable={!isTablet}
              onDragStart={!isTablet ? (e) => handleDragStart({ ...routine, duration: routine.duration || 15 }, 'routine', e) : undefined}
              onDragEnd={!isTablet ? handleDragEnd : undefined}
              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${!isTablet ? 'cursor-grab active:cursor-grabbing' : ''} ${darkMode ? 'bg-teal-700/80 text-teal-100' : 'bg-teal-600/80 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
            >
              {routine.name}
            </div>
          ))}
        </div>
      );
    })}
  </div>
)}
{/* Week all-day popover */}
{weekAllDayPopover && (
  <div
    ref={weekAllDayPopoverRef}
    className={`fixed z-50 shadow-xl rounded-xl border p-2 space-y-1 ${cardBg} ${borderClass}`}
    style={{
      left: Math.max(8, Math.min(weekAllDayPopover.anchor.left, window.innerWidth - 296)),
      top: weekAllDayPopover.anchor.bottom + 4,
      width: 280,
    }}
    onClick={(e) => e.stopPropagation()}
    onMouseDown={(e) => e.stopPropagation()}
  >
    {weekAllDayPopover.tasks.map(task => (
      <AllDayTaskCard key={task.id} task={task} fillWidth={false} />
    ))}
  </div>
)}
{/* Week deadline tasks popover */}
{weekDeadlinePopover && (
  <div
    ref={weekDeadlinePopoverRef}
    className={`fixed z-50 shadow-xl rounded-xl border p-2 space-y-1 ${cardBg} ${borderClass}`}
    style={{
      left: Math.max(8, Math.min(weekDeadlinePopover.anchor.left, window.innerWidth - 296)),
      top: weekDeadlinePopover.anchor.bottom + 4,
      width: 280,
    }}
    onClick={(e) => e.stopPropagation()}
    onMouseDown={(e) => e.stopPropagation()}
  >
    {weekDeadlinePopover.tasks.map(task => (
      <div key={task.id} className={`notes-panel-container relative ${notesOpenOn(task, expandedNotesTaskId) ? '' : task.completed ? 'opacity-50' : 'opacity-90'}`}>
        <div className={`relative rounded-lg ${showDeadlinePicker === task.id ? '' : 'overflow-hidden'}`}>
          <div
            data-task-id={task.id}
            data-ctx-menu
            draggable
            onDragStart={(e) => handleDragStart(task, 'inbox', e)}
            onDragEnd={handleDragEnd}
            onContextMenu={(e) => { e.preventDefault(); setTaskContextMenu({ x: e.clientX, y: e.clientY, taskId: task.id, isRecurring: false, isImported: false, isAllDay: true, dateStr: weekDeadlinePopover.dateStr }); }}
            className={`${task.color} rounded-lg shadow-sm cursor-move relative border-2 border-dashed border-white/60`}
          >
            {task.isExample && (
              <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-900 text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm z-10">{t('common.example')}</span>
            )}
            <div className="p-2 text-white">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                  <button onClick={() => toggleComplete(task.id, true)} className={`rounded flex-shrink-0 ${task.completed ? 'bg-white/40' : 'bg-white/20'} border-2 border-white w-4 h-4 flex items-center justify-center hover:bg-white/30 transition-colors`}>
                    {task.completed && <Check size={10} strokeWidth={3} />}
                  </button>
                  <AlertCircle size={14} className="flex-shrink-0" />
                  <div className={`font-semibold text-sm truncate ${task.completed ? 'line-through' : ''}`} title={stripWikilinks(task.title)}>{renderTitle(task.title)}</div>
                </div>
                <div className="flex items-center gap-0.5 flex-shrink-0">
                  <button
                    onMouseDown={() => { if (isLinkOnlyTask(task)) { longPressTriggeredRef.current = false; longPressTimerRef.current = setTimeout(() => { longPressTriggeredRef.current = true; setExpandedNotesTaskId(prev => prev === task.id ? null : task.id); }, 500); } }}
                    onMouseUp={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                    onMouseLeave={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                    onClick={(e) => { e.stopPropagation(); if (isLinkOnlyTask(task)) { if (!longPressTriggeredRef.current) openNoteAction(task); longPressTriggeredRef.current = false; } else { setExpandedNotesTaskId(prev => prev === task.id ? null : task.id); } }}
                    className={`notes-toggle-button hover:bg-white/20 rounded p-1 transition-colors ${hasNotesOrSubtasks(task) || extractWikilinks(task.title).length > 0 ? '' : 'opacity-40'}`}
                    title={isLinkOnlyTask(task) ? `${noteActionTarget(task)} (hold to edit)` : 'Notes & subtasks'}
                  >
                    <NoteIcon task={task} size={14} />
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); postponeDeadlineTask(task.id); }} className="hover:bg-white/20 rounded p-1 transition-colors" title={t('sched.postponeTomorrow')}>
                    <SkipForward size={14} />
                  </button>
                  <div className="deadline-picker-container relative">
                    <button onClick={(e) => { e.stopPropagation(); setShowDeadlinePicker(showDeadlinePicker === task.id ? null : task.id); }} className="hover:bg-white/20 rounded p-1 transition-colors bg-white/20" title={`Deadline: ${formatDeadlineDate(task.deadline)}`}>
                      <Calendar size={14} />
                    </button>
                    {showDeadlinePicker === task.id && <DeadlinePickerPopover taskId={task.id} currentDeadline={task.deadline} onClose={() => setShowDeadlinePicker(null)} portal />}
                  </div>
                  <button onClick={() => openMobileEditTask(task, true)} className="hover:bg-white/20 rounded p-1 transition-colors" title={t('common.edit')}>
                    <Pencil size={14} />
                  </button>
                </div>
              </div>
            </div>
            {expandedNotesTaskId === task.id && (
              <div className="notes-panel-container">
                <NotesSubtasksPanel
                  task={task} isInbox={true} darkMode={darkMode}
                  updateTaskNotes={updateTaskNotes} addSubtask={addSubtask} toggleSubtask={toggleSubtask} deleteSubtask={deleteSubtask} updateSubtaskTitle={updateSubtaskTitle}
                  aiConfig={aiConfig} aiSubtasksLoadingForTask={aiSubtasksLoadingForTask} onGenerateSubtasks={generateAISubtasks}
                  wikilinks={extractWikilinks(task.title).length > 0 ? extractWikilinks(task.title) : undefined}
                  onLoadWikiNote={extractWikilinks(task.title).length > 0 ? loadWikiNote : undefined}
                  onSaveWikiNote={extractWikilinks(task.title).length > 0 ? saveWikiNote : undefined}
                  onOpenInObsidian={extractWikilinks(task.title).length > 0 ? openInObsidian : undefined}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    ))}
  </div>
)}

{/* Multi-mode all-day tasks section */}
{effectiveViewMode === 'multi' && !(isTablet && !isLandscape && (mobileViewMode === 'list' || mobileViewMode === 'sched' || mobileViewMode === 'month')) && (visibleDates.some(date => readDay(date).some(t => t.isAllDay) || getDeadlineTasksForDate(dateToString(date)).length > 0 || weekSeriesSummaries(date).length > 0 || missed.allDayOn(date).length > 0) || (routinesEnabled && todayRoutines.some(r => r.isAllDay))) && (
  <div ref={(el) => { if (isTablet) mobileAllDaySectionRef.current = el; }} className={`flex border-b ${borderClass} ${cardBg}`}>
    {/* The label is the toggle, as in DAY (DayViewAllDaySection): the
        section condenses to counts and back, remembered on this device. */}
    <div className={`w-16 flex-shrink-0 border-r ${borderClass}`}>
      <button
        type="button"
        data-testid="all-day-collapse-toggle"
        aria-expanded={!multiAllDayCollapsed}
        title={multiAllDayCollapsed ? t('task.expandAllDay') : t('task.collapseAllDay')}
        aria-label={multiAllDayCollapsed ? t('task.expandAllDay') : t('task.collapseAllDay')}
        onClick={() => setMultiAllDayCollapsed?.(v => !v)}
        className={`w-full h-full flex items-start gap-0.5 px-2 ${multiAllDayCollapsed ? 'py-1' : 'py-2'} text-left text-xs font-semibold uppercase ${textSecondary} ${darkMode ? 'hover:bg-white/5' : 'hover:bg-black/5'} transition-colors`}
      >
        {multiAllDayCollapsed
          ? <ChevronRight size={12} className="flex-shrink-0 mt-px" />
          : <ChevronDown size={12} className="flex-shrink-0 mt-px" />}
        <span className={multiAllDayCollapsed ? 'text-[10px] leading-tight' : ''}>{t('task.allDay')}</span>
      </button>
    </div>
    {visibleDates.map((date, idx) => {
      const dayTasks = readDay(date).filter(t => t.isAllDay && (!projectFilter || t.projectId === projectFilter)).sort((a, b) => {
        const order = (t) => {
          if (t.importSource === 'file') return 0;             // ICS downloads
          if (t.imported && !t.isTaskCalendar) return 1;       // Imported calendar events
          if (t.isTaskCalendar) return 2;                      // Imported task calendar items
          if (typeof t.id === 'string' && t.id.startsWith('recurring-')) return 4; // Recurring
          return 3;                                            // Regular all-day tasks
        };
        return order(a) - order(b);
      });
      const dateStr = dateToString(date);
      const deadlineTasks = getDeadlineTasksForDate(dateStr).filter(t => !projectFilter || t.projectId === projectFilter);
      const isDragOverThis = dragOverAllDay === dateStr;
      return (
        <div
          key={dateStr}
          className={`flex-1 min-w-0 ${multiAllDayCollapsed ? 'px-2 py-1 flex flex-wrap items-center gap-1 content-start' : 'p-2'} ${idx > 0 ? `border-l ${borderClass}` : ''} ${isDragOverThis || (isTablet && mobileDragPreviewTime === 'all-day') ? (darkMode ? 'bg-green-700/50' : 'bg-green-100') : ''}`}
          onDragOver={(e) => { e.preventDefault(); if (autoScrollInterval.current) { clearInterval(autoScrollInterval.current); autoScrollInterval.current = null; } }}
          onDragEnter={(e) => {
            e.preventDefault();
            setDragOverAllDay(dateStr);
            setDragPreviewTime(null);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) {
              setDragOverAllDay(null);
            }
          }}
          onDrop={(e) => handleDropOnDateHeader(e, date)}
        >
          {multiAllDayCollapsed ? (<>
            {/* Collapsed: DAY's counts, each opening its list. */}
            {(dayTasks.length > 0 || deadlineTasks.length > 0) && (
              <GroupChips
                collapsed
                tasks={dayTasks}
                deadlineTasks={deadlineTasks}
                date={date}
                dateStr={dateStr}
                darkMode={darkMode}
                borderClass={borderClass}
                cardBg={cardBg}
              />
            )}
            {weekSeriesSummaries(date).map(summary => (
              <SeriesSummaryChip key={`series-${summary.projectId}`} summary={summary} compact />
            ))}
            <MissedAllDayChips rows={missed.allDayOn(date)} compact />
            {routinesEnabled && dateStr === dateToString(new Date()) && todayRoutines.filter(r => r.isAllDay).map((routine) => (
              <span
                key={`routine-${routine.id}`}
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${darkMode ? 'bg-teal-700/80 text-teal-100' : 'bg-teal-600/80 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
              >
                {routine.name}
              </span>
            ))}
          </>) : (<>
          {dayTasks.map((task) => {
            const isImported = task.imported;
            const isRecurringAllDay = typeof task.id === 'string' && task.id.startsWith('recurring-');
            return (
              <div
                key={task.id}
                ref={setTaskRef(task.id)}
                data-task-id={task.id}
                data-ctx-menu
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTaskContextMenu({
                    x: e.clientX, y: e.clientY,
                    taskId: task.id,
                    isRecurring: !!isRecurringAllDay,
                    isImported: !!isImported,
                    isAllDay: true,
                    dateStr,
                    // AllDayTaskCard draws its own rename field (desktop only).
                    inlineRename: !isTablet,
                  });
                }}
                draggable={(!isImported || !!task.nativeEventId) && !isTablet}
                onDragStart={(e) => (!isImported || !!task.nativeEventId) && handleDragStart(task, 'calendar', e)}
                onDragEnd={handleDragEnd}
                onDragOver={(e) => { e.preventDefault(); updateDragAutoScroll(e); }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  setDragOverAllDay(dateStr);
                  setDragPreviewTime(null);
                }}
                onDrop={(e) => handleDropOnDateHeader(e, date)}
                className={`notes-panel-container relative mb-1 ${task.completed && (!isImported || task.isTaskCalendar) && !notesOpenOn(task, expandedNotesTaskId) ? 'opacity-50' : ''}`}
                style={isTablet && !isImported ? { marginLeft: '12px' } : {}}
              >
                {/* Tablet swipe strips — outside data-swipe-container so they stay behind as content slides */}
                {isTablet && !isImported && (
                  <>
                    <div data-swipe-strip="right" style={{ display: 'none', left: '8px' }} className={`absolute inset-0 ${isRecurringAllDay ? (darkMode ? 'bg-red-900/80 text-red-300' : 'bg-red-100 text-red-600') : (darkMode ? 'bg-blue-900/80 text-blue-300' : 'bg-blue-100 text-blue-600')} rounded-lg flex items-center pl-3 text-xs font-medium`}>
                      {isRecurringAllDay ? (
                        <><Trash2 size={14} className="mr-1" />{t('common.delete')}</>
                      ) : (
                        <><Inbox size={14} className="mr-1" />{t('settings.inbox')}</>
                      )}
                    </div>
                    <div data-swipe-strip="left" style={{ display: 'none', left: '8px' }} className={`absolute inset-0 ${darkMode ? 'bg-amber-900/80 text-amber-300' : 'bg-amber-100 text-amber-600'} rounded-lg flex items-center justify-end pr-3 text-xs font-medium`}>
                      {t('common.edit')}<Settings size={14} className="ml-1" />
                    </div>
                  </>
                )}
                {/* On tablet: data-swipe-container wraps drag tab + card so they slide together.
                    On desktop: plain wrapper with no special attributes. */}
                <div {...(isTablet && !isImported ? { 'data-swipe-container': '', className: 'flex items-start' } : {})}>
                {/* Protruding drag tab (tablet only, in-flow with negative margin) */}
                {isTablet && !isImported && (
                  <div
                    data-drag-handle
                    className={`relative flex-shrink-0 ${task.nativeCalendarColor ? '' : task.color} rounded-l-lg flex items-center pl-px cursor-grab active:opacity-70 text-white/70`}
                    style={{ marginLeft: '-12px', marginRight: '-8px', marginTop: '3px', width: '20px', height: '24px', touchAction: 'none', zIndex: 10, ...(task.nativeCalendarColor ? { backgroundColor: task.nativeCalendarColor } : {}) }}
                    onTouchStart={(e) => handleMobileTaskTouchStart(e, task, 'allday')}
                    onTouchMove={(e) => handleMobileTaskTouchMove(e)}
                    onTouchEnd={(e) => handleMobileTaskTouchEnd(e, task.id, 'allday')}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                  >
                    <div className="absolute top-0 left-0 h-full rounded-l-lg border-l border-t border-b border-white/20 pointer-events-none" style={{ width: '12px' }} />
                    <div className="absolute top-0 border-t border-white/20 pointer-events-none" style={{ left: '12px', width: '2px' }} />
                    <GripVertical size={14} />
                  </div>
                )}
                <AllDayTaskCard task={task} />
              </div>{/* data-swipe-container / desktop wrapper */}
              </div>
            );
          })}

          {/* Deadline tasks from inbox */}
          {deadlineTasks.map((task) => (
            <div
              key={`deadline-${task.id}`}
              className="notes-panel-container relative mb-1"
              style={isTablet ? { marginLeft: '12px' } : {}}
            >
              {/* Swipe action strips — outside data-swipe-container so they stay behind as content slides */}
              {isTablet && (
                <>
                  <div data-swipe-strip="right" style={{ display: 'none', left: '8px' }} className={`absolute inset-0 ${darkMode ? 'bg-blue-900/80 text-blue-300' : 'bg-blue-100 text-blue-600'} rounded-lg flex items-center pl-3 text-xs font-medium`}>
                    <Inbox size={14} className="mr-1" />{t('settings.inbox')}
                  </div>
                  <div data-swipe-strip="left" style={{ display: 'none', left: '8px' }} className={`absolute inset-0 ${darkMode ? 'bg-amber-900/80 text-amber-300' : 'bg-amber-100 text-amber-600'} rounded-lg flex items-center justify-end pr-3 text-xs font-medium`}>
                    {t('common.edit')}<Settings size={14} className="ml-1" />
                  </div>
                </>
              )}
              {/* data-swipe-container wraps drag tab + card so they slide together on tablet */}
              <div {...(isTablet ? { 'data-swipe-container': '', className: `flex items-start ${notesOpenOn(task, expandedNotesTaskId) ? '' : task.completed ? 'opacity-50' : 'opacity-90'}` } : { className: notesOpenOn(task, expandedNotesTaskId) ? '' : task.completed ? 'opacity-50' : 'opacity-90' })}>              {/* Protruding drag tab (tablet only, in-flow with negative margin) */}
              {isTablet && (
                <div
                  data-drag-handle
                  className={`relative flex-shrink-0 ${task.color} rounded-l-lg flex items-center pl-px cursor-grab active:opacity-70 text-white/70`}
                  style={{ marginLeft: '-12px', marginRight: '-8px', marginTop: '3px', width: '20px', height: '24px', touchAction: 'none', zIndex: 10 }}
                  onTouchStart={(e) => handleMobileTaskTouchStart(e, { ...task, isDeadlineDrag: true }, 'deadline')}
                  onTouchMove={(e) => handleMobileTaskTouchMove(e)}
                  onTouchEnd={(e) => handleMobileTaskTouchEnd(e, task.id, 'deadline')}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                >
                  <div className="absolute top-0 left-0 h-full rounded-l-lg border-l-2 border-t-2 border-b-2 border-dashed border-white/60 pointer-events-none" style={{ width: '12px' }} />
                  <div className="absolute top-0 border-t-2 border-dashed border-white/60 pointer-events-none" style={{ left: '12px', width: '2px' }} />
                  <GripVertical size={14} />
                </div>
              )}
              <div className={`relative rounded-lg ${showDeadlinePicker === task.id ? '' : 'overflow-hidden'} ${isTablet ? 'flex-1 min-w-0' : ''}`}>
            <div
              data-task-id={task.id}
              data-ctx-menu
              draggable
              onDragStart={(e) => handleDragStart(task, 'inbox', e)}
              onDragEnd={handleDragEnd}
              onDragOver={(e) => { e.preventDefault(); updateDragAutoScroll(e); }}
              onDragEnter={(e) => {
                e.preventDefault();
                setDragOverAllDay(dateStr);
                setDragPreviewTime(null);
              }}
              onDrop={(e) => handleDropOnDateHeader(e, date)}
              onContextMenu={(e) => {
                e.preventDefault();
                setTaskContextMenu({
                  x: e.clientX, y: e.clientY,
                  taskId: task.id,
                  isRecurring: false,
                  isImported: false,
                  isAllDay: true,
                  dateStr,
                });
              }}
              onTouchStart={(e) => handleMobileTaskTouchStart(e, { ...task, isDeadlineDrag: true }, 'deadline')}
              onTouchMove={(e) => handleMobileTaskTouchMove(e)}
              onTouchEnd={(e) => handleMobileTaskTouchEnd(e, task.id, 'deadline')}
              className={`${task.color} rounded-lg shadow-sm cursor-move relative border-2 border-dashed border-white/60`}
              style={{ touchAction: 'pan-y' }}
            >
              {task.isExample && (
                <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-900 text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm z-10">
                  Example
                </span>
              )}
              <div className="p-2 text-white">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 flex-1 min-w-0">
                    <button
                      onClick={() => toggleComplete(task.id, true)}
                      className={`rounded flex-shrink-0 ${task.completed ? 'bg-white/40' : 'bg-white/20'} border-2 border-white w-4 h-4 flex items-center justify-center hover:bg-white/30 transition-colors`}
                    >
                      {task.completed && <Check size={10} strokeWidth={3} />}
                    </button>
                    <AlertCircle size={14} className="flex-shrink-0" />
                    <div
                      className={`font-semibold text-sm truncate ${task.completed ? 'line-through' : ''}`}
                      title={stripWikilinks(task.title)}
                    >
                      {renderTitle(task.title)}
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 flex-shrink-0">
                    <button
                      onMouseDown={() => {
                        if (isLinkOnlyTask(task)) {
                          longPressTriggeredRef.current = false;
                          longPressTimerRef.current = setTimeout(() => {
                            longPressTriggeredRef.current = true;
                            setExpandedNotesTaskId(prev => prev === task.id ? null : task.id);
                          }, 500);
                        }
                      }}
                      onMouseUp={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                      onMouseLeave={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isLinkOnlyTask(task)) {
                          if (!longPressTriggeredRef.current) {
                            openNoteAction(task);
                          }
                          longPressTriggeredRef.current = false;
                        } else {
                          setExpandedNotesTaskId(prev => prev === task.id ? null : task.id);
                        }
                      }}
                      className={`notes-toggle-button hover:bg-white/20 rounded p-1 transition-colors ${hasNotesOrSubtasks(task) || extractWikilinks(task.title).length > 0 ? '' : 'opacity-40'}`}
                      title={isLinkOnlyTask(task) ? `${noteActionTarget(task)} (hold to edit)` : "Notes & subtasks"}
                    >
                      <NoteIcon task={task} size={14} />
                    </button>
                    <button
                      onClick={(e) => { e.stopPropagation(); postponeDeadlineTask(task.id); }}
                      className="hover:bg-white/20 rounded p-1 transition-colors"
                      title={t('sched.postponeTomorrow')}
                    >
                      <SkipForward size={14} />
                    </button>
                    <div className="deadline-picker-container relative">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowDeadlinePicker(showDeadlinePicker === task.id ? null : task.id);
                        }}
                        className="hover:bg-white/20 rounded p-1 transition-colors bg-white/20"
                        title={`Deadline: ${formatDeadlineDate(task.deadline)}`}
                      >
                        <Calendar size={14} />
                      </button>
                      {showDeadlinePicker === task.id && (
                        <DeadlinePickerPopover
                          taskId={task.id}
                          currentDeadline={task.deadline}
                          onClose={() => setShowDeadlinePicker(null)}
                          portal
                        />
                      )}
                    </div>
                    {!isTablet && (
                      <button
                        onClick={() => openMobileEditTask(task, true)}
                        className="hover:bg-white/20 rounded p-1 transition-colors"
                        title={t('common.edit')}
                      >
                        <Pencil size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              {/* Notes panel for deadline tasks */}
              {expandedNotesTaskId === task.id && (
                <div className="notes-panel-container">
                  <NotesSubtasksPanel
                    task={task}
                    isInbox={true}
                    darkMode={darkMode}
                    updateTaskNotes={updateTaskNotes}
                    addSubtask={addSubtask}
                    toggleSubtask={toggleSubtask}
                    deleteSubtask={deleteSubtask}
                    updateSubtaskTitle={updateSubtaskTitle}
                    aiConfig={aiConfig}
                    aiSubtasksLoadingForTask={aiSubtasksLoadingForTask}
                    onGenerateSubtasks={generateAISubtasks}
                    wikilinks={extractWikilinks(task.title).length > 0 ? extractWikilinks(task.title) : undefined}
                    onLoadWikiNote={extractWikilinks(task.title).length > 0 ? loadWikiNote : undefined}
                    onSaveWikiNote={extractWikilinks(task.title).length > 0 ? saveWikiNote : undefined}
                    onOpenInObsidian={extractWikilinks(task.title).length > 0 ? openInObsidian : undefined}
                  />
                </div>
              )}
            </div>
            </div>
            </div>{/* data-swipe-container / desktop wrapper */}
            </div>
          ))}

          {weekSeriesSummaries(date).map(summary => (
            <SeriesSummaryChip key={`series-${summary.projectId}`} summary={summary} className="mr-1 mb-1" />
          ))}
          <MissedAllDayChips rows={missed.allDayOn(date)} />

          {/* Routine pills in all-day (today only) */}
          {routinesEnabled && dateToString(date) === dateToString(new Date()) && todayRoutines.filter(r => r.isAllDay).map((routine) => (
            <div
              key={`routine-${routine.id}`}
              draggable={!isTablet}
              onDragStart={!isTablet ? (e) => {
                handleDragStart({ ...routine, duration: routine.duration || 15 }, 'routine', e);
              } : undefined}
              onDragEnd={!isTablet ? handleDragEnd : undefined}
              {...(isTablet ? {
                onTouchStart: (e) => handleMobileTaskTouchStart(e, { ...routine, isRoutineDrag: true, duration: routine.duration || 15 }, 'allday'),
                onTouchMove: (e) => handleMobileTaskTouchMove(e),
                onTouchEnd: (e) => handleMobileTaskTouchEnd(e, routine.id, 'allday'),
              } : {})}
              className={`rounded-full px-3 py-1 text-xs font-medium ${isTablet ? 'cursor-default select-none' : 'cursor-move'} inline-block mr-1 mb-1 ${darkMode ? 'bg-teal-700/80 text-teal-100' : 'bg-teal-600/80 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
              style={isTablet ? { touchAction: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' } : {}}
            >
              {routine.name}
            </div>
          ))}
          </>)}
        </div>
      );
    })}
  </div>
)}
    </>
  );
};

export default CalendarHeader;
