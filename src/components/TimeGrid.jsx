import React, { useLayoutEffect, useReducer, useRef } from 'react';
import NowLineMarker from './NowLineMarker.jsx';
import {
  Check, Clock, GripVertical, Inbox, MapPin, MoreHorizontal, Pencil,
  RefreshCw, Settings, SkipForward, Trash2,
} from 'lucide-react';
import { isNativeAndroid, nativeUpdateEvent } from '../native.js';
import { hasNotesOrSubtasks, isLinkOnlyTask, openNoteAction, NoteIcon, noteActionTarget, isTaskLinkOnlyTask } from '../utils/textFormatting.jsx';
import { formatHourLabel } from '../utils/timeFormatting.jsx';
import { dateToString, extractTags, extractWikilinks, stripWikilinks } from '../utils/taskUtils.js';
import { notesOpenOn } from '../utils/notesOpenOn.js';
import { isHeldByTaskCalendar } from '../utils/taskCalendarItems.js';
import SuggestionAutocomplete from './SuggestionAutocomplete.jsx';
import NotesSubtasksPanel from './NotesSubtasksPanel.jsx';
import TimelineTaskCardContent from './TimelineTaskCardContent.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import DayWindowMarkers from './DayWindowMarkers.jsx';
import ResizeGuides from './ResizeGuides.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { getHGBarsForDate } from '../hooks/useHyperGlance.js';
import HyperGlanceBar from './HyperGlanceBar.jsx';
import { useTranslation } from 'react-i18next';
import PastDoCard from './jobo/PastDoCard.jsx';
import MissedCard from './MissedTask.jsx';
import useMissedRows from '../hooks/useMissedRows.js';
import useTimelineZoom from '../hooks/useTimelineZoom.js';
import { SCROLLING_HOUR_PX } from '../utils/timelineZoom.js';
import { useTimelineSelectionState, useTimelineSweep } from '../hooks/useTimelineSelection.js';
import TimelineSelectionBlock from './TimelineSelectionBlock.jsx';
import { cardDoubleClickHandler } from '../utils/cardDoubleClick.js';
import { dragBlockRange } from '../utils/dragUtils.js';
import DragBlockPreview from './DragBlockPreview.jsx';
import { NextDayMark } from './TimeRange.jsx';
import ContinuationCard from './ContinuationCard.jsx';
import SkippedEventOverlay from './SkippedEventOverlay.jsx';
import { overnightSpillMinutes } from '@glance-apps/agenda-core';
import { continuationLayoutRow, dragPreviewSpillFor, resizePreviewForDate } from '../utils/continuations.js';
import { fabFoot } from '../utils/timelineFabs.js';
import LaneOverflowChip, { useLaneCapacity } from './LaneOverflowChip.jsx';
import { laneOverflows, overflowAsRow } from '../utils/conflictPosition.js';

