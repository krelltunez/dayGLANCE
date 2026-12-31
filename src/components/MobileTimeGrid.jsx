import React from 'react';
import NowLineMarker from './NowLineMarker.jsx';
import {
  Check, Clock, FileText, GripVertical, Inbox, MoreHorizontal, RefreshCw,
  Settings, SkipForward, Trash2,
} from 'lucide-react';
import { isNativeAndroid } from '../native.js';
import { renderTitle, hasNotesOrSubtasks, isLinkOnlyTask, openNoteAction, NoteIcon, isTaskLinkOnlyTask } from '../utils/textFormatting.jsx';
import { dateToString, extractWikilinks } from '../utils/taskUtils.js';
import { isHeldByTaskCalendar } from '../utils/taskCalendarItems.js';
import { formatTaskDuration } from '../utils/formatDuration.js';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import DayWindowMarkers from './DayWindowMarkers.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { getHGBarsForDate } from '../hooks/useHyperGlance.js';
import HyperGlanceBar from './HyperGlanceBar.jsx';
import PastDoCard from './jobo/PastDoCard.jsx';
import MissedCard from './MissedTask.jsx';
import useMissedRows from '../hooks/useMissedRows.js';
import { useTranslation } from 'react-i18next';
import { MOBILE_HOUR_GUTTER_W } from '../constants/timeline.js';
import ContinuationCard from './ContinuationCard.jsx';
import TaskEnergyMarker from './TaskEnergyMarker.jsx';
import CardSubtasks from './CardSubtasks.jsx';
import { MOBILE_PROJECT_LINE_MIN_PX, mobileCardReservedPx } from '../utils/cardSubtasks.js';
import { cardShowsSubtasks, cardTitleClamp, mobileCardTitleLines, mobileTitleExtraPx } from '../utils/cardTitle.js';
import { overnightSpillMinutes } from '@glance-apps/agenda-core';
import { continuationLayoutRow } from '../utils/continuations.js';
import TimeLeft from './TimeLeft.jsx';
import EventPlace from './EventPlace.jsx';
import useStickyHeadHeight from '../hooks/useStickyHeadHeight.js';
import EventRail from './EventRail.jsx';
import SkippedEventOverlay from './SkippedEventOverlay.jsx';
import { frameBandLabel } from '../utils/busyFrames.js';
import { frameBandBackground, frameColorBorder } from '../utils/colorUtils.js';

/**
 * The phone's timeline. JOBO on the phone (slice 8, docs/jobo-mobile.md)
 * draws its Plan side with it: the full timeline when Plan is the wide side,
 * and with `barsMode` when it is the narrow lane. Then the hour rows and the
 * now line stay, and `barsOverlay` (each task as a bar at its time) takes the
 * place of the cards; the lane is one tap target, `onLaneTap`, and nothing in
 * it adds, drags or opens a task.
 *
 * Like DAY's column, it reads the day's display (JOBO slice 6): a past day,
 * and today up to the NOW line, show the recorded Do as striped read-only
 * cards. `planOnly` keeps to the plan, for JOBO's own Plan side.
 *
 * `gutterW` is the hour column's width: the phone's 48px unless the caller
 * passes another (JOBO on the upright tablet takes the tablet's 64px).
 */
