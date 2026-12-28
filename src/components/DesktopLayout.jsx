import React, { useEffect, useState, useRef } from 'react';
import TimelineZoomFlash from './TimelineZoomFlash.jsx';
import {
  BookOpen, ChevronLeft, ChevronRight, Cloud,
  Eye, HelpCircle, Inbox, Moon,
  RefreshCw, Settings, Sun, Trash2, X,
} from 'lucide-react';
import { dateToString, extractWikilinks, formatDateRange } from '../utils/taskUtils.js';
import { formatLocalizedDate, localizedWeekdays } from '../utils/localeFormatting.js';
import { findRunningTask } from '../utils/runningTask.js';
import { renderTitle, renderTitleWithNoteLinks } from '../utils/textFormatting.jsx';
import NotesSubtasksPanel from './NotesSubtasksPanel.jsx';
import { hasNativeCalendar } from '../utils/nativeCalendar.js';
import DesktopHeader from './DesktopHeader.jsx';
import SpaceSwitcher, { GoalsSpaceTitle } from './SpaceSwitcher.jsx';
import GoalDashboard from './goals/GoalDashboard.jsx';
import DayDialIcon from './DayDialIcon.jsx';
import GlanceFabs from './GlanceFabs.jsx';
import useGlanceFabs from '../hooks/useGlanceFabs.js';
import { glanceFabClearance, glanceFabColumns } from '../utils/glanceFabs.js';
import CalendarHeader from './CalendarHeader.jsx';
import TimeGrid from './TimeGrid.jsx';
import SummaryStrip from './SummaryStrip.jsx';
import TitlebarSummaryStrip from './TitlebarSummaryStrip.jsx';
import DayView from './DayView.jsx';
import OneView from './OneView.jsx';
import WeekView from './WeekView.jsx';
import SchedDashboard from './sched/SchedDashboard.jsx';
import SchedView from './sched/SchedView.jsx';
import MonthView from './month/MonthView.jsx';
import JoboView from './JoboView.jsx';
import MobileJoboView from './jobo/MobileJoboView.jsx';
import { HOUR_GUTTER_W } from '../constants/timeline.js';
import InboxArchivedBar from './InboxArchivedBar.jsx';
import InboxUndatedBar from './InboxUndatedBar.jsx';
import GlanceSidebar from './GlanceSidebar.jsx';
import InboxSidebar from './InboxSidebar.jsx';
import SidePanelFrame from './SidePanelFrame.jsx';
import MobileListView from './MobileListView.jsx';
import MobileViewToggle from './MobileViewToggle.jsx';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { runSyncNow } from '../utils/syncNowAction.js';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { useTranslation } from 'react-i18next';