const TimeGrid = () => {
  const {
    isTablet,
    hours, visibleDates,
    currentTimeRef, timeGridRef, calendarRef,
    editingInputRef, longPressTimerRef, longPressTriggeredRef,
    darkMode, use24HourClock,
    borderClass, cardBg, textPrimary, textSecondary, hoverBg,
    tasks, setTasks,
    conflicts,
    taskWidths,
    expandedNotesTaskId, setExpandedNotesTaskId,
    expandedTaskMenu, setExpandedTaskMenu,
    editingTaskId, editingTaskText,
    showSuggestions, suggestions, selectedSuggestionIndex, suggestionContext,
    taskContextMenu, setTaskContextMenu,
    setTimelineContextMenu,
    currentTimeTop,
    hoverPreviewTime, hoverPreviewDate,
    draggedTask,
    dragPreviewTime, setDragPreviewTime,
    dragPreviewDate, setDragPreviewDate,
    isResizing, resizePreview,
    mobileDragPreviewTime, mobileDragPreviewDate, mobileDragTaskIdState,
    setTaskRef,
    setEditingRecurrenceTaskId,
    handleDragStart, handleDragEnd,
    handleDragOver, handleDropOnCalendar,
    handleCalendarMouseMove, handleCalendarMouseLeave,
    handleMobileTaskTouchStart, handleMobileTaskTouchMove, handleMobileTaskTouchEnd,
    handleFrameResizeStart,
    handleResizeStart, handleTouchResizeStart,
    handleRoutineResizeStart, handleTouchRoutineResizeStart,
    handleEditInputChange, handleEditKeyDown,
    openNewTaskAtTime, openMobileEditTask,
    toggleComplete,
    startEditingTask, saveTaskTitle,
    applySuggestionForEdit,
    moveToInbox, moveToRecycleBin, postponeTask,
    formatTime, timeToMinutes, minutesToTime,
    getTasksForDate, getDayDisplayForDate, getContinuationsForDate,
    getTaskCalendarStyle,
    minutesToPosition, positionToMinutes,
    calculateTaskPosition, calculateConflictPosition,
    updateTaskNotes, addSubtask, toggleSubtask, deleteSubtask, updateSubtaskTitle,
    setInboxProjectFilter, setInboxPriorityFilter, setHideCompletedInbox,
    setHideProjectTasksInbox, setHideStandaloneTasksInbox,
    isEventSkipped,
  } = useDayPlannerCtx();
  const missed = useMissedRows();
  const { t } = useTranslation();
  const { loadWikiNote, saveWikiNote, openInObsidian } = useSyncCtx();
  const {
    goalsProjectsEnabled,
    projects,
    hgVisibleProjects,
    projectFilter, setProjectFilter,
    routinesEnabled, todayRoutines, routineCompletions, toggleRoutineCompletion,
    getFrameInstancesForDate,
    computeAvailableSlots,
    setFrameContextMenu,
    aiConfig, aiSubtasksLoadingForTask, generateAISubtasks,
  } = useFeaturesCtx();
  // Timeline magnification (utils/timelineZoom.js): hour rows grow by `z`,
  // and everything placed on them follows, since positions are read from
  // the rows. Card contents draw at `z` and lay out as at 100%.
  const z = useTimelineZoom('multi', { scrollRef: calendarRef, originRef: timeGridRef });
  const zoomed = z !== 1;
  // Positions are read from the rendered rows (useDragDrop's
  // minutesToPosition), so the render that resizes the rows placed its cards
  // on the old ones. Render once more, before paint, on the new rows.
  const [, placeOnNewRows] = useReducer((n) => n + 1, 0);
  // Drag on empty space (or a frame's band) to sweep a range (#2366,
  // hooks/useTimelineSelection.js): desktop only, never from a task, a
  // routine or a resize handle (a frame's edges included).
  const sweep = useTimelineSelectionState();
  const sweepStart = useTimelineSweep({
    enabled: !isTablet,
    canStart: (target) => !!target?.closest
      && !target.closest('[data-task-id], [data-resize-handle], [data-frame-resize], [data-timeline-selection]')
      && (target.classList.contains('calendar-slot') || !!target.closest('[data-frame-band]')),
  });
  const minuteAt = (clientY) => {
    if (!calendarRef.current || !timeGridRef.current) return 0;
    const rect = calendarRef.current.getBoundingClientRect();
    const y = clientY - rect.top + calendarRef.current.scrollTop - timeGridRef.current.offsetTop;
    return positionToMinutes(Math.max(0, y));
  };
  const onSweepStart = (e, date) => sweepStart(e, { dateStr: dateToString(date), minuteAt, min: 0, max: 1440 });
  // The lanes one day's column holds (#2598): past them, a "+N".
  const [laneAreaRef, maxLanes, footLanes] = useLaneCapacity({ parts: visibleDates.length });
  const placedAtZoom = useRef(z);
  useLayoutEffect(() => {
    if (placedAtZoom.current === z) return;
    placedAtZoom.current = z;
    placeOnNewRows();
  }, [z]);

  return (
<div
  ref={timeGridRef}
  className="relative"
  onDragLeave={(e) => {
    // Clear preview when leaving the calendar grid entirely
    if (!e.currentTarget.contains(e.relatedTarget)) {
      setDragPreviewTime(null);
      setDragPreviewDate(null);
    }
  }}
>
  {hours.map((hour, index) => (
    <div key={hour} className="relative">
      {/* Main hour row with solid border */}
      <div className={`flex border-b ${borderClass} ${index % 2 === 1 ? (darkMode ? 'bg-white/[0.04]' : 'bg-stone-100/50') : ''}`}>
        <div className={`w-16 flex-shrink-0 px-3 py-1 text-sm ${textSecondary} border-r ${borderClass}`}>
          <div style={zoomed ? { zoom: z } : undefined}>{formatHourLabel(hour, use24HourClock)}</div>
        </div>
        {visibleDates.map((date, idx) => (
          <div
            key={dateToString(date)}
            data-ctx-menu
            className={`flex-1 relative ${zoomed ? '' : 'h-40'} calendar-slot ${idx > 0 ? `border-l ${borderClass}` : ''} ${dateToString(date) === dateToString(new Date()) ? (darkMode ? 'bg-blue-900/10' : 'bg-blue-50/40') : ''}`}
            data-date={dateToString(date)}
            style={zoomed ? { height: `${SCROLLING_HOUR_PX * z}px` } : undefined}
            onDragOver={(e) => handleDragOver(e, date)}
            onDrop={(e) => handleDropOnCalendar(e, date)}
            onClick={(e) => openNewTaskAtTime(e, date)}
            onMouseDown={(e) => onSweepStart(e, date)}
            onMouseMove={(e) => handleCalendarMouseMove(e, date)}
            onMouseLeave={handleCalendarMouseLeave}
            onContextMenu={(e) => {
              if (!e.target.classList.contains('calendar-slot')) return;
              e.preventDefault();
              if (!calendarRef.current || !timeGridRef.current) return;
              const rect = calendarRef.current.getBoundingClientRect();
              const scrollTop = calendarRef.current.scrollTop;
              const headerHeight = timeGridRef.current.offsetTop;
              const y = Math.max(0, e.clientY - rect.top + scrollTop - headerHeight);
              const minutes = Math.round(positionToMinutes(y) / 15) * 15;
              setTimelineContextMenu({ x: e.clientX, y: e.clientY, dateStr: dateToString(date), timeMinutes: minutes });
            }}
          ></div>
        ))}
      </div>
      {/* Half-hour dashed line (no label) */}
      <div className="absolute left-0 right-0 pointer-events-none" style={{ top: `${80 * z}px` }}>
        <div className={`flex border-b border-dashed ${borderClass} opacity-50`}>
          <div className="w-16 flex-shrink-0"></div>
          {visibleDates.map((date, idx) => (
            <div key={dateToString(date)} className={`flex-1 ${idx > 0 ? `border-l ${borderClass}` : ''}`}></div>
          ))}
        </div>
      </div>
    </div>
  ))}

  {/* Task overlay for each day column */}
  <div ref={laneAreaRef} className="absolute top-0 left-16 right-0 bottom-0 pointer-events-none flex">
    {visibleDates.map((date, dayIndex) => {
      const dateStr = dateToString(date);
      const lanes = {
        maxLanes,
        foot: dayIndex === visibleDates.length - 1 ? fabFoot({ endMinute: 24 * 60, hourHeight: SCROLLING_HOUR_PX * z, zoom: z, maxLanes: footLanes }) : null,
      };
      const isDateToday = dateStr === dateToString(new Date());
      // A past date shows what was done (slice 6), and today does up to the
      // NOW line: recorded Do drawn as read-only PastDoCards, in place of a
      // completed task's ended block.
      // The tasks missed that day are drawn among them (#2261).
      const dayTasks = [
        ...(getDayDisplayForDate || getTasksForDate)(date).filter(t => !t.isAllDay && (!projectFilter || t.projectId === projectFilter)),
        ...missed.timedOn(date),
      ];
      // The previous date's tasks that run past midnight (#2278): drawn here
      // from 00:00, packed into lanes with this date's own cards, but not
      // among this date's tasks.
      const continuations = [
        ...(getContinuationsForDate ? getContinuationsForDate(date) : []).filter(c => !projectFilter || c.task.projectId === projectFilter),
        ...missed.continuationsOn(date),
      ];
      const layoutTasks = continuations.length ? [...dayTasks, ...continuations.map(continuationLayoutRow)] : dayTasks;
      const frameInstances = getFrameInstancesForDate(date);
      const hgBars = getHGBarsForDate(hgVisibleProjects, dateStr, isDateToday ? new Date().getHours() * 60 + new Date().getMinutes() : undefined);
      const hasBars = hgBars.length > 0;
      // Returns true if a task's time range overlaps with any HG bar's scheduled time range
      const taskOverlapsHG = (task) => {
        if (!task.startTime || !hasBars) return false;
        const [th, tm] = (task.startTime || '0:0').split(':').map(Number);
        const tStart = th * 60 + tm;
        const tEnd = tStart + (task.duration || 30);
        return hgBars.some(bar => {
          const effectiveBarTime = bar.project.hyperglance.scheduledTimeOverrides?.[bar.date] || bar.project.hyperglance.scheduledTime || '0:0';
          const [bh, bm] = effectiveBarTime.split(':').map(Number);
          const bStart = bh * 60 + bm;
          const effectiveDuration = bar.isCompleted ? 15 : (bar.project.hyperglance.scheduledDurationOverrides?.[bar.date] || bar.project.hyperglance.scheduledDuration || 60);
          const bEnd = bStart + effectiveDuration;
          return tStart < bEnd && tEnd > bStart;
        });
      };

      return (
        <div
          key={dateStr}
          data-date-column={dateStr}
          className={`flex-1 relative ${dayIndex > 0 ? `border-l ${borderClass}` : ''}`}
        >
          {/* Day-window START/END marker lines */}
          <DayWindowMarkers dateStr={dateStr} />

          {/* GTD Frame background zones */}
          {frameInstances.map(frame => {
            const frameStartMin = timeToMinutes(frame.start);
            const frameEndMin = timeToMinutes(frame.end);
            const top = Math.round(minutesToPosition(frameStartMin));
            const bottom = Math.round(minutesToPosition(frameEndMin));
            const height = bottom - top;
            const colorMap = darkMode ? {
              'bg-indigo-200': 'rgba(165,180,252,0.08)',
              'bg-amber-200': 'rgba(253,230,138,0.08)',
              'bg-green-200': 'rgba(167,243,208,0.08)',
              'bg-blue-200': 'rgba(191,219,254,0.08)',
              'bg-rose-200': 'rgba(254,205,211,0.08)',
              'bg-purple-200': 'rgba(221,214,254,0.08)',
              'bg-teal-200': 'rgba(153,246,228,0.08)',
              'bg-orange-200': 'rgba(254,215,170,0.08)',
            } : {
              'bg-indigo-200': 'rgba(165,180,252,0.18)',
              'bg-amber-200': 'rgba(253,230,138,0.18)',
              'bg-green-200': 'rgba(167,243,208,0.18)',
              'bg-blue-200': 'rgba(191,219,254,0.18)',
              'bg-rose-200': 'rgba(254,205,211,0.18)',
              'bg-purple-200': 'rgba(221,214,254,0.18)',
              'bg-teal-200': 'rgba(153,246,228,0.18)',
              'bg-orange-200': 'rgba(254,215,170,0.18)',
            };
            const borderColorMap = darkMode ? {
              'bg-indigo-200': 'rgba(165,180,252,0.4)',
              'bg-amber-200': 'rgba(253,230,138,0.4)',
              'bg-green-200': 'rgba(167,243,208,0.4)',
              'bg-blue-200': 'rgba(191,219,254,0.4)',
              'bg-rose-200': 'rgba(254,205,211,0.4)',
              'bg-purple-200': 'rgba(221,214,254,0.4)',
              'bg-teal-200': 'rgba(153,246,228,0.4)',
              'bg-orange-200': 'rgba(254,215,170,0.4)',
            } : {
              'bg-indigo-200': 'rgba(79,70,229,0.75)',
              'bg-amber-200': 'rgba(217,119,6,0.75)',
              'bg-green-200': 'rgba(22,163,74,0.75)',
              'bg-blue-200': 'rgba(37,99,235,0.75)',
              'bg-rose-200': 'rgba(225,29,72,0.75)',
              'bg-purple-200': 'rgba(147,51,234,0.75)',
              'bg-teal-200': 'rgba(13,148,136,0.75)',
              'bg-orange-200': 'rgba(234,88,12,0.75)',
            };
            const availableSlots = computeAvailableSlots(frame, date);
            return (
              <div key={frame.frameId}>
                <div
                  data-ctx-menu
                  data-frame-band={frame.frameId}
                  className="absolute left-0 right-0 rounded-sm pointer-events-auto select-none"
                  style={{
                    top: `${top}px`,
                    height: `${height}px`,
                    background: colorMap[frame.color] || (darkMode ? 'rgba(165,180,252,0.08)' : 'rgba(165,180,252,0.18)'),
                    borderLeft: `3px solid ${borderColorMap[frame.color] || (darkMode ? 'rgba(165,180,252,0.4)' : 'rgba(79,70,229,0.75)')}`,
                  }}
                  onContextMenu={(e) => { e.preventDefault(); setFrameContextMenu({ x: e.clientX, y: e.clientY, frameId: frame.frameId, dateStr }); }}
                  onDragOver={(e) => handleDragOver(e, date)}
                  onDrop={(e) => handleDropOnCalendar(e, date)}
                  onMouseMove={(e) => handleCalendarMouseMove(e, date, true)}
                  onMouseLeave={handleCalendarMouseLeave}
                  onClick={(e) => openNewTaskAtTime(e, date, true)}
                  onMouseDown={(e) => onSweepStart(e, date)}
                >
                  <span className="absolute top-1 left-1.5 text-[10px] font-medium pointer-events-none select-none" style={{ color: borderColorMap[frame.color] || (darkMode ? 'rgba(165,180,252,0.4)' : 'rgba(79,70,229,0.75)') }}>
                    {frame.label}
                  </span>
                  {/* Resize handles */}
                  <div
                    data-frame-resize
                    className="absolute top-0 left-0 right-0 h-2 cursor-n-resize"
                    onMouseDown={(e) => handleFrameResizeStart(frame.frameId, dateStr, 'top', e)}
                  />
                  <div
                    data-frame-resize
                    className="absolute bottom-0 left-0 right-0 h-2 cursor-s-resize"
                    onMouseDown={(e) => handleFrameResizeStart(frame.frameId, dateStr, 'bottom', e)}
                  />
                </div>
                {/* Dashed outlines for available slots */}
                {availableSlots.map((slot, si) => {
                  const slotTop = Math.round(minutesToPosition(timeToMinutes(slot.start)));
                  const slotBottom = Math.round(minutesToPosition(timeToMinutes(slot.end)));
                  const slotHeight = slotBottom - slotTop;
                  if (slotHeight < 4) return null;
                  return (
                    <div
                      key={`avail-${frame.frameId}-${si}`}
                      className="absolute left-1 right-1 rounded pointer-events-none"
                      style={{
                        top: `${slotTop}px`,
                        height: `${slotHeight}px`,
                        border: `1.5px dashed ${borderColorMap[frame.color] || (darkMode ? 'rgba(165,180,252,0.4)' : 'rgba(79,70,229,0.75)')}`,
                        opacity: 0.5,
                      }}
                    />
                  );
                })}
              </div>
            );
          })}

          {/* The swept range (#2366): over the frames, under the tasks. */}
          {sweep && sweep.dateStr === dateStr && (
            <TimelineSelectionBlock
              selection={sweep}
              top={Math.round(minutesToPosition(sweep.start))}
              height={Math.round(minutesToPosition(sweep.end)) - Math.round(minutesToPosition(sweep.start))}
              className="left-1 right-1"
            />
          )}

          {/* Current time line - only on today */}
          {isDateToday && (
            <div
              ref={currentTimeRef}
              className="absolute left-0 right-0 pointer-events-none z-10"
              style={{ top: `${currentTimeTop}px` }}
            >
              <NowLineMarker />
            </div>
          )}

          {/* Resize guides - start and end of the block being resized (#2273) */}
          {resizePreviewForDate(resizePreview, dateStr) && (
            <ResizeGuides
              preview={resizePreviewForDate(resizePreview, dateStr)}
              minToTop={minutesToPosition}
              formatMinutes={(m) => formatTime(minutesToTime(m))}
              darkMode={darkMode}
            />
          )}

          {/* HyperGLANCE project bars (left half, only within their scheduled time range) */}
          {hasBars && (
            <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: 0, width: '50%' }}>
              {hgBars.map(bar => (
                <HyperGlanceBar key={bar.project.id} {...bar} />
              ))}
            </div>
          )}

          {/* Task + routine layer — full width; individual tasks shift right if they overlap an HG bar */}
          <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: 0, right: 0 }}>
          {/* Tasks for this day */}
          {dayTasks.map((task) => {
            const { top, height } = calculateTaskPosition(task);
            const isConflicted = conflicts.some(c => c.includes(task.id));
            const conflictPos = calculateConflictPosition(task, layoutTasks, lanes);
            // No lane for it: the "+N" lists it. A card beside a HyperGLANCE
            // bar takes the column's right half whatever its lane, as before.
            if (conflictPos.hidden && !taskOverlapsHG(task)) return null;
            // Clipped at 24:00; the rest is drawn on the next date, whose
            // piece holds the bottom edge (#2278).
            const runsPastMidnight = overnightSpillMinutes(task) > 0;
            if (task.joboDo || task.missed) {
              const ReadOnlyCard = task.missed ? MissedCard : PastDoCard;
              return (
                <ReadOnlyCard
                  key={task.id}
                  item={task}
                  showTime={height / z > 40}
                  zoom={z}
                  style={{
                    top: `${top}px`,
                    height: `${height}px`,
                    minHeight: `${(height / z <= 40 ? 27 : 39) * z}px`,
                    ...(taskOverlapsHG(task)
                      ? { left: '50%', right: 0, width: undefined }
                      : { left: conflictPos.left, right: conflictPos.right, width: conflictPos.width }),
                  }}
                />
              );
            }
            const isImported = task.imported;
            const isCalendarEvent = isImported && !task.isTaskCalendar;
            const eventSkipped = isCalendarEvent && !!isEventSkipped?.(task);
            const taskCalendarStyle = getTaskCalendarStyle(task, darkMode);
            const isPastEvent = isCalendarEvent && isDateToday && (timeToMinutes(task.startTime) + task.duration) <= (new Date().getHours() * 60 + new Date().getMinutes());
            const _nowMinT = new Date().getHours() * 60 + new Date().getMinutes();
            const _taskStartT = timeToMinutes(task.startTime || '0:00');
            const isCurrentTask = isDateToday && !task.isAllDay && !task.completed && !isCalendarEvent && _nowMinT >= _taskStartT && _nowMinT < _taskStartT + (task.duration || 0);

            // Layout tiers for timeline tasks
            const isMicroHeight = height / z <= 40;  // 15min tasks, at any zoom
            const taskWidth = taskWidths[task.id];
            const isMeasured = taskWidth !== undefined;
            const isNarrowWidth = taskWidth / z < 300;

            // Layout: narrow (< 300px) or wide (>= 300px), same for all heights
            // Default: wide layout (30+ min, >= 200px)

            // Action buttons component (reused in different layouts)
            const isRecurringTask = typeof task.id === 'string' && task.id.startsWith('recurring-');

            // Notes button (shared across all variants)
            const NotesButton = ({ inMenu = false }) => (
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
                  className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''} ${hasNotesOrSubtasks(task) || extractWikilinks(task.title).length > 0 ? '' : 'opacity-40'}`}
                  title={isLinkOnlyTask(task) ? `${noteActionTarget(task)} (hold to edit)` : "Notes & subtasks"}
                >
                  <NoteIcon task={task} size={14} />
                  {inMenu && <span className="text-xs">{isTaskLinkOnlyTask(task) ? t('task.openLinkedTask') : isLinkOnlyTask(task) ? 'Open Link' : 'Notes'}</span>}
                </button>
            );

            const ActionButtons = ({ inMenu = false }) => {
              if (isRecurringTask) {
                // Recurring: Notes, Postpone (non-daily only), Edit + Delete (desktop only)
                return (
                  <>
                    <NotesButton inMenu={inMenu} />
                    {task.recurrenceType !== 'daily' && (
                    <button
                      onClick={() => postponeTask(task.id)}
                      className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                       title={t('sched.postponeTomorrow')}
                    >
                      <SkipForward size={14} />
                      {inMenu && <span className="text-xs">{t('common.postpone')}</span>}
                    </button>
                    )}
                    {!isTablet && (
                    <button
                      onClick={() => openMobileEditTask(task, false)}
                      className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                       title={t('common.edit')}
                    >
                      <Pencil size={14} />
                      {inMenu && <span className="text-xs">{t('common.edit')}</span>}
                    </button>
                    )}
                    {!isTablet && (
                    <button
                      onClick={() => moveToRecycleBin(task.id)}
                      className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                       title={t('common.delete')}
                    >
                      <Trash2 size={14} />
                      {inMenu && <span className="text-xs">{t('common.delete')}</span>}
                    </button>
                    )}
                  </>
                );
              }
              // Non-recurring: Notes, Postpone (all), Edit + Inbox (desktop only)
              return (
                <>
                  <NotesButton inMenu={inMenu} />
                  <button
                    onClick={() => postponeTask(task.id)}
                    className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                     title={t('sched.postponeTomorrow')}
                  >
                    <SkipForward size={14} />
                    {inMenu && <span className="text-xs">{t('common.postpone')}</span>}
                  </button>
                  {!isTablet && (
                  <button
                    onClick={() => openMobileEditTask(task, false)}
                    className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                     title={t('common.edit')}
                  >
                    <Pencil size={14} />
                    {inMenu && <span className="text-xs">{t('common.edit')}</span>}
                  </button>
                  )}
                  {!isTablet && (
                  <button
                    onClick={() => moveToInbox(task.id)}
                    className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                     title={t('task.moveToInbox')}
                  >
                    <Inbox size={14} />
                    {inMenu && <span className="text-xs">{t('common.toInbox')}</span>}
                  </button>
                  )}
                </>
              );
            };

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
                    isRecurring: !!isRecurringTask,
                    isImported: !!isImported,
                    isAllDay: !!task.isAllDay,
                    dateStr,
                    // The card draws its own rename field (desktop only).
                    inlineRename: !isTablet,
                  });
                }}
                // A double-click opens the editor (utils/cardDoubleClick.js).
                onDoubleClick={cardDoubleClickHandler({ task, isImported, isTablet, open: (target) => openMobileEditTask(target, false) })}
                draggable={(!isImported || task.isTaskCalendar || !!task.nativeEventId) && !isHeldByTaskCalendar(task) && !isTablet}
                onDragStart={(e) => (!isImported || task.isTaskCalendar || !!task.nativeEventId) && !isHeldByTaskCalendar(task) && handleDragStart(task, 'calendar', e)}
                onDragEnd={handleDragEnd}
                onDragOver={(e) => handleDragOver(e, date)}
                onDrop={(e) => handleDropOnCalendar(e, date)}
                className={`absolute notes-panel-container ${task.isTaskCalendar || isTablet ? '' : task.color} ${isTablet ? '' : 'rounded-lg shadow-md'} pointer-events-auto ${isImported && (!task.isTaskCalendar || isHeldByTaskCalendar(task)) || isTablet ? 'cursor-default' : 'cursor-move'} ${((task.completed && (!isImported || task.isTaskCalendar)) || isPastEvent) && !notesOpenOn(task, expandedNotesTaskId) ? 'opacity-50' : ''} ${isTablet ? '' : expandedNotesTaskId === task.id || expandedTaskMenu === task.id ? 'overflow-visible z-30' : ''} ${task.isExample ? 'border-2 border-dashed border-white/50' : ''} ${isCurrentTask ? 'current-task-pulse' : ''}`}
                style={{
                  top: `${top}px`,
                  height: `${height}px`,
                  minHeight: `${(isMicroHeight ? 27 : 39) * z}px`,
                  ...(taskOverlapsHG(task)
                    ? { left: '50%', right: 0, width: undefined }
                    : { left: conflictPos.left, right: conflictPos.right, width: conflictPos.width }),
                  visibility: isMeasured ? 'visible' : 'hidden',
                  ...(isTablet ? { touchAction: 'pan-y' } : {}),
                  ...(isTablet ? {} : taskCalendarStyle),
                  ...(runsPastMidnight ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } : {}),
                }}
              >
                {task.isExample && !isTablet && (
                  <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-900 text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm z-10">
                    Example
                  </span>
                )}
                {/* Tablet swipe strips - outside flex wrapper so they stay stationary */}
                {isTablet && !isImported && (
                  <>
                    <div data-swipe-strip="right" style={{ display: 'none' }} className={`absolute inset-0 ${isRecurringTask ? (darkMode ? 'bg-red-900/80 text-red-300' : 'bg-red-100 text-red-600') : (darkMode ? 'bg-blue-900/80 text-blue-300' : 'bg-blue-100 text-blue-600')} rounded-lg flex items-center pl-3 text-xs font-medium`}>
                      {isRecurringTask ? (
                        <><Trash2 size={14} className="mr-1" />{t('common.delete')}</>
                      ) : (
                        <><Inbox size={14} className="mr-1" />{t('settings.inbox')}</>
                      )}
                    </div>
                    <div data-swipe-strip="left" style={{ display: 'none' }} className={`absolute inset-0 ${darkMode ? 'bg-amber-900/80 text-amber-300' : 'bg-amber-100 text-amber-600'} rounded-lg flex items-center justify-end pr-3 text-xs font-medium`}>
                      {t('common.edit')}<Settings size={14} className="ml-1" />
                    </div>
                  </>
                )}
                <div className={`${isTablet ? 'flex h-full items-start' : 'h-full'}`} {...(isTablet ? { 'data-swipe-container': true } : {})}>
                {/* Protruding drag tab (tablet only). Not on a skipped event (#2554):
                    a drag would move its start, which its skip is keyed on. */}
                {isTablet && (!isImported || task.isTaskCalendar || !!task.nativeEventId) && !isHeldByTaskCalendar(task) && !conflictPos.rail && !eventSkipped && (
                  <div
                    data-drag-handle
                    className={`${task.isTaskCalendar || task.nativeCalendarColor ? '' : task.color} rounded-l-lg flex items-center pl-px cursor-grab active:opacity-70 text-white/70 flex-shrink-0 relative`}
                    style={{ width: '20px', height: '24px', marginTop: '3px', marginRight: '-8px', touchAction: 'none', zIndex: 10, ...(task.isTaskCalendar ? { backgroundColor: darkMode ? '#4b5563' : '#6b7280' } : task.nativeCalendarColor ? { backgroundColor: task.nativeCalendarColor } : {}) }}
                    onTouchStart={(e) => handleMobileTaskTouchStart(e, task, 'timeline')}
                    onTouchMove={(e) => handleMobileTaskTouchMove(e)}
                    onTouchEnd={(e) => handleMobileTaskTouchEnd(e, task.id, 'timeline')}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                  >
                    <div className="absolute top-0 left-0 h-full rounded-l-lg border-l border-t border-b border-white/20 pointer-events-none" style={{ width: '12px' }} />
                    <div className="absolute top-0 border-t border-white/20 pointer-events-none" style={{ left: '12px', width: '2px' }} />
                    <GripVertical size={14} />
                  </div>
                )}
                <div className={`${isTablet ? 'flex-1 min-w-0 rounded-lg shadow-md' : ''} h-full ${isTablet && (expandedNotesTaskId === task.id || expandedTaskMenu === task.id) ? 'overflow-visible z-30' : ''}`}>
                {task.isExample && isTablet && (
                  <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-900 text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm z-10">
                    Example
                  </span>
                )}
                <div
                {...(isTablet && (!isImported || task.isTaskCalendar || !!task.nativeEventId) ? {
                  onTouchStart: (e) => handleMobileTaskTouchStart(e, task, 'timeline'),
                  onTouchMove: (e) => handleMobileTaskTouchMove(e),
                  onTouchEnd: (e) => handleMobileTaskTouchEnd(e, task.id, 'timeline'),
                } : {})}
                className={`group/card h-full flex text-white rounded-lg relative ${isTablet && !task.isTaskCalendar && !task.nativeCalendarColor ? task.color : ''} ${isTablet ? 'select-none' : ''}`}
                style={{
                  ...(isTablet ? { touchAction: 'pan-y', ...taskCalendarStyle } : {}),
                  ...(runsPastMidnight ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } : {}),
                }}
                >
                  <TimelineTaskCardContent task={task} height={height} width={taskWidth} isNarrowWidth={isNarrowWidth} zoom={z} rail={!!conflictPos.rail} />
                  {/* Resize handle at top - moves the start, keeps the end (#2273).
                      Shown on hover on desktop so it stays off the title. Not on a
                      skipped event, whose skip is keyed on its start. */}
                  {(!isImported || !!task.nativeEventId) && !conflictPos.rail && !eventSkipped && (
                    <div
                      data-no-card-dblclick
                      data-resize-handle="top"
                      onMouseDown={(e) => handleResizeStart(task, e, { edge: 'top' })}
                      onTouchStart={(e) => handleTouchResizeStart(task, e, { edge: 'top' })}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      className="absolute top-0 left-1/3 right-1/3 h-3 cursor-ns-resize hover:bg-white/20 flex items-center justify-center select-none"
                      style={{ marginTop: '-4px', touchAction: 'none', WebkitTouchCallout: 'none' }}
                    >
                      <div className={`w-12 h-1 bg-white rounded-full ${isTablet ? '' : 'opacity-0 group-hover/card:opacity-100'}`}></div>
                    </div>
                  )}
                  {/* Past midnight: the card stops at 24:00 and continues on the next date. */}
                  {runsPastMidnight && (
                    <div data-continues-next-day="" className="absolute bottom-0 left-0 right-0 border-b-2 border-dashed border-white/60 pointer-events-none" />
                  )}
                  {/* Resize handle at bottom - solid white for visibility. A
                      task running past midnight is resized from its piece on
                      the next date, where its end is. */}
                  {(!isImported || !!task.nativeEventId) && !runsPastMidnight && !conflictPos.rail && (
                    <div
                      data-no-card-dblclick
                      data-resize-handle="bottom"
                      onMouseDown={(e) => handleResizeStart(task, e)}
                      onTouchStart={(e) => handleTouchResizeStart(task, e)}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                      className="absolute bottom-0 left-1/3 right-1/3 h-3 cursor-ns-resize hover:bg-white/20 flex items-center justify-center select-none"
                      style={{ marginBottom: '-4px', touchAction: 'none', WebkitTouchCallout: 'none' }}
                    >
                      <div className="w-12 h-1 bg-white rounded-full"></div>
                    </div>
                  )}
                </div>
                </div>{/* end inner overflow (tablet) */}
                </div>{/* end flex items-start (tablet) */}
              </div>
            );
          })}

          {/* The previous night's tasks, from midnight (#2278) */}
          {continuations.map(c => {
            const { top, height } = calculateTaskPosition({ startTime: '00:00', duration: c.minutes });
            const pos = calculateConflictPosition(continuationLayoutRow(c), layoutTasks, lanes);
            if (pos.hidden) return null;
            if (c.task.missed) {
              return (
                <MissedCard key={`continuation-${c.task.id}`} item={c.task} continued zoom={z} showTime={height / z > 40}
                  style={{ top: `${top}px`, height: `${height}px`, minHeight: `${27 * z}px`, left: pos.left, right: pos.right, width: pos.width }} />
              );
            }
            return (
              <ContinuationCard
                key={`continuation-${c.task.id}`}
                continuation={c}
                dateStr={dateStr}
                top={top}
                height={height}
                positionStyle={{ left: pos.left, right: pos.right, width: pos.width }}
                rail={!!pos.rail}
                zoom={z}
                dropHandlers={{ onDragOver: (e) => handleDragOver(e, date), onDrop: (e) => handleDropOnCalendar(e, date) }}
              />
            );
          })}

          {/* The cards this column has no lane for (#2598) */}
          {laneOverflows(layoutTasks, lanes).map((o) => {
            const rows = hasBars ? o.rows.filter((r) => !taskOverlapsHG(r)) : o.rows;
            if (!rows.length) return null;
            const { top, height } = calculateTaskPosition(overflowAsRow(o));
            return (
              <LaneOverflowChip
                key={o.key}
                overflow={rows === o.rows ? o : { ...o, rows }}
                top={top}
                height={height}
                taskFor={(r) => continuations.find((c) => c.task.id === r.id && r.startTime === '00:00')?.task || r}
              />
            );
          })}

          {/* Timeline routine pills (today only) */}
          {routinesEnabled && dateStr === dateToString(new Date()) && (() => {
            const timelineRoutines = todayRoutines.filter(r => !r.isAllDay && r.startTime);
            if (timelineRoutines.length === 0) return null;

            // Compute side-by-side columns for overlapping routine chips
            const routineColumns = [];
            const sorted = [...timelineRoutines].sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
            sorted.forEach(r => {
              const rStart = timeToMinutes(r.startTime);
              const rEnd = rStart + r.duration;
              let placed = false;
              for (let c = 0; c < routineColumns.length; c++) {
                const lastInCol = routineColumns[c][routineColumns[c].length - 1];
                if (timeToMinutes(lastInCol.startTime) + lastInCol.duration <= rStart) {
                  routineColumns[c].push(r);
                  placed = true;
                  break;
                }
              }
              if (!placed) routineColumns.push([r]);
            });

            // Build a map from routine id to its column index
            const colMap = {};
            routineColumns.forEach((col, ci) => col.forEach(r => { colMap[r.id] = ci; }));

            // For each routine, compute max simultaneously active routines at any point in its span
            const overlapCount = {};
            timelineRoutines.forEach(r => {
              const rStart = timeToMinutes(r.startTime);
              const rEnd = rStart + r.duration;
              // Collect event points: r's own start + starts of any routine beginning within r's span
              const eventPoints = new Set([rStart]);
              timelineRoutines.forEach(other => {
                const oStart = timeToMinutes(other.startTime);
                if (oStart > rStart && oStart < rEnd) eventPoints.add(oStart);
              });
              // Max simultaneous active routines at any event point
              let maxCols = 0;
              eventPoints.forEach(t => {
                let count = 0;
                timelineRoutines.forEach(other => {
                  const oStart = timeToMinutes(other.startTime);
                  const oEnd = oStart + other.duration;
                  if (oStart <= t && oEnd > t) count++;
                });
                maxCols = Math.max(maxCols, count);
              });
              overlapCount[r.id] = maxCols;
            });

            const now = new Date();
            const nowMinutes = now.getHours() * 60 + now.getMinutes();

            return timelineRoutines.map(routine => {
              const { top, height } = calculateTaskPosition(routine);
              const colIdx = colMap[routine.id];
              const cols = overlapCount[routine.id];
              const widthPercent = cols > 1 ? `${100 / cols}%` : '100%';
              const leftPercent = cols > 1 ? `${(colIdx * 100) / cols}%` : '0%';
              const endMinutes = timeToMinutes(routine.startTime) + routine.duration;
              const isPast = endMinutes <= nowMinutes;

              return (
                <div
                  key={`routine-tl-${routine.id}`}
                  draggable={!isTablet}
                  onDragStart={!isTablet ? (e) => handleDragStart({ ...routine }, 'routine', e) : undefined}
                  onDragEnd={!isTablet ? handleDragEnd : undefined}
                  onDragOver={(e) => handleDragOver(e, date)}
                  onDrop={(e) => handleDropOnCalendar(e, date)}
                  className={`absolute pointer-events-auto ${isTablet ? 'cursor-default select-none' : 'cursor-move'} flex items-center justify-center ${isPast ? 'opacity-50' : ''}`}
                  style={{
                    top: `${top}px`,
                    height: `${Math.max(height, 27 * z)}px`,
                    left: `calc(${leftPercent} + 4px)`,
                    width: `calc(${widthPercent} - 8px)`,
                    ...(isTablet ? { touchAction: 'pan-y', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' } : {}),
                  }}
                >
                  {/* Teal cross lines — horizontal + vertical */}
                  <div className={`absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full ${darkMode ? 'bg-teal-700/80' : 'bg-teal-600/80'}`}></div>
                  <div className={`absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-1.5 rounded-full ${darkMode ? 'bg-teal-700/80' : 'bg-teal-600/80'}`}></div>
                  {/* Compact pill label centered */}
                  <span
                    className={`relative rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${darkMode ? 'bg-teal-700 text-teal-100' : 'bg-teal-600 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
                    onClick={() => toggleRoutineCompletion(routine.id)}
                    style={zoomed ? { zoom: z } : undefined}
                    {...(isTablet ? {
                      style: { touchAction: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none', ...(zoomed ? { zoom: z } : {}) },
                      onTouchStart: (e) => handleMobileTaskTouchStart(e, { ...routine, isRoutineDrag: true }, 'timeline'),
                      onTouchMove: (e) => handleMobileTaskTouchMove(e),
                      onTouchEnd: (e) => handleMobileTaskTouchEnd(e, routine.id, 'timeline'),
                    } : {})}
                  >{routine.name}</span>
                  {/* Desktop: Resize handle (drag) */}
                  {!isTablet && (
                    <div
                      className="absolute bottom-0 left-0 right-0 h-3 cursor-ns-resize flex justify-center items-center"
                      onMouseDown={(e) => handleRoutineResizeStart(routine, e)}
                      style={{ marginBottom: '-4px' }}
                    >
                      <div className="w-8 h-1 rounded-full bg-white"></div>
                    </div>
                  )}
                  {/* Tablet: Touch resize handle */}
                  {isTablet && (
                    <div
                      onTouchStart={(e) => handleTouchRoutineResizeStart(routine, e)}
                      className="absolute bottom-0 left-1/3 right-1/3 h-3 hover:bg-white/20 active:bg-white/20 flex items-center justify-center select-none"
                      style={{ marginBottom: '-4px', touchAction: 'none', WebkitTouchCallout: 'none' }}
                    >
                      <div className="w-12 h-1 bg-white rounded-full"></div>
                    </div>
                  )}
                </div>
              );
            });
          })()}
          </div>{/* end task+routine layer */}

          {/* Hover preview line - shows where a new task would start */}
          {hoverPreviewTime && !draggedTask && !isResizing && hoverPreviewDate && dateToString(hoverPreviewDate) === dateStr && (
            <div
              className="absolute left-0 right-0 pointer-events-none z-30"
              style={{
                top: `${minutesToPosition(timeToMinutes(hoverPreviewTime))}px`
              }}
            >
              <div className="absolute left-0 right-12 h-0.5 bg-blue-400/60"></div>
              <div className="absolute right-1 bg-blue-500/80 text-white text-xs px-1.5 py-0.5 rounded -translate-y-1/2" style={zoomed ? { zoom: z } : undefined}>
                {formatTime(hoverPreviewTime)}
              </div>
            </div>
          )}

          {/* Drag preview - the block the task becomes at the cursor's time (#2277) */}
          {dragPreviewTime && draggedTask && dragPreviewDate && dateToString(dragPreviewDate) === dateStr && (() => {
            const block = dragBlockRange(timeToMinutes(dragPreviewTime), draggedTask.duration);
            if (!block) return null;
            // Placed as calculateTaskPosition places a card. minutesToPosition
            // reads hour rows 0-23, so the end of the day is read at the bottom
            // of the last row rather than past it.
            const top = Math.round(minutesToPosition(block.startMinute));
            const bottom = Math.round(minutesToPosition(Math.min(block.endMinute, 24 * 60 - 0.001)));
            return (
              <DragBlockPreview
                top={top}
                height={bottom - top - 1}
                label={<>{formatTime(block.startTime)}–{formatTime(block.endTime)}{block.endsNextDay && <NextDayMark />}</>}
                darkMode={darkMode}
              />
            );
          })()}

          {/* The same preview's part past midnight, when it would carry onto
              this date: the dropped task continues here (#2278). */}
          {dragPreviewTime && draggedTask && dragPreviewDate && (() => {
            const spill = dragPreviewSpillFor(
              dragBlockRange(timeToMinutes(dragPreviewTime), draggedTask.duration),
              dateToString(dragPreviewDate), dateStr,
            );
            if (!spill) return null;
            const top = Math.round(minutesToPosition(0));
            const bottom = Math.round(minutesToPosition(Math.min(spill, 24 * 60 - 0.001)));
            return <DragBlockPreview top={top} height={bottom - top - 1} label="" darkMode={darkMode} showStart={false} />;
          })()}

          {/* Tablet touch drag preview - hover bar style */}
          {isTablet && mobileDragPreviewTime && mobileDragPreviewTime !== 'all-day' && mobileDragTaskIdState && mobileDragPreviewDate === dateStr && (() => {
            const dragMinutes = timeToMinutes(mobileDragPreviewTime);
            const dragTop = Math.round(minutesToPosition(dragMinutes));
            return (
              <div
                className="absolute left-0 right-0 pointer-events-none z-20"
                style={{ top: `${dragTop}px` }}
              >
                <div className="relative">
                  <div className={`absolute bottom-0.5 right-0 px-1.5 py-0.5 rounded text-[10px] font-bold ${darkMode ? 'bg-blue-500 text-white' : 'bg-blue-600 text-white'}`}>
                    {formatTime(mobileDragPreviewTime)}
                  </div>
                  <div className="h-0.5 bg-blue-500"></div>
                </div>
              </div>
            );
          })()}
        </div>
      );
    })}
  </div>
</div>
  );
};

export default TimeGrid;