const MobileTimeGrid = ({ barsMode = false, barsOverlay = null, onLaneTap, planOnly = false, gutterW = MOBILE_HOUR_GUTTER_W }) => {
  const { t } = useTranslation();
  const {
    visibleDates, hours,
    calendarRef, timeGridRef, currentTimeRef, mobileDateHeaderRef,
    longPressTimerRef, longPressTriggeredRef,
    darkMode, use24HourClock,
    borderClass, textSecondary,
    tasks, setTasks,
    taskWidths,
    expandedNotesTaskId, setExpandedNotesTaskId,
    expandedTaskMenu, setExpandedTaskMenu,
    taskContextMenu, setTaskContextMenu,
    setTimelineContextMenu,
    isEventSkipped,
    hoverPreviewTime, hoverPreviewDate,
    setHoverPreviewTime, setHoverPreviewDate,
    draggedTask,
    mobileDragPreviewTime, mobileDragPreviewDate, mobileDragTaskIdState,
    currentTimeTop,
    setTaskRef,
    handleDragOver, handleDropOnCalendar,
    handleCalendarMouseMove, handleCalendarMouseLeave,
    handleMobileTaskTouchStart, handleMobileTaskTouchMove, handleMobileTaskTouchEnd,
    handleTouchResizeStart, handleTouchRoutineResizeStart,
    openNewTaskAtTime,
    toggleComplete,
    postponeTask,
    formatTime, timeToMinutes,
    getTasksForDate, getCalendarTasksForDate, getDayDisplayForDate, getContinuationsForDate,
    getTaskCalendarStyle,
    minutesToPosition, positionToMinutes,
    calculateTaskPosition, calculateConflictPosition,
    getTimeFromCursorPosition,
    setInboxProjectFilter, setInboxPriorityFilter, setHideCompletedInbox,
    setHideProjectTasksInbox, setHideStandaloneTasksInbox,
    updateTaskNotes, addSubtask, toggleSubtask, deleteSubtask, updateSubtaskTitle,
    showCardSubtasks,
  } = useDayPlannerCtx();
  const missed = useMissedRows();
  const { loadWikiNote, saveWikiNote, openInObsidian } = useSyncCtx();
  const {
    projects,
    hgVisibleProjects,
    projectFilter, setProjectFilter,
    routinesEnabled, todayRoutines, routineCompletions, toggleRoutineCompletion,
    goalsProjectsEnabled,
    getFrameInstancesForDate,
    computeAvailableSlots,
    setFrameContextMenu,
    aiConfig, aiSubtasksLoadingForTask, generateAISubtasks,
  } = useFeaturesCtx();

  // JOBO has a row of its own under the date header, and sets the height itself.
  const headHeight = useStickyHeadHeight(mobileDateHeaderRef);

  return (
<div ref={timeGridRef} className="relative" style={planOnly ? undefined : { '--timeline-head': `${headHeight}px` }}>
  {hours.map((hour, index) => (
    <div key={hour} className="relative">
      <div className={`flex border-b ${index === 0 ? `border-t` : ''} ${borderClass} ${index % 2 === 1 ? (darkMode ? 'bg-white/[0.04]' : 'bg-stone-100/50') : ''}`}>
        <div className={`flex-shrink-0 px-1 py-1 text-xs ${textSecondary} border-r ${borderClass} text-center ${!darkMode ? 'bg-stone-100/80' : ''}`} style={{ width: gutterW }}>
          {use24HourClock
            ? `${hour.toString().padStart(2, '0')}:00`
            : <>{hour === 0 ? 12 : hour > 12 ? hour - 12 : hour}<span className="text-[9px] ml-0.5">{hour >= 12
              ? t('common.pm', { defaultValue: 'PM' })
              : t('common.am', { defaultValue: 'AM' })}</span></>
          }
        </div>
        {visibleDates.map((date, idx) => (
          <div
            key={dateToString(date)}
            data-ctx-menu
            className={`flex-1 relative h-40 calendar-slot ${idx > 0 ? `border-l ${borderClass}` : ''}`}
            data-date={dateToString(date)}
            onClick={(e) => {
              if (barsMode) return;
              if (e.target.classList.contains('calendar-slot')) {
                const time = getTimeFromCursorPosition(e);
                setHoverPreviewTime(time);
                setHoverPreviewDate(date);
              }
            }}
            onContextMenu={(e) => {
              if (barsMode || !e.target.classList.contains('calendar-slot')) return;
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
      {/* Half-hour dashed line */}
      <div className="absolute left-0 right-0 pointer-events-none" style={{ top: '80px' }}>
        <div className={`flex border-b border-dashed ${borderClass} opacity-50`}>
          <div className="flex-shrink-0" style={{ width: gutterW }}></div>
          {visibleDates.map((date, idx) => (
            <div key={dateToString(date)} className={`flex-1 ${idx > 0 ? `border-l ${borderClass}` : ''}`}></div>
          ))}
        </div>
      </div>
    </div>
  ))}

  {/* Task overlays */}
  <div className="absolute top-0 right-0 bottom-0 pointer-events-none flex" style={{ left: gutterW }}>
    {visibleDates.map((date, dayIndex) => {
      const dateStr = dateToString(date);
      const isDateToday = dateStr === dateToString(new Date());
      if (barsMode) {
        return (
          <div
            key={dateStr}
            data-date-column={dateStr}
            data-jobo-bars-lane="plan"
            role="button"
            tabIndex={0}
            className={`flex-1 relative pointer-events-auto cursor-pointer ${dayIndex > 0 ? `border-l ${borderClass}` : ''}`}
            onClick={onLaneTap}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onLaneTap?.(e); } }}
          >
            {isDateToday && (
              <div className="absolute left-0 right-0 pointer-events-none z-10" style={{ top: `${currentTimeTop}px` }}>
                {/* The cards' now line without its dot, centred the same way,
                    so the two sides' lines meet. */}
                <NowLineMarker dot="spacer" />
              </div>
            )}
            {barsOverlay}
          </div>
        );
      }
      const readDay = !planOnly && typeof getDayDisplayForDate === 'function' ? getDayDisplayForDate : (getCalendarTasksForDate || getTasksForDate);
      // The tasks missed that day are drawn among them (#2261).
      const dayTasks = [
        ...readDay(date).filter(t => !t.isAllDay && !t.isExample && (!projectFilter || t.projectId === projectFilter)),
        ...missed.timedOn(date),
      ];
      // The previous date's tasks running past midnight (#2278): drawn here
      // from 00:00, packed with this date's cards, not among its tasks.
      const continuations = [
        ...(getContinuationsForDate ? getContinuationsForDate(date, true, { asPlanned: planOnly }) : [])
          .filter(c => !c.task.isExample && (!projectFilter || c.task.projectId === projectFilter)),
        ...missed.continuationsOn(date),
      ];
      const layoutTasks = continuations.length ? [...dayTasks, ...continuations.map(continuationLayoutRow)] : dayTasks;
      const frameInstances = getFrameInstancesForDate(date);
      const hgBars = getHGBarsForDate(hgVisibleProjects, dateStr, isDateToday ? new Date().getHours() * 60 + new Date().getMinutes() : undefined);
      const hasBars = hgBars.length > 0;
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
            const border = frameColorBorder(frame.color, darkMode);
            const availableSlots = computeAvailableSlots(frame, date);
            return (
              <div key={frame.frameId}>
                <div
                  data-ctx-menu
                  data-frame-band={frame.frameId}
                  data-frame-busy={frame.busy || undefined}
                  className="absolute left-0 right-0 rounded-sm pointer-events-auto select-none"
                  style={{
                    top: `${top}px`,
                    height: `${height}px`,
                    background: frameBandBackground(frame, darkMode),
                    borderLeft: `2px solid ${border}`,
                  }}
                  onContextMenu={(e) => { e.preventDefault(); setFrameContextMenu({ x: e.clientX, y: e.clientY, frameId: frame.frameId, dateStr }); }}
                  onDragOver={(e) => handleDragOver(e, date)}
                  onDrop={(e) => handleDropOnCalendar(e, date)}
                  onMouseMove={(e) => handleCalendarMouseMove(e, date, true)}
                  onMouseLeave={handleCalendarMouseLeave}
                  onClick={(e) => openNewTaskAtTime(e, date, true)}
                >
                  <span className="absolute top-0.5 left-1 text-[9px] font-medium pointer-events-none select-none" style={{ color: border }}>
                    {frameBandLabel(frame, t)}
                  </span>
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
                      className="absolute left-0.5 right-0.5 rounded pointer-events-none"
                      style={{
                        top: `${slotTop}px`,
                        height: `${slotHeight}px`,
                        border: `1.5px dashed ${border}`,
                        opacity: 0.5,
                      }}
                    />
                  );
                })}
              </div>
            );
          })}

          {/* Current time line */}
          {isDateToday && (
            <div
              className="absolute left-0 right-0 pointer-events-none z-10"
              style={{ top: `${currentTimeTop}px` }}
            >
              <NowLineMarker />
            </div>
          )}

          {/* Mobile drag time preview */}
          {mobileDragPreviewTime && mobileDragPreviewTime !== 'all-day' && (!mobileDragPreviewDate || mobileDragPreviewDate === dateStr) && (() => {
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

          {/* Hover preview line - shows selected time for new task via FAB */}
          {hoverPreviewTime && !draggedTask && hoverPreviewDate && dateToString(hoverPreviewDate) === dateStr && (
            <div
              className="absolute left-0 right-0 pointer-events-none z-30"
              style={{
                top: `${minutesToPosition(timeToMinutes(hoverPreviewTime))}px`
              }}
            >
              <div className="absolute left-0 right-12 h-0.5 bg-blue-400/60"></div>
              <div className="absolute right-1 bg-blue-500/80 text-white text-xs px-1.5 py-0.5 rounded -translate-y-1/2">
                {formatTime(hoverPreviewTime)}
              </div>
            </div>
          )}

          {/* HyperGLANCE project bars (left half of column) */}
          {hasBars && (
            <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: 0, width: '50%' }}>
              {hgBars.map(bar => (
                <HyperGlanceBar key={bar.project.id} {...bar} />
              ))}
            </div>
          )}

          {/* Task + routine layer — full width; individual tasks shift right if they overlap an HG bar */}
          <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: 0, right: 0 }}>
          {/* Task blocks */}
          {dayTasks.map(task => {
            const { top, height } = calculateTaskPosition(task);
            // A recorded Do: the striped read-only card, which shows its
            // details and "Open in JOBO" on a tap. No drag, swipe or menu.
            // A missed task (#2261) likewise, with its panel.
            if (task.joboDo || task.missed) {
              const pos = calculateConflictPosition(task, layoutTasks);
              const ReadOnlyCard = task.missed ? MissedCard : PastDoCard;
              return (
                <ReadOnlyCard
                  key={task.id}
                  item={task}
                  showTime={height > 40}
                  style={{
                    top: `${top}px`, height: `${height}px`, minHeight: '27px',
                    left: pos.left, right: pos.right, width: pos.width ?? undefined,
                  }}
                />
              );
            }
            const taskCalendarStyle = getTaskCalendarStyle(task, darkMode);
            const mobileCalendarStyle = taskCalendarStyle;
            const isRecurring = typeof task.id === 'string' && task.id.startsWith('recurring-');
            const isImported = task.imported;
            const isCalendarEvent = task.imported && !task.isTaskCalendar;
            const eventSkipped = isCalendarEvent && !!isEventSkipped?.(task);
            const isPastEvent = isCalendarEvent && isDateToday && (timeToMinutes(task.startTime) + task.duration) <= (new Date().getHours() * 60 + new Date().getMinutes());
            const _nowMin = new Date().getHours() * 60 + new Date().getMinutes();
            const _taskStart = timeToMinutes(task.startTime || '0:00');
            const isCurrentTask = isDateToday && !task.isAllDay && !task.completed && !isCalendarEvent && _nowMin >= _taskStart && _nowMin < _taskStart + (task.duration || 0);
            const isConflicted = !task.isAllDay && dayTasks.some(other => {
              if (other.id === task.id || other.isAllDay || other.completed || other.missed) return false;
              const s1 = timeToMinutes(task.startTime), e1 = s1 + task.duration;
              const s2 = timeToMinutes(other.startTime), e2 = s2 + other.duration;
              return s1 < e2 && e1 > s2;
            });
            const conflictPos = calculateConflictPosition(task, layoutTasks);
            // Clipped at 24:00; its piece on the next date holds the end (#2278).
            const runsPastMidnight = overnightSpillMinutes(task) > 0;

            // Layout tiers (matching desktop logic)
            const isMicroHeight = height <= 40;
            // The project has a line of its own over the time where both fit; on a
            // shorter card they share one.
            const projectOnOwnLine = height >= MOBILE_PROJECT_LINE_MIN_PX;
            const timeBesideProject = height >= 55 && !projectOnOwnLine;
            const listsSubtasks = showCardSubtasks !== false && task.subtasks?.length > 0;
            const taskWidth = taskWidths[task.id];
            const isMeasured = taskWidth !== undefined;
            const isNarrowWidth = taskWidth < 180;
            // A long title (#2368): wrapped onto the lines a tall card has
            // room for, up to four, or two over subtasks that all still fit
            // (wide cards only), and not on a card too narrow to wrap words
            // whole (utils/cardTitle.js).
            const titleLines = mobileCardTitleLines({
              height,
              width: taskWidth,
              hasProjectRow: goalsProjectsEnabled && !!task.projectId && projects.some(p => p.id === task.projectId),
              subtasks: !isNarrowWidth && cardShowsSubtasks(task, showCardSubtasks) ? task.subtasks : null,
            });
            const titleClamp = cardTitleClamp(titleLines);
            const titleWraps = titleLines > 1;

            // Mobile action buttons component
            const MobileActionButtons = ({ inMenu = false }) => (
              <>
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
                  onTouchStart={(e) => {
                    e.stopPropagation();
                    if (isLinkOnlyTask(task)) {
                      longPressTriggeredRef.current = false;
                      longPressTimerRef.current = setTimeout(() => {
                        longPressTriggeredRef.current = true;
                        setExpandedNotesTaskId(prev => prev === task.id ? null : task.id);
                      }, 500);
                    }
                  }}
                  onTouchEnd={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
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
                  className={`notes-toggle-button hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''} ${hasNotesOrSubtasks(task) || extractWikilinks(task.title).length > 0 ? '' : 'opacity-40'}`}
                >
                  <NoteIcon task={task} size={14} />
                  {inMenu && <span className="text-xs">{isTaskLinkOnlyTask(task) ? t('task.openLinkedTask') : isLinkOnlyTask(task) ? t('task.openLink') : t('task.notes')}</span>}
                </button>
                {task.recurrenceType !== 'daily' && (
                  <button
                    onClick={(e) => { e.stopPropagation(); postponeTask(task.id); }}
                    className={`hover:bg-white/20 rounded p-1 transition-colors ${inMenu ? 'flex items-center gap-2 w-full' : ''}`}
                    title={t('sched.postponeTomorrow')}
                  >
                    <SkipForward size={14} />
                    {inMenu && <span className="text-xs">{t('common.postpone')}</span>}
                  </button>
                )}
              </>
            );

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
                    isRecurring: !!isRecurring,
                    isImported: !!isImported,
                    isAllDay: !!task.isAllDay,
                    dateStr,
                  });
                }}
                className={`absolute pointer-events-auto ${(task.completed && (!isImported || task.isTaskCalendar)) || isPastEvent ? 'opacity-50' : ''} ${mobileDragTaskIdState === task.id ? 'scale-105 shadow-2xl z-40' : ''} ${isCurrentTask ? 'current-task-pulse' : ''}`}
                style={{
                  top: `${top}px`,
                  height: `${height}px`,
                  minHeight: isMicroHeight ? '27px' : '39px',
                  ...(taskOverlapsHG(task)
                    ? { left: '50%', right: 0, width: undefined }
                    : { left: conflictPos.left, right: conflictPos.right, width: conflictPos.width }),
                  visibility: isMeasured ? 'visible' : 'hidden',
                  transition: mobileDragTaskIdState === task.id ? 'transform 0.15s, box-shadow 0.15s' : undefined,
                }}
              >
                {/* Swipe action strips - outside flex wrapper so they stay stationary */}
                {(!task.imported || !!task.nativeEventId) && (
                  <>
                    {!task.imported && (
                      <div data-swipe-strip="right" style={{ display: 'none' }} className={`absolute inset-0 ${typeof task.id === 'string' && task.id.startsWith('recurring-') ? (darkMode ? 'bg-red-900/80 text-red-300' : 'bg-red-100 text-red-600') : (darkMode ? 'bg-blue-900/80 text-blue-300' : 'bg-blue-100 text-blue-600')} rounded-lg flex items-center pl-3 text-xs font-medium`}>
                        {typeof task.id === 'string' && task.id.startsWith('recurring-') ? (
                          <><Trash2 size={14} className="mr-1" />{t('common.delete')}</>
                        ) : (
                          <><Inbox size={14} className="mr-1" />{t('settings.inbox')}</>
                        )}
                      </div>
                    )}
                    <div data-swipe-strip="left" style={{ display: 'none' }} className={`absolute inset-0 ${darkMode ? 'bg-amber-900/80 text-amber-300' : 'bg-amber-100 text-amber-600'} rounded-lg flex items-center justify-end pr-3 text-xs font-medium`}>
                      {t('common.edit')}<Settings size={14} className="ml-1" />
                    </div>
                  </>
                )}
                <div data-swipe-container className="flex h-full items-start">
                {/* Protruding drag tab — shown for own tasks, file-imported tasks, and native calendar events
                    (not on an event drawn as a rail, #2554: the strip is narrower than the tab; nor on
                    a skipped event: a drag would move its start, which its skip is keyed on) */}
                {(!isImported || task.isTaskCalendar || !!task.nativeEventId) && !isHeldByTaskCalendar(task) && !conflictPos.rail && !eventSkipped && (
                  <div
                    data-drag-handle
                    className={`${task.isTaskCalendar ? '' : task.color || ''} rounded-l-lg flex items-center pl-px cursor-grab active:opacity-70 text-white/70 flex-shrink-0 card-tab`}
                    style={{ width: '20px', height: '24px', marginTop: '3px', marginRight: '-8px', touchAction: 'none', zIndex: 10, ...(task.isTaskCalendar ? { backgroundColor: darkMode ? '#4b5563' : '#6b7280' } : !task.color && task.nativeCalendarColor ? { backgroundColor: task.nativeCalendarColor } : {}) }}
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
                <div className={`flex-1 min-w-0 h-full rounded-lg ${expandedTaskMenu === task.id ? 'overflow-visible z-30' : 'clip-box'}`}>
                {/* Task content with swipe + drag touch handlers */}
                <div
                  className={`relative h-full select-none ${task.isTaskCalendar ? '' : task.color} rounded-lg shadow-sm ${task.isTaskCalendar ? '' : 'border border-white/20'}`}
                  style={{ touchAction: 'pan-y', ...mobileCalendarStyle }}
                  onTouchStart={(e) => handleMobileTaskTouchStart(e, task, 'timeline')}
                  onTouchMove={(e) => handleMobileTaskTouchMove(e)}
                  onTouchEnd={(e) => handleMobileTaskTouchEnd(e, task.id, 'timeline')}
                >
                {/* Flex wrapper: content fills full width */}
                <div className="flex h-full">
                <div className="flex-1 min-w-0 h-full">
                {isCalendarEvent && conflictPos.rail ? (
                  // An event a task overlaps is a rail: its name down the strip (#2554).
                  <EventRail task={task} />
                ) : isCalendarEvent ? (
                  <div data-card-head className="card-head px-2 py-1 text-white">
                    <div className="flex items-start gap-1 min-w-0">
                      <span className={`text-sm font-semibold truncate flex-1 min-w-0 leading-tight ${isEventSkipped?.(task) ? 'line-through' : ''}`}>
                        {renderTitle(task.title)}
                      </span>
                      <div className="flex items-center gap-0.5 flex-shrink-0 mt-0.5">
                        {(task.notes) && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedNotesTaskId(prev => prev === task.id ? null : task.id);
                            }}
                            className="notes-toggle-button hover:bg-white/20 rounded p-0.5 transition-colors"
                            title={t('task.viewEditDescription', { defaultValue: 'View/edit description' })}
                          >
                            <FileText size={11} />
                          </button>
                        )}
                        {/* Beside the title only where there is no second line. */}
                        {!isNarrowWidth && height <= 42 && (
                          <div className="text-xs opacity-90 whitespace-nowrap flex items-center gap-1 ml-1">
                            <Clock size={10} />
                            {formatTime(task.startTime)} • {formatTaskDuration(task.duration, t)}
                          </div>
                        )}
                      </div>
                    </div>
                    {/* The time under the title, as on a task, then the
                        calendar and location: a phone has no room for them
                        beside the title. */}
                    {height > 42 && <div className="text-xs text-white/80 mt-0.5 truncate">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div>}
                    {height >= 58 && <EventPlace task={task} className="mt-0.5 text-white/75 text-[10px]" />}
                  </div>
                ) : isImported ? (
                  <div data-card-head className="card-head px-2 py-1.5 flex items-start gap-1.5 text-white">
                    <button
                      onClick={() => toggleComplete(task.id)}
                      className={`rounded flex-shrink-0 ${task.completed ? 'bg-white/40' : 'bg-white/20'} border-2 border-white w-3.5 h-3.5 flex items-center justify-center`}
                    >
                      {task.completed && <Check size={8} strokeWidth={3} />}
                    </button>
                    <span className={`text-sm font-bold truncate flex-1 min-w-0 ${task.completed ? 'line-through' : ''}`}>
                      {renderTitle(task.title)}
                    </span>
                    {!isNarrowWidth && (
                      <div className="text-xs opacity-90 whitespace-nowrap flex-shrink-0 flex items-center gap-1">
                        <Clock size={10} />
                        {formatTime(task.startTime)} • {formatTaskDuration(task.duration, t)}
                      </div>
                    )}
                  </div>
                ) : isNarrowWidth ? (
                  /* NARROW: overflow menu + checkbox + title */
                  <div data-card-head className={`card-head px-2 py-1 text-white ${expandedTaskMenu === task.id ? 'z-20' : ''}`}>
                    <button
                      onClick={() => setExpandedTaskMenu(expandedTaskMenu === task.id ? null : task.id)}
                      className="task-menu-container absolute top-0.5 right-0.5 hover:bg-white/20 rounded p-0.5 transition-colors z-10"
                    >
                      <MoreHorizontal size={14} />
                      {expandedTaskMenu === task.id && (
                        <div className="task-menu-container absolute top-full right-0 mt-1 bg-white dark:bg-gray-800 rounded-lg p-1 z-30 shadow-xl border border-stone-300 dark:border-gray-700 min-w-[100px] text-gray-800 dark:text-white">
                          <MobileActionButtons inMenu={true} />
                        </div>
                      )}
                    </button>
                    <div className={`flex ${titleWraps ? 'items-start' : 'items-center'} gap-1 pr-6`}>
                      <button
                        onClick={() => toggleComplete(task.id)}
                        className={`rounded flex-shrink-0 ${task.completed ? 'bg-white/40' : 'bg-white/20'} border-2 border-white w-4 h-4 flex items-center justify-center`}
                      >
                        {task.completed && <Check size={10} strokeWidth={3} />}
                      </button>
                      {isRecurring && <RefreshCw size={10} className="flex-shrink-0 opacity-60" />}
                      <span className={`text-sm font-medium ${titleClamp.className} min-w-0 ${task.completed ? 'line-through' : ''}`} style={titleClamp.style} data-title-lines={titleLines}>
                        {renderTitle(task.title)}
                      </span>
                      {/* Energy (#2331): shown, not set, on a phone; the long-press menu sets it. */}
                      <TaskEnergyMarker task={task} size={11} readOnly />
                    </div>
                    {goalsProjectsEnabled && task.projectId ? (() => {
                      const proj = projects.find(p => p.id === task.projectId);
                      if (!proj) return height >= 55 ? <div className="text-xs text-white/70 mt-0.5">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div> : null;
                      return (
                        <>
                        <div className="flex items-center gap-1 flex-wrap mt-0.5">
                          <button
                            onClick={(e) => { e.stopPropagation(); const next = projectFilter === task.projectId ? null : task.projectId; setProjectFilter(next); setInboxProjectFilter(next ? [next] : []); if (next) { setInboxPriorityFilter(0); setHideCompletedInbox(false); setHideProjectTasksInbox(false); setHideStandaloneTasksInbox(true); } else { setHideProjectTasksInbox(true); setHideStandaloneTasksInbox(false); } }}
                            className={`truncate max-w-full text-[10px] px-1.5 py-0.5 rounded-full bg-white/25 active:bg-white/40 text-white font-medium transition-colors ${projectFilter === task.projectId ? 'ring-1 ring-white/60' : ''}`}
                            title={projectFilter === task.projectId
                              ? t('sched.clearProjectFilter')
                              : t('sched.filterProject', { project: proj.title, defaultValue: 'Filter: {{project}}' })}
                          >
                            {proj.title}
                          </button>
                          {timeBesideProject && <span className="text-xs text-white/70">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></span>}
                        </div>
                        {projectOnOwnLine && <div className="text-xs text-white/70 mt-0.5">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div>}
                        </>
                      );
                    })() : height >= 55 ? (
                      <div className="text-xs text-white/70 mt-0.5">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div>
                    ) : null}
                  </div>
                ) : (
                  /* WIDE: checkbox + title + action buttons + time row */
                  <div className={`h-full px-2 py-1 flex flex-col text-white ${listsSubtasks ? 'isolate' : ''}`}>
                    {/* Subtasks pass under it (TimelineTaskCardContent). */}
                    <div data-card-head className={`card-head -mt-1 pt-1 flex-shrink-0 min-w-0 ${listsSubtasks ? `z-10 -mx-2 px-2 rounded-t-lg ${task.color || ''}` : ''}`}>
                    <div className={`flex ${titleWraps ? 'items-start' : 'items-center'} justify-between gap-1`}>
                      <div className={`flex ${titleWraps ? 'items-start' : 'items-center'} gap-1.5 min-w-0 flex-1`}>
                        <button
                          onClick={() => toggleComplete(task.id)}
                          className={`rounded flex-shrink-0 ${task.completed ? 'bg-white/40' : 'bg-white/20'} border-2 border-white w-4 h-4 flex items-center justify-center`}
                        >
                          {task.completed && <Check size={10} strokeWidth={3} />}
                        </button>
                        {isRecurring && <RefreshCw size={10} className="flex-shrink-0 opacity-60" />}
                        <span className={`text-sm font-medium ${titleClamp.className} min-w-0 ${task.completed ? 'line-through' : ''}`} style={titleClamp.style} data-title-lines={titleLines}>
                          {renderTitle(task.title)}
                        </span>
                        <TaskEnergyMarker task={task} size={11} readOnly />
                      </div>
                      <div className="flex items-center gap-0.5 flex-shrink-0">
                        <MobileActionButtons />
                      </div>
                    </div>
                    {goalsProjectsEnabled && task.projectId ? (() => {
                      const proj = projects.find(p => p.id === task.projectId);
                      if (!proj) return height >= 55 ? <div className="text-xs text-white/70 mt-0.5">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div> : null;
                      return (
                        <>
                        <div className="flex items-center gap-1 mt-0.5 min-w-0">
                          <button
                            onClick={(e) => { e.stopPropagation(); const next = projectFilter === task.projectId ? null : task.projectId; setProjectFilter(next); setInboxProjectFilter(next ? [next] : []); if (next) { setInboxPriorityFilter(0); setHideCompletedInbox(false); setHideProjectTasksInbox(false); setHideStandaloneTasksInbox(true); } else { setHideProjectTasksInbox(true); setHideStandaloneTasksInbox(false); } }}
                            className={`truncate min-w-0 text-[10px] px-1.5 py-0.5 rounded-full bg-white/25 active:bg-white/40 text-white font-medium transition-colors ${projectFilter === task.projectId ? 'ring-1 ring-white/60' : ''}`}
                            title={projectFilter === task.projectId
                              ? t('sched.clearProjectFilter')
                              : t('sched.filterProject', { project: proj.title, defaultValue: 'Filter: {{project}}' })}
                          >
                            {proj.title}
                          </button>
                          {timeBesideProject && <span className="text-xs text-white/70 whitespace-nowrap flex-shrink-0">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></span>}
                        </div>
                        {projectOnOwnLine && <div className="text-xs text-white/70 mt-0.5">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div>}
                        </>
                      );
                    })() : height >= 55 ? (
                      <div className="text-xs text-white/70 mt-0.5">{formatTime(task.startTime)} · {formatTaskDuration(task.duration, t)}<TimeLeft task={task} /></div>
                    ) : null}
                    </div>
                    {/* Subtasks, as many as the card has room for (wide cards
                        only; a repeating task's are ticked per occurrence). */}
                    {listsSubtasks && (
                      <CardSubtasks
                        task={task}
                        height={height}
                        reservedPx={mobileCardReservedPx({
                          height,
                          hasProjectRow: goalsProjectsEnabled && !!task.projectId && projects.some(p => p.id === task.projectId),
                        }) + mobileTitleExtraPx(titleLines)}
                        onToggle={(subtaskId) => toggleSubtask(task.id, subtaskId, false)}
                        onMore={() => setExpandedNotesTaskId(task.id)}
                      />
                    )}
                  </div>
                )}
                {/* A skipped event, as a card or a rail (#2554): over the title. */}
                {isCalendarEvent && <SkippedEventOverlay task={task} />}
                </div>{/* end content */}
                </div>{/* end flex wrapper */}
                </div>{/* end swipe content */}
                </div>{/* end inner overflow container */}
                </div>{/* end data-swipe-container flex */}
                {runsPastMidnight && (
                  <div data-continues-next-day="" className="absolute bottom-0 left-0 right-0 border-b-2 border-dashed border-white/60 pointer-events-none" />
                )}
                {/* Touch resize handle at bottom (on the next date's piece
                    when the task runs past midnight) */}
                {(!isImported || (isCalendarEvent && task.nativeEventId)) && !runsPastMidnight && !conflictPos.rail && (
                  <div
                    data-resize-handle="bottom"
                    onTouchStart={(e) => handleTouchResizeStart(task, e)}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    className="absolute bottom-0 left-1/3 right-1/3 h-3 hover:bg-white/20 active:bg-white/20 flex items-center justify-center select-none"
                    style={{ marginBottom: '-4px', touchAction: 'none', zIndex: 10, WebkitTouchCallout: 'none' }}
                  >
                    <div className="w-12 h-1 bg-white rounded-full"></div>
                  </div>
                )}
              </div>
              );
            })}

          {/* The previous night's tasks, from midnight (#2278): a tap opens
              the task, the checkbox completes it, the tab drags the whole
              task, the bottom edge resizes its end. */}
          {continuations.map(c => {
            const { top, height } = calculateTaskPosition({ startTime: '00:00', duration: c.minutes });
            const pos = calculateConflictPosition(continuationLayoutRow(c), layoutTasks);
            if (c.task.missed) {
              return (
                <MissedCard key={`continuation-${c.task.id}`} item={c.task} continued showTime={height > 40}
                  style={{ top: `${top}px`, height: `${height}px`, minHeight: '27px', left: pos.left, right: pos.right, width: pos.width ?? undefined }} />
              );
            }
            return (
              <ContinuationCard
                key={`continuation-${c.task.id}`}
                continuation={c}
                dateStr={dateStr}
                top={top}
                height={height}
                positionStyle={{ left: pos.left, right: pos.right, width: pos.width ?? undefined }}
                rail={!!pos.rail}
                variant="touch"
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
            const colMap = {};
            routineColumns.forEach((col, ci) => col.forEach(r => { colMap[r.id] = ci; }));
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
              const { top: rTop, height: rHeight } = calculateTaskPosition(routine);
              const colIdx = colMap[routine.id];
              const cols = overlapCount[routine.id];
              const widthPercent = cols > 1 ? `${100 / cols}%` : '100%';
              const leftPercent = cols > 1 ? `${(colIdx * 100) / cols}%` : '0%';
              const endMinutes = timeToMinutes(routine.startTime) + routine.duration;
              const isPast = endMinutes <= nowMinutes;

              return (
                <div
                  key={`routine-tl-${routine.id}`}
                  className={`absolute pointer-events-auto select-none flex items-center justify-center ${isPast ? 'opacity-50' : ''} ${mobileDragTaskIdState === routine.id ? 'scale-105 shadow-2xl z-40' : ''}`}
                  style={{
                    touchAction: 'pan-y',
                    WebkitTouchCallout: 'none',
                    WebkitUserSelect: 'none',
                    top: `${rTop}px`,
                    height: `${Math.max(rHeight, 27)}px`,
                    left: `calc(${leftPercent} + 4px)`,
                    width: `calc(${widthPercent} - 8px)`,
                  }}
                >
                  <div className={`absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full ${darkMode ? 'bg-teal-700/80' : 'bg-teal-600/80'}`}></div>
                  <div className={`absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-1.5 rounded-full ${darkMode ? 'bg-teal-700/80' : 'bg-teal-600/80'}`}></div>
                  <span
                    className={`relative rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${darkMode ? 'bg-teal-700 text-teal-100' : 'bg-teal-600 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
                    style={{ touchAction: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
                    onClick={() => toggleRoutineCompletion(routine.id)}
                    onTouchStart={(e) => handleMobileTaskTouchStart(e, { ...routine, isRoutineDrag: true }, 'timeline')}
                    onTouchMove={(e) => handleMobileTaskTouchMove(e)}
                    onTouchEnd={(e) => handleMobileTaskTouchEnd(e, routine.id, 'timeline')}
                  >{routine.name}</span>
                  {/* Touch resize handle at bottom */}
                  <div
                    onTouchStart={(e) => handleTouchRoutineResizeStart(routine, e)}
                    className="absolute bottom-0 left-1/3 right-1/3 h-3 hover:bg-white/20 active:bg-white/20 flex items-center justify-center select-none"
                    style={{ marginBottom: '-4px', touchAction: 'none', zIndex: 10, WebkitTouchCallout: 'none' }}
                  >
                    <div className="w-12 h-1 bg-white rounded-full"></div>
                  </div>
                </div>
              );
            });
          })()}
          </div>{/* end task+routine layer */}
        </div>
      );
    })}
  </div>
</div>
  );
};

export default MobileTimeGrid;
