import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle, Calendar, Check, ChevronDown, ChevronRight, GripVertical, Inbox, Pencil, Settings,
  SkipForward,
} from 'lucide-react';
import AllDayTaskCard from './AllDayTaskCard.jsx';
import DeadlinePickerPopover from './DeadlinePickerPopover.jsx';
import NotesSubtasksPanel from './NotesSubtasksPanel.jsx';
import { dateToString, extractWikilinks, formatDeadlineDate, stripWikilinks } from '../utils/taskUtils.js';
import { notesOpenOn } from '../utils/notesOpenOn.js';
import { renderTitle, hasNotesOrSubtasks, isLinkOnlyTask, openNoteAction, NoteIcon, noteActionTarget } from '../utils/textFormatting.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { useTranslation } from 'react-i18next';
import SeriesSummaryChip from './SeriesSummaryChip.jsx';
import { MissedAllDayChips } from './MissedTask.jsx';
import useMissedRows from '../hooks/useMissedRows.js';
import useViewportResize from '../hooks/useViewportResize.js';
import { isTextEntry } from '../utils/keyboardInset.js';

const MAX_ROWS = 2;

// How many chips to draw before "+N more", from the top edge of each chip in
// the ghost row (offsetTop, in order), or null when every chip fits in
// `maxRows` rows. A row is counted where a chip's top edge moves down, never
// from a height: the ghost's chips are empty boxes with no height of their
// own. One chip from the last row gives way to the "+N more" chip (a chip is
// at least 200px wide; the button far less).
export const chipsBeforeMore = (tops, maxRows = MAX_ROWS) => {
  let rows = 0;
  let rowTop = null;
  for (let i = 0; i < tops.length; i++) {
    if (rowTop === null || tops[i] > rowTop) {
      rows += 1;
      rowTop = tops[i];
      if (rows > maxRows) return Math.max(0, i - 1);
    }
  }
  return null;
};

// ── GroupChips — horizontal flex-wrap with 2-row cap + "+N more" popover ─────