const DesktopLayout = () => {
  const {
    isPhone, isMobile, isTablet, isLandscape,
    sidePanelCollapsed, sidePanelMode,
    visibleDays, visibleDates,
    effectiveViewMode,
    tabBarRef, suppressTabBarRef,
    reviewScrollRef, calendarRef, timeGridRef, currentTimeRef,
    tagFilterBtnRef, spotlightInputRef, newTaskInputRef,
    voiceTextareaRef, editingInputRef,
    stickyHeaderRef, mobileDateHeaderRef, mobileAllDaySectionRef,
    longPressTriggeredRef, longPressTimerRef,
    autoScrollInterval, frameResizingRef,
    swipeTouchStartX, swipeTouchStartY, swipeCurrentOffset, swipedTaskId,
    swipeDirection, swipeLocked, swipeIsVertical, swipeTaskElement,
    swipeSchedulingInboxTaskId,
    mobileDragActive, mobileDragTaskId, mobileDragTimer, mobileDragOriginalTask,
    mobileDragTouchStartPos, mobileDragAutoScrollInterval, mobileDragLastTouch,
    mobileDragScrollDir, mobileDragStartScrollTop, mobileDragSourceType,
    mobileDragPreventScrollRef, mobileDragPreviewTimeRef, mobileDragPreviewDateRef,
    moveToRecycleBinRef, clearDeadlineRef, expandedRecurringTasksRef,
    moveToInboxRef, openMobileEditTaskRef, openMobileEditNativeEventRef,
    enterFocusModeRef,
    hasCheckedInitialWelcome, skipOnboardingPersist,
    prevAllTagsRef, prevFrameNudgeKeyRef,
    selectedDate, setSelectedDate,
    tasks, setTasks,
    unscheduledTasks, setUnscheduledTasks,
    recurringTasks, setRecurringTasks,
    recycleBin, setRecycleBin,
    completedTaskUids, setCompletedTaskUids,
    dataLoaded, setDataLoaded,
    darkMode, setDarkMode,
    currentTime, setCurrentTime,
    hours, firstHour,
    tabletActiveTab, setTabletActiveTab,
    mobileActiveTab, setMobileActiveTab,
    tabletListView, tabletJoboView, mobileViewMode,
    mobileWelcomeStep, setMobileWelcomeStep,
    desktopWelcomeStep, setDesktopWelcomeStep,
    showMonthView, setShowMonthView,
    setShowDayDial,
    viewedMonth, setViewedMonth,
    mobileReviewPage, setMobileReviewPage,
    showMobileDailySummary, setShowMobileDailySummary,
    mobileSettingsView, setMobileSettingsView,
    use24HourClock, setUse24HourClock,
    homeTimezone,
    minimizedSections, setMinimizedSections,
    showSettings, setShowSettings, openSettings,
    collapsedSettings, setCollapsedSettings,
    soundEnabled, setSoundEnabled,
    updateInfo, setUpdateInfo,
    updateDismissedVersion, setUpdateDismissedVersion,
    inboxPriorityFilter, setInboxPriorityFilter,
    hideCompletedInbox, setHideCompletedInbox,
    hideProjectTasksInbox, setHideProjectTasksInbox,
    priorityPromptDismissed, setPriorityPromptDismissed,
    sectionInfoDismissed, setSectionInfoDismissed,
    expandedSectionInfo, setExpandedSectionInfo,
    selectedTags, setSelectedTags,
    showUntagged, setShowUntagged,
    showMobileTagFilter, setShowMobileTagFilter,
    allTags,
    showAddTask, setShowAddTask,
    newTask, setNewTask,
    showNewTaskDeadlinePicker, setShowNewTaskDeadlinePicker,
    taskContextMenu, setTaskContextMenu,
    timelineContextMenu, setTimelineContextMenu,
    editingTaskId, setEditingTaskId,
    editingTaskText, setEditingTaskText,
    expandedTaskMenu, setExpandedTaskMenu,
    expandedNotesTaskId, setExpandedNotesTaskId,
    showTimePicker, setShowTimePicker,
    showColorPicker, setShowColorPicker,
    showDatePicker, setShowDatePicker,
    showDeadlinePicker, setShowDeadlinePicker,
    deadlinePickerTaskId, setDeadlinePickerTaskId,
    showRecurrencePicker, setShowRecurrencePicker,
    recurringDeleteConfirm, setRecurringDeleteConfirm,
    editingRecurrenceTaskId, setEditingRecurrenceTaskId,
    showRecurrenceEndDatePicker, setShowRecurrenceEndDatePicker,
    showIncompleteTasks, setShowIncompleteTasks,
    showShortcutHelp, setShowShortcutHelp,
    showHelpModal, setShowHelpModal,
    suggestions, setSuggestions,
    selectedSuggestionIndex, setSelectedSuggestionIndex,
    showSuggestions, setShowSuggestions,
    suggestionContext, setSuggestionContext,
    showSpotlight, setShowSpotlight,
    spotlightQuery, setSpotlightQuery,
    spotlightSelectedIndex, setSpotlightSelectedIndex,
    spotlightResults,
    dailyNotes, setDailyNotes,
    dailyNoteTemplate, setDailyNoteTemplate,
    dailyNotesModalDate,
    weather, setWeather,
    weatherZip, setWeatherZip,
    weatherTempUnit, setWeatherTempUnit,
    dailyContent, setDailyContent,
    contentRotation, setContentRotation,
    showWelcome, setShowWelcome,
    gettingStartedDismissed, setGettingStartedDismissed,
    onboardingComplete, setOnboardingComplete,
    onboardingProgress, setOnboardingProgress,
    showOnboarding,
    showGettingStarted,
    gettingStartedItems,
    allGettingStartedComplete,
    gettingStartedCompleteCount,
    undoToast, setUndoToast,
    mobileEditingTask, setMobileEditingTask,
    mobileEditIsInbox, setMobileEditIsInbox,
    mobileEditingNativeEvent, setMobileEditingNativeEvent,
    nativeCalendarKey, setNativeCalendarKey,
    draggedTask, setDraggedTask,
    dragSource, setDragSource,
    dragPreviewTime, setDragPreviewTime,
    dragPreviewDate, setDragPreviewDate,
    dragOverAllDay, setDragOverAllDay,
    dragOverInbox, setDragOverInbox,
    dragOverRecycleBin, setDragOverRecycleBin,
    hoverPreviewTime, setHoverPreviewTime,
    hoverPreviewDate, setHoverPreviewDate,
    isResizing, setIsResizing,
    mobileDragTaskIdState, setMobileDragTaskIdState,
    mobileDragPreviewTime, setMobileDragPreviewTime,
    mobileDragPreviewDate, setMobileDragPreviewDate,
    mobileDragOverTrash,
    trashFabRef,
    timelineScrolledAway, setTimelineScrolledAway,
    isToday, currentTimeMinutes, currentHour, currentTimeTop, showCurrentTimeLine,
    bgClass, cardBg, borderClass, textPrimary, textSecondary, hoverBg,
    colors,
    todayTasks, incompleteTodayTasks,
    filteredUnscheduledTasks, filteredTodayTasks,
    taskWidths,
    conflicts,
    pendingPriorities, getDeadlineTasksForDate,
    tasksByDate,
    expandedRecurringTasks,
    todayAgenda,
    agendaNowMarker,
    glanceAhead,
    activeFrameForNudge,
    activeFrameNudgeKey,
    dateIndicatorData,
    hasZeroRealTasks,
    allTimeScheduledCount, allTimeCompletedCount,
    totalCompletedMinutes, totalScheduledMinutes,
    actualTodayNonImportedTasks, actualTodayCompletedTasks,
    actualTodayCompletedMinutes, actualTodayPlannedMinutes, actualTodayFocusMinutes,
    allTimeFocusMinutes,
    inboxCompletedTodayCount, inboxCompletedTodayMinutes,
    allTimeInboxCompletedCount, allTimeInboxCompletedMinutes,
    todayIncompleteTasks, allTimeIncompleteTasks,
    playUISound, playFocusSound,
    formatTime,
    toggleSection, toggleSettingsSection,
    changeDate, goToToday, goToDate, changeViewedMonth,
    scrollToCurrentHour,
    addTask, toggleComplete,
    deleteRecurringInstance, updateRecurrencePattern,
    updateRecurrenceEndCondition, updateRecurringTemplate,
    moveToRecycleBin, moveToInbox, undeleteTask,
    setDeadline, clearDeadline, postponeTask, postponeDeadlineTask,
    cyclePriority, changeTaskColor,
    toggleSubtask, addSubtask, deleteSubtask, updateSubtaskTitle, updateTaskNotes,
    startEditingTask, saveTaskTitle, cancelEditingTask,
    applySuggestionForEdit, handleEditKeyDown, handleEditInputChange,
    handleNewTaskInputChange, handleNewTaskInputKeyDown, applySuggestionForNewTask,
    buildSuggestions,
    manuallyScheduleTask, scheduleTaskAtNextSlot,
    openNewTaskAtTime, openNewTaskForm, openNewInboxTask,
    recordDeletedTaskTombstone, parseRecurringId,
    expandMultiDayEvent,
    getHourHeight, minutesToPosition, positionToMinutes, durationToHeight,
    calculateTaskPosition, getTimeFromCursorPosition,
    getAdjustedTimeForImportedConflicts,
    getConflictingTasks, calculateConflictPosition, wouldExceedMaxColumns,
    filterByTags,
    getTasksForDate, getDateIndicators, hasTasksOnDate,
    getDayName, getMonthDays, getNextQuarterHour,
    weekStartDay,
    getOverdueTasks,
    getTaskCalendarStyle,
    minutesToTime,
    selectAllTags, clearTagFilter, toggleTag,
    handleSpotlightSelect,
    updateDailyNote,
    setTaskRef,
    handleCalendarMouseMove, handleCalendarMouseLeave,
    handleDragStart, handleDragEnd, updateDragAutoScroll,
    handleDragOver, handleDragOverInbox, handleDragOverRecycleBin,
    handleDropOnCalendar, handleDropOnDateHeader,
    handleDropOnInbox, handleDropOnRecycleBin,
    handleResizeStart, handleTouchResizeStart,
    handleRoutineResizeStart, handleTouchRoutineResizeStart,
    handleFrameResizeStart,
    handleMobileTaskTouchStart, handleMobileTaskTouchMove, handleMobileTaskTouchEnd,
    openMobileEditTask, openMobileEditNativeEvent,
    saveMobileEditTask, saveMobileEditNativeEvent,
    pushUndo, performUndo, performRedo,
    confirmEmptyBin, emptyRecycleBin,
    hideStandaloneTasksInbox, inboxTagFilter, inboxProjectFilter, setInboxProjectFilter,
    archiveInboxTask,
  } = useDayPlannerCtx();
  const { t, i18n } = useTranslation();

  const {
    autoBackupInProgressRef, syncAllRef,
    cloudSyncDebounceRef, suppressCloudUploadRef, suppressTimestampRef,
    suppressClearPendingRef, cloudSyncInProgressRef, cloudSyncInitialDoneRef,
    cloudSyncDownloadRef,
    obsidianVaultHandleRef, obsidianSyncInProgressRef, obsidianPrevTaskStateRef,
    obsidianTasksRef, obsidianInboxRef,
    trmnlSyncTimerRef, trmnlLastPushRef, trmnlBackoffUntilRef, trmnlBackoffCountRef,
    trmnlSyncInProgressRef, performTrmnlSyncRef,
    syncUrl, setSyncUrl,
    taskCalendarUrl, setTaskCalendarUrl,
    taskCalendarAuth, setTaskCalendarAuth,
    syncRetentionDays, setSyncRetentionDays,
    calSyncStatus, setCalSyncStatus,
    calSyncLastSynced, setCalSyncLastSynced,
    calSyncConfigured,
    showCalendarUrlHint, setShowCalendarUrlHint,
    availableCalendars, setAvailableCalendars,
    calendarFilter, setCalendarFilter,
    calendarUrlAuth, setCalendarUrlAuth,
    isSyncing, setIsSyncing,
    syncNotification, setSyncNotification,
    pendingImportFile, setPendingImportFile,
    showImportModal, setShowImportModal,
    importColor, setImportColor,
    pendingBackupFile, setPendingBackupFile,
    showRestoreConfirm, setShowRestoreConfirm,
    showBackupMenu, setShowBackupMenu,
    showEmptyBinConfirm, setShowEmptyBinConfirm,
    showMobileRecycleBin, setShowMobileRecycleBin,
    autoBackupConfig, setAutoBackupConfig,
    autoBackupStatus, setAutoBackupStatus,
    showAutoBackupManager, setShowAutoBackupManager,
    autoBackupManagerTab, setAutoBackupManagerTab,
    autoBackupHistory, setAutoBackupHistory,
    autoBackupRestoreConfirm, setAutoBackupRestoreConfirm,
    showStorageBreakdown, setShowStorageBreakdown,
    cloudSyncConfig, setCloudSyncConfig,
    cloudSyncStatus, setCloudSyncStatus,
    cloudSyncError, setCloudSyncError,
    cloudSyncLastSynced, setCloudSyncLastSynced,
    cloudSyncConflict, setCloudSyncConflict,
    obsidianConfig, setObsidianConfig,
    obsidianSyncStatus, setObsidianSyncStatus,
    obsidianSyncError,
    obsidianLastSynced, setObsidianLastSynced,
    trmnlConfig, setTrmnlConfig,
    trmnlSyncStatus, setTrmnlSyncStatus,
    trmnlLastSynced, setTrmnlLastSynced,
    syncWithCalendar, syncTaskCalendar, syncTaskCompletionToCalDAV,
    nativeEventToTask, clearNativeEventOverride, parseDatetime, parseICS, filterByDateWindow,
    loadData, saveData,
    cloudSyncDownload, cloudSyncTest, syncAll,
    vaultEnabled, vaultStatus, vaultLastSynced, vaultSyncNow,
    performObsidianSync, loadWikiNote, saveWikiNote, openInObsidian,
    performTrmnlSync,
    performLocalBackup, performRemoteBackup,
    buildAutoBackupPayload, loadAutoBackupHistory,
    deleteLocalAutoBackup, deleteRemoteAutoBackup,
    restoreFromAutoBackup, restoreFromRemoteBackup,
    exportBackup, restoreBackup,
    handleFileUpload, handleBackupFileSelect, processImportFile,
    buildSyncPayload,
    fetchAllDailyContent, fetchWeather,
  } = useSyncCtx();

  // Cloud-sync button: hidden unless WebDAV and/or GLANCEvault is configured.
  // Vault-only drives a vault sync and reflects vault status; WebDAV is unchanged.
  const webdavOn = !!cloudSyncConfig?.enabled;
  const syncConfigured = webdavOn || vaultEnabled;
  const effSyncStatus = webdavOn ? cloudSyncStatus : vaultStatus;
  const effSyncLastSynced = webdavOn ? cloudSyncLastSynced : vaultLastSynced;
  const effSyncing = effSyncStatus === 'uploading' || effSyncStatus === 'downloading';
  const triggerSync = () => runSyncNow({ webdavOn, vaultEnabled, cloudSyncDownload, vaultSyncNow });
  const locale = i18n.resolvedLanguage || i18n.language;
  const formatSyncTime = (timestamp) => new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: !use24HourClock,
  }).format(new Date(timestamp));
  const lastSynced = (timestamp) => (timestamp
    ? ` — ${t('common.lastSynced')}: ${formatSyncTime(timestamp)}`
    : '');

  const {
    voiceRecorderRef, voiceAudioChunksRef, voiceAutoStartRef,
    voiceAllTagsRef, voiceBuildTaskContextRef, voiceResolveTaskMatchRef,
    lastWeeklyReviewFiredRef, weeklyReviewDismissedRef,
    focusTimerRef, handleFocusTimerEndRef, focusModeAvailableRef,
    syncHealthConnectHabitsRef, habitLongPressTimer,
    taskAISuggestion, setTaskAISuggestion,
    taskAISuggestionLoading, setTaskAISuggestionLoading,
    aiSubtasksLoadingForTask, setAiSubtasksLoadingForTask,
    routineDefinitions, setRoutineDefinitions,
    todayRoutines, setTodayRoutines,
    routinesDate, setRoutinesDate,
    removedTodayRoutineIds, setRemovedTodayRoutineIds,
    showRoutinesDashboard, setShowRoutinesDashboard,
    dashboardSelectedChips, setDashboardSelectedChips,
    routineAddingToBucket, setRoutineAddingToBucket,
    routineNewChipName, setRoutineNewChipName,
    routineTimePickerChipId, setRoutineTimePickerChipId,
    routineDeleteConfirm, setRoutineDeleteConfirm,
    routineFocusedChipId, setRoutineFocusedChipId,
    routineDurationEditId, setRoutineDurationEditId,
    routinesEnabled, setRoutinesEnabled,
    habits, setHabits,
    habitLogs, setHabitLogs,
    habitsEnabled, setHabitsEnabled,
    showHabitModal, setShowHabitModal,
    editingHabit, setEditingHabit,
    draggedHabitIdx, setDraggedHabitIdx,
    habitOverflowOpen, setHabitOverflowOpen,
    habitLongPressId, setHabitLongPressId,
    habitEditingCountId, setHabitEditingCountId,
    habitDayPopup, setHabitDayPopup,
    activeHabits, habitStreaks,
    showFocusMode, setShowFocusMode,
    focusPhase, setFocusPhase,
    focusTimerSeconds, setFocusTimerSeconds,
    focusCycleCount, setFocusCycleCount,
    focusSessionStart, setFocusSessionStart,
    focusWorkMinutes, setFocusWorkMinutes,
    focusBreakMinutes, setFocusBreakMinutes,
    focusLongBreakMinutes, setFocusLongBreakMinutes,
    focusCompletedTasks, setFocusCompletedTasks,
    focusShowStats, setFocusShowStats,
    focusShowSettings, setFocusShowSettings,
    focusTimerRunning, setFocusTimerRunning,
    focusTaskMinutes, setFocusTaskMinutes,
    focusBlockTasks, setFocusBlockTasks,
    focusLog, setFocusLog,
    focusLogModalDate, setFocusLogModalDate,
    wakeLockSentinel, focusModeAvailable,
    aiConfig, setAiConfig,
    aiConnectionStatus, setAiConnectionStatus,
    aiConnectionMessage, setAiConnectionMessage,
    aiOllamaHelp, setAiOllamaHelp,
    showVoiceInput, setShowVoiceInput,
    voiceIsRecording, setVoiceIsRecording,
    voiceIsTranscribing, setVoiceIsTranscribing,
    voiceTranscript, setVoiceTranscript,
    voiceParsedTasks, setVoiceParsedTasks,
    voiceTaskTimePickerIdx, setVoiceTaskTimePickerIdx,
    voiceParsedEdits, setVoiceParsedEdits,
    voiceIsParsing, setVoiceIsParsing,
    voiceParseError, setVoiceParseError,
    voiceEditingParsed, setVoiceEditingParsed,
    voiceManualMode, setVoiceManualMode,
    voiceMicError, setVoiceMicError,
    voiceCanRecord,
    showWeeklyReview, setShowWeeklyReview,
    showWeeklyReviewTimePicker, setShowWeeklyReviewTimePicker,
    showWeeklyReviewReminder, setShowWeeklyReviewReminder,
    showMorningTimePicker, setShowMorningTimePicker,
    morningGlanceText, setMorningGlanceText,
    morningGlanceLoading, setMorningGlanceLoading,
    morningGlanceDismissed, setMorningGlanceDismissed,
    morningGlanceError, setMorningGlanceError,
    eveningGlanceText, setEveningGlanceText,
    eveningGlanceLoading, setEveningGlanceLoading,
    eveningGlanceDismissed, setEveningGlanceDismissed,
    eveningGlanceError, setEveningGlanceError,
    weeklyAISummary, setWeeklyAISummary,
    weeklyAILoading, setWeeklyAILoading,
    weeklyAIError, setWeeklyAIError,
    gtdFrames, setGtdFrames,
    showFramesModal, setShowFramesModal,
    framesModalTab, setFramesModalTab,
    editingFrame, setEditingFrame,
    smartScheduleResults, setSmartScheduleResults,
    smartScheduleLoading, setSmartScheduleLoading,
    smartScheduleError, setSmartScheduleError,
    smartScheduleAccepted, setSmartScheduleAccepted,
    showRescheduleModal, setShowRescheduleModal,
    rescheduleResults, setRescheduleResults,
    rescheduleLoading, setRescheduleLoading,
    rescheduleError, setRescheduleError,
    rescheduleAccepted, setRescheduleAccepted,
    frameContextMenu, setFrameContextMenu,
    quickAddFrameModal, setQuickAddFrameModal,
    frameAdjustModal, setFrameAdjustModal,
    frameAdjustTimeField, setFrameAdjustTimeField,
    frameScheduleModal, setFrameScheduleModal,
    frameNudgeSuggestion, setFrameNudgeSuggestion,
    frameNudgeLoading, setFrameNudgeLoading,
    frameNudgeError, setFrameNudgeError,
    frameNudgeDismissedKey, setFrameNudgeDismissedKey,
    goals, projects,
    desktopSpace,
    projectFilter, setProjectFilter,
    reminderSettings, setReminderSettings,
    showRemindersSettings, setShowRemindersSettings,
    activeReminders, setActiveReminders,
    openRoutinesDashboard, addRoutineChip, deleteRoutineChip,
    toggleRoutineChipSelection, handleRoutinesDone,
    getTodayHabitCount, incrementHabit, setHabitCount,
    addHabit, updateHabit, archiveHabit, deleteHabit, reorderHabits,
    addStepsHabit, addSleepHabit,
    enterFocusMode, exitFocusMode, startFocusTimer, dismissFocusStats,
    handleFocusTimerEnd,
    focusCompleteTask, focusToggleSubtask, focusAddSubtask,
    focusDeleteSubtask, focusUpdateSubtaskTitle, focusUpdateTaskNotes,
    computeFocusBlockTasks,
    saveFrame, deleteFrame, skipFrameForDay,
    openFrameAdjust, openFrameSchedule, saveFrameAdjust,
    getFrameInstancesForDate,
    runSmartSchedule, applySmartSchedule,
    runReschedule, applyReschedule,
    computeAvailableSlots,
    generateFrameNudge, generateMorningSummary, generateEveningReflection,
    generateWeeklyAISummary, generateAISubtasks,
    dismissMorningGlance, dismissEveningGlance,
    voiceParseWithAI, voiceStartRecording, voiceStopRecording, voiceApplyAllChanges,
    voiceHasTranscription,
    buildTaskContextForAI, resolveTaskMatch,
    applyReminderPreset, updateCategoryReminder,
    snoozeReminder, dismissReminder, dismissAllReminders,
    brainDump,
  } = useFeaturesCtx();

  // The GLANCE panel's floating buttons (GlanceFabs) and the room the panel
  // leaves under its last item for them. One collapsed flag, held here, feeds
  // both: the buttons fold and the padding follows on the same render.
  const glanceFabs = useGlanceFabs();
  const glanceFabColumnsNow = glanceFabColumns({
    binCount: recycleBin.filter((task) => !task.isExample).length,
    brainDump: !!brainDump?.available,
  });
  const glancePanelClearance = glanceFabClearance(glanceFabColumnsNow, { collapsed: glanceFabs.collapsed, layout: 'panel' });


  const isElectronMac = window.electronAPI?.isElectron && window.electronAPI?.platform === 'darwin';
  const titlebarH = isElectronMac ? 28 : 0;

  // The title bar shows the NOW bar while a task is running and today's pills
  // otherwise, so this one lookup decides both what the bar renders and whether
  // the in-timeline strip is redundant. Skipped off macOS, where there is no bar.
  const titlebarRunningTask = isElectronMac
    ? findRunningTask([...tasks, ...expandedRecurringTasks])
    : undefined;
  const titlebarPills = isElectronMac && !titlebarRunningTask;

  // Goals & Projects space (docs/goals-space-spec.md): the header switcher
  // swaps the sidebar + calendar for the goals sidebar + goals main area. The
  // calendar block stays MOUNTED and is hidden rather than unmounted, so its
  // scroll position and calendarRef survive a round trip (display:none would
  // reset scrollTop). It is hidden with opacity + `inert`, NOT visibility:
  // visibility is inherited and the time grid's task blocks set their own
  // `visibility: visible` once measured (TimeGrid, DayView), so they showed
  // through the space. Opacity composites the whole subtree and cannot be
  // undone from inside it; `inert` takes the subtree out of focus, hit-testing
  // and the accessibility tree (React 18 wants the attribute as a string).
  // The phone layout has its own tab.
  const goalsSpace = desktopSpace === 'goals';
  // The views with an hour gutter for the Trash to sit in while dragging.
  const binInGutter = !goalsSpace && !tabletListView && ['multi', 'day', 'one', 'week', 'jobo'].includes(effectiveViewMode);
  // The space stays mounted once visited (hidden with display:none, like the
  // phone's Goals tab), so the selected goal, the sidebar tab and the
  // Open/Completed choice survive a `g` round trip. A reload starts fresh.
  const [goalsVisited, setGoalsVisited] = useState(false);
  useEffect(() => { if (goalsSpace) setGoalsVisited(true); }, [goalsSpace]);

  return (
      <>
      {/* The timeline size, shown for a moment while a pinch or Ctrl+scroll changes it */}
      <TimelineZoomFlash />
      {/* macOS traffic-light drag region — the NOW bar when a task is running,
          today's summary-strip pills otherwise (TitlebarSummaryStrip). The bar
          stays a drag area; the only carve-outs are the strip's unblocked pill
          and, in the NOW bar, a [[wikilink]] in the running task's title, which
          renders as a link that opens the note in Obsidian. The other NOW
          banners strip wikilinks (renderTitle) because the running task's card
          sits in the timeline below them, notes button and all; the title bar
          has no such card, so the link stays. */}
      {isElectronMac && (
        <div
          style={{ height: titlebarH, WebkitAppRegion: 'drag', flexShrink: 0, paddingLeft: '85px', paddingRight: '85px' }}
          className={`flex items-center justify-center gap-2 text-xs font-semibold overflow-hidden ${
            titlebarRunningTask
              ? (darkMode ? 'bg-amber-900/40 text-amber-300' : 'bg-amber-50 text-amber-800')
              : ''
          }`}
        >
          {titlebarRunningTask ? (
            <>
              <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse flex-shrink-0" />
              <span className="truncate">
                {t('common.now')}: {renderTitleWithNoteLinks(
                  titlebarRunningTask.title,
                  openInObsidian,
                  { openLabel: (name) => t('task.openWikiNoteInObsidian', { name }) },
                )}
              </span>
            </>
          ) : (
            <TitlebarSummaryStrip />
          )}
        </div>
      )}
      {/* Desktop & Tablet Layout */}
      {!isTablet && <DesktopHeader />}

      {/* Tablet header strip */}
      {isTablet && (
        <div className={`${cardBg} border-b ${borderClass} px-4 flex items-center justify-between relative`} style={{ height: '56px' }}>
          <div className="flex items-center gap-1">
              <div className="mr-2"><SpaceSwitcher /></div>
              {goalsSpace ? <GoalsSpaceTitle /> : (<>
                <button onClick={() => changeDate(-1)} className={`p-2 rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`} aria-label={t('common.back')}>
                <ChevronLeft size={20} className={textSecondary} />
              </button>
              <button
                onClick={() => {
                  if (!showMonthView) setViewedMonth(new Date(selectedDate));
                  setShowMonthView(!showMonthView);
                }}
                className={`month-view-toggle ${textPrimary} font-semibold text-base px-2 py-1 rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`}
              >
                {formatDateRange(effectiveViewMode === 'one' ? [selectedDate] : visibleDates, t, i18n.resolvedLanguage || i18n.language)}
              </button>
                <button onClick={() => changeDate(1)} className={`p-2 rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`} aria-label={t('common.next')}>
                <ChevronRight size={20} className={textSecondary} />
              </button>
              {dateToString(selectedDate) !== dateToString(new Date()) && (
                <button
                  onClick={goToToday}
                  className="px-3 py-1 text-xs bg-blue-600 text-white rounded-full hover:bg-blue-700 active:bg-blue-700 transition-colors"
                >
                  {t('common.today')}
                </button>
              )}
              </>)}
          </div>
          <div className="flex items-center gap-2">
            {!hasNativeCalendar() && <button
              onClick={() => {
                if (isSyncing) return;
                if (calSyncConfigured) {
                  syncAll();
                } else {
                  openSettings('integrations', 'calendarSync');
                }
              }}
              disabled={isSyncing}
              className={`relative p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors ${isSyncing ? 'opacity-70' : ''}`}
              title={isSyncing
                ? t('common.syncing')
                : (calSyncConfigured
                  ? `${t('settings.syncCalendars')}${lastSynced(calSyncLastSynced)}`
                  : t('settings.calendarSync'))}
              aria-label={isSyncing ? t('common.syncing') : t('settings.syncCalendars')}
            >
              <RefreshCw size={18} className={`${textSecondary} ${isSyncing ? 'animate-spin' : ''}`} />
              {calSyncConfigured && (
                <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 ${darkMode ? 'border-gray-800' : 'border-white'} ${
                  isSyncing ? 'bg-blue-500 animate-pulse' :
                  calSyncStatus === 'success' ? 'bg-green-500' :
                  calSyncStatus === 'error' ? 'bg-red-500' :
                  'bg-green-500'
                }`} />
              )}
            </button>}
            {syncConfigured && (
            <button
              onClick={triggerSync}
              className={`relative p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`}
              title={effSyncing
                ? t('common.syncing')
                : `${webdavOn ? t('settings.cloudSync') : t('sync.form.vaultTitle')}${lastSynced(effSyncLastSynced) || ` — ${t('common.lastSynced')}: ${t('common.never')}`}`}
              aria-label={webdavOn ? t('settings.cloudSync') : t('sync.form.vaultTitle')}
            >
              <Cloud size={18} className={`${textSecondary} ${effSyncing ? 'animate-pulse' : ''}`} />
              <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 ${darkMode ? 'border-gray-800' : 'border-white'} ${
                effSyncing ? 'bg-blue-500 animate-pulse' :
                effSyncStatus === 'error' ? 'bg-red-500' :
                'bg-green-500'
              }`} />
            </button>
            )}
            {obsidianConfig?.enabled && (
              <button
                onClick={() => performObsidianSync()}
                disabled={obsidianSyncStatus === 'syncing'}
                className={`relative p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors ${obsidianSyncStatus === 'syncing' ? 'opacity-70 cursor-not-allowed' : ''}`}
                title={obsidianSyncStatus === 'syncing'
                  ? t('common.syncing')
                  : obsidianSyncStatus === 'error' && obsidianSyncError
                    ? `${t('settings.obsidian')}: ${t('settings.obsidianSyncFailed')} (${obsidianSyncError})`
                    : `${t('settings.obsidian')}${lastSynced(obsidianLastSynced) || ` — ${t('common.lastSynced')}: ${t('common.never')}`}`}
                aria-label={t('settings.obsidian')}
              >
                <BookOpen size={18} className={`${textSecondary} ${obsidianSyncStatus === 'syncing' ? 'animate-pulse' : ''}`} />
                <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 ${darkMode ? 'border-gray-800' : 'border-white'} ${
                  obsidianSyncStatus === 'syncing' ? 'bg-blue-500 animate-pulse' :
                  obsidianSyncStatus === 'error' ? 'bg-red-500' :
                  'bg-green-500'
                }`} />
              </button>
            )}
            <button
              onClick={() => setShowDayDial(true)}
              className={`p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`}
              title={t('settings.viewCalendarDay')}
              aria-label={t('settings.viewCalendarDay')}
            >
              <DayDialIcon className={textSecondary} />
            </button>
            <button
              onClick={() => setDarkMode(!darkMode)}
              className={`p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`}
              title={darkMode ? t('settings.lightMode') : t('settings.darkMode')}
              aria-label={darkMode ? t('settings.lightMode') : t('settings.darkMode')}
            >
              {darkMode ? <Sun size={18} className={textSecondary} /> : <Moon size={18} className={textSecondary} />}
            </button>
            <button
              onClick={() => setShowSettings(true)}
              className={`relative p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`}
              title={t('common.settings')}
              aria-label={t('common.settings')}
            >
              <Settings size={18} className={textSecondary} />
              {(updateInfo || Intl.DateTimeFormat().resolvedOptions().timeZone !== homeTimezone) && (
                <span className={`absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full border-2 ${darkMode ? 'border-gray-800' : 'border-white'} ${updateInfo ? 'bg-red-500' : 'bg-amber-500'}`} />
              )}
            </button>
            <button
              onClick={() => setShowHelpModal(true)}
              className={`p-2 ${darkMode ? 'bg-gray-700' : 'bg-stone-200'} rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`}
              title={t('app.helpFeedback')}
              aria-label={t('app.helpFeedback')}
            >
              <HelpCircle size={18} className={textSecondary} />
            </button>
          </div>
          {/* Tablet month view popup */}
          {showMonthView && !goalsSpace && (
            <div className={`month-view-container absolute left-4 top-full mt-1 ${cardBg} rounded-lg shadow-xl border ${borderClass} p-4 z-50 min-w-[300px]`}>
              <div className="flex items-center justify-between mb-3">
                <button type="button" onClick={(e) => { e.stopPropagation(); changeViewedMonth(-1); }} className={`p-2 rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`} aria-label={t('common.back')}>
                  <ChevronLeft size={18} className={textSecondary} />
                </button>
                <div className={`font-bold ${textPrimary}`}>
                  {formatLocalizedDate(viewedMonth, { month: 'long', year: 'numeric' })}
                </div>
                <button type="button" onClick={(e) => { e.stopPropagation(); changeViewedMonth(1); }} className={`p-2 rounded-lg hover:bg-black/5 active:bg-black/10 dark:hover:bg-white/5 dark:active:bg-white/10 transition-colors`} aria-label={t('common.next')}>
                  <ChevronRight size={18} className={textSecondary} />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1 mb-2">
                {(() => { const d = localizedWeekdays('narrow'); return [...d.slice(weekStartDay), ...d.slice(0, weekStartDay)]; })().map((day, index) => (
                  <div key={`${index}-${day}`} className={`text-xs font-semibold ${textSecondary} text-center`}>{day}</div>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {getMonthDays().map((day, index) => {
                  const isDayToday = day && day.toDateString() === new Date().toDateString();
                  const isSelected = day && day.toDateString() === selectedDate.toDateString();
                  const { hasNote, hasImported, hasAppTask } = getDateIndicators(day);
                  const hasDots = hasNote || hasImported || hasAppTask;
                  return (
                    <button
                      key={index}
                      onClick={() => day && goToDate(day)}
                      disabled={!day}
                      className={`h-10 rounded text-sm relative ${!day ? 'invisible' : ''} ${isSelected ? 'bg-blue-600 text-white font-bold' : ''} ${!isSelected && isDayToday ? 'bg-blue-100 dark:bg-blue-900 font-semibold' : ''} ${!isSelected && !isDayToday ? `${textPrimary} active:bg-stone-100 dark:active:bg-gray-700` : ''} ${!day ? '' : 'cursor-pointer'}`}
                    >
                      {day && day.getDate()}
                      {hasDots && (
                        <div className="absolute bottom-1 left-1/2 transform -translate-x-1/2 flex gap-0.5">
                          {hasNote && <div className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-yellow-500'}`} />}
                          {hasImported && <div className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-stone-400'}`} />}
                          {hasAppTask && <div className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-blue-600'}`} />}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Content area: side panel + calendar, or the Goals & Projects space */}
      <div className="flex relative" style={{ height: isTablet ? 'calc(100vh - 56px - var(--dg-safe-top, 0px))' : `calc(100vh - ${80 + titlebarH}px - var(--dg-safe-top, 0px))` }}>

        {/* Calendar space: kept mounted while the Goals space is up (see goalsSpace). */}
        <div
          data-calendar-space
          className={goalsSpace ? 'absolute inset-0 flex overflow-hidden opacity-0 pointer-events-none' : 'flex flex-1 min-w-0 h-full'}
          aria-hidden={goalsSpace || undefined}
          inert={goalsSpace ? '' : undefined}
        >

          {/* Tablet static side panel */}
          {isTablet && (
            <div
              className={`${cardBg} border-r ${borderClass} flex flex-col flex-shrink-0 relative`}
              style={{ width: '340px', height: '100%' }}
            >
              {/* Tabbed header — both portrait and landscape */}
              <div className={`flex border-b ${borderClass} flex-shrink-0`}>
                <button
                  onClick={() => setTabletActiveTab('glance')}
                  style={{ height: 'var(--header-row-h)' }}
                  className={`flex-1 flex items-center justify-center text-sm font-semibold transition-colors border-b-2 ${tabletActiveTab === 'glance' ? 'text-blue-500 border-blue-500' : `${textSecondary} border-transparent`}`}
                >
                  <span className="flex items-center justify-center gap-1.5"><Eye size={16} /> {t('common.glance')}</span>
                </button>
                <button
                  onClick={() => setTabletActiveTab('inbox')}
                  style={{ height: 'var(--header-row-h)' }}
                  className={`flex-1 flex items-center justify-center text-sm font-semibold transition-colors relative border-b-2 ${tabletActiveTab === 'inbox' ? 'text-blue-500 border-blue-500' : `${textSecondary} border-transparent`}`}
                >
                  <span className="flex items-center justify-center gap-1.5">
                    <Inbox size={16} /> {t('settings.inbox')}
                    {filteredUnscheduledTasks.filter(t => !t.isExample).length > 0 && (
                      <span className="bg-blue-600 text-white text-[9px] font-bold min-w-[16px] h-4 flex items-center justify-center rounded-full px-1">
                        {filteredUnscheduledTasks.filter(t => !t.isExample).length}
                      </span>
                    )}
                  </span>
                </button>
              </div>

              {/* Scrollable content */}
              <div className={`flex-1 overflow-y-auto ${darkMode ? 'dark-scrollbar' : ''}`}>
                {/* Glance section — shown when glance tab active. Its bottom
                    padding clears the GlanceFabs columns floating over the foot
                    of the panel, so the last item can scroll out from under
                    them (glanceFabClearance; it was a fixed pb-44, worked out
                    for 44px buttons when they are 56px). */}
                {tabletActiveTab === 'glance' && (
                  <div data-glance-scroll className="p-4" style={{ paddingBottom: glancePanelClearance }}>
                    <GlanceSidebar variant="tablet" />
                  </div>
                )}

                {/* Inbox section — shown when inbox tab active */}
                {tabletActiveTab === 'inbox' && (
                  <div className="p-4" data-inbox-container>
                    <InboxSidebar variant="tablet" />
                  </div>
                )}
              </div>
              {tabletActiveTab === 'inbox' && <><InboxUndatedBar /><InboxArchivedBar /></>}
              {/* Action pills + the handle that collapses them, bottom-left. */}
              {tabletActiveTab === 'glance' && <GlanceFabs collapsed={glanceFabs.collapsed} onToggle={glanceFabs.toggle} columns={glanceFabColumnsNow} />}
            </div>
          )}

          {/* Desktop side panel — Glance + Inbox (matching tablet landscape design) */}
          {!isTablet && (
          <SidePanelFrame collapsed={sidePanelCollapsed} overlay={sidePanelMode === 'overlay'}>
          <div
            data-side-panel
            className={`${cardBg} border-r ${borderClass} flex flex-col flex-shrink-0 relative`}
            style={{ width: '340px', height: '100%' }}
          >
            {/* Tab bar — matching tablet */}
            <div className={`flex border-b ${borderClass} flex-shrink-0`}>
              <button
                onClick={() => setTabletActiveTab('glance')}
                style={{ height: 'var(--header-row-h)' }}
                className={`flex-1 flex items-center justify-center text-sm font-semibold transition-colors border-b-2 ${tabletActiveTab === 'glance' ? 'text-blue-500 border-blue-500' : `${textSecondary} border-transparent`}`}
              >
                <span className="flex items-center justify-center gap-1.5"><Eye size={16} /> {t('common.glance')}</span>
              </button>
              <button
                onClick={() => setTabletActiveTab('inbox')}
                style={{ height: 'var(--header-row-h)' }}
                className={`flex-1 flex items-center justify-center text-sm font-semibold transition-colors relative border-b-2 ${tabletActiveTab === 'inbox' ? 'text-blue-500 border-blue-500' : `${textSecondary} border-transparent`}`}
              >
                <span className="flex items-center justify-center gap-1.5">
                    <Inbox size={16} /> {t('settings.inbox')}
                  {filteredUnscheduledTasks.filter(t => !t.isExample).length > 0 && (
                    <span className="bg-blue-600 text-white text-[9px] font-bold min-w-[16px] h-4 flex items-center justify-center rounded-full px-1">
                      {filteredUnscheduledTasks.filter(t => !t.isExample).length}
                    </span>
                  )}
                </span>
              </button>
            </div>
            {/* Scrollable content */}
            <div className={`flex-1 overflow-y-auto ${darkMode ? 'dark-scrollbar' : ''}`}>
              {/* Glance section — shown when glance tab active. Its bottom
                  padding: see the tablet panel above. */}
              {tabletActiveTab === 'glance' && (
              <div data-glance-scroll className="p-4" style={{ paddingBottom: glancePanelClearance }}>
                <GlanceSidebar variant="desktop" />
              </div>
              )}

              {/* Inbox section — shown when inbox tab active */}
              {tabletActiveTab === 'inbox' && (
              <div className="p-4" data-inbox-container>
                <InboxSidebar variant="desktop" />
              </div>
              )}
            </div>
            {tabletActiveTab === 'inbox' && <><InboxUndatedBar /><InboxArchivedBar /></>}
            {/* Action pills + the handle that collapses them, bottom-left. */}
            {tabletActiveTab === 'glance' && <GlanceFabs collapsed={glanceFabs.collapsed} onToggle={glanceFabs.toggle} columns={glanceFabColumnsNow} />}
          </div>
          </SidePanelFrame>
          )}

          {/* Calendar area — shared between desktop and tablet */}
          <div className="flex-1 min-w-0 relative">
            {/* The Trash while a task is dragged over a timeline: at the foot
                of the hour gutter, where no task can be, so a task put down
                near midnight is not put in it (#2668). */}
            {draggedTask && dragSource !== 'routine' && binInGutter && (
              <div
                data-drag-bin
                onDragOver={handleDragOverRecycleBin}
                onDragLeave={() => setDragOverRecycleBin(false)}
                onDrop={handleDropOnRecycleBin}
                className={`absolute bottom-6 z-50 rounded-full shadow-xl flex items-center justify-center transition-colors duration-150 ${dragOverRecycleBin ? 'bg-red-600 ring-4 ring-red-400/60' : 'bg-red-500'}`}
                style={{ left: 4, width: HOUR_GUTTER_W - 8, height: HOUR_GUTTER_W - 8 }}
              >
                {/* Not a target of its own: entering it left the button, and the
                    red went out with the drag still over it. */}
                <Trash2 size={24} className="text-white pointer-events-none" />
              </div>
            )}
            <div
              ref={calendarRef}
              className={`${cardBg} border-x border-b ${borderClass} ${effectiveViewMode === 'month' || effectiveViewMode === 'jobo' || effectiveViewMode === 'one' || (tabletListView && mobileViewMode === 'month') ? 'overflow-hidden flex flex-col' : effectiveViewMode === 'multi' || effectiveViewMode === 'sched' ? `overflow-y-scroll overflow-x-hidden ${darkMode ? 'dark-scrollbar' : ''}` : 'overflow-hidden'} relative`}
              style={{ height: '100%' }}
            >
              {/* Combined sticky header — date headers + all-day section */}
              <div ref={(el) => { stickyHeaderRef.current = el; }} className={`sticky top-0 z-20 ${effectiveViewMode === 'jobo' || effectiveViewMode === 'one' ? 'shrink-0' : ''} ${cardBg}`}>
              <CalendarHeader />
              </div>

              {/* Main calendar grid — switches between multi/day/week views, or
                  list/sched view on tablet (portrait only; landscape uses the
                  two-column timeline). tabletListView covers both LIST and
                  SCHED; the toggle's mode picks which one renders. */}
              {/* JOBO on a tablet held upright: the phone's layout (slice 8),
                  since the timeline is phone-width beside the sidebar, with the
                  tablet's 64px hour column so the header's cell meets it. */}
              {tabletJoboView
                ? <MobileJoboView stickyHeaderRef={stickyHeaderRef} gutterW={HOUR_GUTTER_W} />
                : tabletListView
                ? (mobileViewMode === 'sched' ? <SchedView /> : mobileViewMode === 'month' ? <MonthView /> : (
                    <>
                      <MobileListView hideInboxHandle />
                      {/* The tablet's LIST strip, placed exactly as MobileLayout
                          places the phone's: statically after the day's content,
                          in the same scroll flow. SCHED gets none — it is a
                          dashboard, not a timeline, on every device. */}
                      <SummaryStrip compact staticPlacement />
                    </>
                  ))
                : <>
                    {effectiveViewMode === 'multi' && <TimeGrid />}
                    {effectiveViewMode === 'day' && <DayView />}
                    {effectiveViewMode === 'one' && <OneView />}
                    {effectiveViewMode === 'week' && <WeekView />}
                    {effectiveViewMode === 'sched' && <SchedDashboard />}
                    {effectiveViewMode === 'month' && <MonthView />}
                    {effectiveViewMode === 'jobo' && <JoboView />}
                    {/* Summary strip — sticky over the timeline's own scroll
                        container so it stays visible without reserving layout
                        height. Timeline views only; sched is a dashboard.
                        PORTRAIT tablet takes the compact (touch) variant: this
                        file is shared with desktop, but a tablet in portrait is
                        a one-column touch timeline and wants the phone's
                        collapsible, stacked strip — minus the FAB clearance,
                        since nothing floats over the tablet timeline. Landscape
                        is excluded on the same grounds LIST view is (see
                        tabletListView): the two-column landscape timeline IS
                        the desktop layout, and takes the desktop strip.
                        titlebarPills lets it stand down for today while the
                        macOS title bar carries the same numbers — always false
                        on a tablet, since that bar is Electron-on-macOS only.
                        The desktop strip collapses into a caret at the foot of
                        the hour gutter, placed clear of whatever the view
                        hangs there (utils/stripCaret.js). Keyed on the variant so a tablet
                        turning between the two remounts it and reads the
                        right collapse flag. */}
                    {effectiveViewMode !== 'sched' && effectiveViewMode !== 'month' && effectiveViewMode !== 'jobo' && (
                      <SummaryStrip
                        key={isTablet && !isLandscape ? 'compact' : 'desktop'}
                        compact={isTablet && !isLandscape}
                        titlebarPills={titlebarPills}
                      />
                    )}
                  </>
              }
            </div>
          </div>
        </div>

        {/* Goals & Projects space: its own sidebar + main area, siblings in
            this flex row exactly where the calendar's sit (display:contents
            keeps them direct flex children). Its Escape chain, focus request
            and keyboard hooks are gated on isActive. */}
        {goalsVisited && (
          <div data-goals-space className={goalsSpace ? 'contents' : 'hidden'}>
            <GoalDashboard desktop isActive={goalsSpace} />
          </div>
        )}
      </div>

      {/* Notes panel overlay for tablet LIST view */}
      {/* JOBO's Plan side is the phone timeline, whose notes open here too. */}
      {(tabletListView || tabletJoboView) && expandedNotesTaskId && (() => {
        const scheduledTask = visibleDates.reduce((found, date) => {
          if (found) return found;
          return getTasksForDate(date).find(t => t.id === expandedNotesTaskId);
        }, null);
        const deadlineTask = !scheduledTask ? unscheduledTasks.find(t => t.id === expandedNotesTaskId && t.deadline) : null;
        const noteTask = scheduledTask || deadlineTask;
        if (!noteTask) return null;
        return (
          <div className="notes-panel-container fixed inset-0 z-50 flex flex-col justify-end" onClick={() => setExpandedNotesTaskId(null)}>
            <div className="bg-black/30 absolute inset-0" />
            <div
              className={`relative ${cardBg} rounded-t-2xl shadow-xl max-h-[60vh] overflow-y-auto`}
              style={{ paddingBottom: 'calc(1rem + env(safe-area-inset-bottom, 0px))' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className={`flex items-center justify-between p-4 border-b ${borderClass}`}>
                <div className={`font-medium ${textPrimary} truncate flex-1`}>{renderTitle(noteTask.title)}</div>
                <button onClick={() => setExpandedNotesTaskId(null)} className={`p-1 rounded-lg ${hoverBg} transition-colors`} aria-label={t('common.close')}>
                  <X size={18} className={textSecondary} />
                </button>
              </div>
              <div className="p-4">
                <NotesSubtasksPanel
                  task={noteTask}
                  isInbox={!!deadlineTask}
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
                  wikilinks={extractWikilinks(noteTask.title).length > 0 ? extractWikilinks(noteTask.title) : undefined}
                  onLoadWikiNote={extractWikilinks(noteTask.title).length > 0 ? loadWikiNote : undefined}
                  onSaveWikiNote={extractWikilinks(noteTask.title).length > 0 ? saveWikiNote : undefined}
                  onOpenInObsidian={extractWikilinks(noteTask.title).length > 0 ? openInObsidian : undefined}
                />
              </div>
            </div>
          </div>
        );
      })()}

      {/* Trash FAB — visible during desktop drag. In a timeline it is
          in the hour gutter instead (binInGutter, above). */}
      {draggedTask && dragSource !== 'routine' && !binInGutter && (
        <div
          onDragOver={handleDragOverRecycleBin}
          onDragLeave={() => setDragOverRecycleBin(false)}
          onDrop={handleDropOnRecycleBin}
          className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-50 w-16 h-16 rounded-full shadow-xl flex items-center justify-center transition-all duration-150 pointer-events-auto ${dragOverRecycleBin ? 'bg-red-600 scale-110' : 'bg-red-500'}`}
        >
          <Trash2 size={26} className="text-white pointer-events-none" />
        </div>
      )}
      {/* Trash FAB — visible during tablet touch drag */}
      {isTablet && mobileDragTaskIdState !== null && (
        <div
          ref={trashFabRef}
          className={`fixed z-50 w-16 h-16 rounded-full shadow-xl flex items-center justify-center transition-all duration-150 ${mobileDragOverTrash ? 'bg-red-600 scale-110' : 'bg-red-500'}`}
          style={{ left: 'calc(340px + 1rem)', bottom: 'calc(1.5rem + env(safe-area-inset-bottom, 0px))' }}
        >
          <Trash2 size={26} className="text-white" />
        </div>
      )}
      </>
);
};

export default DesktopLayout;
