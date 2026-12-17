import React, { forwardRef, useEffect, useState, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import ConfirmDialog from '../ConfirmDialog.jsx';
import {
  AlertTriangle, BookOpen, Calendar, CheckCircle2, CheckSquare, CirclePause,
  ChevronDown, Clock, Edit2, Eye, EyeOff, GripVertical, LayoutDashboard,
  LogIn, Plus, Repeat, Square, Trash2, X, Zap,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useSyncCtx } from '../../context/SyncContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import { calculateProjectProgress, projectDayProgress } from '../../utils/projectProgress.js';
import { formatDuration } from '../../utils/formatDuration.js';
import { projectTargetDateInfo } from '../../utils/projectTargetDate.js';
import { isProjectFlaggedStalled } from '../../utils/stalledBadge.js';
import { TAILWIND_TO_HEX, hexToRgba, getProjectColor } from '../../utils/colorUtils.js';
import ProjectProgress from './ProjectProgress.jsx';
import RecurringSeriesRow from './RecurringSeriesRow.jsx';
import QuickAddRepeatToggle from './QuickAddRepeatToggle.jsx';
import { ROW_CHECK_SLOT, ROW_ICON_BOX, ROW_GRIP_SLOT } from './taskRowSlots.js';
import { seriesDate, seriesInstance } from '../../utils/seriesInstance.js';
import NotesSubtasksPanel from '../NotesSubtasksPanel.jsx';
import DeadlinePickerPopover from '../DeadlinePickerPopover.jsx';
import AddFromInbox from './AddFromInbox.jsx';
import { renderTitle, hasNotesOrSubtasks, isLinkOnlyTask, openNoteAction, NoteIcon, noteActionTarget } from '../../utils/textFormatting.jsx';
import { dateToString, extractWikilinks, completionTimestamp, formatDeadlineDate, getRecurrenceLabel } from '../../utils/taskUtils.js';
import { getNextOccurrence } from '../../utils/recurrenceEngine.js';
import { getActiveHGInstance } from '../../hooks/useHyperGlance.js';
import { noteLinkOf } from '../../utils/obsidianProjectNotes.js';
import { sortByProjectOrder, applyProjectReorder, orderProjectTasks, draggableProjectTasks, dragReorderIds, topProjectOrder } from '../../utils/projectOrder.js';
import { beginLongPressReorder, isLongPressRowDevice } from '../../utils/longPressReorder.js';
import { formatLocalizedDate } from '../../utils/localeFormatting.js';
import { projectTaskFields } from '../../utils/projectTaskDefaults.js';
import { repeatingProjectSeries, projectRecurrenceOf } from '../../utils/repeatingProject.js';
import { hyperGlanceRuns, isOnHold } from '../../utils/projectStatus.js';
import { readDefaultTaskDuration } from '../../utils/defaultTaskDuration.js';
import { reopenTask } from '../../utils/referentialIntegrity.js';
import { scrollCardRowIntoView } from '../../utils/scrollCardRow.js';
import { DEADLINE_URGENT_TEXT_CLASS, isDeadlineOverdue } from '../../utils/projectDeadlineStrip.js';

const toHex = (bgClass) => TAILWIND_TO_HEX[bgClass] || '#3b82f6';

// iOS/iPadOS (incl. the native app and iPad reporting as Mac) is the only
// platform where HTML5 drag never fires from touch. There, task reorder uses
// the grip's custom touch path and the ROW must NOT be draggable — a draggable
// ancestor starves the touch listeners (the bug fixed in #1063). EVERYWHERE
// ELSE keeps the flawless whole-row HTML5 drag (drag from anywhere on the row),
// so on iOS the grip is the draggable source and off-iOS the row is. Mirrors
// the !window.DayGlanceIOS convention in src/utils/crypto.js, with a UA
// fallback so iOS Safari/PWA is covered too.
const IS_IOS = typeof navigator !== 'undefined' && (
  /iP(hone|ad|od)/.test(navigator.platform || '') ||
  (/Mac/.test(navigator.platform || '') && (navigator.maxTouchPoints || 0) > 1) ||
  (typeof window !== 'undefined' && !!window.DayGlanceIOS)
);

// Android and other non-iOS touch devices: the row itself carries a
// long-press touch reorder (utils/longPressReorder.js) and is not an HTML5
// draggable, so hold-anywhere-on-the-row no longer depends on the WebView
// starting a drag from a long press.
const IS_LONG_PRESS_ROW = isLongPressRowDevice();

/**
 * ProjectCard — a single project node in the Goals dashboard.
 *
 * Used in both the desktop flowchart and the mobile carousel.
 * `ref` is forwarded so GoalDashboard can measure card positions for SVG lines.
 *
 * Props:
 *   project      — the project object
 *   onEditClick  — called to open the project edit form
 */
// Props beyond the basics:
//   wide         — fill the wrapper's width instead of capping at 260px (the
//                  Goals & Projects space, whose cards are 25% wider)
//   visibleCount — tasks shown before the "N more" fold (default 3)
//   revealTask   — { taskId, nonce }: bring that task's row into view and
//                  light it for a moment (the Projects tab's deadline strip).
//                  A new nonce asks again for the same task.
// How long a revealed row stays lit: the ring a link puts on a project card.
const REVEAL_FLASH_MS = 2400;
const ProjectCard = forwardRef(({ project, onEditClick, compact, dragHandleProps, onMoveToClick, wide = false, visibleCount = 3, revealTask = null }, ref) => {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language;
  const {
    tasks, setTasks,
    unscheduledTasks, setUnscheduledTasks, reorderUnscheduledTasks,
    recurringTasks, setRecurringTasks,
    openMobileEditTask,
    getTodayStr, currentTimeMinutes, currentTime,
    darkMode, isMobile, isTablet, use24HourClock,
    setTaskContextMenu,
    cardBg, borderClass, textPrimary, textSecondary, hoverBg,
    expandedNotesTaskId, setExpandedNotesTaskId,
    updateTaskNotes, addSubtask, toggleSubtask, deleteSubtask, updateSubtaskTitle,
    longPressTriggeredRef, longPressTimerRef,
    mobileActiveTab,
    showDeadlinePicker, setShowDeadlinePicker,
    projects,
  } = useDayPlannerCtx();
  const { loadWikiNote, saveWikiNote, openInObsidian } = useSyncCtx();
  // Project note (companion §4.3): a badge that opens the linked note, or a
  // warning while the note is missing from the vault (ruling F).
  const noteLink = noteLinkOf(project);
  const noteBadge = noteLink && (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); if (!noteLink.missing) openInObsidian?.(noteLink.name); }}
      className={`flex-shrink-0 p-1 rounded ${noteLink.missing ? 'text-amber-500' : `${textSecondary} opacity-60 hover:opacity-100`}`}
      title={noteLink.missing ? `Obsidian note missing: ${noteLink.name}` : `Open "${noteLink.name}" in Obsidian`}
      aria-label={noteLink.missing ? 'Obsidian note missing' : 'Open project note in Obsidian'}
    >
      {noteLink.missing ? <AlertTriangle size={12} /> : <BookOpen size={12} />}
    </button>
  );
  const { goals, deleteProject, updateProject, setPlannerProjectId, generateAISubtasks, aiSubtasksLoadingForTask, aiConfig, showGoalsDashboard, enterHyperGlanceMode, isVisibleForUser } = useFeaturesCtx();

  const isScheduled = (t) => !!tasks.find(s => s.id === t.id);

  // Today, for a task row's deadline: the app's clock, read the way the
  // deadline strip above the board reads it (GoalDashboard), so a date turns
  // overdue on the row and in the strip at the same moment.
  const deadlineTodayStr = dateToString(currentTime || new Date());

  // Right-click on a task row: the app's task menu, as on every other task
  // surface (#2263). Edit and Rename open what the row's title opens (the
  // project flavour of the editor, which keeps an unscheduled project task
  // unscheduled). Pointer devices only: a long-press on touch drags the row.
  const openRowMenu = (task) => (setTaskContextMenu && !isMobile && !isTablet ? (e) => {
    e.preventDefault();
    e.stopPropagation();
    setTaskContextMenu({
      x: e.clientX, y: e.clientY,
      taskId: task.id,
      isRecurring: false,
      isImported: !!task.imported,
      isAllDay: !!task.isAllDay,
      dateStr: task.date || dateToString(new Date()),
      onEdit: () => openMobileEditTask?.(task, false),
    });
  } : undefined);

  const toggleTaskComplete = (taskId) => {
    const scheduled = tasks.find(t => t.id === taskId);
    if (scheduled) {
      // completedAt matches toggleComplete's stamp (local-offset ISO) so the
      // completion log carries a wall-clock time; the old shape stamped
      // nothing here and a bare date below, which logged time-less entries.
      setTasks(prev => prev.map(t => t.id === taskId ? reopenTask(t, { ...t, completed: !t.completed, completedAt: !t.completed ? completionTimestamp() : null }, projects) : t));
      return;
    }
    // Unscheduled: toggle + reorder within project
    setUnscheduledTasks(prev => {
      const updated = prev.map(t => t.id === taskId ? reopenTask(t, { ...t, completed: !t.completed, completedAt: !t.completed ? completionTimestamp() : null }, projects) : t);
      const nowComplete = updated.find(t => t.id === taskId)?.completed;
      // By id alone: a reopen in an archived project unlinks the task
      // (reopenTask), and it must not be left in `others` as well as spliced back.
      const others = updated.filter(t => t.id !== taskId);
      const moved = updated.find(t => t.id === taskId);
      if (nowComplete) {
        const lastProjectIdx = others.reduce((max, t, i) => t.projectId === project.id ? i : max, -1);
        others.splice(lastProjectIdx + 1, 0, moved);
      } else {
        const firstProjectIdx = others.findIndex(t => t.projectId === project.id);
        others.splice(firstProjectIdx === -1 ? 0 : firstProjectIdx, 0, moved);
      }
      return others;
    });
  };

  const [quickAddTitle, setQuickAddTitle] = useState('');
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  // In a repeating project the quick-add makes a series unless this is
  // switched off for the one task (QuickAddRepeatToggle); on each time the
  // field opens.
  const [quickAddRepeats, setQuickAddRepeats] = useState(true);
  const [showConfirm, setShowConfirm] = useState(false);
  const [tasksExpanded, setTasksExpanded] = useState(false);
  const [compactExpanded, setCompactExpanded] = useState(false);
  const [dragIdx, setDragIdx] = useState(null);
  const [dragOverIdx, setDragOverIdx] = useState(null);
  const touchDragRef = useRef({ active: false, fromIdx: null, overIdx: null });

  const handleDelete = () => setShowConfirm(true);

  const parentGoal = project.goalId ? goals.find(g => g.id === project.goalId) : null;
  // Effective project color (own color → goal color → blue); standalone cards
  // are colored the same way as goal children.
  const projectColor = getProjectColor(project, parentGoal);
  const projectHex = toHex(projectColor);
  // Project-level target-date badge (the project's own due date, not a task
  // deadline). Completed projects hide it, like the Stalled badge: their date
  // is history. Getter called only for a project that has one, so a card
  // without a target date never needs the context clock.
  // On hold (utils/projectStatus.js) hides it too: a paused project stops
  // asking for attention.
  const onHold = isOnHold(project);
  const hasTargetDate = !!project.targetDate && project.status !== 'completed' && !onHold;
  const targetDateInfo = hasTargetDate
    ? projectTargetDateInfo(project, getTodayStr ? getTodayStr() : dateToString(new Date()))
    : null;
  const showTargetDate = hasTargetDate && !!targetDateInfo;
  const projectCadence = project.status !== 'completed' ? projectRecurrenceOf(project) : null;
  // What the quick-add reads to make a series (repeatingProjectSeries), so
  // its switch shows exactly when a series would be made.
  const quickAddCadence = projectRecurrenceOf(project);
  const projectRepeats = !!quickAddCadence;
  // Eyeball toggle (standalone cards only): hides task count, progress bars,
  // and completed tasks. Persisted on the project so it syncs and survives reloads.
  const detailsHidden = !parentGoal && !!project.detailsHidden;

  // Multi-user: only count/show the current user's tasks within the project.
  const allTasks = [...tasks, ...unscheduledTasks].filter(isVisibleForUser);
  const projectTasks = allTasks.filter(t => t.projectId === project.id && !t.archived);
  const completedCount = projectTasks.filter(t => t.completed).length;
  const totalCount = projectTasks.length;
  const progress = calculateProjectProgress(project.id, allTasks);
  // One gate for every surface (utils/stalledBadge.js): goal-linked only, the
  // goal's opt-out, no active hyperGLANCE session.
  const stalled = isProjectFlaggedStalled(project, parentGoal, allTasks, recurringTasks, currentTimeMinutes);

  // All project tasks: unscheduled (by projectOrder, utils/projectOrder.js,
  // then array order) then scheduled (by date), completed last
  const projectUnscheduled = sortByProjectOrder(unscheduledTasks.filter(t => t.projectId === project.id && !t.archived && isVisibleForUser(t)));
  const projectScheduled = tasks.filter(t => t.projectId === project.id && !t.archived && isVisibleForUser(t))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  // Recurring series belonging to the project — listed once per series via
  // RecurringSeriesRow (never expanded per occurrence, so a daily task can't
  // flood the list). Not counted in the task count or the main bar, since a
  // series never completes; today's occurrences have a bar of their own below.
  // Ended series (past endDate / maxOccurrences exhausted) are hidden so
  // finished templates don't become permanent clutter.
  // Memoised: this card re-renders every minute (currentTimeMinutes), and
  // getNextOccurrence walks the series. ProjectPlanner already memoises the
  // same filter.
  const projectRecurring = useMemo(
    () => recurringTasks.filter(t => t.projectId === project.id && !t.archived && isVisibleForUser(t) && getNextOccurrence(t) !== null),
    [recurringTasks, project.id, isVisibleForUser],
  );
  // No bar when there is no measurement to draw (calculateProjectProgress
  // returns null). That covers both a project whose only work is a recurring
  // series and one that is simply empty — neither has ever had a meaningful
  // percentage, they just used to claim 0%.
  const hasProgress = progress !== null;
  // The count is a separate statement. "0/0 tasks" is true and useful for an
  // empty project, but reads as wrong above a list of recurring series, so it
  // goes only in that case.
  const countIsMisleading = totalCount === 0 && projectRecurring.length > 0;
  // Today's repeating tasks, duration-weighted like the bar above and kept
  // apart from it (agenda-core projectDayProgress): a series never finishes,
  // so its work is measured by the day, and the bar starts again tomorrow.
  const todayStr = getTodayStr ? getTodayStr() : dateToString(new Date());
  // In a repeating project a one-off dated today is part of the day's work
  // too (an extra task beside the ones that repeat), so it counts here; in
  // any other project the bar is its repeating tasks alone.
  const dayProgress = useMemo(
    () => projectDayProgress(project.id, recurringTasks, todayStr, isVisibleForUser,
      projectRepeats ? { tasks } : undefined),
    [recurringTasks, project.id, todayStr, isVisibleForUser, projectRepeats, tasks],
  );
  // The same order the Project widget lists (utils/projectOrder.js), under
  // the project's own task order (#2394): manual, or deadlines first.
  const allProjectDisplayTasks = orderProjectTasks(projectScheduled, projectUnscheduled, project.taskSort);
  // The rows that can be dragged, which the drag indexes count through: every
  // open unscheduled task, or under the deadline order only the undated ones.
  const draggableTasks = draggableProjectTasks(projectUnscheduled, project.taskSort);
  const applyDragReorder = (fromIdx, toIdx) => {
    const ids = dragReorderIds(projectUnscheduled, project.taskSort, fromIdx, toIdx);
    if (ids) reorderUnscheduledTasks(applyProjectReorder(unscheduledTasks, ids));
  };
  const VISIBLE_COUNT = visibleCount;
  const displayableTasks = detailsHidden
    ? allProjectDisplayTasks.filter(t => !t.completed)
    : allProjectDisplayTasks;
  const hasMore = displayableTasks.length > VISIBLE_COUNT;
  const visibleTasks = tasksExpanded ? displayableTasks : displayableTasks.slice(0, VISIBLE_COUNT);
  // Repeating rows open the same notes panel, on the occurrence the row
  // shows (today's, or the next: seriesDate): its id routes the notes and
  // checklist actions to the series, and a ticked subtask to that day.
  const seriesInstances = projectRecurring.map(template => seriesInstance(template, seriesDate(template, todayStr)).instance);
  const expandedTask = allProjectDisplayTasks.find(t => t.id === expandedNotesTaskId)
    ?? seriesInstances.find(t => t.id === expandedNotesTaskId)
    ?? null;

  // The notes column (taskRowSlots.js): on every row, repeating ones too.
  const notesButton = (task) => (
    <button
      data-row-notes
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
      className={`notes-toggle-button ${ROW_ICON_BOX} rounded transition-colors ${hoverBg} ${
        hasNotesOrSubtasks(task) || extractWikilinks(task.title).length > 0 ? `${textSecondary} opacity-70` : `${textSecondary} opacity-25`
      }`}
      title={isLinkOnlyTask(task) ? `${noteActionTarget(task)} (${t('common.edit')})` : t('sched.notesSubtasks')}
    >
      <NoteIcon task={task} size={10} />
    </button>
  );

  // ── Drag-to-reorder ────────────────────────────────────────────────────────
  const handleDragStart = (e, idx) => {
    setDragIdx(idx);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e, idx) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (idx !== dragOverIdx) setDragOverIdx(idx);
  };

  const handleDrop = (e, idx) => {
    e.preventDefault();
    if (dragIdx === null || dragIdx === idx) {
      setDragIdx(null);
      setDragOverIdx(null);
      return;
    }
    // The new order as a field on each task (utils/projectOrder.js): syncs
    // on both tiers and survives the Obsidian cycle, which rebuilds the
    // array. The array positions move too, as before.
    applyDragReorder(dragIdx, idx);
    setDragIdx(null);
    setDragOverIdx(null);
  };

  const handleDragEnd = () => {
    setDragIdx(null);
    setDragOverIdx(null);
  };

  // ── Touch drag-to-reorder (mobile/iOS) ──────────────────────────────────────
  // iOS WebKit broke this in two ways that Android/desktop don't hit: React's
  // synthetic onTouchMove is passive, so e.preventDefault() is ignored, and the
  // parent row's draggable={true} makes a long-press start a native HTML5 drag
  // that hijacks the gesture. So the grip's touch reorder never landed on iOS.
  // Mirror the app's proven touch-DnD pattern (useDragDrop): set up the listeners
  // at the document level with { passive: false } so preventDefault works, and
  // cancel dragstart for the duration of the drag so the native drag can't fire.
  const finishGripTouch = () => {
    if (!touchDragRef.current.active) return;
    const { fromIdx, overIdx } = touchDragRef.current;
    touchDragRef.current = { active: false, fromIdx: null, overIdx: null };
    if (fromIdx !== null && overIdx !== null && fromIdx !== overIdx) applyDragReorder(fromIdx, overIdx);
    setDragIdx(null);
    setDragOverIdx(null);
  };

  const handleGripTouchStart = (e, idx) => {
    touchDragRef.current = { active: true, fromIdx: idx, overIdx: null };
    setDragIdx(idx);

    const onMove = (moveEvent) => {
      if (!touchDragRef.current.active) return;
      moveEvent.preventDefault(); // honoured: this listener is non-passive
      const touch = moveEvent.touches[0];
      if (!touch) return;
      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      const taskEl = el?.closest('[data-drag-idx]');
      if (taskEl) {
        const overIdx = parseInt(taskEl.getAttribute('data-drag-idx'), 10);
        if (!isNaN(overIdx)) {
          touchDragRef.current.overIdx = overIdx;
          setDragOverIdx(overIdx);
        }
      }
    };
    // Block the parent draggable row from starting a native iOS drag mid-gesture.
    const preventDrag = (de) => de.preventDefault();
    const onEnd = () => {
      document.removeEventListener('touchmove', onMove);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onEnd);
      document.removeEventListener('dragstart', preventDrag);
      finishGripTouch();
    };
    document.addEventListener('touchmove', onMove, { passive: false });
    document.addEventListener('touchend', onEnd);
    document.addEventListener('touchcancel', onEnd);
    document.addEventListener('dragstart', preventDrag);
  };

  // Whole-row long-press reorder on non-iOS touch devices. Same refs and
  // finish as the grip path; the helper owns the hold, the document
  // listeners and the scroll-versus-hold decision.
  const handleRowTouchStart = (e, idx) => {
    beginLongPressReorder(e, {
      idx,
      onActivate: (fromIdx) => {
        touchDragRef.current = { active: true, fromIdx, overIdx: null };
        setDragIdx(fromIdx);
      },
      onOver: (overIdx) => {
        touchDragRef.current.overIdx = overIdx;
        setDragOverIdx(overIdx);
      },
      onEnd: ({ activated }) => { if (activated) finishGripTouch(); },
    });
  };

  // ── Quick-add ──────────────────────────────────────────────────────────────
  // Lands at the top of the project's unscheduled tasks, as in PLANNER
  // (utils/projectOrder.js topProjectOrder).
  const handleQuickAdd = (e) => {
    e.preventDefault();
    const title = quickAddTitle.trim();
    if (!title) return;
    // Title (with the default tags), colour, duration, notes, checklist and
    // users: what the project gives a new task (utils/projectTaskDefaults.js).
    const fields = projectTaskFields(project, parentGoal, { title }, { defaultDuration: readDefaultTaskDuration() });
    // In a repeating project it is a series on the project's cadence
    // (utils/repeatingProject.js), unless the switch made it a one-off.
    const series = quickAddRepeats ? repeatingProjectSeries(project, fields, { todayStr }) : null;
    if (series) {
      setRecurringTasks(prev => [...prev, series]);
    } else {
      setUnscheduledTasks(prev => [...prev, {
        id: crypto.randomUUID(),
        projectOrder: topProjectOrder(projectUnscheduled),
        ...fields,
        completed: false,
        isAllDay: false,
        priority: 0,
        projectId: project.id,
        lastModified: new Date().toISOString(),
      }]);
    }
    setQuickAddTitle('');
    setShowQuickAdd(false);
    setQuickAddRepeats(true);
  };

  // ── Reveal a task's row (the Projects tab's deadline strip) ───────────────
  // The row may be under the "N more" fold, or, on a completed project's
  // compact card, in a list that is closed: open what hides it first. The
  // scroll runs in a second effect, after the render that drew the row.
  const [flash, setFlash] = useState(null); // { taskId, nonce }
  const flashRowRef = useRef(null);
  const revealRef = useRef(null);
  revealRef.current = () => {
    const taskId = revealTask?.taskId;
    const list = compact ? allProjectDisplayTasks : displayableTasks;
    const idx = list.findIndex(task => task.id === taskId);
    if (idx === -1) return;
    if (compact) setCompactExpanded(true);
    else if (idx >= VISIBLE_COUNT) setTasksExpanded(true);
    setFlash({ taskId, nonce: revealTask.nonce });
  };
  const revealNonce = revealTask?.nonce ?? null;
  useEffect(() => { if (revealNonce !== null) revealRef.current(); }, [revealNonce]);
  const flashNonce = flash?.nonce ?? null;
  useEffect(() => {
    if (flashNonce === null) return undefined;
    const row = flashRowRef.current;
    const card = row?.closest('[data-project-card]');
    if (row && card) scrollCardRowIntoView(card, row);
    const timer = setTimeout(() => setFlash(cur => (cur?.nonce === flashNonce ? null : cur)), REVEAL_FLASH_MS);
    return () => clearTimeout(timer);
  }, [flashNonce]);
  const flashTaskId = flash?.taskId ?? null;
  const flashRowClass = 'ring-2 ring-inset ring-blue-500 bg-blue-500/10';

  // ── Compact view for completed projects ───────────────────────────────────
  if (compact) {
    const btnBase = `p-1 rounded-lg transition-colors`;
    const editBtn = darkMode ? 'text-gray-600 hover:text-gray-300 hover:bg-gray-700' : 'text-stone-300 hover:text-stone-600 hover:bg-stone-100';
    const delBtn  = darkMode ? 'text-gray-600 hover:text-red-400 hover:bg-red-900/20' : 'text-stone-300 hover:text-red-500 hover:bg-red-50';
    return (
      <>
        <div
          ref={ref}
          data-project-card={project.id}
          className={`flex flex-col rounded-xl border overflow-hidden ${
            darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-stone-200'
          } ${isMobile || wide ? 'w-full' : 'min-w-[180px] max-w-[260px] w-full'}`}
          style={{ borderLeft: `3px solid ${projectHex}88` }}
        >
          {/* Row 1: title and its Done badge, then edit/delete. The badge sits
              with the title, as On hold does on the full card; a long title
              truncates and the badge stays. */}
          <div className={`flex items-center gap-1.5 px-3 pt-2.5 ${totalCount > 0 ? 'pb-1' : 'pb-2.5'} dnd-no-select`}>
            {dragHandleProps && (
              <div {...dragHandleProps} data-drag-handle className={`flex-shrink-0 p-1.5 -m-1 cursor-grab active:cursor-grabbing ${textSecondary} opacity-30 hover:opacity-60 transition-opacity touch-none select-none`} title={t('sched.dragToReorder')}>
                <GripVertical size={12} />
              </div>
            )}
            <div data-project-title-row className="flex-1 min-w-0 flex items-center gap-1.5">
              <span className={`text-sm font-medium ${textPrimary} min-w-0 truncate`}>
                {project.title}
              </span>
              <span data-done-chip className={`flex-shrink-0 flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                darkMode ? 'bg-green-900/50 text-green-400' : 'bg-green-50 text-green-600'
              }`}>
                <CheckCircle2 size={9} />
                {t('common.done')}
              </span>
            </div>
            {noteBadge}
            {onMoveToClick && (
              <button onClick={() => onMoveToClick(project)} className={`${btnBase} ${editBtn}`} title={t('goals.dropToReassign')} aria-label={t('goals.dropToReassign')}>
                <LogIn size={12} />
              </button>
            )}
            <button onClick={() => onEditClick?.()} className={`${btnBase} ${editBtn}`} aria-label={t('common.edit')}>
              <Edit2 size={12} />
            </button>
            <button onClick={handleDelete} className={`${btnBase} ${delBtn}`} aria-label={t('common.delete')}>
              <Trash2 size={12} />
            </button>
          </div>
          {/* Row 2: task count + expand chevron; nothing to show without tasks */}
          {totalCount > 0 && (
            <div className="flex items-center gap-2 px-3 pb-2.5">
              <span className={`text-xs ${textSecondary} opacity-60`}>{t('common.taskProgress', { done: completedCount, total: totalCount })}</span>
              <button
                onClick={() => setCompactExpanded(v => !v)}
                className={`ml-auto ${btnBase} ${editBtn}`}
                aria-label={compactExpanded ? t('sched.hide') : t('sched.show')}
              >
                <ChevronDown size={13} className={`transition-transform ${compactExpanded ? 'rotate-180' : ''}`} />
              </button>
            </div>
          )}
          {/* Expanded task list */}
          {compactExpanded && totalCount > 0 && (
            <div className={`border-t px-3 py-2 flex flex-col gap-1 ${
              darkMode ? 'border-gray-700' : 'border-stone-100'
            }`}>
              {allProjectDisplayTasks.map(t => (
                <div
                  key={t.id}
                  data-project-task={t.id}
                  data-task-revealed={t.id === flashTaskId ? 'true' : undefined}
                  ref={t.id === flashTaskId ? flashRowRef : undefined}
                  className={`flex items-center gap-1.5 rounded -mx-1.5 px-1.5 py-0.5 -my-0.5 transition-colors ${t.id === flashTaskId ? flashRowClass : ''}`}
                >
                  {t.completed
                    ? <CheckCircle2 size={11} className="text-emerald-500 flex-shrink-0" />
                    : <Square size={11} className={`${textSecondary} opacity-50 flex-shrink-0`} />
                  }
                  <span className={`text-xs ${t.completed ? `line-through ${textSecondary} opacity-50` : textPrimary} truncate`}>
                    {renderTitle(t.title)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
        {showConfirm && createPortal(
          <ConfirmDialog
            title={`${t('common.delete')} "${project.title}"?`}
            message="Tasks linked to this project will remain but won't be grouped."
            onConfirm={() => { setShowConfirm(false); deleteProject(project.id); }}
            onCancel={() => setShowConfirm(false)}
          />,
          document.body
        )}
      </>
    );
  }

  return (
    <>
    <div
      ref={ref}
      data-project-card={project.id}
      data-project-on-hold={onHold || undefined}
      className={`flex flex-col rounded-xl border overflow-hidden ${
        darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-stone-200'
      } ${isMobile || wide ? 'w-full' : 'min-w-[180px] max-w-[260px] w-full'} ${onHold ? 'opacity-70' : ''}`}
    >
      {/* Project color bar */}
      <div className="h-1.5 flex-shrink-0" style={{ background: projectHex + 'bb' }} />
      {/* Card body */}
      <div className="flex flex-col gap-2 p-3">
        {/* Header: title + badges + edit + delete */}
        <div className="flex items-start gap-2 dnd-no-select">
          {/* The grip centres on the whole title block (self-center in an
              items-start row): on the line for one-line titles, between the
              lines for two-line ones. */}
          {dragHandleProps && (
            <div {...dragHandleProps} data-drag-handle className={`flex-shrink-0 self-center px-1.5 py-1 -mx-1 -my-1 flex items-center cursor-grab active:cursor-grabbing ${textSecondary} opacity-30 hover:opacity-60 transition-opacity touch-none select-none`} title={t('sched.dragToReorder')}>
              <GripVertical size={14} />
            </div>
          )}
          {/* The target date sits under the title, not beside it: beside it,
              the header's buttons squeezed a phone-width title until it ran
              under the badge. A long one-word title wraps rather than overflow. */}
          <div data-project-title-block className="flex-1 min-w-0 flex flex-col items-start gap-1">
            {/* On hold and Done sit with the title they describe, not among the
                buttons; on a narrow card they wrap under the title. */}
            <div data-project-title-row className="flex flex-wrap items-center gap-x-1.5 gap-y-1 max-w-full min-w-0">
              <span className={`text-sm font-semibold ${textPrimary} leading-tight break-words max-w-full`}>
                {project.title}
              </span>
              {onHold && (
                <span data-on-hold-chip className={`flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                  darkMode ? 'bg-gray-700 text-gray-300' : 'bg-stone-100 text-stone-600'
                }`}>
                  <CirclePause size={9} />
                  {t('goals.onHold')}
                </span>
              )}
              {project.status === 'completed' && (
                <span data-done-chip className={`flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-medium whitespace-nowrap ${
                  darkMode ? 'bg-green-900/50 text-green-400' : 'bg-green-50 text-green-600'
                }`}>
                  <CheckCircle2 size={9} />
                  {t('common.done')}
                </span>
              )}
            </div>
            {showTargetDate && (
              <span
                data-project-target-date
                className={`flex items-center gap-0.5 text-[10px] py-0.5 rounded-full font-medium whitespace-nowrap ${
                  targetDateInfo.overdue
                    ? 'px-1.5 bg-red-500/15 text-red-500'
                    : targetDateInfo.dueToday || targetDateInfo.soon
                    ? 'px-1.5 bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    // No pill, so no inset: the date lines up under the title.
                    : `${textSecondary} opacity-70`
                }`}
                title={
                  `${t('goals.target')}: ${formatDeadlineDate(project.targetDate)}`
                  + (targetDateInfo.overdue ? ` (${t('goals.daysOverdue', { count: -targetDateInfo.days })})` : '')
                }
              >
                <Calendar size={9} />
                {formatDeadlineDate(project.targetDate)}
              </span>
            )}
            {/* A repeating project's cadence (utils/repeatingProject.js),
                which new tasks in it take. */}
            {projectCadence && (
              <span
                data-project-repeat
                className={`flex items-center gap-0.5 text-[10px] py-0.5 font-medium whitespace-nowrap ${textSecondary} opacity-70`}
              >
                <Repeat size={9} />
                {getRecurrenceLabel(projectCadence, t, locale)}
              </span>
            )}
          </div>
          {noteBadge}
          {hyperGlanceRuns(project) && project.status !== 'completed' && (() => {
              const instance = getActiveHGInstance(project, currentTimeMinutes);
              if (!instance) return null;
              const hg = project.hyperglance;
              const effectiveTime = hg.scheduledTimeOverrides?.[instance.date] || hg.scheduledTime;
              let timeStr = '';
              if (effectiveTime) {
                const [h, m] = effectiveTime.split(':').map(Number);
                if (use24HourClock) {
                  timeStr = ` ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
                } else {
                  const h12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
                  const ampm = h < 12 ? 'AM' : 'PM';
                  timeStr = ` ${h12}:${String(m).padStart(2, '0')} ${ampm}`;
                }
              }
              let dateLabel;
              if (instance.isOverdue) {
                dateLabel = t('common.overdue');
              } else {
                const todayStr = dateToString(new Date());
                if (instance.date === todayStr) {
                  dateLabel = t('common.today');
                } else {
                  const d = new Date(instance.date + 'T00:00:00');
                  const today = new Date(); today.setHours(0, 0, 0, 0);
                  const diffDays = Math.round((d - today) / 86400000);
                  if (diffDays === 1) dateLabel = t('common.tomorrow');
                  else if (diffDays <= 6) dateLabel = formatLocalizedDate(d, { weekday: 'short' }, locale);
                  else dateLabel = formatLocalizedDate(d, { month: 'short', day: 'numeric' }, locale);
                }
              }
              const color = hg.color || '#4f46e5';
              return (
                <button
                  onClick={() => enterHyperGlanceMode(project.id, instance.date)}
                  className={`flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded-full font-semibold flex-shrink-0${instance.isOverdue ? ' bg-orange-400/20 text-orange-400' : ''}`}
                  style={instance.isOverdue ? {} : { backgroundColor: hexToRgba(color, 0.15), color }}
                >
                  <Zap size={9} />
                  {dateLabel}{timeStr}
                </button>
              );
            })()}
          <div className="flex items-center gap-1 flex-shrink-0">
            {project.status !== 'completed' && (
              <AddFromInbox
                project={project}
                parentGoal={parentGoal}
                buttonClass={`p-1 rounded-lg transition-colors ${darkMode ? 'text-gray-600 hover:text-gray-300 hover:bg-gray-700' : 'text-stone-300 hover:text-stone-600 hover:bg-stone-100'}`}
              />
            )}
            {onMoveToClick && (
              <button
                onClick={() => onMoveToClick(project)}
                className={`p-1 rounded-lg transition-colors ${darkMode ? 'text-gray-600 hover:text-gray-300 hover:bg-gray-700' : 'text-stone-300 hover:text-stone-600 hover:bg-stone-100'}`}
                title={t('goals.dropToReassign')}
                aria-label={t('goals.dropToReassign')}
              >
                <LogIn size={12} />
              </button>
            )}
            {stalled && project.status !== 'completed' && (
              <span className={`flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full ${
                darkMode ? 'bg-yellow-900/50 text-yellow-400' : 'bg-yellow-50 text-yellow-600'
              }`}>
                <AlertTriangle size={10} />
                {t('goals.stalled', 'Stalled')}
              </span>
            )}
            {!parentGoal && (
              <button
                onClick={() => updateProject(project.id, { detailsHidden: !project.detailsHidden })}
                className={`p-1 rounded-lg transition-colors ${
                  darkMode ? 'text-gray-600 hover:text-gray-300 hover:bg-gray-700' : 'text-stone-300 hover:text-stone-600 hover:bg-stone-100'
                }`}
                title={detailsHidden ? t('goals.showDetails', 'Show details') : t('goals.hideDetails', 'Hide details')}
                aria-label={detailsHidden ? t('goals.showProjectDetails', 'Show project details') : t('goals.hideProjectDetails', 'Hide project details')}
              >
                {detailsHidden ? <EyeOff size={12} /> : <Eye size={12} />}
              </button>
            )}
            <button
              onClick={() => onEditClick?.()}
              className={`p-1 rounded-lg transition-colors ${
                darkMode ? 'text-gray-600 hover:text-gray-300 hover:bg-gray-700' : 'text-stone-300 hover:text-stone-600 hover:bg-stone-100'
              }`}
              aria-label={t('common.edit')}
            >
              <Edit2 size={12} />
            </button>
            <button
              onClick={handleDelete}
              className={`p-1 rounded-lg transition-colors ${
                darkMode ? 'text-gray-600 hover:text-red-400 hover:bg-red-900/20' : 'text-stone-300 hover:text-red-500 hover:bg-red-50'
              }`}
              aria-label={t('common.delete')}
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>

        {/* Task count — hidden by the standalone-card eyeball toggle */}
        {!detailsHidden && !countIsMisleading && (
          <span className={`text-xs ${textSecondary}`}>
            {t('common.taskProgress', { done: completedCount, total: totalCount })}
          </span>
        )}

        {/* Progress bar — hidden by the standalone-card eyeball toggle */}
        {!detailsHidden && hasProgress && <ProjectProgress progress={progress} compact />}

        {/* Today's repeating tasks: their own count and bar, weighted by
            duration, starting again each day. Hidden by the same toggle. */}
        {!detailsHidden && dayProgress && (
          <div data-project-today className="flex flex-col gap-1">
            <div className={`flex items-center justify-between gap-2 text-xs ${textSecondary}`}>
              <span className="inline-flex items-center gap-1">
                <Repeat size={11} className="flex-shrink-0" />
                {t('goals.todayProgress', { done: dayProgress.done, total: dayProgress.total })}
              </span>
              <span className="whitespace-nowrap">
                {t('goals.todayTime', { done: formatDuration(dayProgress.doneMinutes, t), total: formatDuration(dayProgress.totalMinutes, t) })}
              </span>
            </div>
            <ProjectProgress progress={dayProgress.progress} compact />
          </div>
        )}

        {/* Unscheduled task list */}
        {displayableTasks.length > 0 && (
          <div className={`flex flex-col gap-0.5 pt-2 border-t ${borderClass}`}>
            {visibleTasks.map((task) => {
              const scheduled = isScheduled(task);
              const incompleteUnscheduledIdx = !scheduled && !task.completed
                ? draggableTasks.findIndex(u => u.id === task.id)
                : -1;
              const draggable = incompleteUnscheduledIdx !== -1;
              // Under the deadline order an open dated task has no grip (its
              // date places it); it keeps the grip's width, so the deadline
              // buttons stay in one column down the list.
              const heldByDeadline = !scheduled && !task.completed && !draggable;
              // Whole-row HTML5 drag off-iOS (Android/desktop — grab anywhere on
              // the row); grip-only touch drag on iOS (see IS_IOS note above).
              const rowDraggable = draggable && !IS_IOS && !IS_LONG_PRESS_ROW;
              return (
                <div
                  key={task.id}
                  ref={task.id === flashTaskId ? flashRowRef : undefined}
                  data-project-task={task.id}
                  data-task-revealed={task.id === flashTaskId ? 'true' : undefined}
                  data-drag-idx={draggable ? incompleteUnscheduledIdx : undefined}
                  draggable={rowDraggable}
                  onDragStart={rowDraggable ? e => handleDragStart(e, incompleteUnscheduledIdx) : undefined}
                  onDragEnd={rowDraggable ? handleDragEnd : undefined}
                  onDragOver={draggable ? e => handleDragOver(e, incompleteUnscheduledIdx) : undefined}
                  onDrop={draggable ? e => handleDrop(e, incompleteUnscheduledIdx) : undefined}
                  onTouchStart={draggable && IS_LONG_PRESS_ROW ? e => handleRowTouchStart(e, incompleteUnscheduledIdx) : undefined}
                  className={`flex items-center rounded-lg select-none dnd-no-select transition-colors ${hoverBg} ${
                    task.id === flashTaskId ? flashRowClass : ''
                  } ${
                    draggable && dragIdx === incompleteUnscheduledIdx ? 'opacity-40' : ''
                  } ${
                    draggable && dragOverIdx === incompleteUnscheduledIdx && dragIdx !== incompleteUnscheduledIdx
                      ? darkMode ? 'border-t-2 border-blue-400' : 'border-t-2 border-blue-500'
                      : ''
                  }`}
                  style={{ borderLeft: `2px solid ${projectHex}99` }}
                  onContextMenu={openRowMenu(task)}
                >
                  <button
                    onClick={() => toggleTaskComplete(task.id)}
                    className={ROW_CHECK_SLOT}
                    aria-label={task.completed ? t('sched.markIncomplete') : t('sched.markComplete')}
                  >
                    {task.completed
                      ? <CheckSquare size={12} className="text-green-500" />
                      : <Square size={12} className={`${textSecondary} opacity-60`} />
                    }
                  </button>
                  <button
                    onClick={() => openMobileEditTask?.(task, false)}
                    className="flex items-center gap-1 flex-1 min-w-0 py-1.5"
                  >
                    <span data-row-title className={`text-xs flex-1 min-w-0 truncate text-left ${
                      task.completed ? `line-through opacity-40 ${textSecondary}` : textSecondary
                    }`}>
                      {renderTitle(task.title)}
                    </span>
                  </button>
                  {/* The status column (taskRowSlots.js): one icon in the same
                      place on every row, anything wider to its left. */}
                  <span data-row-status className="flex items-center flex-shrink-0">
                    {/* Deadline — unscheduled project tasks are inbox tasks, so
                        this is the inbox's deadline button and picker. Its date
                        is to the left of the icon, so it never moves the notes
                        and grip columns. */}
                    {!scheduled && !task.completed && (
                      <div className="deadline-picker-container relative flex-shrink-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setShowDeadlinePicker(showDeadlinePicker === task.id ? null : task.id);
                          }}
                          // A deadline behind us wears the strip's overdue red
                          // (its token and its check, utils/projectDeadlineStrip.js);
                          // today's and later ones keep the blue.
                          data-deadline-overdue={isDeadlineOverdue(task.deadline, deadlineTodayStr) ? 'true' : undefined}
                          className={`flex items-center rounded transition-colors ${hoverBg} ${
                            isDeadlineOverdue(task.deadline, deadlineTodayStr) ? DEADLINE_URGENT_TEXT_CLASS
                              : task.deadline ? (darkMode ? 'text-blue-400' : 'text-blue-600') : `${textSecondary} opacity-40`
                          }`}
                          title={task.deadline
                            ? t('task.deadlineWithDate', { date: formatDeadlineDate(task.deadline), defaultValue: 'Deadline: {{date}}' })
                            : t('task.setDeadline', { defaultValue: 'Set deadline' })}
                        >
                          {task.deadline && <span className="pl-1 text-[10px] font-medium whitespace-nowrap">{formatDeadlineDate(task.deadline)}</span>}
                          <span data-row-status-icon className={ROW_ICON_BOX}><Calendar size={10} /></span>
                        </button>
                        {showDeadlinePicker === task.id && (
                          <DeadlinePickerPopover
                            portal
                            taskId={task.id}
                            currentDeadline={task.deadline}
                            onClose={() => setShowDeadlinePicker(null)}
                          />
                        )}
                      </div>
                    )}
                    {/* Scheduled marker. It is NOT a control, and it must not be
                        mistaken for the dimmed deadline button that unscheduled
                        rows carry in the same slot, so it uses a clock rather
                        than a calendar and says what it means on hover (#2116
                        review). */}
                    {scheduled && (
                      <div
                        className={`${ROW_ICON_BOX} ${textSecondary} opacity-40`}
                        title={t('planner.scheduled', 'Scheduled')}
                        aria-label={t('planner.scheduled', 'Scheduled')}
                        role="img"
                        data-scheduled-marker
                        data-row-status-icon
                      >
                        <Clock size={10} />
                      </div>
                    )}
                    {/* A done unscheduled task has no status: its place stays. */}
                    {!scheduled && task.completed && <span data-row-status-icon className={ROW_ICON_BOX} aria-hidden="true" />}
                  </span>
                  {notesButton(task)}
                  {draggable ? (
                    // iOS-only drag source. On iOS the row can't be draggable (it
                    // starves the touch listeners), so the grip carries the drag and
                    // the touch path; data-drag-handle + select-none apply the iOS
                    // selection/callout guards. Off-iOS the whole row is the HTML5
                    // drag source (above) and the grip is just the visual handle, so
                    // we don't make it draggable there — that keeps Android's
                    // flawless whole-row behaviour exactly as it was.
                    <div
                      data-drag-handle
                      draggable={IS_IOS}
                      onDragStart={IS_IOS ? e => handleDragStart(e, incompleteUnscheduledIdx) : undefined}
                      onDragEnd={IS_IOS ? handleDragEnd : undefined}
                      onTouchStart={IS_IOS ? e => handleGripTouchStart(e, incompleteUnscheduledIdx) : undefined}
                      className={`${ROW_GRIP_SLOT} cursor-grab active:cursor-grabbing touch-none select-none ${textSecondary} opacity-30`}
                      aria-label={t('sched.dragToReorder')}
                    >
                      <GripVertical size={12} />
                    </div>
                  ) : (
                    // A row with no grip keeps its width, so the columns stay
                    // put. `data-no-grip` marks the one the deadline order holds
                    // in place (an open dated task), as the Planner does.
                    <div className={ROW_GRIP_SLOT} data-no-grip={heldByDeadline ? '' : undefined} aria-hidden="true"><div className="w-3 h-3" /></div>
                  )}
                </div>
              );
            })}

            {/* Expand / collapse toggle */}
            {hasMore && (
              <button
                onClick={() => setTasksExpanded(v => !v)}
                className={`flex items-center gap-1 text-xs ${textSecondary} ${hoverBg} rounded-lg px-1.5 py-1 transition-colors w-full mt-0.5`}
              >
                <ChevronDown
                  size={11}
                  className={`transition-transform duration-150 ${tasksExpanded ? 'rotate-180' : ''}`}
                />
                {tasksExpanded
                  ? t('sched.hide')
                  : `${allProjectDisplayTasks.length - VISIBLE_COUNT} ${t('settings.more')}`
                }
              </button>
            )}
          </div>
        )}

        {/* Recurring series — one row per template, never per occurrence */}
        {projectRecurring.length > 0 && (
          <div className={`flex flex-col gap-0.5 ${displayableTasks.length > 0 ? 'pt-1' : `pt-2 border-t ${borderClass}`}`}>
            {projectRecurring.map((template, i) => (
              <RecurringSeriesRow
                key={template.id}
                template={template}
                projectHex={projectHex}
                notes={notesButton(seriesInstances[i])}
                reserveGrip
              />
            ))}
          </div>
        )}

        {/* Inline quick-add task */}
        {showQuickAdd ? (
          <form onSubmit={handleQuickAdd} className="flex gap-1">
            <input
              autoFocus
              value={quickAddTitle}
              onChange={e => setQuickAddTitle(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  setShowQuickAdd(false);
                  setQuickAddTitle('');
                  setQuickAddRepeats(true);
                }
              }}
              placeholder={t('task.titlePlaceholder')}
              className={`flex-1 min-w-0 text-xs px-2 py-1.5 rounded-lg border ${borderClass} focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                darkMode
                  ? 'bg-gray-700 text-gray-100 placeholder-gray-500'
                  : 'bg-white text-stone-900 placeholder-stone-400'
              }`}
            />
            {quickAddCadence && (
              <QuickAddRepeatToggle
                on={quickAddRepeats}
                onToggle={() => setQuickAddRepeats(v => !v)}
                cadenceLabel={getRecurrenceLabel(quickAddCadence, t, locale)}
                activeHex={projectHex}
                offClass={textSecondary}
                className={`p-1.5 ${hoverBg}`}
              />
            )}
            <button
              type="submit"
              className="flex-shrink-0 p-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors"
            >
              <Plus size={12} />
            </button>
            <button
              type="button"
              onClick={() => { setShowQuickAdd(false); setQuickAddTitle(''); setQuickAddRepeats(true); }}
              className={`flex-shrink-0 p-1.5 rounded-lg ${hoverBg} transition-colors`}
            >
              <X size={12} className={textSecondary} />
            </button>
          </form>
        ) : (
          <button
            onClick={() => setShowQuickAdd(true)}
            className={`flex items-center gap-1.5 text-xs ${textSecondary} ${hoverBg} rounded-lg px-2 py-1.5 transition-colors w-full`}
          >
            <Plus size={12} />
            {t('task.addTask', 'Add task')}
          </button>
        )}

        {/* PLANNER — per-project planning dashboard (notes, hyperGLANCE, task columns) */}
        <button
          onClick={() => setPlannerProjectId(project.id)}
          className={`flex items-center justify-center gap-1.5 text-[11px] font-semibold tracking-widest uppercase rounded-lg px-2 py-1.5 border ${borderClass} ${hoverBg} transition-colors w-full`}
          style={{ color: projectHex }}
        >
          <LayoutDashboard size={12} />
          Planner
        </button>
      </div>
    </div>

    {/* Notes/subtasks panel — portalled to body, centered over viewport */}
    {/* Only render when goals tab is active — GoalDashboard stays mounted when hidden,
        so without this guard the portal fires for any project task's notes on other tabs */}
    {expandedTask && (isMobile ? mobileActiveTab === 'goals' : showGoalsDashboard) && createPortal(
      <div className={`notes-panel-container fixed z-50 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[720px] max-w-[92vw] max-h-[90vh] overflow-y-auto rounded-xl shadow-2xl border ${
        darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-stone-200'
      }`}>
        <NotesSubtasksPanel
          task={expandedTask}
          isInbox={!isScheduled(expandedTask)}
          darkMode={darkMode}
          compact={false}
          updateTaskNotes={updateTaskNotes}
          addSubtask={addSubtask}
          toggleSubtask={toggleSubtask}
          deleteSubtask={deleteSubtask}
          updateSubtaskTitle={updateSubtaskTitle}
          aiConfig={aiConfig}
          aiSubtasksLoadingForTask={aiSubtasksLoadingForTask}
          onGenerateSubtasks={generateAISubtasks}
          wikilinks={extractWikilinks(expandedTask.title).length > 0 ? extractWikilinks(expandedTask.title) : undefined}
          onLoadWikiNote={extractWikilinks(expandedTask.title).length > 0 ? loadWikiNote : undefined}
          onSaveWikiNote={extractWikilinks(expandedTask.title).length > 0 ? saveWikiNote : undefined}
          onOpenInObsidian={extractWikilinks(expandedTask.title).length > 0 ? openInObsidian : undefined}
        />
      </div>,
      document.body
    )}

    {showConfirm && createPortal(
      <ConfirmDialog
        title={`${t('common.delete')} "${project.title}"?`}
        message="Tasks linked to this project will remain but won't be grouped."
        onConfirm={() => { setShowConfirm(false); deleteProject(project.id); }}
        onCancel={() => setShowConfirm(false)}
      />,
      document.body
    )}
    </>
  );
});

ProjectCard.displayName = 'ProjectCard';

export default ProjectCard;