// `collapsed` (DAY's condensed all-day row) draws WEEK-style counts instead of
// the chips, each opening the same popover the "+N more" chip opens, with
// every card in it: drag, right-click and the deadline actions still work.
export const GroupChips = ({ tasks, deadlineTasks = [], date, dateStr, darkMode, borderClass, cardBg, collapsed = false }) => {
  const { t } = useTranslation();
  const {
    isTablet,
    handleDragStart, handleDragEnd,
    updateDragAutoScroll,
    setDragOverAllDay, setDragPreviewTime,
    handleDropOnDateHeader,
    showDeadlinePicker, setShowDeadlinePicker,
    postponeDeadlineTask, toggleComplete,
    expandedNotesTaskId, setExpandedNotesTaskId,
    updateTaskNotes, addSubtask, toggleSubtask, deleteSubtask, updateSubtaskTitle,
    setTaskContextMenu,
    longPressTimerRef, longPressTriggeredRef, openMobileEditTask,
    handleMobileTaskTouchStart, handleMobileTaskTouchMove, handleMobileTaskTouchEnd,
  } = useDayPlannerCtx();
  const { aiConfig, aiSubtasksLoadingForTask, generateAISubtasks } = useFeaturesCtx();
  const { loadWikiNote, saveWikiNote, openInObsidian } = useSyncCtx();

  const ghostRef = useRef(null);
  // The button that opened the popover: "+N more", or a collapsed count.
  const buttonRef = useRef(null);
  const popoverRef = useRef(null);
  const [limit, setLimit] = useState(null);
  // What the popover lists: 'overflow' (past the chips), 'tasks' or
  // 'deadlines' (a collapsed count); null while it is closed.
  const [popoverKind, setPopoverKind] = useState(null);
  const overflowOpen = popoverKind !== null;
  const setOverflowOpen = (open) => setPopoverKind(open ? 'overflow' : null);
  const [popoverPos, setPopoverPos] = useState({ top: 0, left: 0 });

  // Unified item list — tasks first, then deadline tasks
  const allItems = [
    ...tasks.map(t => ({ type: 'task', data: t })),
    ...deadlineTasks.map(t => ({ type: 'deadline', data: t })),
  ];

  useLayoutEffect(() => {
    const el = ghostRef.current;
    if (!el) return;

    const measure = () => {
      const chips = Array.from(el.children);
      if (!chips.length || !allItems.length) { setLimit(null); return; }
      setLimit(chipsBeforeMore(chips.map(c => c.offsetTop)));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
    // `collapsed`: the ghost is not drawn while collapsed, so expanding has
    // to measure again.
  }, [tasks.length, deadlineTasks.length, allItems.length, collapsed]);

  // Collapsing or expanding closes a popover opened from the other form.
  useEffect(() => { setPopoverKind(null); }, [collapsed]);

  useEffect(() => {
    if (!overflowOpen) return;
    const onDown = (e) => {
      // The deadline picker is portalled to the body, outside the popover.
      if (e.target?.closest?.('.deadline-picker-popover')) return;
      if (!buttonRef.current?.contains(e.target) && !popoverRef.current?.contains(e.target)) {
        setOverflowOpen(false);
      }
    };
    const onKey = (e) => { if (e.key === 'Escape') setOverflowOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [overflowOpen]);
  // Pinned to where its button was, so a resize closes it, unless a title in it
  // is being typed.
  useViewportResize(overflowOpen, () => { if (!isTextEntry(document.activeElement)) setPopoverKind(null); });

  const handleTogglePopover = () => {
    if (!overflowOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      const popoverWidth = 400;
      const margin = 8;
      let left = rect.left;
      if (left + popoverWidth > window.innerWidth - margin) left = window.innerWidth - popoverWidth - margin;
      setPopoverPos({ top: rect.bottom + 4, left: Math.max(margin, left) });
    }
    setPopoverKind(kind => (kind ? null : 'overflow'));
  };

  // A collapsed count: the popover lists that kind, anchored on its button.
  const toggleCountPopover = (kind, e) => {
    e.stopPropagation();
    if (popoverKind === kind) { setPopoverKind(null); return; }
    buttonRef.current = e.currentTarget;
    const rect = e.currentTarget.getBoundingClientRect();
    const popoverWidth = 400;
    const margin = 8;
    let left = rect.left;
    if (left + popoverWidth > window.innerWidth - margin) left = window.innerWidth - popoverWidth - margin;
    setPopoverPos({ top: rect.bottom + 4, left: Math.max(margin, left) });
    setPopoverKind(kind);
  };

  // A drag out of the popover. The popover lies over the timeline, so once the
  // drag has begun it lets the pointer through to the drop zones under it and
  // goes out of sight. It stays mounted until the drag ends: the browser drops
  // a drag whose source element leaves the page, and never sends its dragend.
  const [popoverDragging, setPopoverDragging] = useState(false);
  useEffect(() => {
    if (!popoverDragging) return;
    const finish = () => { setPopoverDragging(false); setPopoverKind(null); };
    document.addEventListener('drop', finish);
    document.addEventListener('dragend', finish);
    return () => {
      document.removeEventListener('drop', finish);
      document.removeEventListener('dragend', finish);
    };
  }, [popoverDragging]);

  // What makes an all-day task card draggable, on a chip and in the popover
  // alike. An imported event moves only when it has a native event to write
  // back to; a tablet drags by touch (AllDayTaskCard).
  const taskDragProps = (task, { fromPopover = false } = {}) => {
    const canDrag = (!task.imported || !!task.nativeEventId) && !isTablet;
    return {
      draggable: canDrag,
      onDragStart: (e) => {
        if (!canDrag) return;
        handleDragStart(task, 'calendar', e);
        // After the browser has taken the drag image from the card.
        if (fromPopover) setTimeout(() => setPopoverDragging(true), 0);
      },
      onDragEnd: handleDragEnd,
      onDragOver: (e) => { e.preventDefault(); updateDragAutoScroll(e); },
      onDragEnter: (e) => { e.preventDefault(); setDragOverAllDay(dateStr); setDragPreviewTime(null); },
      onDrop: (e) => handleDropOnDateHeader(e, date),
    };
  };

  const shown = limit !== null ? allItems.slice(0, limit) : allItems;
  const overflowItems = limit !== null ? allItems.slice(limit) : [];
  const popoverItems = popoverKind === 'tasks' ? allItems.filter(i => i.type === 'task')
    : popoverKind === 'deadlines' ? allItems.filter(i => i.type === 'deadline')
    : overflowItems;

  // Right-click on an all-day card: the app's task menu, as on the timeline
  // and the multi-day header (#2263). AllDayTaskCard draws its own rename
  // field on desktop, so the menu's Rename is inline there.
  const openAllDayMenu = (e, task) => {
    e.preventDefault();
    setTaskContextMenu({
      x: e.clientX, y: e.clientY,
      taskId: task.id,
      isRecurring: typeof task.id === 'string' && task.id.startsWith('recurring-'),
      isImported: !!task.imported,
      isAllDay: true,
      dateStr,
      inlineRename: !isTablet,
    });
  };

  // Renders the inner deadline card (shared between visible chips and overflow popover)
  const renderDeadlineCardInner = (task) => (
    <>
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
      <div {...(isTablet ? { 'data-swipe-container': '', className: `flex items-start ${notesOpenOn(task, expandedNotesTaskId) ? '' : task.completed ? 'opacity-50' : 'opacity-90'}` } : { className: notesOpenOn(task, expandedNotesTaskId) ? '' : task.completed ? 'opacity-50' : 'opacity-90' })}>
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
        <div className={`relative rounded-lg ${showDeadlinePicker === task.id ? '' : 'overflow-hidden'} ${isTablet ? 'flex-1 min-w-0' : 'w-full'}`}>
          <div
            data-task-id={task.id}
            data-ctx-menu
            draggable
            onDragStart={(e) => handleDragStart(task, 'inbox', e)}
            onDragEnd={handleDragEnd}
            onDragOver={(e) => { e.preventDefault(); updateDragAutoScroll(e); }}
            onDragEnter={(e) => { e.preventDefault(); setDragOverAllDay(dateStr); setDragPreviewTime(null); }}
            onDrop={(e) => handleDropOnDateHeader(e, date)}
            onContextMenu={(e) => {
              e.preventDefault();
              setTaskContextMenu({ x: e.clientX, y: e.clientY, taskId: task.id, isRecurring: false, isImported: false, isAllDay: true, dateStr });
            }}
            onTouchStart={(e) => handleMobileTaskTouchStart(e, { ...task, isDeadlineDrag: true }, 'deadline')}
            onTouchMove={(e) => handleMobileTaskTouchMove(e)}
            onTouchEnd={(e) => handleMobileTaskTouchEnd(e, task.id, 'deadline')}
            className={`${task.color} rounded-lg shadow-sm cursor-move relative border-2 border-dashed border-white/60`}
            style={{ touchAction: 'pan-y' }}
          >
            {task.isExample && (
              <span className="absolute -top-2 -right-2 bg-yellow-400 text-yellow-900 text-[10px] font-bold px-1.5 py-0.5 rounded-full shadow-sm z-10">{t('common.example', { defaultValue: 'Example' })}</span>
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
                  <div className={`font-semibold text-sm truncate ${task.completed ? 'line-through' : ''}`} title={stripWikilinks(task.title)}>
                    {renderTitle(task.title)}
                  </div>
                </div>
                <div className="flex items-center gap-0.5 flex-shrink-0">
                  <button
                    onMouseDown={() => { if (isLinkOnlyTask(task)) { longPressTriggeredRef.current = false; longPressTimerRef.current = setTimeout(() => { longPressTriggeredRef.current = true; setExpandedNotesTaskId(prev => prev === task.id ? null : task.id); }, 500); } }}
                    onMouseUp={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                    onMouseLeave={() => { if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current); }}
                    onClick={(e) => { e.stopPropagation(); if (isLinkOnlyTask(task)) { if (!longPressTriggeredRef.current) openNoteAction(task); longPressTriggeredRef.current = false; } else { setExpandedNotesTaskId(prev => prev === task.id ? null : task.id); } }}
                    className={`notes-toggle-button hover:bg-white/20 rounded p-1 transition-colors ${hasNotesOrSubtasks(task) || extractWikilinks(task.title).length > 0 ? '' : 'opacity-40'}`}
                    title={isLinkOnlyTask(task)
                      ? `${noteActionTarget(task)} ${t('task.holdToEditHint', { defaultValue: '(hold to edit)' })}`
                      : t('sched.notesSubtasks')}
                  >
                    <NoteIcon task={task} size={14} />
                  </button>
                  <button onClick={(e) => { e.stopPropagation(); postponeDeadlineTask(task.id); }} className="hover:bg-white/20 rounded p-1 transition-colors" title={t('sched.postponeTomorrow')}>
                    <SkipForward size={14} />
                  </button>
                  <div className="deadline-picker-container relative">
                    <button
                      onClick={(e) => { e.stopPropagation(); setShowDeadlinePicker(showDeadlinePicker === task.id ? null : task.id); }}
                      className="hover:bg-white/20 rounded p-1 transition-colors bg-white/20"
                      title={`${t('sched.deadline')}: ${formatDeadlineDate(task.deadline)}`}
                    >
                      <Calendar size={14} />
                    </button>
                    {showDeadlinePicker === task.id && (
                      <DeadlinePickerPopover taskId={task.id} currentDeadline={task.deadline} onClose={() => setShowDeadlinePicker(null)} portal />
                    )}
                  </div>
                  {!isTablet && (
                    <button onClick={() => openMobileEditTask(task, true)} className="hover:bg-white/20 rounded p-1 transition-colors" title={t('common.edit')}>
                      <Pencil size={14} />
                    </button>
                  )}
                </div>
              </div>
            </div>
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
      </div>
    </>
  );

  return (
    <div className="relative">
      {collapsed ? (
        <div className="flex flex-wrap items-center gap-1">
          {tasks.length > 0 && (
            <button
              type="button"
              data-testid="all-day-count"
              aria-expanded={popoverKind === 'tasks'}
              onClick={(e) => toggleCountPopover('tasks', e)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors
                ${darkMode ? 'bg-blue-700/60 text-blue-200 hover:bg-blue-700' : 'bg-blue-100 text-blue-700 hover:bg-blue-200'}`}
            >
              {t('task.allDayCount', { count: tasks.length })}
            </button>
          )}
          {deadlineTasks.length > 0 && (
            <button
              type="button"
              data-testid="all-day-deadline-count"
              aria-expanded={popoverKind === 'deadlines'}
              onClick={(e) => toggleCountPopover('deadlines', e)}
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors
                ${darkMode ? 'bg-red-800/60 text-red-200 hover:bg-red-800' : 'bg-red-100 text-red-700 hover:bg-red-200'}`}
            >
              {t('sched.deadlineCount', { count: deadlineTasks.length })}
            </button>
          )}
        </div>
      ) : (<>
      {/* Ghost render for overflow measurement — invisible, no pointer events */}
      <div
        ref={ghostRef}
        className="absolute inset-x-0 top-0 flex flex-wrap gap-1 opacity-0 pointer-events-none"
        aria-hidden="true"
      >
        {allItems.map(item => (
          <div
            key={item.type === 'task' ? item.data.id : `deadline-${item.data.id}`}
            className="grow shrink-0 basis-[200px] max-w-[400px]"
          />
        ))}
      </div>

      {/* Visible chips */}
      <div className="flex flex-wrap gap-1">
        {shown.map(item => item.type === 'task' ? (
          <div
            key={item.data.id}
            data-ctx-menu
            onContextMenu={(e) => openAllDayMenu(e, item.data)}
            {...taskDragProps(item.data)}
            className={`notes-panel-container relative grow shrink-0 basis-[200px] max-w-[400px] ${item.data.completed && (!item.data.imported || item.data.isTaskCalendar) && !notesOpenOn(item.data, expandedNotesTaskId) ? 'opacity-50' : ''}`}
          >
            <AllDayTaskCard task={item.data} fillWidth={false} />
          </div>
        ) : (
          <div
            key={`deadline-${item.data.id}`}
            className="notes-panel-container relative grow shrink-0 basis-[200px] max-w-[400px]"
            style={isTablet ? { marginLeft: '12px' } : {}}
          >
            {renderDeadlineCardInner(item.data)}
          </div>
        ))}

        {/* "+N more" overflow chip */}
        {overflowItems.length > 0 && (
          <div className="relative flex-shrink-0 self-start">
            <button
              ref={buttonRef}
              onClick={handleTogglePopover}
              className={`text-xs font-medium px-2 py-1 rounded-md ${darkMode ? 'bg-gray-600 text-gray-200 hover:bg-gray-500' : 'bg-stone-200 text-stone-600 hover:bg-stone-300'} transition-colors`}
            >
              {t('sched.moreItems', { count: overflowItems.length, defaultValue: '+{{count}} more' })}
            </button>
          </div>
        )}
      </div>
      </>)}

      {/* Overflow popover — fixed to viewport so it doesn't overlap the timeline */}
      {overflowOpen && popoverItems.length > 0 && (
        <div
          ref={popoverRef}
          data-testid="all-day-popover"
          style={{
            position: 'fixed', top: popoverPos.top, left: popoverPos.left, width: 400, zIndex: 200,
            ...(popoverDragging ? { opacity: 0, pointerEvents: 'none' } : {}),
          }}
          className={`rounded-lg shadow-xl border ${borderClass} ${cardBg} p-2 flex flex-col gap-1 max-h-[60vh] overflow-y-auto`}
        >
          {popoverItems.map(item => (
            <div
              key={item.type === 'task' ? item.data.id : `deadline-${item.data.id}`}
              className={`notes-panel-container relative ${item.type === 'task' && item.data.completed && (!item.data.imported || item.data.isTaskCalendar) && !notesOpenOn(item.data, expandedNotesTaskId) ? 'opacity-50' : ''}`}
              onClick={() => setOverflowOpen(false)}
              data-ctx-menu={item.type === 'task' ? true : undefined}
              onContextMenu={item.type === 'task' ? (e) => openAllDayMenu(e, item.data) : undefined}
              {...(item.type === 'task' ? taskDragProps(item.data, { fromPopover: true }) : {})}
            >
              {item.type === 'task' ? (
                <AllDayTaskCard task={item.data} fillWidth={false} />
              ) : (
                renderDeadlineCardInner(item.data)
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ── DayViewAllDaySection ──────────────────────────────────────────────────────

const allDayOrder = (t) => {
  if (t.importSource === 'file') return 0;
  if (t.imported && !t.isTaskCalendar) return 1;
  if (t.isTaskCalendar) return 2;
  if (typeof t.id === 'string' && t.id.startsWith('recurring-')) return 4;
  return 3;
};

// `columns`: the columns to group by, DAY's own by default; ONE passes its
// one full-day column.
const DayViewAllDaySection = ({ columns, collapsed: collapsedProp, setCollapsed: setCollapsedProp } = {}) => {
  const { t } = useTranslation();
  const {
    darkMode,
    borderClass, textSecondary, cardBg,
    dayViewColumns: ctxColumns,
    getTasksForDate, getDayDisplayForDate, getDeadlineTasksForDate, getSeriesSummariesForDate,
    isTablet,
    handleDragStart, handleDragEnd, handleDropOnDateHeader, updateDragAutoScroll,
    dragOverAllDay, setDragOverAllDay, setDragPreviewTime,
    mobileDragPreviewTime,
    autoScrollInterval,
    handleMobileTaskTouchStart, handleMobileTaskTouchMove, handleMobileTaskTouchEnd,
    dayAllDayCollapsed = false, setDayAllDayCollapsed,
  } = useDayPlannerCtx();
  const {
    projectFilter, routinesEnabled, todayRoutines, routineCompletions, toggleRoutineCompletion,
  } = useFeaturesCtx();
  const missed = useMissedRows();
  const dayViewColumns = columns || ctxColumns;
  const todayStr = dateToString(new Date());
  // A view that draws this section over its own columns (ONE) keeps its own
  // collapse choice and passes it in; DAY's is the default.
  const collapsed = !!(collapsedProp ?? dayAllDayCollapsed);
  const setCollapsed = setCollapsedProp || setDayAllDayCollapsed;

  // Build date groups (same logic as CalendarHeader day-mode header)
  const dateGroups = [];
  for (const col of dayViewColumns) {
    const last = dateGroups[dateGroups.length - 1];
    if (last && last.dateStr === col.dateStr) {
      last.count++;
    } else {
      dateGroups.push({ dateStr: col.dateStr, date: col.date, count: 1 });
    }
  }

  const groupsWithTasks = dateGroups.map(group => ({
    ...group,
    // Past dates hide the all-day tasks whose Do was recorded (slice 6).
    tasks: (getDayDisplayForDate || getTasksForDate)(group.date)
      .filter(t => t.isAllDay && (!projectFilter || t.projectId === projectFilter))
      .sort((a, b) => allDayOrder(a) - allDayOrder(b)),
    deadlineTasks: getDeadlineTasksForDate(group.dateStr).filter(t => !projectFilter || t.projectId === projectFilter),
    // A repeating project set to one chip a day (SeriesSummaryChip).
    seriesSummaries: (getSeriesSummariesForDate?.(group.date) || []).filter(s => !projectFilter || s.projectId === String(projectFilter)),
    missed: missed.allDayOn(group.date),
  }));

  const hasAllDayRoutines = routinesEnabled && todayRoutines.some(r => r.isAllDay);
  if (!groupsWithTasks.some(g => g.tasks.length > 0 || g.deadlineTasks.length > 0 || g.seriesSummaries.length > 0 || g.missed.length > 0) && !hasAllDayRoutines) return null;

  return (
    <div className={`border-b ${borderClass} ${cardBg}`} style={{ display: 'grid', gridTemplateColumns: `repeat(${dayViewColumns.length}, 1fr)` }}>
      {groupsWithTasks.map((group, idx) => (
        <div
          key={group.dateStr}
          style={{ gridColumn: `span ${group.count}` }}
          className={`flex min-w-0 ${idx > 0 ? `border-l ${borderClass}` : ''}`}
        >
          <div className={`w-16 flex-shrink-0 border-r ${borderClass}`}>
            {/* The label is the toggle: the section condenses to WEEK-style
                counts and back, remembered on this device. */}
            {idx === 0 && (
              <button
                type="button"
                data-testid="all-day-collapse-toggle"
                aria-expanded={!collapsed}
                title={collapsed ? t('task.expandAllDay') : t('task.collapseAllDay')}
                aria-label={collapsed ? t('task.expandAllDay') : t('task.collapseAllDay')}
                onClick={() => setCollapsed?.(v => !v)}
                className={`w-full h-full flex items-start gap-0.5 px-2 ${collapsed ? 'py-1' : 'py-2'} text-left text-xs font-semibold uppercase ${textSecondary} ${darkMode ? 'hover:bg-white/5' : 'hover:bg-black/5'} transition-colors`}
              >
                {collapsed
                  ? <ChevronRight size={12} className="flex-shrink-0 mt-px" />
                  : <ChevronDown size={12} className="flex-shrink-0 mt-px" />}
                <span className={collapsed ? 'text-[10px] leading-tight' : ''}>{t('task.allDay')}</span>
              </button>
            )}
          </div>
          <div
            className={`flex-1 min-w-0 ${collapsed ? 'px-2 py-1 flex flex-wrap items-center gap-1' : 'p-2'} ${dragOverAllDay === group.dateStr || (isTablet && mobileDragPreviewTime === 'all-day') ? (darkMode ? 'bg-green-700/50' : 'bg-green-100') : ''}`}
            onDragOver={(e) => { e.preventDefault(); if (autoScrollInterval.current) { clearInterval(autoScrollInterval.current); autoScrollInterval.current = null; } }}
            onDragEnter={(e) => { e.preventDefault(); setDragOverAllDay(group.dateStr); setDragPreviewTime(null); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragOverAllDay(null); }}
            onDrop={(e) => handleDropOnDateHeader(e, group.date)}
          >
            {(group.tasks.length > 0 || group.deadlineTasks.length > 0) && (
              <div className={collapsed ? '' : 'mb-1'}>
                <GroupChips
                  collapsed={collapsed}
                  tasks={group.tasks}
                  deadlineTasks={group.deadlineTasks}
                  date={group.date}
                  dateStr={group.dateStr}
                  darkMode={darkMode}
                  borderClass={borderClass}
                  cardBg={cardBg}
                />
              </div>
            )}

            {group.seriesSummaries.map(summary => (
              <SeriesSummaryChip
                key={`series-${summary.projectId}`}
                summary={summary}
                compact={collapsed}
                className={collapsed ? '' : 'mr-1 mb-1'}
              />
            ))}

            <MissedAllDayChips rows={group.missed} compact={collapsed} />

            {/* Routine pills (today only) */}
            {routinesEnabled && group.dateStr === todayStr && todayRoutines.filter(r => r.isAllDay).map(routine => (
              <div
                key={`routine-${routine.id}`}
                draggable={!isTablet}
                onDragStart={!isTablet ? (e) => handleDragStart({ ...routine, duration: routine.duration || 15 }, 'routine', e) : undefined}
                onDragEnd={!isTablet ? handleDragEnd : undefined}
                {...(isTablet ? {
                  onTouchStart: (e) => handleMobileTaskTouchStart(e, { ...routine, isRoutineDrag: true, duration: routine.duration || 15 }, 'allday'),
                  onTouchMove: (e) => handleMobileTaskTouchMove(e),
                  onTouchEnd: (e) => handleMobileTaskTouchEnd(e, routine.id, 'allday'),
                } : {})}
                className={`rounded-full ${collapsed ? 'px-2 py-0.5 text-[10px]' : 'px-3 py-1 text-xs mr-1 mb-1'} font-medium ${isTablet ? 'cursor-default select-none' : 'cursor-move'} inline-block ${darkMode ? 'bg-teal-700/80 text-teal-100' : 'bg-teal-600/80 text-white'} ${routineCompletions[routine.id] ? 'line-through opacity-75' : ''}`}
                style={isTablet ? { touchAction: 'none', WebkitTouchCallout: 'none', WebkitUserSelect: 'none' } : {}}
                onClick={() => toggleRoutineCompletion(routine.id)}
              >
                {routine.name}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};

export default DayViewAllDaySection;
