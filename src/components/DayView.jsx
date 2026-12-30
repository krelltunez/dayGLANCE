import React, { useRef } from 'react';
import NowLineMarker from './NowLineMarker.jsx';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { formatHourLabel } from '../utils/timeFormatting.jsx';
import { dateToString } from '../utils/taskUtils.js';
import { notesOpenOn } from '../utils/notesOpenOn.js';
import { isHeldByTaskCalendar } from '../utils/taskCalendarItems.js';
import { columnTimeFromEvent, dragBlockRange, dropClampMinutes } from '../utils/dragUtils.js';
import DragBlockPreview from './DragBlockPreview.jsx';
import { NextDayMark } from './TimeRange.jsx';
import ContinuationCard from './ContinuationCard.jsx';
import { continuationLayoutRow, dragPreviewSpillFor, resizePreviewForDate } from '../utils/continuations.js';
import TimelineTaskCardContent from './TimelineTaskCardContent.jsx';
import PastDoCard from './jobo/PastDoCard.jsx';
import MissedCard from './MissedTask.jsx';
import useMissedRows from '../hooks/useMissedRows.js';
import DayWindowMarkers from './DayWindowMarkers.jsx';
import ResizeGuides from './ResizeGuides.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import useDayViewHourHeight from '../hooks/useDayViewHourHeight.js';
import { getHGBarsForDate } from '../hooks/useHyperGlance.js';
import HyperGlanceBar from './HyperGlanceBar.jsx';
import { frameBandBackground, frameColorBorder } from '../utils/colorUtils.js';
import { cardDoubleClickHandler } from '../utils/cardDoubleClick.js';
import { readDefaultTaskDuration } from '../utils/defaultTaskDuration.js';
import { consumeSwallowedClick, useTimelineSelection, useTimelineSweep } from '../hooks/useTimelineSelection.js';
import TimelineSelectionBlock from './TimelineSelectionBlock.jsx';
import { fabFoot } from '../utils/timelineFabs.js';
import LaneOverflowChip, { useLaneCapacity } from './LaneOverflowChip.jsx';
import { laneOverflows, overflowAsRow } from '../utils/conflictPosition.js';
import { useTranslation } from 'react-i18next';
import { frameBandLabel } from '../utils/busyFrames.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

// The day's summary chips float over the foot of the column: a notes panel ends above them.
const STRIP_FOOT_PX = 36;

function getTaskSlice(task, col, hourHeight, timeToMinutes, zoom = 1) {
  const taskStart = timeToMinutes(task.startTime || '0:00');
  const taskEnd = taskStart + (task.duration || 0);
  const colStart = col.startHour * 60;
  const colEnd = col.endHour * 60;

  if (taskEnd <= colStart || taskStart >= colEnd) return null;

  const visStart = Math.max(taskStart, colStart);
  const visEnd = Math.min(taskEnd, colEnd);
  const rawH = (visEnd - visStart) * hourHeight / 60;

  return {
    top: (visStart - colStart) * hourHeight / 60,
    height: Math.max(27 * zoom, rawH),
    clippedTop: taskStart < colStart,
    clippedBottom: taskEnd > colEnd,
  };
}

