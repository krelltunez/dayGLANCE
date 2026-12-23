import React, { useRef, useState } from 'react';
import TaskStarButton from './TaskStarButton.jsx';
import LogMissedButton from './LogMissedButton.jsx';
import TimeRange from './TimeRange.jsx';
import ContinuesFrom from './ContinuesFrom.jsx';
import { agendaItemSpan } from '../utils/todayAgenda.js';
import GlanceRepeatingProjects from './GlanceRepeatingProjects.jsx';
import { SERIES_OFF_AGENDA } from '../utils/calendarFilter.js';
import {
  AlarmClock, AlertCircle, AlertTriangle, BookOpen, BrainCircuit,
  Calendar, CalendarClock, CalendarDays, Check, CheckCircle, CheckSquare, ChevronDown,
  ChevronUp, Clock, ExternalLink, FileText, Filter, Flag, Inbox, LayoutGrid,
  Loader, Mic, Minus, Moon, Plus, RefreshCw, Repeat,
  Search, Settings, SkipForward, Sparkles, Sun, Target, Telescope, Trash2, X, Zap,
} from 'lucide-react';
import { nativeGetNextAlarm } from '../native.js';
import { nextAlarmWithinTomorrow, alarmHHMM } from '../utils/nextAlarm.js';
import { renderTitle, getLinkUrl, hasNotesOrSubtasks, isLinkOnlyTask, hasOnlySubtasks, isObsidianNoteOnlyTask } from '../utils/textFormatting.jsx';
import { dateToString, extractTags, extractWikilinks, formatDeadlineDate } from '../utils/taskUtils.js';
import { calculateGoalProgress } from '../utils/goalProgress.js';
import { calculateProjectProgress } from '../utils/projectProgress.js';
import { HABIT_COLORS, HABIT_ICONS } from '../constants/habits.js';
import { HabitRing } from './HabitRing.jsx';
import GoalRing from './GoalRing.jsx';
import GettingStartedChecklist from './GettingStartedChecklist.jsx';
import NotesSubtasksPanel from './NotesSubtasksPanel.jsx';
import EventNotesPanel, { editsDeviceCalendar } from './EventNotesPanel.jsx';
import FrameNudgeCard, { revealFrameNudgeCard } from './FrameNudgeCard.jsx';
import { useCalendarFilterSummary } from './CalendarFilterProjects.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useMcpStatus, McpBoltButton, McpStatusModal } from './McpStatusControls.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { getGlanceHGInstances, isHGSessionReachable } from '../hooks/useHyperGlance.js';
import { useTranslation } from 'react-i18next';
import { formatDuration } from '../utils/formatDuration.js';
import { notBucketed } from '../utils/bucketList.js';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { aiFeatureOn } from '../ai.js';
import { keyboardSheet } from '../utils/keyboardInset.js';

// The task notes and subtasks sheet sits on the soft keyboard rather than under it.
const NOTES_SHEET = keyboardSheet('60vh');

/**
 * @param bottomClearance Bottom padding, px, that keeps the last item clear of
 *   the floating buttons MobileLayout draws over the foot of this list
 *   (glanceFabClearance). It changes as they collapse and expand.
 */
