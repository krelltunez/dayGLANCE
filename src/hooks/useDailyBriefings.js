import { useEffect, useCallback, useRef } from 'react';
import { aiComplete, aiFeatureOn } from '../ai.js';
import {
  morningSummarySystemPrompt, morningSummaryUserPrompt,
  eveningReflectionSystemPrompt, eveningReflectionUserPrompt,
} from '../ai-prompts.js';
import { attendedRows } from '../utils/attendedRows.js';
import { dateToString, localDateStr, stripWikilinks } from '../utils/taskUtils.js';
import { getOccurrencesInRange } from '../utils/recurrenceEngine.js';
import { notBucketed } from '../utils/bucketList.js';
import { countedMisses, missForAi } from '../utils/pastWeekStats.js';
import i18next from 'i18next';
import { currentAiLanguage } from '../utils/aiLanguage.js';
import { readBriefingCache, writeBriefingCache, parseBriefingCache, isBriefingCurrent } from '../utils/briefingCache.js';

const MORNING_KEY = 'day-planner-morning-glance';
const EVENING_KEY = 'day-planner-evening-glance';

/**
 * AI daily briefings — extracted from App.jsx (see "App.jsx — Ongoing
 * Decomposition" in CLAUDE.md), logic moved verbatim.
 *
 * Owns the Morning dayGLANCE summary and the Evening Reflection: data
 * gathering from the task lists, the aiComplete calls, the per-day
 * localStorage caches, dismissal, and the day-rollover reset effects.
 * Glance state stays owned by useVoiceAI and is passed in.
 */