// ── DayViewColumn ─────────────────────────────────────────────────────────────
//
// One timeline column: an hour gutter and the event area for `col.startHour`
// to `col.endHour` of `col.date`, at `hourHeight` pixels per hour. Everything
// else comes from app state, so a column rendered anywhere inside the app
// behaves exactly like DAY: the real task cards, drag and drop (Inbox too),
// the blue hover line, click-to-add, the timeline context menu, Frames,
// HyperGLANCE bars, routines and the now line. DAY renders three 8-hour
// columns; JOBO renders one 24-hour column as its Plan side.
// `planOnly` keeps the column on the plan for every date. JOBO sets it: its
// Plan side is this column, and its Do side already shows the Do.
// `zoom` is the timeline magnification of a view that zooms (JOBO, which
// uses this column for its Plan side; utils/timelineZoom.js): `hourHeight`
// already carries it, and card contents draw at it. DAY itself never zooms.
export const DayViewColumn = ({ col, colIdx, hourHeight, planOnly = false, zoom = 1, underFabs = false }) => {
  // The lanes this column's width holds (#2598): past them, a "+N".
  const [laneAreaRef, maxLanes, footLanes] = useLaneCapacity();
  const lanes = { maxLanes, foot: underFabs ? fabFoot({ endMinute: col.endHour * 60, hourHeight, zoom, maxLanes: footLanes }) : null };
  const {
    isTablet, currentTime, openMobileEditTask,
    darkMode, use24HourClock,
    borderClass, textSecondary,
    expandedNotesTaskId, expandedTaskMenu,
    taskContextMenu, setTaskContextMenu,
    getTasksForDate, getCalendarTasksForDate, getDayDisplayForDate, getContinuationsForDate,
    getTaskCalendarStyle,
    taskWidths, setTaskRef,
    calculateConflictPosition,
    timeToMinutes,
    formatTime,
    handleRoutineResizeStart, handleTouchRoutineResizeStart,
    handleFrameResizeStart, frameResizingRef,
    setTimelineContextMenu,
    // Drag + hover + click-to-add
    draggedTask, dragSource,
    dragPreviewTime, dragPreviewDate,
    hoverPreviewTime, hoverPreviewDate,
    setDragPreviewTime, setDragPreviewDate,
    setHoverPreviewTime, setHoverPreviewDate,
    handleDragStart, handleDragEnd, dragStartPoint, handleDropOnCalendar,
    handleResizeStart, handleTouchResizeStart,
    isResizing, resizePreview,
    minutesToTime,
    setNewTask, setShowAddTask,
    isEventSkipped,
  } = useDayPlannerCtx();
  const missed = useMissedRows();

  const colContentRef = useRef(null);
  const colStartMin = col.startHour * 60;
  const colEndMin = col.endHour * 60;

  // Compute the snapped 15-minute drop/hover time for the current pointer
  // event relative to this column's content area. Day-view columns span
  // col.startHour..col.endHour; this clamps to that range so the preview
  // can't escape the column's visible window.
  const timeFromEvent = (e, { taskDuration = 0 } = {}) => columnTimeFromEvent(e, colContentRef.current, {
    startMinute: colStartMin,
    hourHeight,
    minMinute: colStartMin,
    maxMinute: colEndMin,
    taskDuration,
  });

  // Drag on empty space (or a frame's band) to sweep a range (#2366,
  // hooks/useTimelineSelection.js): desktop only, never from a task, a
  // routine or a resize handle (a frame's edges included).
  const minuteAt = (clientY) => {
    const r = colContentRef.current?.getBoundingClientRect();
    return r && hourHeight ? colStartMin + ((clientY - r.top) / hourHeight) * 60 : colStartMin;
  };
  const canSweep = (target) => !!target?.closest
    && !target.closest('[data-task-id], [data-resize-handle], [data-frame-resize], [data-timeline-selection]')
    && (target.classList.contains('day-col-slot') || !!target.closest('[data-frame-band]'));
  const sweepStart = useTimelineSweep({ canStart: canSweep, enabled: !isTablet });
  const onSweepStart = (e) => sweepStart(e, { dateStr: col.dateStr, minuteAt, min: colStartMin, max: colEndMin });
  const sweep = useTimelineSelection(col.dateStr, { min: colStartMin, max: colEndMin });

  const isDraggingOverThisCol = draggedTask && dragPreviewDate && dateToString(dragPreviewDate) === col.dateStr;
  const isHoveringThisCol = hoverPreviewTime && !draggedTask && !isResizing
    && hoverPreviewDate && dateToString(hoverPreviewDate) === col.dateStr;

  const { t } = useTranslation();
  const { projectFilter, routinesEnabled, todayRoutines, routineCompletions, toggleRoutineCompletion, goalsProjectsEnabled, projects, hgVisibleProjects, getFrameInstancesForDate, computeAvailableSlots, setFrameContextMenu } = useFeaturesCtx();

  const isDateToday = col.dateStr === dateToString(new Date());
  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const hgBars = goalsProjectsEnabled
    ? getHGBarsForDate(hgVisibleProjects, col.dateStr, isDateToday ? nowMin : undefined)
    : [];
  const hasBars = hgBars.length > 0;

  const taskOverlapsHG = (task) => {
    if (!task.startTime || !hasBars) return false;
    const [th, tm] = (task.startTime || '0:0').split(':').map(Number);
    const tStart = th * 60 + tm;
    const tEnd = tStart + (task.duration || 30);
    return hgBars.some(bar => {
      const hg = bar.project.hyperglance;
      const effectiveTime = hg.scheduledTimeOverrides?.[bar.date] || hg.scheduledTime || '0:0';
      const [bh, bm] = effectiveTime.split(':').map(Number);
      const bStart = bh * 60 + bm;
      const effectiveDur = bar.isCompleted ? 15 : (hg.scheduledDurationOverrides?.[bar.date] || hg.scheduledDuration || 60);
      return tStart < bStart + effectiveDur && tEnd > bStart;
    });
  };

  // A past date shows what was done (slice 6): its recorded Do replace the
  // plan blocks they belong to, as read-only PastDoCards below. JOBO's Plan
  // side reads the plan, through the calendar filter all the same (#2307).
  const readDay = !planOnly && typeof getDayDisplayForDate === 'function' ? getDayDisplayForDate : (getCalendarTasksForDate || getTasksForDate);
  // The tasks missed that day are drawn among its own (#2261).
  const colTasks = [...readDay(col.date), ...missed.timedOn(col.date)].filter(t => {
    if (t.isAllDay || !t.startTime) return false;
    if (projectFilter && t.projectId !== projectFilter) return false;
    const start = timeToMinutes(t.startTime);
    const end = start + (t.duration || 0);
    return end > col.startHour * 60 && start < col.endHour * 60;
  });
  // The previous date's tasks running past midnight (#2278): drawn from 00:00
  // in the columns their piece reaches, packed into lanes with this date's
  // own cards, but not among this date's tasks.
  const colContinuations = [
    ...(getContinuationsForDate ? getContinuationsForDate(col.date, true, { asPlanned: planOnly }) : []),
    ...missed.continuationsOn(col.date),
  ].filter(c => (!projectFilter || c.task.projectId === projectFilter) && c.minutes > colStartMin);
  const layoutTasks = colContinuations.length ? [...colTasks, ...colContinuations.map(continuationLayoutRow)] : colTasks;

  const hours = Array.from({ length: col.endHour - col.startHour }, (_, i) => col.startHour + i);
  const altRow = darkMode ? 'bg-white/[0.04]' : 'bg-stone-100/50';

  // The app's clock, not a fresh Date: every now line reads the same minute.
  // A render between its 15s ticks (a hover, say) would otherwise put this
  // one a minute ahead of JOBO's Do side, which reads the clock.
  const now = currentTime instanceof Date ? currentTime : new Date();
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const showNowLine = col.dateStr === dateToString(now) && nowMinutes >= colStartMin && nowMinutes < colEndMin;
  const nowY = showNowLine ? (nowMinutes - colStartMin) * hourHeight / 60 : 0;

  // Column-level handlers. These fire on the inner content div, so they
  // also pick up drag events that bubble from task cards in the overlay.
  const onColDragOver = (e) => {
    if (!draggedTask) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    // The time at the dragged card's top edge is the start (#2419), as late
    // as a quarter-hour before the column's end: the rest runs into the next
    // column, or past midnight onto the next date (#2278).
    const t = timeFromEvent(dragStartPoint(e), { taskDuration: dropClampMinutes(draggedTask.duration) });
    setDragPreviewTime(t);
    setDragPreviewDate(col.date);
  };

  const onColDrop = (e) => {
    if (!draggedTask) return;
    const t = timeFromEvent(dragStartPoint(e), { taskDuration: dropClampMinutes(draggedTask.duration) });
    handleDropOnCalendar(e, col.date, t);
  };

  // Block hover/click only when the cursor is directly over a task card.
  // Frames need pointer-events for context menus and resize handles, so
  // checking for the exact day-col-slot class is too strict — it kills hover
  // over any frame area. Walk up from e.target instead.
  const isOverTaskCard = (target) => {
    let el = target;
    while (el && el !== colContentRef.current) {
      if (el.dataset?.taskId || el.dataset?.missed) return true;
      el = el.parentElement;
    }
    return false;
  };

  const onColMouseMove = (e) => {
    if (draggedTask || isResizing || frameResizingRef.current || sweep?.dragging) {
      if (hoverPreviewTime) { setHoverPreviewTime(null); setHoverPreviewDate(null); }
      return;
    }
    if (isOverTaskCard(e.target)) {
      if (hoverPreviewTime) { setHoverPreviewTime(null); setHoverPreviewDate(null); }
      return;
    }
    const t = timeFromEvent(e);
    setHoverPreviewTime(t);
    setHoverPreviewDate(col.date);
  };

  const onColMouseLeave = () => {
    setHoverPreviewTime(null);
    setHoverPreviewDate(null);
  };

  const onColClick = (e) => {
    // The click that ends a sweep, or clears one, adds nothing (#2366).
    if (consumeSwallowedClick()) return;
    if (frameResizingRef.current) return;
    if (draggedTask) return;
    if (isOverTaskCard(e.target)) return;
    const t = timeFromEvent(e);
    setNewTask({ title: '', startTime: t, duration: readDefaultTaskDuration(), date: col.dateStr, isAllDay: false });
    setShowAddTask(true);
  };

  return (
    <div className={`flex-1 flex flex-col min-w-0 ${colIdx > 0 ? `border-l ${borderClass}` : ''} ${showNowLine ? (darkMode ? 'bg-blue-900/10' : 'bg-blue-50/40') : ''}`}>
      <div
        ref={colContentRef}
        className="flex-1 relative flex flex-col"
        onDragOver={onColDragOver}
        onDrop={onColDrop}
        onMouseMove={onColMouseMove}
        onMouseLeave={onColMouseLeave}
        onMouseDown={onSweepStart}
        onClick={onColClick}
      >
        {/* Hour rows — each is a full-width flex row matching TimeGrid's structure */}
        {hours.map((hour, i) => (
          <div
            key={hour}
            className="relative"
            style={{ height: `${hourHeight}px` }}
          >
            <div className={`flex border-b h-full ${borderClass} ${i % 2 === 1 ? altRow : ''}`}>
              <div
                className={`w-16 flex-shrink-0 px-3 py-1 text-sm ${textSecondary} border-r ${borderClass} flex items-start h-full`}
              >
                <span style={zoom !== 1 ? { zoom } : undefined}>{formatHourLabel(hour, use24HourClock)}</span>
              </div>
              <div
                className="flex-1 h-full day-col-slot cursor-pointer"
                onContextMenu={(e) => {
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const fraction = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                  const minutes = hour * 60 + Math.round(fraction * 60 / 15) * 15;
                  setTimelineContextMenu({ x: e.clientX, y: e.clientY, dateStr: col.dateStr, timeMinutes: minutes });
                }}
              />
            </div>
            {/* Half-hour dashed line — full-width flex matching TimeGrid */}
            <div
              className="absolute left-0 right-0 pointer-events-none"
              style={{ top: `${hourHeight / 2}px` }}
            >
              <div className={`flex border-b border-dashed ${borderClass} opacity-50`}>
                <div className="w-16 flex-shrink-0" />
                <div className="flex-1" />
              </div>
            </div>
          </div>
        ))}

        {/* Current-time indicator — dot at gutter edge, line across event area */}
        {showNowLine && (
          <div
            className="absolute left-16 right-0 pointer-events-none z-10"
            style={{ top: `${nowY}px` }}
          >
            <NowLineMarker />
          </div>
        )}

        {/* Resize guides - start and end of the block being resized (#2273) */}
        {resizePreviewForDate(resizePreview, col.dateStr) && (
          <ResizeGuides
            preview={resizePreviewForDate(resizePreview, col.dateStr)}
            minToTop={(m) => (m - colStartMin) * hourHeight / 60}
            clipStartMin={colStartMin}
            clipEndMin={colEndMin}
            formatMinutes={(m) => formatTime(minutesToTime(m))}
            darkMode={darkMode}
            className="left-16 right-0"
          />
        )}

        {/* Day-window START/END marker lines */}
        <div className="absolute top-0 left-16 right-0 bottom-0 pointer-events-none">
          <DayWindowMarkers
            dateStr={col.dateStr}
            minToTop={(m) => (m - colStartMin) * hourHeight / 60}
            clipStartMin={colStartMin}
            clipEndMin={colEndMin}
          />
        </div>

        {/* GTD Frame background zones — behind tasks */}
        {(() => {
          const frameInstances = getFrameInstancesForDate(col.date);
          if (!frameInstances.length) return null;
          return (
            <div className="absolute top-0 left-16 right-0 bottom-0 pointer-events-none">
              {frameInstances.map(frame => {
                const fStartMin = timeToMinutes(frame.start);
                const fEndMin = timeToMinutes(frame.end);
                if (fEndMin <= colStartMin || fStartMin >= colEndMin) return null;
                const visStart = Math.max(fStartMin, colStartMin);
                const visEnd = Math.min(fEndMin, colEndMin);
                const top = (visStart - colStartMin) * hourHeight / 60;
                const height = (visEnd - visStart) * hourHeight / 60;
                if (height <= 0) return null;
                const bg = frameBandBackground(frame, darkMode);
                const border = frameColorBorder(frame.color, darkMode);
                const availableSlots = computeAvailableSlots(frame, col.date);
                return (
                  <div key={frame.frameId}>
                    <div
                      data-ctx-menu
                      data-frame-band={frame.frameId}
                      data-frame-busy={frame.busy || undefined}
                      className="absolute left-0 right-0 rounded-sm pointer-events-auto select-none"
                      style={{ top: `${top}px`, height: `${height}px`, background: bg, borderLeft: `3px solid ${border}` }}
                      onContextMenu={(e) => { e.preventDefault(); setFrameContextMenu({ x: e.clientX, y: e.clientY, frameId: frame.frameId, dateStr: col.dateStr }); }}
                    >
                      <span className="absolute top-1 left-1.5 text-[10px] font-medium pointer-events-none select-none" style={{ color: border }}>{frameBandLabel(frame, t)}</span>
                      <div data-frame-resize className="absolute top-0 left-0 right-0 h-2 cursor-n-resize" onMouseDown={(e) => handleFrameResizeStart(frame.frameId, col.dateStr, 'top', e, { hourHeight })} />
                      <div data-frame-resize className="absolute bottom-0 left-0 right-0 h-2 cursor-s-resize" onMouseDown={(e) => handleFrameResizeStart(frame.frameId, col.dateStr, 'bottom', e, { hourHeight })} />
                    </div>
                    {availableSlots.map((slot, si) => {
                      const sStart = Math.max(timeToMinutes(slot.start), colStartMin);
                      const sEnd = Math.min(timeToMinutes(slot.end), colEndMin);
                      if (sEnd <= sStart) return null;
                      const slotTop = (sStart - colStartMin) * hourHeight / 60;
                      const slotH = (sEnd - sStart) * hourHeight / 60;
                      if (slotH < 4) return null;
                      return (
                        <div
                          key={`avail-${frame.frameId}-${si}`}
                          className="absolute left-1 right-1 rounded pointer-events-none"
                          style={{ top: `${slotTop}px`, height: `${slotH}px`, border: `1.5px dashed ${border}`, opacity: 0.5 }}
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
          );
        })()}

        {/* The swept range (#2366): over the frames, under the tasks. */}
        {sweep && (
          <div className="absolute top-0 left-16 right-0 bottom-0 pointer-events-none">
            <TimelineSelectionBlock
              selection={sweep}
              top={(Math.max(sweep.start, colStartMin) - colStartMin) * hourHeight / 60}
              height={(Math.min(sweep.end, colEndMin) - Math.max(sweep.start, colStartMin)) * hourHeight / 60}
              className="left-1 right-1"
            />
          </div>
        )}

        {/* Task pill overlay — covers the event area only (right of gutter) */}
        <div ref={laneAreaRef} className="absolute top-0 left-16 right-0 bottom-0 pointer-events-none">
          {/* HyperGLANCE project bars — left 50% of event area */}
          {hasBars && (
            <div className="absolute top-0 bottom-0 pointer-events-none" style={{ left: 0, width: '50%' }}>
              {hgBars.map(bar => {
                const hg = bar.project.hyperglance;
                const effectiveTime = hg.scheduledTimeOverrides?.[bar.date] || hg.scheduledTime || '0:0';
                const [bh, bm] = effectiveTime.split(':').map(Number);
                const bStartMin = bh * 60 + bm;
                const effectiveDur = bar.isCompleted ? 15 : (hg.scheduledDurationOverrides?.[bar.date] || hg.scheduledDuration || 60);
                const bEndMin = bStartMin + effectiveDur;
                const colStartMin = col.startHour * 60;
                const colEndMin = col.endHour * 60;
                if (bEndMin <= colStartMin || bStartMin >= colEndMin) return null;
                const visStart = Math.max(bStartMin, colStartMin);
                const visEnd = Math.min(bEndMin, colEndMin);
                const overrideTop = (visStart - colStartMin) * hourHeight / 60;
                const overrideFullHeight = Math.max((visEnd - visStart) * hourHeight / 60 - 1, 24);
                const overridePillHeight = Math.max(15 * hourHeight / 60 - 1, 18);
                return (
                  <HyperGlanceBar
                    key={bar.project.id}
                    {...bar}
                    overrideTop={overrideTop}
                    overrideFullHeight={overrideFullHeight}
                    overridePillHeight={overridePillHeight}
                  />
                );
              })}
            </div>
          )}

          {colTasks.map(task => {
            const slice = getTaskSlice(task, col, hourHeight, timeToMinutes, zoom);
            if (!slice) return null;

            const { top, height, clippedTop, clippedBottom } = slice;
            // Same lane packing as MULTI (TimeGrid): transitive overlap
            // clusters with first-fit columns and MULTI's 2px card margins,
            // instead of the per-task neighbour count DAY used to compute.
            const conflictPos = calculateConflictPosition(task, layoutTasks, lanes);
            // No lane for it: the "+N" lists it. A card beside a HyperGLANCE
            // bar takes the column's right half whatever its lane, as before.
            if (conflictPos.hidden && !(hasBars && taskOverlapsHG(task))) return null;

            if (task.joboDo || task.missed) {
              const ReadOnlyCard = task.missed ? MissedCard : PastDoCard;
              return (
                <ReadOnlyCard
                  key={`${task.id}-${col.startHour}`}
                  item={task}
                  showTime={height / zoom > 40}
                  zoom={zoom}
                  style={{
                    top: `${top}px`,
                    height: `${height}px`,
                    ...(hasBars && taskOverlapsHG(task)
                      ? { left: '50%', right: 0, width: undefined }
                      : { left: conflictPos.left, right: conflictPos.right, width: conflictPos.width }),
                  }}
                />
              );
            }

            const isImported = task.imported;
            const isCalendarEvent = isImported && !task.isTaskCalendar;
            const taskCalStyle = getTaskCalendarStyle(task, darkMode);
            const isCompleted = task.completed;

            const _nowMin = new Date().getHours() * 60 + new Date().getMinutes();
            const _taskStart = timeToMinutes(task.startTime || '0:00');
            const isCurrentTask = col.dateStr === dateToString(new Date()) && !isCompleted && !isCalendarEvent
              && _nowMin >= _taskStart && _nowMin < _taskStart + (task.duration || 0);

            const radiusTop = clippedTop ? '' : 'rounded-t-lg';
            const radiusBot = clippedBottom ? '' : 'rounded-b-lg';

            const taskDraggable = (!isImported || task.isTaskCalendar || !!task.nativeEventId) && !isHeldByTaskCalendar(task) && !isTablet;
            // Resize handle shows on the pill slice that contains the
            // task's real end (not clipped by the column's right edge).
            // When a task spans multiple columns the handle appears only
            // on its last visible slice, at the real bottom of the task.
            // No handles on a rail (#2554): a strip ~20px wide cut them to a white
            // dot, and the event keeps them wherever it is drawn as a card.
            const canResize = (!isImported || !!task.nativeEventId) && !isTablet && !clippedBottom && !conflictPos.rail;
            // The top handle likewise sits on the slice that holds the task's
            // real start (#2273).
            // Not on a skipped event: the top edge moves its start, which its
            // skip is keyed on (useDragDrop refuses it too).
            const canResizeTop = (!isImported || !!task.nativeEventId) && !isTablet && !clippedTop && !conflictPos.rail && !isEventSkipped?.(task);

            // Same card rule as MULTI (TimeGrid): measure the rendered card
            // and switch to the compact layout under 300px; stay hidden
            // until the first measurement so the wide layout never flashes.
            // Measured per slice, not per task: a task across both columns is
            // drawn twice, often at different widths (a rail beside a task in
            // one, a full card in the other, #2554). One width for both made
            // the slices overwrite each other on every frame, and the card
            // flipped between its narrow and wide layouts without end.
            const measureKey = `${task.id}@${col.startHour}`;
            const taskWidth = taskWidths[measureKey];
            const isMeasured = taskWidth !== undefined;
            const isNarrowWidth = taskWidth / zoom < 300;

            return (
              <div
                key={`${task.id}-${col.startHour}`}
                ref={setTaskRef(measureKey)}
                data-task-id={task.id}
                data-measure-key={measureKey}
                data-ctx-menu
                draggable={taskDraggable}
                onDragStart={taskDraggable ? (e) => handleDragStart(task, 'calendar', e) : undefined}
                onDragEnd={taskDraggable ? handleDragEnd : undefined}
                className={`group/card absolute pointer-events-auto shadow-md notes-panel-container text-white
                  ${task.isTaskCalendar ? '' : task.color}
                  ${radiusTop} ${radiusBot}
                  ${isCompleted && !isCalendarEvent && !notesOpenOn(task, expandedNotesTaskId) ? 'opacity-50' : ''}
                  ${isCalendarEvent ? 'cursor-default' : (taskDraggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer')}
                  ${expandedNotesTaskId === task.id || expandedTaskMenu === task.id ? 'overflow-visible z-30' : 'overflow-hidden'}
                  ${isCurrentTask ? 'current-task-pulse' : ''}
                `}
                style={{
                  top: `${top}px`,
                  height: `${height}px`,
                  ...(hasBars && taskOverlapsHG(task)
                    ? { left: '50%', right: 0, width: undefined }
                    : { left: conflictPos.left, right: conflictPos.right, width: conflictPos.width }),
                  ...(isCalendarEvent || task.isTaskCalendar ? taskCalStyle : {}),
                  visibility: isMeasured ? 'visible' : 'hidden',
                }}
                onClick={(e) => e.stopPropagation()}
                // A double-click opens the editor (utils/cardDoubleClick.js).
                onDoubleClick={cardDoubleClickHandler({ task, isImported, isTablet, open: (target) => openMobileEditTask(target, false) })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setTaskContextMenu({
                    x: e.clientX, y: e.clientY,
                    taskId: task.id,
                    isRecurring: typeof task.id === 'string' && task.id.startsWith('recurring-'),
                    isImported: !!isImported,
                    isAllDay: false,
                    dateStr: col.dateStr,
                    // The card draws its own rename field (desktop only).
                    inlineRename: !isTablet,
                  });
                }}
              >
                {clippedTop && (
                  <div className="absolute top-0 left-0 right-0 flex justify-center pointer-events-none">
                    <ChevronUp size={12} className="text-white/70" />
                  </div>
                )}
                <TimelineTaskCardContent
                  task={task}
                  height={height}
                  width={taskWidth}
                  isNarrowWidth={isNarrowWidth}
                  zoom={zoom}
                  rail={!!conflictPos.rail}
                  notesRoom={{ above: top, below: hours.length * hourHeight - (top + height) - STRIP_FOOT_PX }}
                />
                {clippedBottom && (
                  <div className="absolute bottom-0 left-0 right-0 flex justify-center pointer-events-none">
                    <ChevronDown size={12} className="text-white/70" />
                  </div>
                )}
                {canResizeTop && (
                  <div
                    data-no-card-dblclick
                    data-resize-handle="top"
                    onMouseDown={(e) => handleResizeStart(task, e, { edge: 'top', hourHeight })}
                    onTouchStart={(e) => handleTouchResizeStart(task, e, { edge: 'top', hourHeight })}
                    onClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    className="absolute top-0 left-1/3 right-1/3 h-3 cursor-ns-resize hover:bg-white/20 flex items-center justify-center select-none"
                    style={{ marginTop: '-4px', touchAction: 'none' }}
                  >
                    <div className="w-12 h-1 bg-white rounded-full opacity-0 group-hover/card:opacity-100" />
                  </div>
                )}
                {canResize && (
                  <div
                    data-no-card-dblclick
                    data-resize-handle="bottom"
                    onMouseDown={(e) => handleResizeStart(task, e, { hourHeight })}
                    onTouchStart={(e) => handleTouchResizeStart(task, e, { hourHeight })}
                    onClick={(e) => e.stopPropagation()}
                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    className="absolute bottom-0 left-1/3 right-1/3 h-3 cursor-ns-resize hover:bg-white/20 flex items-center justify-center select-none"
                    style={{ marginBottom: '-4px', touchAction: 'none' }}
                  >
                    <div className="w-12 h-1 bg-white rounded-full" />
                  </div>
                )}
              </div>
            );
          })}

          {/* The previous night's tasks, from midnight (#2278) */}
          {colContinuations.map(c => {
            const row = continuationLayoutRow(c);
            const slice = getTaskSlice(row, col, hourHeight, timeToMinutes, zoom);
            if (!slice) return null;
            const pos = calculateConflictPosition(row, layoutTasks, lanes);
            if (pos.hidden) return null;
            if (c.task.missed) {
              return (
                <MissedCard key={`continuation-${c.task.id}-${col.startHour}`} item={c.task} continued zoom={zoom} showTime={slice.height / zoom > 40}
                  style={{ top: `${slice.top}px`, height: `${slice.height}px`, left: pos.left, right: pos.right, width: pos.width }} />
              );
            }
            return (
              <ContinuationCard
                key={`continuation-${c.task.id}-${col.startHour}`}
                continuation={c}
                dateStr={col.dateStr}
                top={slice.top}
                height={slice.height}
                positionStyle={{ left: pos.left, right: pos.right, width: pos.width }}
                rail={!!pos.rail}
                hourHeight={hourHeight}
                zoom={zoom}
                showHeader={!slice.clippedTop}
                showResize={!slice.clippedBottom}
              />
            );
          })}

          {/* The cards this column has no lane for (#2598) */}
          {laneOverflows(layoutTasks, lanes).map((o) => {
            const rows = hasBars ? o.rows.filter((r) => !taskOverlapsHG(r)) : o.rows;
            if (!rows.length) return null;
            const slice = getTaskSlice(overflowAsRow(o), col, hourHeight, timeToMinutes, zoom);
            if (!slice) return null;
            return (
              <LaneOverflowChip
                key={`${o.key}-${col.startHour}`}
                overflow={rows === o.rows ? o : { ...o, rows }}
                top={slice.top}
                height={slice.height}
                taskFor={(r) => colContinuations.find((c) => c.task.id === r.id && r.startTime === '00:00')?.task || r}
              />
            );
          })}

          {/* Timeline routine pills (today only) */}
          {routinesEnabled && col.dateStr === dateToString(new Date()) && (() => {
            const timedRoutines = todayRoutines.filter(r => !r.isAllDay && r.startTime);
            if (timedRoutines.length === 0) return null;

            const routineCols = [];
            const sorted = [...timedRoutines].sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime));
            sorted.forEach(r => {
              const rStart = timeToMinutes(r.startTime);
              let placed = false;
              for (let c = 0; c < routineCols.length; c++) {
                const last = routineCols[c][routineCols[c].length - 1];
                if (timeToMinutes(last.startTime) + last.duration <= rStart) {
                  routineCols[c].push(r); placed = true; break;
                }
              }
              if (!placed) routineCols.push([r]);
            });

            const colMap = {};
            routineCols.forEach((rc, ci) => rc.forEach(r => { colMap[r.id] = ci; }));

            const overlapCount = {};
            timedRoutines.forEach(r => {
              const rStart = timeToMinutes(r.startTime);
              const rEnd = rStart + r.duration;
              const pts = new Set([rStart]);
              timedRoutines.forEach(o => { const s = timeToMinutes(o.startTime); if (s > rStart && s < rEnd) pts.add(s); });
              let max = 0;
              pts.forEach(t => {
                let cnt = 0;
                timedRoutines.forEach(o => { const s = timeToMinutes(o.startTime); if (s <= t && s + o.duration > t) cnt++; });
                max = Math.max(max, cnt);
              });
              overlapCount[r.id] = max;
            });

            const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

            return timedRoutines.map(routine => {
              const slice = getTaskSlice(routine, col, hourHeight, timeToMinutes, zoom);
              if (!slice) return null;
              const { top, height } = slice;
              const rci = colMap[routine.id];
              const cols = overlapCount[routine.id];
              const wPct = cols > 1 ? `${100 / cols}%` : '100%';
              const lPct = cols > 1 ? `${(rci * 100) / cols}%` : '0%';
              const isPast = timeToMinutes(routine.startTime) + routine.duration <= nowMinutes;

              return (
                <div
                  key={`routine-tl-${routine.id}`}
                  draggable={!isTablet}
                  onDragStart={!isTablet ? (e) => handleDragStart({ ...routine }, 'routine', e) : undefined}
                  onDragEnd={!isTablet ? handleDragEnd : undefined}
                  onDragOver={!isTablet ? onColDragOver : undefined}
                  onDrop={!isTablet ? onColDrop : undefined}
                  className={`absolute pointer-events-auto flex items-center justify-center ${isPast ? 'opacity-50' : ''} ${!isTablet ? 'cursor-grab active:cursor-grabbing' : ''}`}
                  style={{ top: `${top}px`, height: `${Math.max(height, 27 * zoom)}px`, left: `calc(${lPct} + 4px)`, width: `calc(${wPct} - 8px)` }}
                >
                  <div className={`absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full ${darkMode ? 'bg-teal-700/80' : 'bg-teal-600/80'}`} />
                  <div className={`absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-1.5 rounded-full ${darkMode ? 'bg-teal-700/80' : 'bg-teal-600/80'}`} />
                  <span
                    className={`relative rounded-full px-3 py-1 text-xs font-medium cursor-pointer ${darkMode ? 'bg-teal-700 text-teal-100' : 'bg-teal-600 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
                    onClick={(e) => { e.stopPropagation(); toggleRoutineCompletion(routine.id); }}
                    style={zoom !== 1 ? { zoom } : undefined}
                  >{routine.name}</span>
                  {!isTablet && (
                    <div
                      className="absolute bottom-0 left-0 right-0 h-3 cursor-ns-resize flex justify-center items-center"
                      onMouseDown={(e) => handleRoutineResizeStart(routine, e, { hourHeight })}
                      style={{ marginBottom: '-4px' }}
                    >
                      <div className="w-8 h-1 rounded-full bg-white" />
                    </div>
                  )}
                  {isTablet && (
                    <div
                      onTouchStart={(e) => handleTouchRoutineResizeStart(routine, e, { hourHeight })}
                      className="absolute bottom-0 left-1/3 right-1/3 h-3 flex items-center justify-center select-none"
                      style={{ marginBottom: '-4px', touchAction: 'none', WebkitTouchCallout: 'none' }}
                    >
                      <div className="w-12 h-1 bg-white rounded-full" />
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </div>

        {/* Blue hover bar on empty slots (matches MULTI view behavior) */}
        {isHoveringThisCol && (() => {
          const hoverMin = timeToMinutes(hoverPreviewTime);
          if (hoverMin < colStartMin || hoverMin > colEndMin) return null;
          const topPx = (hoverMin - colStartMin) * hourHeight / 60;
          return (
            <div
              className="absolute left-16 right-0 pointer-events-none z-30"
              style={{ top: `${topPx}px` }}
            >
              <div className="absolute left-0 right-12 h-0.5 bg-blue-400/60" />
              <div className="absolute right-1 bg-blue-500/80 text-white text-xs px-1.5 py-0.5 rounded -translate-y-1/2" style={zoom !== 1 ? { zoom } : undefined}>
                {formatTime(hoverPreviewTime)}
              </div>
            </div>
          );
        })()}

        {/* The drag preview's part past midnight, on the next date's column
            (#2278): the dropped task would continue here. */}
        {draggedTask && dragPreviewTime && dragPreviewDate && (() => {
          const spill = dragPreviewSpillFor(
            dragBlockRange(timeToMinutes(dragPreviewTime), draggedTask.duration),
            dateToString(dragPreviewDate), col.dateStr,
          );
          if (!spill) return null;
          const slice = getTaskSlice({ startTime: '00:00', duration: spill }, col, hourHeight, timeToMinutes, zoom);
          if (!slice) return null;
          return (
            <DragBlockPreview
              top={slice.top}
              height={slice.height}
              label=""
              darkMode={darkMode}
              className="left-16 right-0 z-20"
              showStart={false}
            />
          );
        })()}

        {/* Drag preview during an active drag: the block the task becomes
            at the cursor's time (#2277). Every column of the date draws its
            own slice of it, as it would the dropped task's card. */}
        {isDraggingOverThisCol && dragPreviewTime && (() => {
          const block = dragBlockRange(timeToMinutes(dragPreviewTime), draggedTask.duration);
          if (!block) return null;
          const slice = getTaskSlice(
            { startTime: block.startTime, duration: block.endMinute - block.startMinute },
            col, hourHeight, timeToMinutes, zoom,
          );
          if (!slice) return null;
          const todayStr = dateToString(new Date());
          const tomorrowStr = dateToString(new Date(Date.now() + 24 * 60 * 60 * 1000));
          // Rolling-24 disambiguation: when multiple columns in this day
          // view span different dates, label the target date so the user
          // knows which day the drop will land on.
          const showDateLabel = col.dateStr === todayStr ? ' (today)'
            : col.dateStr === tomorrowStr ? ' (tomorrow)'
            : '';
          return (
            <DragBlockPreview
              top={slice.top}
              height={slice.height}
              label={<>{formatTime(block.startTime)}–{formatTime(block.endTime)}{block.endsNextDay && <NextDayMark />}{showDateLabel}</>}
              darkMode={darkMode}
              className="left-16 right-0 z-20"
              showStart={!slice.clippedTop}
            />
          );
        })()}
      </div>
    </div>
  );
};

// ── DayView ───────────────────────────────────────────────────────────────────

const DayView = () => {
  const {
    calendarRef, stickyHeaderRef,
    dayViewColumns,
  } = useDayPlannerCtx();

  const hourHeight = useDayViewHourHeight(calendarRef, stickyHeaderRef);

  return (
    <div className="flex" style={{ height: '100%' }}>
      {dayViewColumns.map((col, colIdx) => (
        <DayViewColumn
          key={`${col.dateStr}-${col.startHour}`}
          col={col}
          colIdx={colIdx}
          hourHeight={hourHeight}
          underFabs={colIdx === dayViewColumns.length - 1}
        />
      ))}
    </div>
  );
};

export default DayView;