const MobileGlanceSection = ({ bottomClearance = 16 }) => {
  // §6.5 status surface for narrow viewports: the GLANCE tab's utility row is
  // the mobile analog of the desktop settings cluster (and its neighbors
  // already open overlays), so the bolt lives here and opens the same status
  // modal as desktop. Configuration lives in Settings > Local Integrations;
  // this is status, kill switch, and bulk undo only.
  const mcp = useMcpStatus();
  const [mcpOpen, setMcpOpen] = useState(false);
  const {
    visibleDates,
    calendarRef,
    longPressTimerRef, longPressTriggeredRef,
    darkMode,
    currentTime, use24HourClock,
    selectedDate, setSelectedDate,
    mobileActiveTab, setMobileActiveTab,
    mobileSettingsView, setMobileSettingsView,
    tasks, setTasks,
    unscheduledTasks, setUnscheduledTasks,
    recycleBin, setRecycleBin,
    recurringTasks, setRecurringTasks,
    showMobileTagFilter, setShowMobileTagFilter,
    taskContextMenu, setTaskContextMenu,
    expandedNotesTaskId, setExpandedNotesTaskId,
    showDeadlinePicker, setShowDeadlinePicker,
    minimizedSections,
    activeFrameForNudge, activeFrameNudgeKey,
    showGettingStarted,
    gettingStartedItems,
    gettingStartedCompleteCount,
    setGettingStartedDismissed,
    setOnboardingComplete,
    todayAgenda,
    agendaNowMarker,
    isEventSkipped,
    glanceAhead,
    incompleteTodayTasks,
    undoToast, setUndoToast,
    cardBg, borderClass, textPrimary, textSecondary, hoverBg,
    playUISound,
    formatTime,
    toggleSection,
    toggleComplete,
    clearDeadline,
    postponeTask,
    pushUndo,
    scheduleTaskAtNextSlot,
    setShowSpotlight,
    filterByTags, filterForCalendar, getSeriesSummariesForDate,
    getTodayStr, getOverdueTasks,
    getTaskCalendarStyle,
    getTasksForDate,
    timeToMinutes,
    selectAllTags, clearTagFilter, toggleTag,
    moveToRecycleBin,
    missedLog,
    updateTaskNotes, addSubtask, toggleSubtask, deleteSubtask, updateSubtaskTitle,
    tagFilterBtnRef,
    goToDate, goToOverdueTask, scrollToHour,
    openMobileEditTask,
    glancePage, setGlancePage,
    mobileViewMode,
    setShowBucketList,
  } = useDayPlannerCtx();
  const { loadWikiNote, saveWikiNote, openInObsidian } = useSyncCtx();
  const {
    habitLongPressTimer,
    habitLongPressOpenedAt,
    dashboardSelectedChips, setDashboardSelectedChips,
    routineAddingToBucket, setRoutineAddingToBucket,
    routineNewChipName, setRoutineNewChipName,
    showRescheduleModal, setShowRescheduleModal,
    rescheduleResults, setRescheduleResults,
    rescheduleError, setRescheduleError,
    morningGlanceText, morningGlanceLoading, morningGlanceDismissed, morningGlanceError,
    eveningGlanceText, eveningGlanceLoading, eveningGlanceDismissed, eveningGlanceError,
    frameNudgeSuggestion, frameNudgeLoading, frameNudgeError, frameNudgeNotice,
    frameNudgeDismissedKey, setFrameNudgeDismissedKey,
    routinesEnabled, todayRoutines, routineCompletions, toggleRoutineCompletion,
    habitsEnabled,
    activeHabits, habitStreaks,
    habitLongPressId, setHabitLongPressId,
    habitEditingCountId, setHabitEditingCountId,
    habitOverflowOpen, setHabitOverflowOpen,
    aiConfig, aiSubtasksLoadingForTask, generateAISubtasks,
    myFrames,
    showFramesModal, setShowFramesModal,
    framesModalTab, setFramesModalTab,
    editingFrame, setEditingFrame,
    goals, goalsProjectsEnabled, projects, hgVisibleProjects,
    projectFilter, setProjectFilter,
    showGoalsDashboard, setShowGoalsDashboard,
    goalsDashboardFocusId, setGoalsDashboardFocusId,
    focusModeAvailable, enterFocusMode,
    getTodayHabitCount, incrementHabit, setHabitCount,
    generateFrameNudge, generateMorningSummary, generateEveningReflection,
    dismissMorningGlance, dismissEveningGlance,
    openRoutinesDashboard,
    enterHyperGlanceMode,
    getFrameInstancesForDate, computeAvailableSlots,
    openFrameSchedule,
    showVoiceInput, setShowVoiceInput,
    voiceCanRecord,
    healthPerms,
    isVisibleForUser,
  } = useFeaturesCtx();
  const { t, i18n } = useTranslation();
  const calendarFilter = useCalendarFilterSummary();
  const glanceSwipeStartX = useRef(0);

  const isHealthSyncPaused = (habit) => {
    if (!habit.source) return false;
    if (habit.unit === 'steps') return healthPerms?.steps === false;
    if (habit.unit === 'min' || habit.unit === 'minutes') return healthPerms?.sleep === false;
    return false;
  };

  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const isRecentAutoSync = (habit) => {
    const ts = habit.lastAutoSync?.timestamp;
    return !!ts && Date.now() - new Date(ts).getTime() < SEVEN_DAYS_MS;
  };

  return (
<div data-glance-scroll className={`px-4 pt-4 mobile-tab-fade-in flex-1 min-h-0 overflow-y-auto`} style={{ paddingBottom: bottomClearance }}>
  <div className="flex items-center gap-2 mb-4">
    <button
      onClick={() => { setShowSpotlight(true); playUISound('spotlight'); }}
      className={`flex-1 flex items-center gap-2 px-3 py-2.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-black/5 text-stone-400'} transition-colors`}
    >
      <Search size={16} />
      {/* "Search", not "Search tasks..." — Spotlight searches more than tasks,
          and this matches the desktop/tablet GLANCE button. */}
      <span className="text-sm">{t('common.search')}</span>
    </button>
    {calendarFilter.available && (
      <button
        onClick={() => setShowMobileTagFilter(true)}
        data-calendar-filter-button
        aria-label={calendarFilter.hiddenCount > 0 ? t('calendarFilter.hiddenHint', { count: calendarFilter.hiddenCount }) : t('calendarFilter.title')}
        className={`relative flex-shrink-0 px-2.5 self-stretch flex items-center gap-1 rounded-lg transition-colors ${
          calendarFilter.active
            ? 'bg-blue-500 text-white'
            : darkMode ? 'bg-white/10 text-gray-400' : 'bg-black/5 text-stone-400'
        }`}
      >
        <Filter size={16} />
        {/* How many tasks the filter leaves off the days on screen (#2307). */}
        {calendarFilter.hiddenCount > 0 && (
          <span data-calendar-hidden-count className="text-xs font-semibold tabular-nums">{calendarFilter.hiddenCount}</span>
        )}
      </button>
    )}
    {/* Voice quick-add works without AI, so nothing gates the button; the
        Settings › AI toggle decides only whether AI is used for it. */}
    <button
      onClick={() => setShowVoiceInput(true)}
      className={`flex-shrink-0 px-2.5 self-stretch flex items-center rounded-lg transition-colors ${darkMode ? 'bg-white/10 text-purple-400' : 'bg-black/5 text-purple-600'}`}
    >
      <Mic size={16} />
    </button>
    <button
      onClick={() => setShowBucketList(true)}
      className={`flex-shrink-0 px-2.5 self-stretch flex items-center rounded-lg transition-colors ${darkMode ? 'bg-white/10 text-sky-400' : 'bg-black/5 text-sky-600'}`}
      title={t('bucket.title')}
    >
      <Telescope size={16} />
    </button>
    {/* MCP status bolt — visible only while bound (or amber: off with
        undoable writes). Opens the same modal as the desktop cluster. */}
    <McpBoltButton mcp={mcp} darkMode={darkMode} open={mcpOpen} onToggle={() => setMcpOpen(v => !v)} variant="glance-row" />
  </div>
  <McpStatusModal mcp={mcp} darkMode={darkMode} open={mcpOpen} onClose={() => setMcpOpen(false)} borderClass={borderClass} cardBg={cardBg} />
  {/* Habits / Goals carousel */}
  {(() => {
    const todayDow = new Date().getDay();
    const todayHabits = habitsEnabled
      ? activeHabits.filter(h => (h.scheduledDays ?? [0, 1, 2, 3, 4, 5, 6]).includes(todayDow))
      : [];
    const allTasksCombined = [...tasks, ...unscheduledTasks];
    const activeGoalsList = goalsProjectsEnabled
      ? goals.filter(g => g.status === 'active' && isVisibleForUser(g)).map(g => {
          const progressPct = Math.round(calculateGoalProgress(g.id, projects, allTasksCombined) * 100);
          const daysLeft = g.targetDate
            ? Math.ceil((new Date(g.targetDate + 'T00:00:00') - new Date(getTodayStr() + 'T00:00:00')) / 86400000)
            : null;
          const childProjects = projects
            .filter(p => p.goalId === g.id && p.status !== 'archived')
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
          // One segment per project that has a measurement. A project with
          // nothing to measure is dropped rather than drawn as an empty
          // segment, which read as "this project has made no progress".
          const projectBars = childProjects
            .map(p => ({ id: p.id, progress: calculateProjectProgress(p.id, allTasksCombined) }))
            .filter(bar => bar.progress !== null)
            .map(bar => ({ ...bar, progress: Math.round(bar.progress * 100) }));
          return { ...g, progressPct, daysLeft, projectBars };
        }).sort((a, b) => {
          if (a.daysLeft === null && b.daysLeft === null) return 0;
          if (a.daysLeft === null) return 1;
          if (b.daysLeft === null) return -1;
          return a.daysLeft - b.daysLeft;
        })
      : [];

    const hasGoals = goalsProjectsEnabled && activeGoalsList.length > 0;
    const showCarousel = habitsEnabled && hasGoals;
    const effectivePage = showCarousel ? glancePage : (hasGoals ? 1 : 0);

    if (!habitsEnabled && !hasGoals) return null;

    return (
      <div
        className="mb-4"
        style={{ touchAction: 'pan-y' }}
        onTouchStart={(e) => { glanceSwipeStartX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (!showCarousel) return;
          const dx = e.changedTouches[0].clientX - glanceSwipeStartX.current;
          if (dx < -50) setGlancePage(1);
          else if (dx > 50) setGlancePage(0);
        }}
      >
        {/* Habits page */}
        {habitsEnabled && (!showCarousel || effectivePage === 0) && (() => {
          if (activeHabits.length === 0) return (
            <div className={`rounded-lg border ${borderClass} p-3 cursor-pointer active:opacity-70 transition-opacity`} onClick={() => { setMobileActiveTab('settings'); setMobileSettingsView('habits'); }}>
              <div className={`text-xs font-semibold uppercase tracking-wide mb-2 ${textSecondary}`}>{t('settings.habitTracking')}</div>
              <div className="flex items-center gap-2">
                <span className={`text-xs ${textSecondary} italic`}>{t('common.noneAdded')}</span>
                <span className="text-xs text-teal-500 font-medium">+ {t('common.add')}</span>
              </div>
            </div>
          );
          if (todayHabits.length === 0) return null;
          return (
            <div className="relative">
              <button
                onClick={() => { setMobileActiveTab('settings'); setMobileSettingsView('habits'); }}
                className={`absolute -bottom-0.5 -right-0.5 p-1 rounded ${hoverBg} ${darkMode ? 'text-gray-700' : 'text-stone-300'} transition-colors z-10`}
                title={t('habit.manageHabits')}
              >
                <Settings size={11} />
              </button>
              <div className="flex items-start gap-1 justify-center">
              {todayHabits.slice(0, 5).map((habit, habitIdx) => (
                <div key={habit.id} className="relative">
                  <HabitRing
                    size={44}
                    habit={habit}
                    count={getTodayHabitCount(habit.id)}
                    darkMode={darkMode}
                    autoSynced={isRecentAutoSync(habit)}
                    syncPaused={isHealthSyncPaused(habit)}
                    onClick={habit.source ? undefined : () => incrementHabit(habit.id)}
                    onContextMenu={habit.source ? undefined : (e) => { e.preventDefault(); clearTimeout(habitLongPressTimer.current); setHabitLongPressId(habit.id); habitLongPressOpenedAt.current = Date.now(); setHabitEditingCountId(null); }}
                    onMouseDown={habit.source ? undefined : () => { if (habitLongPressTimer.current) clearTimeout(habitLongPressTimer.current); habitLongPressTimer.current = setTimeout(() => { setHabitLongPressId(habit.id); habitLongPressOpenedAt.current = Date.now(); setHabitEditingCountId(null); }, 500); }}
                    onMouseUp={habit.source ? undefined : () => { if (habitLongPressTimer.current) clearTimeout(habitLongPressTimer.current); }}
                    onMouseLeave={habit.source ? undefined : () => { if (habitLongPressTimer.current) clearTimeout(habitLongPressTimer.current); }}
                    onTouchStart={habit.source ? undefined : () => { if (habitLongPressTimer.current) clearTimeout(habitLongPressTimer.current); habitLongPressTimer.current = setTimeout(() => { setHabitLongPressId(habit.id); habitLongPressOpenedAt.current = Date.now(); setHabitEditingCountId(null); }, 500); }}
                    onTouchEnd={habit.source ? undefined : (e) => { if (habitLongPressTimer.current) clearTimeout(habitLongPressTimer.current); if (habitLongPressOpenedAt.current && Date.now() - habitLongPressOpenedAt.current < 300) e.preventDefault(); }}
                  />
                  {habitLongPressId === habit.id && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => { if (habitLongPressOpenedAt.current && Date.now() - habitLongPressOpenedAt.current < 300) return; setHabitLongPressId(null); setHabitEditingCountId(null); }} />
                      <div className={`absolute top-full mt-1 z-50 ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-stone-200'} border rounded-xl shadow-xl p-3 min-w-[140px] ${habitIdx === 0 ? 'left-0' : habitIdx === Math.min(todayHabits.length, 5) - 1 ? 'right-0' : 'left-1/2 -translate-x-1/2'}`}>
                        <div className={`text-xs font-semibold mb-2 text-center ${darkMode ? 'text-gray-300' : 'text-stone-700'}`}>{habit.name}</div>
                        <div className="flex items-center justify-center gap-3">
                          <button onClick={() => { setHabitCount(habit.id, getTodayHabitCount(habit.id) - 1); }} className={`w-8 h-8 rounded-full flex items-center justify-center ${darkMode ? 'bg-gray-700 text-gray-300 active:bg-gray-600' : 'bg-stone-100 text-stone-600 active:bg-stone-200'}`}><Minus size={16} /></button>
                          {habitEditingCountId === habit.id ? (
                            <input
                              type="number"
                              autoFocus
                              defaultValue={getTodayHabitCount(habit.id)}
                              onBlur={(e) => { setHabitCount(habit.id, parseInt(e.target.value) || 0); setHabitEditingCountId(null); }}
                              onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
                              onClick={(e) => e.stopPropagation()}
                              className={`w-16 text-lg font-bold text-center rounded-lg border ${darkMode ? 'bg-gray-700 text-white border-gray-600' : 'bg-stone-50 text-stone-900 border-stone-300'} outline-none focus:ring-2 focus:ring-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                              onFocus={(e) => e.target.select()}
                            />
                          ) : (
                            <span onClick={(e) => { e.stopPropagation(); setHabitEditingCountId(habit.id); }} className={`text-lg font-bold min-w-[2ch] text-center cursor-pointer hover:opacity-70 ${darkMode ? 'text-white' : 'text-stone-900'}`}>{getTodayHabitCount(habit.id)}</span>
                          )}
                          <button onClick={() => { incrementHabit(habit.id); }} className={`w-8 h-8 rounded-full flex items-center justify-center ${darkMode ? 'bg-gray-700 text-gray-300 active:bg-gray-600' : 'bg-stone-100 text-stone-600 active:bg-stone-200'}`}><Plus size={16} /></button>
                        </div>
                        <button onClick={() => { setHabitCount(habit.id, 0); setHabitLongPressId(null); setHabitEditingCountId(null); }} className="mt-2 w-full text-xs text-red-500 font-medium py-1 rounded hover:bg-red-500/10 transition-colors">{t('common.reset')}</button>
                      </div>
                    </>
                  )}
                </div>
              ))}
              {todayHabits.length > 5 && (
                <div className="relative">
                  <button
                    onClick={() => setHabitOverflowOpen(prev => !prev)}
                    className={`w-[52px] h-[44px] flex items-center justify-center rounded-lg text-xs font-bold ${darkMode ? 'bg-gray-700 text-gray-400 active:bg-gray-600' : 'bg-stone-100 text-stone-500 active:bg-stone-200'} transition-colors`}
                  >
                    +{todayHabits.length - 5}
                  </button>
                  {habitOverflowOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setHabitOverflowOpen(false)} />
                      <div className={`absolute top-full right-0 mt-1 z-50 ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-stone-200'} border rounded-xl shadow-xl p-2 min-w-[180px]`}>
                        {todayHabits.slice(5).map(habit => {
                          const count = getTodayHabitCount(habit.id);
                          const IconComp = HABIT_ICONS[habit.icon] || Target;
                          const colorObj = HABIT_COLORS.find(c => c.name === habit.color) || HABIT_COLORS[0];
                          return (
                            <button
                              key={habit.id}
                              onClick={habit.source ? undefined : () => { incrementHabit(habit.id); }}
                              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg ${habit.source ? 'cursor-default' : `${darkMode ? 'hover:bg-gray-700 active:bg-gray-600' : 'hover:bg-stone-50 active:bg-stone-100'}`} transition-colors`}
                            >
                              <IconComp size={16} style={{ color: colorObj.ring }} />
                              <span className={`text-sm flex-1 text-left ${darkMode ? 'text-gray-300' : 'text-stone-700'}`}>{habit.name}</span>
                              <span className={`text-xs font-semibold ${darkMode ? 'text-gray-400' : 'text-stone-500'}`}>{count}/{habit.target}</span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
              </div>
            </div>
          );
        })()}

        {/* Goals page */}
        {hasGoals && (!showCarousel || effectivePage === 1) && (
          <div>
            <div className="flex flex-col gap-2">
              {activeGoalsList.slice(0, 4).map(g => (
                <GoalRing
                  key={g.id}
                  goal={g}
                  progressPct={g.progressPct}
                  daysLeft={g.daysLeft}
                  projectBars={g.projectBars}
                  darkMode={darkMode}
                  onClick={() => { setGoalsDashboardFocusId(g.id); setMobileActiveTab('goals'); }}
                />
              ))}
              {activeGoalsList.length > 4 && (
                <span className={`text-xs ${darkMode ? 'text-gray-500' : 'text-stone-400'}`}>
                  +{activeGoalsList.length - 4} more
                </span>
              )}
            </div>
          </div>
        )}

        {/* Carousel dots */}
        {showCarousel && (
          <div className="flex justify-center gap-1.5 mt-2">
            {[0, 1].map(i => (
              <button
                key={i}
                onClick={() => setGlancePage(i)}
                className={`rounded-full transition-all duration-200 ${i === glancePage
                  ? 'w-4 h-2.5 bg-blue-500'
                  : `w-2.5 h-2.5 ${darkMode ? 'bg-gray-600' : 'bg-stone-300'}`
                }`}
              />
            ))}
          </div>
        )}
      </div>
    );
  })()}

  {/* Goals and projects due today */}
  {goalsProjectsEnabled && (() => {
    const todayStr = getTodayStr();
    const allTasksCombined = [...tasks, ...unscheduledTasks];
    // Active and visible to this user, exactly as the goals carousel picks its
    // list: a goal shared with someone else is not this user's due-today work.
    const todayDueGoals = goals
      .filter(g => g.status === 'active' && g.targetDate === todayStr && isVisibleForUser(g))
      .map(g => {
        const progress = calculateGoalProgress(g.id, projects, allTasksCombined);
        const childProjects = projects.filter(p => p.goalId === g.id && p.status !== 'archived');
        const totalTasks = allTasksCombined.filter(t => childProjects.some(p => p.id === t.projectId) && !t.archived).length;
        const completedTasks = allTasksCombined.filter(t => childProjects.some(p => p.id === t.projectId) && !t.archived && t.completed).length;
        return { id: g.id, kind: 'goal', title: g.title, progressPct: Math.round(progress * 100), totalTasks, completedTasks };
      });
    // A project's own target date lands here too (2026-10-21), in the same row
    // shape as a goal: progress plus done/total project tasks.
    const todayDueProjects = projects
      .filter(p => p.status === 'active' && p.targetDate === todayStr && isVisibleForUser(p))
      .map(p => {
        const projectTasks = allTasksCombined.filter(t => t.projectId === p.id && !t.archived);
        const progress = calculateProjectProgress(p.id, allTasksCombined);
        return {
          id: p.id, kind: 'project', title: p.title,
          // Null when there is nothing to measure: no bar is drawn then, as
          // the goal rows above drop such a project rather than show 0%.
          progressPct: progress === null ? null : Math.round(progress * 100),
          totalTasks: projectTasks.length,
          completedTasks: projectTasks.filter(t => t.completed).length,
        };
      });
    const dueToday = [...todayDueGoals, ...todayDueProjects];
    // A row with no bar and no tasks to count has nothing under its title.
    const hasDetail = (item) => item.progressPct !== null || item.totalTasks > 0;
    if (dueToday.length === 0) return null;
    return (
      <div className="mb-4 space-y-2">
        {dueToday.map(item => (
          <div
            key={`${item.kind}-${item.id}`}
            data-due-today-kind={item.kind}
            className={`rounded-lg border p-3 ${darkMode ? 'border-gray-600 bg-gray-700/40' : 'border-stone-200 bg-stone-50'}`}
          >
            <div className={`flex items-start justify-between gap-2 ${hasDetail(item) ? 'mb-2' : ''}`}>
              <div className="flex items-center gap-1.5 min-w-0">
                {item.kind === 'project'
                  ? <Target size={13} className="text-amber-400 flex-shrink-0" />
                  : <Flag size={13} className="text-amber-400 flex-shrink-0" />}
                <span className={`text-sm font-medium ${textPrimary} truncate`}>{item.title}</span>
              </div>
              <span className={`text-xs flex-shrink-0 font-medium px-1.5 py-0.5 rounded ${darkMode ? 'bg-amber-900/40 text-amber-300' : 'bg-amber-100 text-amber-700'}`}>{t('goals.dueToday')}</span>
            </div>
            {hasDetail(item) && (
              <div className="flex items-center gap-2">
                {item.progressPct !== null && (<>
                  <div className={`flex-1 h-1.5 rounded-full ${darkMode ? 'bg-gray-600' : 'bg-stone-200'}`}>
                    <div className="h-full rounded-full" style={{ width: `${item.progressPct}%`, backgroundColor: item.progressPct >= 80 ? '#22c55e' : item.progressPct >= 40 ? '#f59e0b' : '#ef4444' }} />
                  </div>
                  <span className={`text-xs ${textSecondary} flex-shrink-0`}>{item.progressPct}%</span>
                </>)}
                {item.totalTasks > 0 && <span className={`text-xs ${textSecondary} flex-shrink-0`}>{item.completedTasks}/{item.totalTasks}</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    );
  })()}

  {/* Morning dayGLANCE — AI morning summary card (mobile) */}
  {aiFeatureOn(aiConfig, 'morningSummary') && !morningGlanceDismissed && (
    (morningGlanceText || morningGlanceLoading || morningGlanceError) ? (
    <div className={`mb-4 rounded-lg border p-3 ${darkMode ? 'border-amber-800/50 bg-amber-900/20' : 'border-amber-200 bg-amber-50'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 flex-shrink-0">
          <Sun size={16} className="text-amber-500" />
          <span className={`text-xs font-semibold uppercase tracking-wider ${darkMode ? 'text-amber-300' : 'text-amber-700'}`}>{t('app.morningBriefing')}</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            onClick={() => generateMorningSummary(true)}
            className={`p-1 rounded transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/5'}`}
            title={t('app.regenerate')}
          >
            <RefreshCw size={12} className={`${morningGlanceLoading ? 'animate-spin' : ''} ${textSecondary}`} />
          </button>
          <button
            onClick={dismissMorningGlance}
            className={`p-1 rounded transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/5'}`}
            title={t('app.dismissForToday')}
          >
            <X size={12} className={textSecondary} />
          </button>
        </div>
      </div>
      <div className="mt-2">
        {morningGlanceLoading && (
          <div className="flex items-center gap-2">
            <Loader size={14} className={`animate-spin ${textSecondary}`} />
            <span className={`text-xs ${textSecondary}`}>{t('app.generatingBriefing')}</span>
          </div>
        )}
        {morningGlanceError && (
          <p className={`text-xs ${darkMode ? 'text-red-400' : 'text-red-600'}`}>{morningGlanceError}</p>
        )}
        {morningGlanceText && !morningGlanceLoading && (
          <p className={`text-sm leading-relaxed ${textPrimary}`}>{morningGlanceText}</p>
        )}
        {morningGlanceText && !morningGlanceLoading && aiFeatureOn(aiConfig, 'smartScheduling') && myFrames.filter(f => f.enabled).length > 0 && unscheduledTasks.filter(t => notBucketed(t) && !t.completed && !t.isExample).length > 0 && (
          <button
            onClick={() => { setMobileActiveTab('settings'); setMobileSettingsView('frames'); setFramesModalTab('schedule'); }}
            className={`mt-2 flex items-center gap-1.5 text-xs font-medium transition-colors ${darkMode ? 'text-purple-400 hover:text-purple-300' : 'text-purple-600 hover:text-purple-700'}`}
          >
            <BrainCircuit size={12} />
            Schedule inbox items?
          </button>
        )}
      </div>
    </div>
    ) : (
    <div
      className={`mb-4 flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${darkMode ? 'border-amber-800/50 bg-amber-900/20 hover:bg-amber-900/30' : 'border-amber-200 bg-amber-50 hover:bg-amber-100'}`}
      onClick={generateMorningSummary}
    >
      <Sun size={14} className="text-amber-500 flex-shrink-0" />
      <span className={`text-sm ${darkMode ? 'text-amber-300' : 'text-amber-700'}`}>{t('app.clickForAiBriefing')}</span>
      <button
        onClick={(e) => { e.stopPropagation(); dismissMorningGlance(); }}
        className={`ml-auto p-0.5 rounded flex-shrink-0 transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/10'}`}
        title={t('app.dismissForToday')}
      >
        <X size={12} className={textSecondary} />
      </button>
    </div>
    )
  )}
  {/* Evening Reflection — AI end-of-day card (mobile) */}
  {aiFeatureOn(aiConfig, 'eveningReflection') && !eveningGlanceDismissed && currentTime.getHours() >= 19 && (
    (eveningGlanceText || eveningGlanceLoading || eveningGlanceError) ? (
    <div className={`mb-4 rounded-lg border p-3 ${darkMode ? 'border-indigo-800/50 bg-indigo-900/20' : 'border-indigo-200 bg-indigo-50'}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 flex-shrink-0">
          <Moon size={16} className="text-indigo-400" />
          <span className={`text-xs font-semibold uppercase tracking-wider ${darkMode ? 'text-indigo-300' : 'text-indigo-700'}`}>{t('app.eveningReflection')}</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button onClick={() => generateEveningReflection(true)} className={`p-1 rounded transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} title={t('app.regenerate')}>
            <RefreshCw size={12} className={`${eveningGlanceLoading ? 'animate-spin' : ''} ${textSecondary}`} />
          </button>
          <button onClick={dismissEveningGlance} className={`p-1 rounded transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/5'}`} title={t('app.dismissForToday')}>
            <X size={12} className={textSecondary} />
          </button>
        </div>
      </div>
      <div className="mt-2">
        {eveningGlanceLoading && (
          <div className="flex items-center gap-2">
            <Loader size={14} className={`animate-spin ${textSecondary}`} />
            <span className={`text-xs ${textSecondary}`}>{t('app.reflectingOnDay')}</span>
          </div>
        )}
        {eveningGlanceError && <p className={`text-xs ${darkMode ? 'text-red-400' : 'text-red-600'}`}>{eveningGlanceError}</p>}
        {eveningGlanceText && !eveningGlanceLoading && <p className={`text-sm leading-relaxed ${textPrimary}`}>{eveningGlanceText}</p>}
        {eveningGlanceText && !eveningGlanceLoading && incompleteTodayTasks.length > 0 && myFrames.filter(f => f.enabled).length > 0 && aiFeatureOn(aiConfig, 'aiReschedule') && (
          <button
            onClick={() => { setShowRescheduleModal(true); setRescheduleResults(null); setRescheduleError(''); }}
            className={`mt-2 flex items-center gap-1.5 text-xs font-medium transition-colors ${darkMode ? 'text-orange-400 hover:text-orange-300' : 'text-orange-600 hover:text-orange-700'}`}
          >
            <CalendarDays size={12} />
            {t('shortcuts.rescheduleTasks')} ({incompleteTodayTasks.length}) →
          </button>
        )}
      </div>
    </div>
    ) : (
    <div
      className={`mb-4 flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${darkMode ? 'border-indigo-800/50 bg-indigo-900/20 hover:bg-indigo-900/30' : 'border-indigo-200 bg-indigo-50 hover:bg-indigo-100'}`}
      onClick={generateEveningReflection}
    >
      <Moon size={14} className="text-indigo-400 flex-shrink-0" />
      <span className={`text-sm ${darkMode ? 'text-indigo-300' : 'text-indigo-700'}`}>{t('app.clickForEveningReflection')}</span>
      <button onClick={(e) => { e.stopPropagation(); dismissEveningGlance(); }} className={`ml-auto p-0.5 rounded flex-shrink-0 transition-colors ${darkMode ? 'hover:bg-white/10' : 'hover:bg-black/10'}`} title={t('app.dismissForToday')}>
        <X size={12} className={textSecondary} />
      </button>
    </div>
    )
  )}
  {/* Frame Nudge card (mobile) */}
  {aiFeatureOn(aiConfig, 'frameNudge') && activeFrameForNudge && activeFrameForNudge.minutesRemaining > 30 && agendaNowMarker.gapMinutes >= 15 && frameNudgeDismissedKey !== activeFrameNudgeKey && (frameNudgeSuggestion || frameNudgeLoading || frameNudgeError || frameNudgeNotice) && (
    <FrameNudgeCard
      suggestion={frameNudgeSuggestion}
      loading={frameNudgeLoading}
      error={frameNudgeError}
      notice={frameNudgeNotice}
      activeFrame={activeFrameForNudge}
      darkMode={darkMode}
      textPrimary={textPrimary}
      textSecondary={textSecondary}
      onRefresh={generateFrameNudge}
      onDismiss={() => setFrameNudgeDismissedKey(activeFrameNudgeKey)}
      onStartTask={scheduleTaskAtNextSlot}
    />
  )}
  {/* Getting Started checklist */}
  {showGettingStarted && <GettingStartedChecklist
    items={gettingStartedItems}
    completedCount={gettingStartedCompleteCount}
    darkMode={darkMode}
    textPrimary={textPrimary}
    textSecondary={textSecondary}
    onDismiss={() => setGettingStartedDismissed(true)}
    onComplete={() => {
      setTasks(prev => prev.filter(t => !t.isExample));
      setUnscheduledTasks(prev => prev.filter(t => !t.isExample));
      setRecycleBin(prev => prev.filter(t => !t.isExample));
      setRecurringTasks(prev => prev.filter(t => !t.isExample));
      setOnboardingComplete(true);
      setGettingStartedDismissed(true);
    }}
  />}
  {/* Reschedule Tasks — shown when overdue past-day tasks exist, or incomplete today tasks after 7pm */}
  {aiFeatureOn(aiConfig, 'aiReschedule') && myFrames.filter(f => f.enabled).length > 0 && (() => {
    const _todayStr = getTodayStr();
    const _pastOverdue = getOverdueTasks().filter(t => t._overdueType === 'scheduled' ? t.date < _todayStr : true);
    if (!(_pastOverdue.length > 0 || (incompleteTodayTasks.length > 0 && currentTime.getHours() >= 19))) return null;
    return (
      <button
        onClick={() => { setShowRescheduleModal(true); setRescheduleResults(null); setRescheduleError(''); }}
        className={`w-full mb-3 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-sm font-semibold transition-colors ${darkMode ? 'bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/30' : 'bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200'}`}
      >
        <Sparkles size={15} />
        {t('shortcuts.rescheduleTasks')}
      </button>
    );
  })()}
  {/* Overdue tasks from past days */}
  {(() => {
    const todayStr = getTodayStr();
    const pastOverdue = getOverdueTasks().filter(t => {
      if (t._overdueType === 'scheduled') return t.date < todayStr;
      return true; // deadline overdue are always from past dates
    });
    if (pastOverdue.length === 0) return null;
    return (
      <div className={`mb-4 rounded-lg border ${darkMode ? 'border-orange-500/40 bg-orange-500/10' : 'border-orange-400/50 bg-orange-50'} overflow-hidden`}>
        <button
          onClick={() => toggleSection('overdue')}
          className="w-full flex items-center justify-between px-3 py-2.5"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle size={15} className="text-orange-500" />
            <span className="text-sm font-semibold text-orange-500">{t('common.overdue')}</span>
            <span className={`text-xs px-1.5 py-0.5 rounded-full ${darkMode ? 'bg-orange-500/30 text-orange-300' : 'bg-orange-200 text-orange-700'}`}>
              {pastOverdue.length}
            </span>
          </div>
          {minimizedSections.overdue ? <ChevronDown size={16} className="text-orange-500" /> : <ChevronUp size={16} className="text-orange-500" />}
        </button>
        {!minimizedSections.overdue && (
          <div className="px-3 pb-2.5 space-y-1">
            {pastOverdue.map(task => (
              <div
                key={`mobile-overdue-${task.id}`}
                className={`flex items-center gap-2.5 py-2 px-2 rounded-lg ${darkMode ? 'bg-white/5' : 'bg-white/80'}`}
              >
                <button
                  onClick={() => toggleComplete(task.id, task._overdueType === 'deadline')}
                  className={`w-5 h-5 rounded flex-shrink-0 border-2 ${task.completed
                    ? 'border-orange-400 bg-orange-400'
                    : darkMode ? 'border-orange-400/60 bg-white/10' : 'border-orange-400/60 bg-white'
                  } flex items-center justify-center`}
                >
                  {task.completed && <Check size={12} strokeWidth={3} className="text-white" />}
                </button>
                <div
                  className="flex-1 min-w-0 cursor-pointer"
                  data-overdue-open={task.id}
                  // A tap finds the task (#2418): a scheduled one on the
                  // timeline, an Inbox one with a passed deadline in the
                  // Inbox, or in its editor where the Inbox filters it out.
                  onClick={() => goToOverdueTask(
                    task,
                    task._overdueType === 'deadline' ? { onMissing: () => openMobileEditTask(task, true) } : undefined,
                  )}
                >
                  <div className={`text-sm font-medium truncate ${task.completed ? 'line-through opacity-50' : textPrimary}`}>
                    {renderTitle(task.title)}
                  </div>
                  <div className={`text-xs ${textSecondary} flex items-center gap-1 mt-0.5`}>
                    {task._overdueType === 'scheduled' ? (
                      <>
                        <CalendarDays size={10} />
                        {formatDeadlineDate(task.date)}
                      </>
                    ) : (
                      <>
                        <AlertCircle size={10} />
                        {t('task.deadline')}: {formatDeadlineDate(task.deadline)}
                      </>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {/* Postpone: the timeline card's one-day-forward action, so
                      yesterday's task lands on today in one click. */}
                  {task._overdueType === 'scheduled' && task.recurrenceType !== 'daily' && (
                    <button
                      onClick={() => {
                        postponeTask(task.id);
                      }}
                      className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                      title={t('common.postpone')}
                      aria-label={t('common.postpone')}
                      data-overdue-postpone={task.id}
                    >
                      <SkipForward size={14} />
                    </button>
                  )}
                  {task.isRecurring ? (
                    <>
                      <span
                        className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} opacity-50 cursor-default`}
                        title={t('sched.recurring')}
                      >
                        <RefreshCw size={14} />
                      </span>
                      <button
                        onClick={() => toggleComplete(task.id, false)}
                        className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                        title={t('sched.markComplete')}
                      >
                        <CheckCircle size={14} />
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={() => {
                        if (task._overdueType === 'scheduled') {
                          const said = pushUndo({ key: 'toInbox', taskId: task.id });
                          setTasks(prev => prev.filter(t => t.id !== task.id));
                          const { startTime, date, duration, _overdueType, ...rest } = task;
                          setUnscheduledTasks(prev => [...prev, { ...rest, priority: rest.priority || 0 }]);
                          playUISound('slide');
                          setUndoToast({ message: said ?? t('common.toInbox'), actionable: true });
                        } else {
                          const said = clearDeadline(task.id);
                          playUISound('slide');
                          setUndoToast({ message: said ?? t('task.noDeadline'), actionable: true });
                        }
                      }}
                      className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                      title={t('common.toInbox')}
                    >
                      <Inbox size={14} />
                    </button>
                  )}
                  <LogMissedButton
                    task={task}
                    className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                  />
                  <button
                    onClick={() => moveToRecycleBin(task.id, task._overdueType === 'deadline')}
                    className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                    title={t('task.moveToRecycleBin')}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  })()}
  {(() => {
    // The calendar filter: tags and hidden projects together (#2307).
    const filteredAgenda = (filterForCalendar || filterByTags)(todayAgenda);
    const today = new Date(getTodayStr() + 'T12:00:00');
    const nowMinGlance = currentTime.getHours() * 60 + currentTime.getMinutes();
    const todayFrames = getFrameInstancesForDate(today).filter(f => timeToMinutes(f.end) > nowMinGlance);
    const glanceBorderColorMap = darkMode ? {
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
    const glanceColorMap = darkMode ? {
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

    const taskFrameMap = new Map();
    for (const task of filteredAgenda) {
      if (task._agendaType !== 'scheduled' || !task.startTime) continue;
      // Its block today: the night before's task from 00:00 (#2278).
      const { start: tStart, end: tEnd } = agendaItemSpan(task, { defaultDuration: 30 });
      for (const frame of todayFrames) {
        const fStart = timeToMinutes(frame.start);
        const fEnd = timeToMinutes(frame.end);
        if (tStart >= fStart && tEnd <= fEnd) {
          taskFrameMap.set(String(task.id), frame.frameId);
          break;
        }
      }
    }

    const nonScheduled = filteredAgenda.filter(t => t._agendaType !== 'scheduled');
    const scheduled = filteredAgenda.filter(t => t._agendaType === 'scheduled');

    const sections = [];
    const sortedFrames = [...todayFrames].sort((a, b) => timeToMinutes(a.start) - timeToMinutes(b.start));
    const assignedTaskIds = new Set();

    let scheduledIdx = 0;
    for (const frame of sortedFrames) {
      const fStart = timeToMinutes(frame.start);
      const beforeTasks = [];
      while (scheduledIdx < scheduled.length) {
        const t = scheduled[scheduledIdx];
        const tStart = agendaItemSpan(t).start;
        if (tStart < fStart && !taskFrameMap.has(String(t.id))) {
          beforeTasks.push(t);
          assignedTaskIds.add(String(t.id));
          scheduledIdx++;
        } else break;
      }
      if (beforeTasks.length > 0) sections.push({ type: 'unframed', tasks: beforeTasks });

      const frameTasks = scheduled.filter(t => taskFrameMap.get(String(t.id)) === frame.frameId);
      const availSlots = computeAvailableSlots(frame, today);
      const totalAvail = availSlots.reduce((sum, s) => sum + s.minutes, 0);
      // Hide frames with no availability and no tasks (fully blocked by calendar events)
      if (totalAvail > 0 || frameTasks.length > 0) {
        sections.push({ type: 'frame', frame, tasks: frameTasks, totalAvail });
      }
      frameTasks.forEach(t => assignedTaskIds.add(String(t.id)));
      while (scheduledIdx < scheduled.length && assignedTaskIds.has(String(scheduled[scheduledIdx].id))) scheduledIdx++;
    }
    const remaining = scheduled.filter(t => !assignedTaskIds.has(String(t.id)));
    if (remaining.length > 0) sections.push({ type: 'unframed', tasks: remaining });

    const nowMin = currentTime.getHours() * 60 + currentTime.getMinutes();

    // Compute now marker position within sections (frame-aware)
    let nowMarkerSectionInfo = null;
    let nowIsAfterAllSections = false;
    if (sections.length > 0 && !agendaNowMarker.insideTask) {
      for (let si = 0; si < sections.length; si++) {
        const section = sections[si];
        let sStart, sEnd;
        if (section.type === 'frame') {
          sStart = timeToMinutes(section.frame.start);
          sEnd = timeToMinutes(section.frame.end);
        } else {
          if (section.tasks.length === 0) continue;
          sStart = Math.min(...section.tasks.map(t => agendaItemSpan(t).start));
          sEnd = Math.max(...section.tasks.map(t => agendaItemSpan(t).end));
        }
        if (nowMin >= sStart && nowMin < sEnd) {
          let afterTaskIdx = -1;
          for (let ti = 0; ti < section.tasks.length; ti++) {
            const taskEnd = agendaItemSpan(section.tasks[ti]).end;
            if (nowMin >= taskEnd) afterTaskIdx = ti;
          }
          nowMarkerSectionInfo = { si, inSection: true, afterTaskIdx };
          break;
        } else if (nowMin < sStart) {
          nowMarkerSectionInfo = { si, inSection: false };
          break;
        }
      }
      if (!nowMarkerSectionInfo) {
        nowIsAfterAllSections = true;
      }
    }

    const renderMobileNowMarker = (key) => {
      const gapStr = formatDuration(agendaNowMarker.gapMinutes, t);
      return (
        <div key={key} className="flex gap-2.5 py-2.5">
          <div className="w-1.5 rounded-full flex-shrink-0 bg-red-500" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-red-500">{t('glance.freeTimeMessage', { time: formatTime(agendaNowMarker.nowTimeStr), duration: gapStr })}</div>
            {agendaNowMarker.gapMinutes < 30 ? (
              <div className="text-xs italic text-red-500 mt-0.5">{t('app.getReadyToBeProductive')}</div>
            ) : agendaNowMarker.inboxCount > 0 ? (
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="text-xs italic text-red-500">{t('app.maybeTackleInbox')}</span>
                {agendaNowMarker.showNudge && aiFeatureOn(aiConfig, 'frameNudge') && activeFrameForNudge?.minutesRemaining > 30 && (
                  <button onClick={() => { setFrameNudgeDismissedKey(''); generateFrameNudge(); revealFrameNudgeCard(); }} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-500/20 hover:bg-teal-500/30 text-teal-600 dark:text-teal-400 transition-colors">
                    <Sparkles size={9} />AI
                  </button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      );
    };

    const renderMobileTaskItem = (task, keyPrefix) => {
      const colorClass = task.color === 'task-calendar' ? '' : task.color;
      let timeLabel = '';
      let relativeLabel = '';
      let relativeState = '';
      // A skipped event (#2554): faded, struck through and labelled, and said
      // to be neither coming up nor in progress.
      const eventSkipped = !!isEventSkipped?.(task);
      if (task._agendaType === 'allday') {
        timeLabel = t('task.allDay');
      } else if (task._agendaType === 'deadline') {
        timeLabel = t('goals.dueToday');
      } else {
        // Its block today: the night before's task runs from 00:00 (#2278).
        const { start: startMin, end: endMin } = agendaItemSpan(task);
        timeLabel = task._continuation
          // Labelled as its piece, "00:00 · 60m" from <day>, as SCHED and
          // the phone list label it.
          ? <>{`${formatTime('00:00')} · ${task._continuation.minutes}m`}<ContinuesFrom fromDate={task._continuation.fromDate} size={13} className="inline-flex items-center gap-0.5 ml-1 opacity-80" /></>
          // The end as a real clock time, "+1" past midnight (#2278).
          : <TimeRange startTime={task.startTime} duration={task.duration || 0} formatTime={formatTime} separator={'\u00A0–\u00A0'} />;
        const diff = startMin - nowMin;
        if (eventSkipped) {
          // Its time alone.
        } else if (diff > 0) {
          relativeLabel = new Intl.RelativeTimeFormat(i18n.resolvedLanguage || i18n.language, { numeric: 'always', style: 'short' }).format(diff, 'minute');
        } else if (diff === 0) {
          relativeLabel = t('common.now');
        } else if (nowMin < endMin && !task.completed) {
          relativeLabel = t('common.inProgress');
          relativeState = 'inProgress';
        } else if (nowMin >= endMin && !task.completed) {
          relativeLabel = t('common.overdue');
          relativeState = 'overdue';
        }
      }
      return (
        <div
          key={`${keyPrefix}-${task._agendaType}${task._continuation ? '-continuation' : ''}-${task.id}`}
          data-ctx-menu
          onContextMenu={(e) => {
            e.preventDefault();
            setTaskContextMenu({
              x: e.clientX, y: e.clientY,
              taskId: task.id,
              isRecurring: !!task.isRecurring,
              isImported: !!task.imported,
              isAllDay: !!task.isAllDay || task._agendaType === 'allday',
              // The task's own date for the night before's (the menu finds it there).
              dateStr: task._continuation ? task.date : dateToString(new Date()),
            });
          }}
          data-skipped={eventSkipped ? 'true' : undefined}
          className={`flex gap-2.5 py-2.5 ${task.completed || eventSkipped ? 'opacity-50' : ''} cursor-pointer active:bg-white/5 rounded-lg transition-colors`}
          onClick={() => {
            setMobileActiveTab('timeline');
            setTimeout(() => {
              const el = document.querySelector(`[data-task-id="${task.id}"]`);
              if (el && calendarRef.current) {
                const container = calendarRef.current;
                const elTop = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
                const scrollTarget = Math.max(0, elTop - container.clientHeight / 2 + el.offsetHeight / 2);
                container.scrollTo({ top: scrollTarget, behavior: 'smooth' });
                el.classList.add('ring-2', 'ring-blue-400');
                setTimeout(() => el.classList.remove('ring-2', 'ring-blue-400'), 2000);
              }
            }, 150);
          }}
        >
          <div className={`w-1.5 rounded-full flex-shrink-0 ${colorClass} ${relativeState === 'inProgress' ? 'animate-pulse' : ''}`} style={task.isTaskCalendar ? getTaskCalendarStyle(task, darkMode) : task.nativeCalendarColor ? { backgroundColor: task.nativeCalendarColor } : {}}></div>
          <div className="min-w-0 flex-1">
            <div className={`text-base font-semibold ${textPrimary} ${task.completed || eventSkipped ? 'line-through' : ''} flex items-center gap-1.5`}>
              {task.isRecurring && <RefreshCw size={13} className="flex-shrink-0 opacity-60" />}
              {task.importSource === 'obsidian' && <BookOpen size={13} className="flex-shrink-0 opacity-60" title={t('app.fromObsidian')} />}
              {task.obsidianRecurrence && <Repeat size={13} className="flex-shrink-0 opacity-60" title={t('app.obsidianRecurrenceHint')} />}
              {task.obsidianNotePath && <FileText size={13} className="flex-shrink-0 opacity-60" title={t('task.obsidianNoteSource', { note: task.obsidianNotePath.replace(/\.md$/, ''), defaultValue: 'In {{note}} (Obsidian)' })} />}
              {/* Read-only, matching the desktop sidebar: GLANCE reports on the
                  day, it is not where you edit it. */}
              <TaskStarButton task={task} size={13} readOnly accent />
              <span className="truncate">{renderTitle(task.title)}</span>
            </div>
            <div className={`text-sm ${textSecondary} flex flex-wrap items-center gap-x-1`}>
              {eventSkipped && <span data-skipped-label className="text-xs font-bold uppercase tracking-wide">{t('timeline.skippedEvent')}</span>}
              {timeLabel}{relativeLabel ? <>{`, `}<span className={relativeState === 'overdue' ? 'text-orange-500 font-medium' : relativeState === 'inProgress' ? 'text-blue-500 font-medium' : ''}>{relativeLabel}</span></> : ''}
              {relativeState === 'inProgress' && focusModeAvailable && (
                <button
                  onClick={(e) => { e.stopPropagation(); enterFocusMode(task.id); }}
                  className="ml-1 p-1.5 rounded text-purple-500 hover:text-purple-400 hover:bg-purple-500/20 transition-colors"
                  title={t('shortcuts.focusMode')}
                >
                  <Target size={16} className="animate-pulse" />
                </button>
              )}
            </div>
            {goalsProjectsEnabled && task.projectId && (() => {
              const proj = projects.find(p => p.id === task.projectId);
              if (!proj) return null;
              return (
                <button
                  onClick={(e) => { e.stopPropagation(); setProjectFilter(prev => prev === task.projectId ? null : task.projectId); }}
                  className={`inline-flex items-center text-[10px] px-1.5 py-0.5 rounded-full font-medium transition-colors ${darkMode ? 'bg-blue-900/50 text-blue-300 active:bg-blue-800/70' : 'bg-blue-100 text-blue-700 active:bg-blue-200'} ${projectFilter === task.projectId ? 'ring-1 ring-blue-400' : ''}`}
                  title={projectFilter === task.projectId ? t('sched.clearProjectFilter') : t('sched.filterProject', { project: proj.title })}
                >
                  {proj.title}
                </button>
              );
            })()}
          </div>
          {(relativeState === 'overdue' || (task._agendaType === 'allday' && !task.imported)) && !task.completed && (
            <div className="flex items-center gap-1 flex-shrink-0 mr-5">
              {/* Log as missed once the task has ended: an occurrence gains it
                  in place of its greyed-out series icon. */}
              <LogMissedButton
                task={task}
                className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
              />
              {task.isRecurring ? (!missedLog?.canLogMissed(task) && (
                <span
                  className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} opacity-50 cursor-default`}
                  title={t('sched.recurring')}
                >
                  <RefreshCw size={14} />
                </span>
              )) : (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    const said = pushUndo({ key: 'toInbox', taskId: task.id });
                    setTasks(prev => prev.filter(t => t.id !== task.id));
                    const { startTime, date, _agendaType, ...rest } = task;
                    setUnscheduledTasks(prev => [...prev, { ...rest, priority: rest.priority || 0 }]);
                    playUISound('slide');
                    setUndoToast({ message: said ?? t('common.toInbox'), actionable: true });
                  }}
                  className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                   title={t('common.toInbox')}
                >
                  <Inbox size={14} />
                </button>
              )}
              <button
                onClick={(e) => { e.stopPropagation(); toggleComplete(task.id, false); }}
                className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 text-gray-400' : 'bg-stone-100 text-stone-500'} active:scale-95 transition-transform`}
                title={t('sched.markComplete')}
              >
                <CheckCircle size={14} />
              </button>
            </div>
          )}
        </div>
      );
    };

    return (
    <div className="space-y-1.5">
      {/* Now marker before first task (only when no frame sections handle positioning) */}
      {filteredAgenda.length > 0 && sections.length === 0 && !agendaNowMarker.insideTask && agendaNowMarker.insertAfterIndex < 0 && (() => {
        const gapStr = formatDuration(agendaNowMarker.gapMinutes, t);
        return (
          <div key="mobile-now-marker" className="flex gap-2.5 py-2.5">
            <div className="w-1.5 rounded-full flex-shrink-0 bg-red-500" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-red-500">{t('glance.freeTimeMessage', { time: formatTime(agendaNowMarker.nowTimeStr), duration: gapStr })}</div>
              {agendaNowMarker.gapMinutes < 30 ? (
                <div className="text-xs italic text-red-500 mt-0.5">{t('app.getReadyToBeProductive')}</div>
              ) : agendaNowMarker.inboxCount > 0 ? (
                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="text-xs italic text-red-500">{t('app.maybeTackleInbox')}</span>
                  {agendaNowMarker.showNudge && aiFeatureOn(aiConfig, 'frameNudge') && activeFrameForNudge?.minutesRemaining > 30 && (
                    <button onClick={() => { setFrameNudgeDismissedKey(''); generateFrameNudge(); revealFrameNudgeCard(); }} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-500/20 hover:bg-teal-500/30 text-teal-600 dark:text-teal-400 transition-colors">
                      <Sparkles size={9} />AI
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        );
      })()}
      {/* Non-scheduled items (all-day, deadlines) */}
      {nonScheduled.map(task => renderMobileTaskItem(task, 'mobile-glance'))}
      {/* Frame-grouped and unframed sections */}
      {sections.map((section, si) => {
        const elements = [];
        // Now marker between sections (before this section)
        if (nowMarkerSectionInfo && !nowMarkerSectionInfo.inSection && nowMarkerSectionInfo.si === si) {
          elements.push(renderMobileNowMarker(`mobile-now-mid-${si}`));
        }
        if (section.type === 'frame') {
          const borderColor = glanceBorderColorMap[section.frame.color] || (darkMode ? 'rgba(165,180,252,0.4)' : 'rgba(79,70,229,0.75)');
          const bgColor = glanceColorMap[section.frame.color] || (darkMode ? 'rgba(165,180,252,0.08)' : 'rgba(165,180,252,0.18)');
          const availStr = formatDuration(section.totalAvail, t);
          const markerInThisFrame = nowMarkerSectionInfo && nowMarkerSectionInfo.inSection && nowMarkerSectionInfo.si === si;
          elements.push(
            <div
              key={`mobile-frame-section-${section.frame.frameId}`}
              className="rounded-md overflow-hidden"
              style={{
                borderLeft: `3px solid ${borderColor}`,
                background: bgColor,
              }}
            >
              <div className="px-3 pt-2 pb-1">
                <div className="flex items-center gap-1.5">
                  <LayoutGrid size={12} style={{ color: borderColor }} />
                  <span className="text-xs font-semibold" style={{ color: borderColor }}>{section.frame.label}</span>
                  <span className={`text-xs ${textSecondary}`}>{formatTime(section.frame.start)} – {formatTime(section.frame.end)}</span>
                </div>
                {section.totalAvail > 0 && (
                  <div className="mt-1 flex items-center gap-1">
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${darkMode ? 'bg-blue-900/40 text-blue-300' : 'bg-blue-100 text-blue-700'}`}>
                      {t('dial.frameAvailable', { time: availStr })}
                    </span>
                    <button
                      onClick={() => openFrameSchedule(section.frame.frameId, section.frame.date)}
                      className={`p-1 rounded-full transition-colors ${darkMode ? 'text-blue-300 active:bg-blue-900/40' : 'text-blue-700 active:bg-blue-100'}`}
                      title={t('frames.manualSchedule')}
                      aria-label={t('frames.manualSchedule')}
                    >
                      <CalendarClock size={14} />
                    </button>
                  </div>
                )}
              </div>
              <div className="px-2 pb-1.5">
                {section.tasks.length === 0 && !markerInThisFrame ? (
                  <p className={`text-xs ${textSecondary} py-2 px-1 italic`}>{t('app.noTasksScheduled')}</p>
                ) : (() => {
                  const items = [];
                  if (markerInThisFrame && nowMarkerSectionInfo.afterTaskIdx < 0) {
                    items.push(renderMobileNowMarker(`mobile-now-frame-${si}`));
                  }
                  section.tasks.forEach((task, ti) => {
                    items.push(renderMobileTaskItem(task, 'mobile-frame'));
                    if (markerInThisFrame && nowMarkerSectionInfo.afterTaskIdx === ti) {
                      items.push(renderMobileNowMarker(`mobile-now-frame-${si}-${ti}`));
                    }
                  });
                  return items;
                })()}
              </div>
            </div>
          );
        } else {
          const markerInThisSection = nowMarkerSectionInfo && nowMarkerSectionInfo.inSection && nowMarkerSectionInfo.si === si;
          if (markerInThisSection && nowMarkerSectionInfo.afterTaskIdx < 0) {
            elements.push(renderMobileNowMarker(`mobile-now-unframed-${si}`));
          }
          section.tasks.forEach((task, ti) => {
            elements.push(renderMobileTaskItem(task, 'mobile-glance'));
            if (markerInThisSection && nowMarkerSectionInfo.afterTaskIdx === ti) {
              elements.push(renderMobileNowMarker(`mobile-now-unframed-${si}-${ti}`));
            }
          });
        }
        return <React.Fragment key={`mobile-section-${si}`}>{elements}</React.Fragment>;
      })}
      {/* Now marker after all tasks (when "now" is past the last scheduled task/frame) */}
      {filteredAgenda.length > 0 && !agendaNowMarker.insideTask && (sections.length > 0 ? nowIsAfterAllSections : agendaNowMarker.insertAfterIndex >= todayAgenda.length - 1) && (() => {
        const hr = currentTime.getHours();
        const barColor = hr >= 22 ? 'bg-blue-500' : hr >= 19 ? 'bg-green-500' : 'bg-yellow-500';
        const textColor = hr >= 22 ? 'text-blue-500' : hr >= 19 ? 'text-green-500' : 'text-yellow-600';
        const subtitle = hr >= 22 ? t('glance.restForTomorrow') : hr >= 19 ? t('glance.enjoyEvening') : t('glance.relaxOrMoreTasks');
        return (
          <div key="mobile-now-marker-end" className="flex gap-2.5 py-2.5">
            <div className={`w-1.5 rounded-full flex-shrink-0 ${barColor}`} />
            <div className="min-w-0 flex-1">
              <div className={`text-sm font-medium ${textColor}`}>{t('glance.allDoneMessage', { time: formatTime(agendaNowMarker.nowTimeStr) })}</div>
              <div className={`text-xs italic ${textColor} mt-0.5`}>{subtitle}</div>
            </div>
          </div>
        );
      })()}
    </div>
  ); })()}
  {/* Repeating projects: today's series the agenda leaves out, one line per
      project (GlanceRepeatingProjects; GlanceSidebar draws the same) */}
  {goalsProjectsEnabled && getSeriesSummariesForDate && (
    <GlanceRepeatingProjects
      summaries={getSeriesSummariesForDate(currentTime, true, { include: SERIES_OFF_AGENDA })
        .filter((s) => !projectFilter || s.projectId === String(projectFilter))}
      borderClass={borderClass}
      textSecondary={textSecondary}
      darkMode={darkMode}
      goals={goals}
      recurringTasks={recurringTasks}
    />
  )}
  {/* Routines row */}
  {routinesEnabled && (() => {
    const realRoutines = todayRoutines;
    const visibleRoutines = realRoutines.filter(r => !routineCompletions[r.id]);
    const openRoutinesSettings = () => {
      setDashboardSelectedChips(todayRoutines.map(r => ({ id: r.id, name: r.name, bucket: r.bucket, startTime: r.startTime || null })));
      setRoutineAddingToBucket(null);
      setRoutineNewChipName('');
      setMobileActiveTab('settings');
      setMobileSettingsView('routines');
    };
    // All of today's done: one quiet line instead of no row at all, so the way
    // back to the routines stays visible (#2234; GlanceSidebar does the same).
    if (realRoutines.length > 0 && visibleRoutines.length === 0) {
      return (
        <button data-glance-routines
          type="button"
          data-routines-all-done
          onClick={openRoutinesSettings}
          className={`w-full text-left flex items-center gap-2 mt-3 pt-3 border-t ${borderClass} active:opacity-70 transition-opacity`}
        >
          <span className={`text-xs font-semibold uppercase tracking-wide ${textSecondary}`}>{t('settings.routines')}</span>
          <span className={`flex items-center gap-1 text-xs ${textSecondary}`}>
            <Check size={12} className="text-teal-500" aria-hidden="true" />
            {t('routines.allDone')}
          </span>
        </button>
      );
    }
    if (visibleRoutines.length === 0) {
      return (
        <div data-glance-routines className={`mt-3 pt-3 border-t ${borderClass} cursor-pointer active:opacity-70 transition-opacity`} onClick={openRoutinesSettings}>
          <div className={`text-xs font-semibold uppercase tracking-wide mb-2 ${textSecondary}`}>{t('settings.routines')}</div>
          <div className="flex items-center gap-2">
            <span className={`text-xs ${textSecondary} italic`}>{t('common.noneScheduled')}</span>
            <span className="text-xs text-teal-500 font-medium">+ {t('common.add')}</span>
          </div>
        </div>
      );
    }
    return (
      <div data-glance-routines className={`mt-3 pt-3 border-t ${borderClass}`}>
        <div className="flex items-center justify-between mb-2">
          <div className={`text-xs font-semibold uppercase tracking-wide ${textSecondary}`}>{t('settings.routines')}</div>
          <button onClick={openRoutinesSettings} className="text-xs text-teal-500 font-medium active:opacity-70 transition-opacity">+ {t('common.add')}</button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {[...visibleRoutines].sort((a, b) => {
            if (a.isAllDay && !b.isAllDay) return -1;
            if (!a.isAllDay && b.isAllDay) return 1;
            if (a.startTime && b.startTime) return timeToMinutes(a.startTime) - timeToMinutes(b.startTime);
            return 0;
          }).map(r => {
            const done = !!routineCompletions[r.id];
            let timeLabel = '';
            if (!r.isAllDay && r.startTime) {
              if (use24HourClock) {
                timeLabel = r.startTime;
              } else {
                const [h, m] = r.startTime.split(':').map(Number);
                const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
                const ampm = h < 12 ? 'AM' : 'PM';
                timeLabel = `${hour12}:${String(m).padStart(2, '0')} ${ampm}`;
              }
            }
            return (
              <button
                key={r.id}
                onClick={() => toggleRoutineCompletion(r.id)}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${darkMode ? 'bg-teal-700/80 text-teal-100' : 'bg-teal-600/80 text-white'} ${done ? 'line-through opacity-50' : 'active:opacity-70'} transition-opacity`}
              >
                {timeLabel && <span className="opacity-70 mr-1">{timeLabel}</span>}{r.name}
              </button>
            );
          })}
        </div>
      </div>
    );
  })()}

  {/* hyperGLANCE sessions — today + overdue */}
  {goalsProjectsEnabled && (() => {
    const nowMinutes = currentTime.getHours() * 60 + currentTime.getMinutes();
    const hgItems = getGlanceHGInstances(hgVisibleProjects, nowMinutes);
    if (hgItems.length === 0) return null;
    return (
      <div className={`mt-3 pt-3 border-t ${borderClass}`}>
        <div className="text-xs font-semibold tracking-wide mb-2" style={{ color: '#4f46e5' }}>hyperGLANCE</div>
        <div className="space-y-1.5">
          {hgItems.map(({ project, instance }) => {
            const hg = project.hyperglance || {};
            const barColor = hg.color || '#4f46e5';
            const effectiveTime = hg.scheduledTimeOverrides?.[instance.date] || hg.scheduledTime || '0:0';
            const [sh, sm] = effectiveTime.split(':').map(Number);
            const canEnter = isHGSessionReachable(instance, hg, currentTime);
            const timeLabel = (() => {
              if (!hg.scheduledTime && !hg.scheduledTimeOverrides?.[instance.date]) return '';
              if (use24HourClock) return effectiveTime;
              const h12 = sh === 0 ? 12 : sh > 12 ? sh - 12 : sh;
              const ampm = sh < 12 ? 'AM' : 'PM';
              return `${h12}:${String(sm).padStart(2, '0')} ${ampm}`;
            })();
            const isFuture = !canEnter && !instance.isOverdue;
            return (
              <button
                key={project.id}
                onClick={() => isFuture ? setMobileActiveTab('goals') : enterHyperGlanceMode(project.id, instance.date)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left active:opacity-70 transition-opacity ${darkMode ? 'bg-white/5' : 'bg-stone-50'}`}
              >
                <div className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: barColor }}></div>
                <span className={`text-sm font-medium min-w-0 truncate ${darkMode ? 'text-gray-200' : 'text-stone-800'}`}>{project.title}</span>
                {canEnter && <span className="text-xs font-medium text-green-500 flex-shrink-0">{t('common.inProgress')}</span>}
                {instance.isOverdue && !canEnter && <span className="text-xs font-semibold text-amber-500 flex-shrink-0">{instance.date === getTodayStr() ? t('common.today') : formatLocalizedDate(new Date(instance.date + 'T00:00:00'), { month: 'short', day: 'numeric' })} · {t('common.overdue')}</span>}
                {isFuture && timeLabel && <span className={`text-xs flex-shrink-0 ${darkMode ? 'text-gray-400' : 'text-stone-500'}`}>{timeLabel}</span>}
                {!isFuture && <span className="ml-auto flex items-center gap-0.5 px-2 py-0.5 rounded-full text-white text-[9px] font-bold animate-pulse flex-shrink-0" style={{ backgroundColor: barColor }}><Zap size={9} />hyperGLANCE</span>}
              </button>
            );
          })}
        </div>
      </div>
    );
  })()}

  {/* GLANCEahead — tomorrow preview */}
  {(() => {
    const isDayDone = (todayAgenda.length > 0 && !agendaNowMarker.insideTask && agendaNowMarker.insertAfterIndex >= todayAgenda.length - 1) || todayAgenda.length === 0;
    const isEvening = currentTime.getHours() >= 19;
    if (!isDayDone && !isEvening) return null;
    const { dayLabel, dateLabel, taskCount, eventCount, deadlineCount, firstStartTime, committedMinutes, isEmpty } = glanceAhead;
    const committedStr = committedMinutes > 0 ? formatDuration(committedMinutes, t) : null;
    // Device's next alarm clock (Android bridge; null everywhere else — iOS
    // has no API for Clock alarms). Read per render: this section re-renders
    // every minute via currentTime, so the line tracks alarm edits without
    // any subscription machinery.
    const alarmMs = nextAlarmWithinTomorrow(currentTime.getTime(), nativeGetNextAlarm());
    const alarmLine = alarmMs ? (
      <div className="flex items-center gap-2">
        <AlarmClock size={13} className={textSecondary} />
        <span className={`text-sm ${textPrimary}`}>{t('app.alarmAt')} <span className="font-medium">{formatTime(alarmHHMM(alarmMs))}</span></span>
      </div>
    ) : null;
    const handleGlanceAheadClick = () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      setMobileActiveTab('timeline');
      goToDate(tomorrow);
      if (mobileViewMode === 'list' || mobileViewMode === 'sched') {
        setTimeout(() => calendarRef.current?.scrollTo({ top: 0, behavior: 'smooth' }), 150);
      } else if (firstStartTime) {
        setTimeout(() => scrollToHour(firstStartTime), 150);
      }
    };
    return (
      <div data-glance-ahead className={`mt-3 pt-3 border-t ${borderClass} cursor-pointer active:opacity-70 transition-opacity`} onClick={handleGlanceAheadClick}>
        <div className={`text-xs font-semibold uppercase tracking-wide mb-2 ${textSecondary}`}>
          <span className="flex items-center gap-1.5">
            <span><span className="italic">GLANCE</span><span className="normal-case not-italic">ahead</span></span>
            <span className="font-normal normal-case">— {dateLabel || dayLabel}</span>
          </span>
        </div>
        {isEmpty ? (
          <div className="space-y-1">
            <p className={`text-sm ${textSecondary} italic`}>{t('app.tomorrowWideOpen')}</p>
            {alarmLine}
          </div>
        ) : (
          <div className="space-y-1">
            {alarmLine}
            {firstStartTime && (
              <div className="flex items-center gap-2">
                <Clock size={13} className={textSecondary} />
                <span className={`text-sm ${textPrimary}`}>{t('app.dayStartsAt')} <span className="font-medium">{formatTime(firstStartTime)}</span></span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {taskCount > 0 && (
                <span className={`text-sm ${textPrimary} flex items-center gap-2`}><CheckSquare size={13} className={textSecondary} />{t('glance.taskCount', { count: taskCount })}</span>
              )}
              {eventCount > 0 && (
                <span className={`text-sm ${textPrimary} flex items-center gap-2`}><Calendar size={13} className={textSecondary} />{t('glance.eventCount', { count: eventCount })}</span>
              )}
              {deadlineCount > 0 && (
                <span className={`text-sm font-medium ${darkMode ? 'text-orange-400' : 'text-orange-600'} flex items-center gap-2`}><AlertTriangle size={13} />{t('glance.deadlineCount', { count: deadlineCount })}</span>
              )}
              {committedStr && (
                <span className={`text-xs px-2 py-0.5 rounded-full ${darkMode ? 'bg-blue-900/40 text-blue-300' : 'bg-blue-100 text-blue-700'}`}>{t('glance.committedDuration', { duration: committedStr })}</span>
              )}
            </div>
          </div>
        )}
      </div>
    );
  })()}

  {/* Mobile notes panel overlay for dayglance tasks */}
  {expandedNotesTaskId && (() => {
    const agendaTask = todayAgenda.find(t => t.id === expandedNotesTaskId);
    if (!agendaTask) return null;
    const isInbox = agendaTask._agendaType === 'deadline';
    return (
      <div className="notes-panel-container fixed inset-0 z-50 flex flex-col justify-end" style={NOTES_SHEET.overlay} onClick={() => setExpandedNotesTaskId(null)}>
        <div className="bg-black/30 absolute inset-0" />
        <div
          className={`relative ${cardBg} rounded-t-2xl shadow-xl overflow-y-auto`}
          style={{ ...NOTES_SHEET.sheet, paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={`flex items-center justify-between p-4 border-b ${borderClass}`}>
            <div className={`font-medium ${textPrimary} truncate flex-1`}>{renderTitle(agendaTask.title)}</div>
            <button onClick={() => setExpandedNotesTaskId(null)} className={`p-1 rounded-lg ${hoverBg} transition-colors`} aria-label={t('common.close')}>
              <X size={18} className={textSecondary} />
            </button>
          </div>
          <div className="p-4">
            {editsDeviceCalendar(agendaTask) ? (
              <EventNotesPanel task={agendaTask} tone="themed" rows={4} />
            ) : (
              <div className={`${agendaTask.color || ''} rounded-lg`}>
              <NotesSubtasksPanel
                task={agendaTask}
                isInbox={isInbox}
                darkMode={darkMode}
                updateTaskNotes={updateTaskNotes}
                addSubtask={addSubtask}
                toggleSubtask={toggleSubtask}
                deleteSubtask={deleteSubtask}
                updateSubtaskTitle={updateSubtaskTitle}
                noAutoFocus
                aiConfig={aiConfig}
                aiSubtasksLoadingForTask={aiSubtasksLoadingForTask}
                onGenerateSubtasks={generateAISubtasks}
                wikilinks={extractWikilinks(agendaTask.title).length > 0 ? extractWikilinks(agendaTask.title) : undefined}
                onLoadWikiNote={extractWikilinks(agendaTask.title).length > 0 ? loadWikiNote : undefined}
                onSaveWikiNote={extractWikilinks(agendaTask.title).length > 0 ? saveWikiNote : undefined}
                onOpenInObsidian={extractWikilinks(agendaTask.title).length > 0 ? openInObsidian : undefined}
              />
              </div>
            )}
          </div>
        </div>
      </div>
    );
  })()}
</div>
  );
};

export default MobileGlanceSection;