export default function useDailyBriefings({
  aiConfig,
  tasks, recurringTasks, unscheduledTasks,
  goalsProjectsEnabled,
  isVisibleForUser, isEventSkipped, getOverdueTasks, missedRowsOf = () => [],
  setMorningGlanceText, setMorningGlanceLoading, setMorningGlanceError, setMorningGlanceDismissed,
  setEveningGlanceText, setEveningGlanceLoading, setEveningGlanceError, setEveningGlanceDismissed,
}) {
  // One request per briefing at a time. The refresh buttons stay clickable
  // while a briefing loads, and repeated clicks would otherwise send parallel
  // requests that race to set the text. A ref, not the loading state, so the
  // guard holds between clicks that land before a re-render.
  const morningInFlight = useRef(false);
  const eveningInFlight = useRef(false);
  const morningOn = aiFeatureOn(aiConfig, 'morningSummary');
  const eveningOn = aiFeatureOn(aiConfig, 'eveningReflection');

  // --- Morning dayGLANCE (AI morning summary) ---
  const generateMorningSummary = useCallback(async (force = false) => {
    if (!aiFeatureOn(aiConfig, 'morningSummary')) return;
    const todayStr = dateToString(new Date());
    const language = currentAiLanguage();
    // Check cache (skip when force-regenerating via the refresh button). A
    // briefing cached in another language is stale, not reusable (#1789).
    if (!force) {
      const cachedText = readBriefingCache(localStorage, MORNING_KEY, todayStr, language);
      if (cachedText !== null) { setMorningGlanceText(cachedText); return; }
    }

    if (morningInFlight.current) return;
    morningInFlight.current = true;
    setMorningGlanceLoading(true);
    setMorningGlanceError('');
    try {
      const todayDate = new Date();
      const dayOfWeek = todayDate.toLocaleDateString(language, { weekday: 'long' });

      // Gather today's scheduled tasks
      const scheduledToday = tasks.filter(t => t.date === todayStr && !t.imported && !t.isExample && isVisibleForUser(t));
      // Gather imported calendar events for today, less the skipped ones (#2554)
      const calendarEventsToday = attendedRows(tasks.filter(t => t.date === todayStr && t.imported && !t.isTaskCalendar), isEventSkipped)
        .map(t => ({ title: stripWikilinks(t.title), time: t.startTime, isAllDay: t.isAllDay || false, duration: t.duration || 0 }))
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      // Gather today's recurring tasks (series-level assignment → filter templates)
      const todayRecurring = recurringTasks.filter(isVisibleForUser).flatMap(t => {
        const occs = getOccurrencesInRange(t, todayStr, todayStr);
        return occs.map(() => ({ title: stripWikilinks(t.title), time: t.startTime, completed: (t.completedDates || []).includes(todayStr) }));
      }).filter(t => !t.completed);
      // Inbox count — split into free inbox tasks vs project-assigned tasks
      const activeUnscheduled = unscheduledTasks.filter(t => notBucketed(t) && !t.completed && !t.isExample && isVisibleForUser(t));
      const inboxCount = activeUnscheduled.filter(t => !goalsProjectsEnabled || !t.projectId).length;
      const projectTaskCount = goalsProjectsEnabled ? activeUnscheduled.filter(t => t.projectId).length : 0;
      // Overdue tasks
      const overdue = getOverdueTasks();
      const overdueTasks = overdue.filter(t => t.date !== todayStr).slice(0, 5);
      // Deadlines
      const deadlinesToday = unscheduledTasks.filter(t => notBucketed(t) && t.deadline === todayStr && !t.completed && isVisibleForUser(t));
      const nextWeek = new Date(todayDate);
      nextWeek.setDate(nextWeek.getDate() + 7);
      const nextWeekStr = dateToString(nextWeek);
      const upcomingDeadlines = unscheduledTasks.filter(t => notBucketed(t) && t.deadline && t.deadline > todayStr && t.deadline <= nextWeekStr && !t.completed && isVisibleForUser(t)).slice(0, 5);
      // Total minutes
      const totalMinutes = scheduledToday.reduce((s, t) => s + (t.duration || 0), 0)
        + todayRecurring.reduce((s, t) => s + 30, 0) // recurring default 30
        + calendarEventsToday.reduce((s, t) => s + (t.isAllDay ? 0 : t.duration), 0);

      const data = {
        todayDate: todayStr,
        dayOfWeek,
        scheduledTasks: scheduledToday.map(t => ({ title: stripWikilinks(t.title), time: t.startTime, priority: t.priority || 0 })),
        recurringTasks: todayRecurring.map(t => ({ title: t.title, time: t.time })),
        calendarEvents: calendarEventsToday,
        inboxCount,
        projectTaskCount,
        overdueTasks: overdueTasks.map(t => ({ title: stripWikilinks(t.title) })),
        deadlinesToday: deadlinesToday.map(t => ({ title: stripWikilinks(t.title) })),
        upcomingDeadlines: upcomingDeadlines.map(t => ({ title: stripWikilinks(t.title), deadline: t.deadline })),
        totalMinutes,
      };

      const text = await aiComplete(morningSummarySystemPrompt(), morningSummaryUserPrompt(data), aiConfig);
      const cleaned = text.trim();
      setMorningGlanceText(cleaned);
      writeBriefingCache(localStorage, MORNING_KEY, todayStr, language, cleaned);
    } catch (err) {
      setMorningGlanceError(err.message);
    } finally {
      morningInFlight.current = false;
    }
    setMorningGlanceLoading(false);
    // Curated deps: the inputs that should regenerate the briefing. getOverdueTasks
    // is an unstable helper read at call time (listing it would defeat this
    // callback's memoization); the setters and isVisibleForUser are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiConfig, tasks, recurringTasks, unscheduledTasks]);

  const dismissMorningGlance = useCallback(() => {
    setMorningGlanceDismissed(true);
    localStorage.setItem('day-planner-mg-dismissed', localDateStr());
  }, [setMorningGlanceDismissed]);

  // Reset morning briefing state on day rollover (tab regains focus the next day).
  // We no longer auto-generate — the user clicks "see your daily briefing" to trigger it.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !morningOn) return;
      const todayStr = dateToString(new Date());
      // Already have today's briefing cached, in the language shown now?
      try {
        if (isBriefingCurrent(parseBriefingCache(localStorage.getItem(MORNING_KEY)), todayStr, currentAiLanguage())) return;
      } catch {}
      // Dismissed today?
      if (localStorage.getItem('day-planner-mg-dismissed') === todayStr) return;
      // New day — reset state so click prompt appears
      setMorningGlanceDismissed(false);
      setMorningGlanceText(null);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [morningOn, setMorningGlanceDismissed, setMorningGlanceText]);

  // --- Evening Reflection ---
  const generateEveningReflection = useCallback(async (force = false) => {
    if (!aiFeatureOn(aiConfig, 'eveningReflection')) return;
    const todayStr = dateToString(new Date());
    const language = currentAiLanguage();
    if (!force) {
      const cachedText = readBriefingCache(localStorage, EVENING_KEY, todayStr, language);
      if (cachedText !== null) { setEveningGlanceText(cachedText); return; }
    }

    if (eveningInFlight.current) return;
    eveningInFlight.current = true;
    setEveningGlanceLoading(true);
    setEveningGlanceError('');
    try {
      const todayDate = new Date();
      const dayOfWeek = todayDate.toLocaleDateString(language, { weekday: 'long' });
      const tomorrow = new Date(todayDate);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = dateToString(tomorrow);

      const completedToday = tasks.filter(t => t.date === todayStr && t.completed && !t.imported && !t.isExample && isVisibleForUser(t));
      const incompleteToday = tasks.filter(t => t.date === todayStr && !t.completed && !t.imported && !t.isExample && isVisibleForUser(t));
      const tomorrowTasks = tasks.filter(t => t.date === tomorrowStr && !t.imported && !t.isExample && isVisibleForUser(t));
      const tomorrowCalendarEvents = attendedRows(tasks.filter(t => t.date === tomorrowStr && t.imported && !t.isTaskCalendar), isEventSkipped)
        .map(t => ({ title: stripWikilinks(t.title), time: t.startTime, isAllDay: t.isAllDay || false }))
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      // For suggestions, only surface free inbox tasks — project tasks have their own home
      const inboxItems = unscheduledTasks.filter(t => notBucketed(t) && !t.completed && !t.isExample && (!goalsProjectsEnabled || !t.projectId) && isVisibleForUser(t))
        .sort((a, b) => (b.priority || 0) - (a.priority || 0));

      // What was logged as missed today, told apart from what is still open: it
      // has been dealt with, so it is no suggestion for tomorrow. The rate is of
      // one-off tasks scheduled today, as it was, so only those of them count.
      const missedToday = missedRowsOf(todayStr);
      const missedCounted = countedMisses(missedToday).filter(row => row.missedKind === 'task').length;

      const total = completedToday.length + incompleteToday.length + missedCounted;
      const completionRate = total > 0 ? Math.round((completedToday.length / total) * 100) : 0;

      const data = {
        todayDate: todayStr,
        dayOfWeek,
        completedTasks: completedToday.map(t => ({ title: stripWikilinks(t.title), priority: t.priority || 0 })),
        incompleteTasks: incompleteToday.map(t => ({ title: stripWikilinks(t.title), priority: t.priority || 0 })),
        missedTasks: missedToday.map(row => missForAi(row, stripWikilinks(row.title))),
        completionRate,
        tomorrowTasks: tomorrowTasks.map(t => ({ title: stripWikilinks(t.title), time: t.startTime })),
        tomorrowCalendarEvents,
        inboxSuggestions: inboxItems.slice(0, 3).map(t => ({ title: stripWikilinks(t.title), priority: t.priority || 0 })),
      };

      const text = await aiComplete(eveningReflectionSystemPrompt(), eveningReflectionUserPrompt(data), aiConfig);
      const cleaned = text.trim();
      setEveningGlanceText(cleaned);
      writeBriefingCache(localStorage, EVENING_KEY, todayStr, language, cleaned);
    } catch (err) {
      setEveningGlanceError(err.message);
    } finally {
      eveningInFlight.current = false;
    }
    setEveningGlanceLoading(false);
    // Curated deps (see generateMorningSummary): getOverdueTasks/isVisibleForUser
    // are read at call time; the setters are stable. Listing the unstable helper
    // would defeat this callback's memoization.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiConfig, tasks, unscheduledTasks, isEventSkipped, missedRowsOf]);

  const dismissEveningGlance = useCallback(() => {
    setEveningGlanceDismissed(true);
    localStorage.setItem('day-planner-eg-dismissed', localDateStr());
  }, [setEveningGlanceDismissed]);

  // Reset evening reflection on day rollover
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible' || !eveningOn) return;
      const todayStr = dateToString(new Date());
      try {
        if (isBriefingCurrent(parseBriefingCache(localStorage.getItem(EVENING_KEY)), todayStr, currentAiLanguage())) return;
      } catch {}
      if (localStorage.getItem('day-planner-eg-dismissed') === todayStr) return;
      setEveningGlanceDismissed(false);
      setEveningGlanceText(null);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [eveningOn, setEveningGlanceDismissed, setEveningGlanceText]);

  // A language switch makes the briefing on screen stale in the same way a new
  // day does (#1789): clear the text so the click prompt returns, and the next
  // generate finds the cache stale and asks again in the new language.
  useEffect(() => {
    const handleLanguageChanged = () => {
      setMorningGlanceText(null);
      setEveningGlanceText(null);
    };
    i18next.on?.('languageChanged', handleLanguageChanged);
    return () => i18next.off?.('languageChanged', handleLanguageChanged);
  }, [setMorningGlanceText, setEveningGlanceText]);

  return { generateMorningSummary, dismissMorningGlance, generateEveningReflection, dismissEveningGlance };
}
