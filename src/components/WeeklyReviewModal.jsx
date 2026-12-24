import React, { useState, useEffect } from 'react';
import { AlertCircle, BarChart3, CalendarDays, CheckSquare, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock, Flag, Flame, FolderOpen, Loader, RefreshCw, Sparkles, Target, TrendingUp, Trophy, X, Zap } from 'lucide-react';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { dateToString, formatDateRange, stripWikilinks, tagsIn } from '../utils/taskUtils.js';
import { getOccurrencesInRange } from '../utils/recurrenceEngine.js';
import { calculateProjectProgress, isProjectStalled } from '../utils/projectProgress.js';
import { calculateGoalProgress } from '../utils/goalProgress.js';
import { projectTargetDateInfo } from '../utils/projectTargetDate.js';
import { dueThisWeek } from '../utils/dueThisWeek.js';
import { useTranslation } from 'react-i18next';
import { notBucketed } from '../utils/bucketList.js';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { formatDuration } from '../utils/formatDuration.js';
import { aiFeatureOn } from '../ai.js';
import { weeklyFrameInstances } from '../utils/weeklyFrameInstances.js';
import { attendedRows } from '../utils/attendedRows.js';
import { isOnHold } from '../utils/projectStatus.js';
import ProductivityReport from './ProductivityReport.jsx';

const WeeklyReviewModal = () => {
  const {
    mobileReviewPage, setMobileReviewPage,
    reviewScrollRef,
    tasks: allTasks, recurringTasks: allRecurringTasks, unscheduledTasks: allUnscheduledTasks,
    selectedDate, setSelectedDate,
    isMobile, isTablet,
    darkMode, cardBg, borderClass, textPrimary, textSecondary, hoverBg,
    use24HourClock, formatTime, timeToMinutes, isEventSkipped,
  } = useDayPlannerCtx();
  const { t, i18n } = useTranslation();
  const {
    showWeeklyReview, setShowWeeklyReview,
    weeklyAISummary, setWeeklyAISummary,
    weeklyAILoading, weeklyAIError, setWeeklyAIError,
    generateWeeklyAISummary,
    goals: allGoals, projects: allProjects, goalsProjectsEnabled,
    habitsEnabled, habits, habitLogs,
    gtdFrames, frameSets,
    aiConfig,
    ownedBy, meUserSyncId,
    isVisibleForUser,
    updateProject,
  } = useFeaturesCtx();

  // Local collapse state for past-week HABITS and FRAME UTILIZATION sections
  const [habitsCollapsed, setHabitsCollapsed] = useState(true);
  const [framesCollapsed, setFramesCollapsed] = useState(true);
  // The productivity report takes the sheet's place while it is open.
  const [showReport, setShowReport] = useState(false);
  useEffect(() => { if (!showWeeklyReview) setShowReport(false); }, [showWeeklyReview]);

  // Reset to page 0 whenever the modal opens so chevrons are never stale
  useEffect(() => { setMobileReviewPage(0); }, [setMobileReviewPage]);

  if (!showWeeklyReview) return null;

  // Multi-user: the weekly review reflects only the current user's tasks, goals,
  // and projects, so scope every source here before any stats are computed.
  // Imported calendar events carry no assignment, so they remain included.
  const tasks = allTasks.filter(isVisibleForUser);
  const recurringTasks = allRecurringTasks.filter(isVisibleForUser);
  const unscheduledTasks = allUnscheduledTasks.filter(isVisibleForUser);
  const goals = allGoals.filter(isVisibleForUser);
  const projects = allProjects.filter(isVisibleForUser);

        // Compute rolling 7-day boundaries
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Past 7 days: 6 days ago through today
        const pastStart = new Date(today);
        pastStart.setDate(pastStart.getDate() - 6);

        // Next 7 days: tomorrow through 7 days from now
        const nextStart = new Date(today);
        nextStart.setDate(nextStart.getDate() + 1);
        const nextEnd = new Date(today);
        nextEnd.setDate(nextEnd.getDate() + 7);

        const pastWeekDates = [];
        for (let i = 0; i < 7; i++) {
          const d = new Date(pastStart);
          d.setDate(d.getDate() + i);
          pastWeekDates.push(dateToString(d));
        }
        const nextWeekDates = [];
        for (let i = 0; i < 7; i++) {
          const d = new Date(nextStart);
          d.setDate(d.getDate() + i);
          nextWeekDates.push(dateToString(d));
        }

        const pastStartStr = pastWeekDates[0];
        const pastEndStr = pastWeekDates[6];
        const nextStartStr = nextWeekDates[0];
        const nextEndStr = nextWeekDates[6];

        // Helper to identify today's tasks that haven't started yet
        const todayStr = dateToString(today);
        const actualNow = new Date();
        const actualNowMin = actualNow.getHours() * 60 + actualNow.getMinutes();
        const isFutureToday = (date, startTime) => {
          if (date !== todayStr) return false;
          if (!startTime) return false;
          const [h, m] = startTime.split(':').map(Number);
          return h * 60 + m > actualNowMin;
        };

        // Past week stats - regular tasks (exclude future today tasks)
        const pastRegular = tasks.filter(t => !t.imported && pastWeekDates.includes(t.date) && !isFutureToday(t.date, t.startTime));
        const pastRegularCompleted = pastRegular.filter(t => t.completed);

        // Past week stats - recurring tasks
        let pastRecurringScheduled = 0;
        let pastRecurringCompleted = 0;
        const pastRecurringIncomplete = [];
        recurringTasks.forEach(t => {
          const occurrences = getOccurrencesInRange(t, pastStartStr, pastEndStr)
            .filter(ds => !isFutureToday(ds, t.exceptions?.[ds]?.startTime || t.startTime));
          pastRecurringScheduled += occurrences.length;
          occurrences.forEach(ds => {
            const completed = (t.completedDates || []).includes(ds);
            if (completed) {
              pastRecurringCompleted++;
            } else {
              pastRecurringIncomplete.push({
                id: `recurring-${t.id}-${ds}`,
                title: t.title,
                date: ds,
                startTime: t.exceptions?.[ds]?.startTime || t.startTime,
                color: t.color,
                duration: t.duration || 0,
                isRecurring: true,
              });
            }
          });
        });

        const pastScheduled = pastRegular.length + pastRecurringScheduled;
        const pastCompleted = pastRegularCompleted.length + pastRecurringCompleted;
        const pastCompletionRate = pastScheduled > 0 ? Math.round((pastCompleted / pastScheduled) * 100) : 0;

        // Time stats
        const pastTimeSpent = pastRegularCompleted.reduce((sum, t) => sum + (t.duration || 0), 0)
          + recurringTasks.reduce((sum, t) => {
            const occs = getOccurrencesInRange(t, pastStartStr, pastEndStr)
              .filter(ds => !isFutureToday(ds, t.exceptions?.[ds]?.startTime || t.startTime));
            return sum + occs.filter(ds => (t.completedDates || []).includes(ds)).length * (t.duration || 0);
          }, 0);
        const pastTimePlanned = pastRegular.reduce((sum, t) => sum + (t.duration || 0), 0)
          + recurringTasks.reduce((sum, t) => {
            return sum + getOccurrencesInRange(t, pastStartStr, pastEndStr)
              .filter(ds => !isFutureToday(ds, t.exceptions?.[ds]?.startTime || t.startTime)).length * (t.duration || 0);
          }, 0);
        const pastFocusMinutes = pastRegularCompleted.reduce((sum, t) => sum + (t.focusMinutes || 0), 0)
          + unscheduledTasks.filter(t => t.completed && t.completedAt && t.completedAt >= pastStartStr && t.completedAt <= pastEndStr + 'T99').reduce((sum, t) => sum + (t.focusMinutes || 0), 0);

        // Best day
        const dayCompletions = {};
        pastRegularCompleted.forEach(t => {
          dayCompletions[t.date] = (dayCompletions[t.date] || 0) + 1;
        });
        recurringTasks.forEach(t => {
          const occs = getOccurrencesInRange(t, pastStartStr, pastEndStr)
            .filter(ds => !isFutureToday(ds, t.exceptions?.[ds]?.startTime || t.startTime));
          occs.forEach(ds => {
            if ((t.completedDates || []).includes(ds)) {
              dayCompletions[ds] = (dayCompletions[ds] || 0) + 1;
            }
          });
        });
        let bestDay = null;
        let bestDayCount = 0;
        Object.entries(dayCompletions).forEach(([ds, count]) => {
          if (count > bestDayCount) {
            bestDay = ds;
            bestDayCount = count;
          }
        });
        const bestDayName = bestDay ? formatLocalizedDate(new Date(bestDay + 'T12:00:00'), { weekday: 'short' }) : null;

        // Incomplete list (future-today tasks already excluded from pastRegular/pastRecurringIncomplete)
        const pastIncomplete = [
          ...pastRegular.filter(t => !t.completed).map(t => ({ ...t, isRecurring: false })),
          ...pastRecurringIncomplete,
        ].sort((a, b) => a.date.localeCompare(b.date));

        // Next week stats - regular tasks
        const nextRegular = tasks.filter(t => !t.imported && nextWeekDates.includes(t.date));
        // Less the skipped events (#2554): no part of the week's load.
        const nextImported = attendedRows(tasks.filter(t => t.imported && nextWeekDates.includes(t.date)), isEventSkipped);

        let nextRecurringCount = 0;
        let nextRecurringMinutes = 0;
        recurringTasks.forEach(t => {
          const occs = getOccurrencesInRange(t, nextStartStr, nextEndStr);
          nextRecurringCount += occs.length;
          nextRecurringMinutes += occs.length * (t.duration || 0);
        });

        const nextScheduled = nextRegular.length + nextRecurringCount;
        const nextPlannedMinutes = nextRegular.reduce((sum, t) => sum + (t.duration || 0), 0) + nextRecurringMinutes;

        // Frame availability for next week
        // The instances the timeline shows, frame sets included (#2305).
        let nextFrameTotalMinutes = 0;
        for (const instances of weeklyFrameInstances(gtdFrames, nextWeekDates, frameSets).values()) {
          for (const inst of instances) {
            const cap = timeToMinutes(inst.end) - timeToMinutes(inst.start);
            if (cap > 0) nextFrameTotalMinutes += cap;
          }
        }
        const nextFrameAvailableMinutes = Math.max(0, nextFrameTotalMinutes - nextPlannedMinutes);

        // Day load map
        const dayLoad = {};
        nextWeekDates.forEach(ds => { dayLoad[ds] = { count: 0, totalMinutes: 0 }; });
        nextRegular.forEach(t => {
          if (dayLoad[t.date]) {
            dayLoad[t.date].count++;
            dayLoad[t.date].totalMinutes += (t.duration || 0);
          }
        });
        nextImported.forEach(t => {
          if (dayLoad[t.date]) {
            dayLoad[t.date].count++;
            dayLoad[t.date].totalMinutes += (t.duration || 0);
          }
        });
        recurringTasks.forEach(t => {
          const occs = getOccurrencesInRange(t, nextStartStr, nextEndStr);
          occs.forEach(ds => {
            if (dayLoad[ds]) {
              dayLoad[ds].count++;
              dayLoad[ds].totalMinutes += (t.duration || 0);
            }
          });
        });

        // Busiest day
        let busiestDay = null;
        let busiestMinutes = 0;
        Object.entries(dayLoad).forEach(([ds, load]) => {
          if (load.totalMinutes > busiestMinutes) {
            busiestDay = ds;
            busiestMinutes = load.totalMinutes;
          }
        });
        const busiestDayName = busiestDay ? formatLocalizedDate(new Date(busiestDay + 'T12:00:00'), { weekday: 'short' }) : null;

        // Open days (< 60 min of commitments)
        const openDays = nextWeekDates.filter(ds => dayLoad[ds].totalMinutes < 60);
        const openDayNames = openDays.map(ds => formatLocalizedDate(new Date(ds + 'T12:00:00'), { weekday: 'short' }));

        // Locale-aware: the day/month order, separators and month names all differ
        // by language, so this goes through the dateRange.* strings rather than
        // assembling "Mon D — D, YYYY" by hand.
        const formatRange = (start, end) => formatDateRange(
          [new Date(start + 'T12:00:00'), new Date(end + 'T12:00:00')],
          t,
          i18n.resolvedLanguage || i18n.language,
        );

        const formatMinutes = (min) => formatDuration(min, t);

        // Tag breakdown for AI summary
        const tagStats = {};
        pastRegular.forEach(t => {
          const taskTags = tagsIn(t.title);
          taskTags.forEach(tag => {
            if (!tagStats[tag]) tagStats[tag] = { total: 0, completed: 0 };
            tagStats[tag].total++;
            if (t.completed) tagStats[tag].completed++;
          });
        });
        const tagBreakdown = Object.entries(tagStats).map(([tag, s]) => ({ tag, ...s })).sort((a, b) => b.total - a.total).slice(0, 8);

        // Habit stats for past week
        const habitColorMap = {
          blue: '#3b82f6', green: '#22c55e', red: '#ef4444', amber: '#f59e0b',
          purple: '#a855f7', pink: '#ec4899', cyan: '#06b6d4', orange: '#f97316',
        };
        const habitStats = (habitsEnabled && habits.length > 0)
          ? habits.filter(h => h.enabled !== false && ownedBy(h, meUserSyncId)).map(h => {
              const days = pastWeekDates.map(ds => {
                const count = (habitLogs?.[ds]?.[h.id]) ?? 0;
                return h.type === 'limit' ? count <= h.target : count >= h.target;
              });
              return {
                id: h.id,
                name: h.name,
                type: h.type,
                target: h.target,
                hexColor: habitColorMap[h.color] || '#3b82f6',
                days,
                daysHit: days.filter(Boolean).length,
              };
            })
          : [];

        // Frame utilization for past week
        const pastInstances = weeklyFrameInstances(gtdFrames, pastWeekDates, frameSets);
        const frameStats = gtdFrames.filter(f => f.enabled && !f.singleDate).map(frame => {
          let totalCapacityMin = 0;
          let scheduledMin = 0;
          (pastInstances.get(frame.id) || []).forEach(({ date: ds, start: instanceStart, end: instanceEnd }) => {
            const capacityMin = timeToMinutes(instanceEnd) - timeToMinutes(instanceStart);
            if (capacityMin <= 0) return;
            totalCapacityMin += capacityMin;
            tasks
              .filter(t => !t.imported && t.date === ds && t.startTime &&
                timeToMinutes(t.startTime) >= timeToMinutes(instanceStart) &&
                timeToMinutes(t.startTime) < timeToMinutes(instanceEnd))
              .forEach(t => { scheduledMin += (t.duration || 0); });
            recurringTasks.forEach(rt => {
              if (getOccurrencesInRange(rt, ds, ds).length === 0) return;
              const rtStart = rt.exceptions?.[ds]?.startTime || rt.startTime;
              if (!rtStart) return;
              if (timeToMinutes(rtStart) >= timeToMinutes(instanceStart) &&
                  timeToMinutes(rtStart) < timeToMinutes(instanceEnd)) {
                scheduledMin += (rt.duration || 0);
              }
            });
          });
          if (totalCapacityMin === 0) return null;
          return {
            frameId: frame.id,
            label: frame.label,
            totalCapacityMin,
            scheduledMin,
            utilizationPct: Math.round((scheduledMin / totalCapacityMin) * 100),
          };
        }).filter(Boolean).sort((a, b) => b.totalCapacityMin - a.totalCapacityMin);

        // Goals & Projects completed this past week
        const pastCompletedGoals = goalsProjectsEnabled
          ? goals.filter(g => g.status === 'completed' && g.updatedAt && g.updatedAt >= pastStartStr && g.updatedAt <= pastEndStr + 'T99')
          : [];
        const pastCompletedProjects = goalsProjectsEnabled
          ? projects.filter(p => p.status === 'completed' && p.updatedAt && p.updatedAt >= pastStartStr && p.updatedAt <= pastEndStr + 'T99')
          : [];
        const pastUnscheduledProjectDone = goalsProjectsEnabled
          ? unscheduledTasks.filter(t => t.projectId && t.completed && t.completedAt && t.completedAt >= pastStartStr && t.completedAt <= pastEndStr + 'T99')
          : [];

        // Consecutive day streak (reuse same logic as useStats)
        const weeklyStreak = (() => {
          let streak = 0;
          const d0 = new Date(today);
          for (let i = 0; i < 365; i++) {
            const d = new Date(d0);
            d.setDate(d.getDate() - i);
            const ds = dateToString(d);
            const hadCompletion =
              tasks.some(t => !t.imported && t.completed && t.date === ds) ||
              recurringTasks.some(t => (t.completedDates || []).includes(ds)) ||
              unscheduledTasks.some(t => t.completed && t.completedAt?.startsWith(ds));
            if (hadCompletion) { streak++; } else { break; }
          }
          return streak;
        })();

        // Goals & Projects stats for AI weekly summary
        const allTasksCombined = [...tasks, ...unscheduledTasks];

        const goalStats = (goalsProjectsEnabled && goals.length > 0)
          ? goals
              .filter(g => g.status !== 'archived')
              .map(g => {
                const progress = calculateGoalProgress(g.id, projects, allTasksCombined);
                let daysToTarget = null;
                if (g.targetDate) {
                  const target = new Date(g.targetDate + 'T12:00:00');
                  const todayMidnight = new Date();
                  todayMidnight.setHours(0, 0, 0, 0);
                  daysToTarget = Math.ceil((target - todayMidnight) / (1000 * 60 * 60 * 24));
                }
                return { id: g.id, title: g.title, progressPct: Math.round(progress * 100), daysToTarget };
              })
          : [];

        const projectStats = (goalsProjectsEnabled && projects.length > 0)
          ? projects
              .filter(p => p.status !== 'archived')
              .map(p => {
                const projectTasks = allTasksCombined.filter(t => t.projectId === p.id && !t.archived);
                const weekTasks = projectTasks.filter(t => pastWeekDates.includes(t.date));
                const weekCompleted = weekTasks.filter(t => t.completed).length;
                const weekTotal = weekTasks.length;
                const overallProgress = calculateProjectProgress(p.id, allTasksCombined);
                // On hold (utils/projectStatus.js): paused, so neither stalled
                // nor up against its target date.
                const paused = isOnHold(p);
                const stalled = !paused && isProjectStalled(p.id, allTasksCombined, p, recurringTasks);
                // A project's own target date (#2160), told to the AI the way a
                // goal's is. A completed project's target is history, not news.
                const target = p.status === 'completed' || paused ? null : projectTargetDateInfo(p, todayStr);
                return {
                  id: p.id,
                  title: p.title,
                  weekCompleted,
                  weekTotal,
                  overallProgressPct: overallProgress === null ? null : Math.round(overallProgress * 100),
                  stalled,
                  daysToTarget: target ? target.days : null,
                };
              })
              .filter(p => p.weekTotal > 0 || p.stalled || p.daysToTarget !== null)
          : [];

        // Stats for AI weekly summary (used by click-to-reveal prompt)
        const nextWeekTopTasks = nextRegular
          .filter(t => !t.isExample)
          .sort((a, b) => (b.priority || 0) - (a.priority || 0))
          .slice(0, 5)
          .map(t => ({ title: stripWikilinks(t.title), date: t.date, priority: t.priority || 0 }));
        const nextWeekCalendarEvents = nextImported
          .filter(t => !t.isTaskCalendar)
          .sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.startTime || '').localeCompare(b.startTime || ''))
          .slice(0, 5)
          .map(t => ({ title: stripWikilinks(t.title), date: t.date, time: t.startTime, isAllDay: t.isAllDay || false }));

        // Goals, and projects with their own target date (#2160), due in the
        // next 7 days (utils/dueThisWeek.js).
        const nextWeekDue = goalsProjectsEnabled
          ? dueThisWeek({ goals, projects, tasks: allTasksCombined, todayStr, endStr: nextEndStr, isMine: (e) => ownedBy(e, meUserSyncId) })
          : [];

        // On-hold projects, every one the user owns, goal or not: listed apart,
        // as a prompt to resume or archive them (utils/projectStatus.js).
        const onHoldProjects = goalsProjectsEnabled
          ? projects.filter(p => isOnHold(p) && ownedBy(p, meUserSyncId)).map(p => ({
              id: p.id,
              title: p.title,
              goalTitle: p.goalId ? (goals.find(g => g.id === p.goalId)?.title ?? null) : null,
            }))
          : [];

        // Active projects — with momentum indicator
        // Momentum: green = completion in last 7 days, amber = no completion 7-14 days, red = no activity 14+ days
        const sevenDaysAgoStr = dateToString(new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000));
        const fourteenDaysAgoStr = dateToString(new Date(today.getTime() - 14 * 24 * 60 * 60 * 1000));
        const nextWeekProjects = goalsProjectsEnabled
          ? projects.filter(p => p.status === 'active' && !p.goalId && ownedBy(p, meUserSyncId)).map(p => {
              const pTasks = allTasksCombined.filter(t => t.projectId === p.id && !t.archived);
              const totalTasks = pTasks.length;
              const completedTasks = pTasks.filter(t => t.completed).length;
              const progressPct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
              const lastCompletion = pTasks
                .filter(t => t.completed && t.completedAt)
                .map(t => t.completedAt.slice(0, 10))
                .sort()
                .pop() || null;
              let momentum; // 'green' | 'amber' | 'red'
              if (!lastCompletion) {
                momentum = 'red';
              } else if (lastCompletion >= sevenDaysAgoStr) {
                momentum = 'green';
              } else if (lastCompletion >= fourteenDaysAgoStr) {
                momentum = 'amber';
              } else {
                momentum = 'red';
              }
              return { id: p.id, title: p.title, totalTasks, completedTasks, progressPct, momentum };
            }).filter(p => p.totalTasks > 0)
          : [];

        const weeklyAIStats = {
          dateRange: `${pastStartStr} to ${pastEndStr}`,
          tasksCompleted: pastCompleted,
          tasksScheduled: pastScheduled,
          completionRate: pastCompletionRate,
          timeSpent: pastTimeSpent,
          timePlanned: pastTimePlanned,
          focusMinutes: pastFocusMinutes,
          recurringCompleted: pastRecurringCompleted,
          recurringScheduled: pastRecurringScheduled,
          bestDay: bestDayName,
          bestDayCount,
          incompleteCount: pastIncomplete.length,
          tagBreakdown,
          inboxCount: unscheduledTasks.filter(t => notBucketed(t) && !t.completed && !t.isExample && (!goalsProjectsEnabled || !t.projectId)).length,
          projectTaskCount: goalsProjectsEnabled ? unscheduledTasks.filter(t => !t.completed && !t.isExample && t.projectId).length : 0,
          nextWeekTaskCount: nextScheduled,
          nextWeekTopTasks,
          nextWeekCalendarEvents,
          habitStats: habitStats.map(h => ({ name: h.name, type: h.type, target: h.target, daysHit: h.daysHit })),
          frameStats: frameStats.map(f => ({ label: f.label, totalCapacityMin: f.totalCapacityMin, scheduledMin: f.scheduledMin, utilizationPct: f.utilizationPct })),
          goalStats,
          projectStats,
        };

        const StatCard = ({ value, label, icon, className = '' }) => (
          <div className={`${darkMode ? 'bg-gray-700/50' : 'bg-stone-50'} rounded-lg p-3 ${className}`}>
            <div className={`text-xl font-bold ${textPrimary} flex items-center gap-1.5`}>
              {icon}
              {value}
            </div>
            <div className={`text-xs ${textSecondary} mt-0.5`}>{label}</div>
          </div>
        );

        return (
          <div className="fixed inset-0 z-50 flex flex-col justify-end items-start" style={!isMobile ? { width: '320px' } : undefined} onClick={() => { setShowWeeklyReview(false); setMobileReviewPage(0); setWeeklyAISummary(null); setWeeklyAIError(''); }}>
            <div className="bg-black/30 absolute inset-0" />
            <div
              className={`relative ${cardBg} rounded-t-2xl shadow-xl max-h-[85vh] flex flex-col w-full`}
              style={{ paddingBottom: isMobile ? 'calc(1rem + env(safe-area-inset-bottom, 0px))' : '1rem' }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Handle */}
              <div className="flex justify-center pt-3 pb-1">
                <div className={`w-10 h-1 rounded-full ${darkMode ? 'bg-gray-600' : 'bg-stone-300'}`} />
              </div>
              {/* Header */}
              <div className="flex items-center justify-between px-4 py-3">
                <div className="flex items-center gap-2">
                  <BarChart3 size={18} className={textSecondary} />
                  <span className={`font-semibold ${textPrimary}`}>{t('weeklyReview.title')}</span>
                </div>
                <div className="flex items-center gap-1">
                  {/* Desktop chevron nav */}
                  {!isMobile && !isTablet && !showReport && (
                    <>
                      <button
                        onClick={() => {
                          reviewScrollRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
                        }}
                        disabled={mobileReviewPage === 0}
                        className={`p-1 rounded-lg transition-colors ${mobileReviewPage === 0 ? 'opacity-30 cursor-default' : darkMode ? 'hover:bg-white/10' : 'hover:bg-stone-100'}`}
                        aria-label={t('weeklyReview.previousPage')}
                      >
                        <ChevronLeft size={16} className={textSecondary} />
                      </button>
                      <button
                        onClick={() => {
                          reviewScrollRef.current?.scrollTo({ left: reviewScrollRef.current.clientWidth, behavior: 'smooth' });
                        }}
                        disabled={mobileReviewPage === 1}
                        className={`p-1 rounded-lg transition-colors ${mobileReviewPage === 1 ? 'opacity-30 cursor-default' : darkMode ? 'hover:bg-white/10' : 'hover:bg-stone-100'}`}
                        aria-label={t('weeklyReview.nextPage')}
                      >
                        <ChevronRight size={16} className={textSecondary} />
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => { setShowWeeklyReview(false); setMobileReviewPage(0); setWeeklyAISummary(null); setWeeklyAIError(''); }}
                    className={`p-1.5 rounded-lg ${darkMode ? 'bg-white/10 hover:bg-white/20' : 'bg-stone-100 hover:bg-stone-200'} transition-colors`}
                    aria-label={t('weeklyReview.close')}
                  >
                    <X size={16} className={textSecondary} />
                  </button>
                </div>
              </div>

              {showReport && (
                <ProductivityReport
                  tasks={tasks}
                  recurringTasks={recurringTasks}
                  unscheduledTasks={unscheduledTasks}
                  projects={goalsProjectsEnabled ? projects : []}
                  onBack={() => setShowReport(false)}
                />
              )}

              {/* Swipeable cards */}
              <div
                ref={reviewScrollRef}
                className={showReport ? 'hidden' : "flex-1 min-h-0 flex overflow-x-auto overflow-y-hidden review-carousel"}
                style={{ scrollSnapType: 'x mandatory', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                onScroll={(e) => {
                  const page = Math.round(e.target.scrollLeft / e.target.clientWidth);
                  if (page !== mobileReviewPage) setMobileReviewPage(page);
                }}
              >
                {/* Card 1: Past 7 Days */}
                <div className="flex-shrink-0 w-full h-full overflow-y-auto px-4 pb-4" style={{ scrollSnapAlign: 'start' }}>
                  <h3 className={`text-xs font-semibold uppercase ${textSecondary} tracking-wider mb-1`}>{t('weeklyReview.past7Days')}</h3>
                  <p className={`text-xs ${textSecondary} mb-1`}>{formatRange(pastStartStr, pastEndStr)}</p>
                  <button
                    type="button"
                    data-open-productivity-report
                    onClick={() => setShowReport(true)}
                    className="block text-left text-xs text-blue-500 hover:underline mb-4"
                  >
                    {t('weeklyReview.report.open')}
                  </button>

                  {pastScheduled === 0 ? (
                    <p className={`text-sm ${textSecondary} italic`}>{t('weeklyReview.noTasksPast7Days')}</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        <StatCard value={`${pastCompleted}/${pastScheduled}`} label={t('weeklyReview.tasksDone')} icon={<CheckSquare size={16} className="text-green-400" />} />
                        <StatCard value={`${pastCompletionRate}%`} label={t('weeklyReview.completion')} icon={<Target size={16} className="text-blue-400" />} />
                      </div>
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        <StatCard value={formatMinutes(pastTimeSpent)} label={t('weeklyReview.timeSpent')} icon={<Clock size={16} className="text-orange-400" />} />
                        <StatCard value={formatMinutes(pastFocusMinutes)} label={t('weeklyReview.focusTime')} icon={<Target size={16} className="text-purple-400" />} />
                      </div>
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        <StatCard value={`${pastRecurringCompleted}/${pastRecurringScheduled}`} label={t('weeklyReview.recurring')} icon={<RefreshCw size={14} className="text-blue-400" />} />
                        {bestDayName && (
                          <StatCard value={bestDayName} label={t('weeklyReview.bestDay', { count: bestDayCount })} icon={<Trophy size={16} className="text-yellow-400" />} />
                        )}
                      </div>
                      {goalsProjectsEnabled && (pastCompletedGoals.length > 0 || pastCompletedProjects.length > 0 || pastUnscheduledProjectDone.length > 0) && (
                        <div className="grid grid-cols-2 gap-3 mb-3">
                          {pastCompletedGoals.length > 0 && (
                            <StatCard value={pastCompletedGoals.length} label={t('weeklyReview.goalsCompleted', { count: pastCompletedGoals.length })} icon={<Flag size={16} className="text-amber-400" />} />
                          )}
                          {pastCompletedProjects.length > 0 && (
                            <StatCard value={pastCompletedProjects.length} label={t('weeklyReview.projectsCompleted', { count: pastCompletedProjects.length })} icon={<FolderOpen size={16} className="text-blue-400" />} />
                          )}
                          {pastUnscheduledProjectDone.length > 0 && (
                            <StatCard value={pastUnscheduledProjectDone.length} label={t('weeklyReview.projectQueueDone')} icon={<TrendingUp size={16} className="text-green-400" />} />
                          )}
                        </div>
                      )}
                      {weeklyStreak >= 2 && (
                        <div className={`flex items-center gap-2 rounded-lg px-3 py-2 mb-3 text-sm font-medium ${darkMode ? 'bg-orange-900/30 text-orange-300' : 'bg-orange-50 text-orange-700'}`}>
                          <Flame size={15} className="flex-shrink-0" />
                          {t('weeklyReview.dayStreak', { count: weeklyStreak })}
                        </div>
                      )}
                    </>
                  )}

                  {/* Habits — collapsible, default collapsed */}
                  {habitsEnabled && habitStats.length > 0 && (
                    <div className="mb-3">
                      <button
                        className={`flex items-center justify-between w-full py-1.5 text-xs font-semibold uppercase ${textSecondary} tracking-wider`}
                        onClick={() => setHabitsCollapsed(c => !c)}
                      >
                        <span>{t('weeklyReview.habits')}</span>
                        {habitsCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                      </button>
                      {!habitsCollapsed && (
                        <div className="space-y-2 mt-1">
                          {habitStats.map(h => (
                            <div key={h.id} className="flex items-center gap-2">
                              <span className={`text-xs ${textPrimary} w-20 truncate flex-shrink-0`}>{h.name}</span>
                              <div className="flex gap-1 flex-1">
                                {h.days.map((hit, i) => (
                                  <div
                                    key={i}
                                    className="w-4 h-4 rounded-full flex-shrink-0"
                                    style={{ backgroundColor: hit ? h.hexColor : (darkMode ? '#374151' : '#e7e5e4') }}
                                    title={formatLocalizedDate(new Date(pastWeekDates[i] + 'T12:00:00'), { weekday: 'short', month: 'short', day: 'numeric' })}
                                  />
                                ))}
                              </div>
                              <span className={`text-xs ${textSecondary} flex-shrink-0`}>{h.daysHit}/7</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Frame Utilization — collapsible, default collapsed */}
                  {frameStats.length > 0 && (
                    <div className="mb-3">
                      <button
                        className={`flex items-center justify-between w-full py-1.5 text-xs font-semibold uppercase ${textSecondary} tracking-wider`}
                        onClick={() => setFramesCollapsed(c => !c)}
                      >
                        <span>{t('weeklyReview.frameUtilization')}</span>
                        {framesCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                      </button>
                      {!framesCollapsed && (
                        <div className="space-y-2 mt-1">
                          {frameStats.map(f => {
                            const pct = Math.min(f.utilizationPct, 100);
                            const barColor = f.utilizationPct >= 70 ? '#22c55e' : f.utilizationPct >= 30 ? '#3b82f6' : (darkMode ? '#4b5563' : '#d6d3d1');
                            return (
                              <div key={f.frameId}>
                                <div className="flex justify-between items-center mb-1">
                                  <span className={`text-xs ${textPrimary} truncate flex-1 mr-2`}>{f.label}</span>
                                  <span className={`text-xs ${textSecondary} flex-shrink-0`}>{f.utilizationPct}% &middot; {formatMinutes(f.scheduledMin)}</span>
                                </div>
                                <div className={`h-1.5 rounded-full w-full ${darkMode ? 'bg-gray-700' : 'bg-stone-200'}`}>
                                  <div
                                    className="h-full rounded-full transition-all"
                                    style={{ width: `${pct}%`, backgroundColor: barColor }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Incomplete list */}
                  {pastIncomplete.length > 0 && (
                    <div className={`rounded-lg border ${darkMode ? 'border-red-800 bg-red-900/20' : 'border-red-200 bg-red-50'} p-3`}>
                      <div className={`flex items-center gap-2 ${darkMode ? 'text-red-300' : 'text-red-700'} font-bold text-sm mb-2`}>
                        <AlertCircle size={16} />
                        {t('weeklyReview.incompleteCount', { count: pastIncomplete.length })}
                      </div>
                      <div className="max-h-40 overflow-y-auto -mx-1">
                        {pastIncomplete.map((task) => (
                          <button
                            key={task.id}
                            className={`w-full flex items-center gap-3 px-2 py-1.5 rounded text-left ${isMobile || isTablet ? (darkMode ? 'active:bg-red-900/40' : 'active:bg-red-100/60') : (darkMode ? 'hover:bg-red-900/40' : 'hover:bg-red-100/60')} transition-colors`}
                            onClick={() => {
                              const d = new Date(task.date + 'T12:00:00');
                              setSelectedDate(d);
                              setShowWeeklyReview(false);
                              setMobileReviewPage(0);
                            }}
                          >
                            <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${task.color || 'bg-blue-500'}`} />
                            <span className={`text-xs ${darkMode ? 'text-red-200' : 'text-red-900'} truncate flex-1`}>{stripWikilinks(task.title)}</span>
                            <span className={`text-xs ${darkMode ? 'text-red-400' : 'text-red-500'} flex-shrink-0`}>
                              {formatLocalizedDate(new Date(task.date + 'T12:00:00'), { month: 'short', day: 'numeric' })}
                              {!isMobile && task.startTime ? ` \u00b7 ${formatTime(task.startTime)}` : ''}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* AI Weekly Insights */}
                  {aiFeatureOn(aiConfig, 'weeklySummary') && (
                    (weeklyAISummary || weeklyAILoading || weeklyAIError) ? (
                    <div className={`mt-3 rounded-lg border p-3 ${darkMode ? 'border-purple-800/50 bg-purple-900/20' : 'border-purple-200 bg-purple-50'}`}>
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2">
                          <Sparkles size={14} className="text-purple-500" />
                          <span className={`text-xs font-semibold uppercase tracking-wider ${darkMode ? 'text-purple-300' : 'text-purple-700'}`}>{t('weeklyReview.aiInsights')}</span>
                        </div>
                        {weeklyAILoading && <Loader size={12} className={`animate-spin ${textSecondary}`} />}
                      </div>
                      {weeklyAILoading && !weeklyAISummary && (
                        <p className={`text-xs ${textSecondary}`}>{t('weeklyReview.analyzingWeek')}</p>
                      )}
                      {weeklyAIError && (
                        <p className={`text-xs ${darkMode ? 'text-red-400' : 'text-red-600'}`}>{weeklyAIError}</p>
                      )}
                      {weeklyAISummary && (
                        <p className={`text-sm leading-relaxed ${textPrimary}`}>{weeklyAISummary}</p>
                      )}
                    </div>
                    ) : (
                    <div
                      className={`mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${darkMode ? 'border-purple-800/50 bg-purple-900/20 hover:bg-purple-900/30' : 'border-purple-200 bg-purple-50 hover:bg-purple-100'}`}
                      onClick={() => generateWeeklyAISummary(weeklyAIStats)}
                    >
                      <Sparkles size={14} className="text-purple-500 flex-shrink-0" />
                      <span className={`text-sm ${darkMode ? 'text-purple-300' : 'text-purple-700'}`}>{t('weeklyReview.clickForAiInsights')}</span>
                    </div>
                    )
                  )}
                </div>

                {/* Card 2: Next 7 Days */}
                <div className="flex-shrink-0 w-full h-full overflow-y-auto px-4 pb-4" style={{ scrollSnapAlign: 'start' }}>
                  <h3 className={`text-xs font-semibold uppercase ${textSecondary} tracking-wider mb-1`}>{t('weeklyReview.next7Days')}</h3>
                  <p className={`text-xs ${textSecondary} mb-4`}>{formatRange(nextStartStr, nextEndStr)}</p>

                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <StatCard value={nextScheduled} label={t('weeklyReview.scheduled')} icon={<CalendarDays size={16} className="text-blue-400" />} />
                    <StatCard value={formatMinutes(nextPlannedMinutes)} label={t('weeklyReview.planned')} icon={<Clock size={16} className="text-orange-400" />} />
                  </div>
                  {(() => {
                    const tiles = [];
                    if (busiestDayName && busiestMinutes > 0) tiles.push({ key: 'busiest', value: busiestDayName, label: t('weeklyReview.busiest'), icon: <Zap size={16} className="text-amber-400" /> });
                    if (nextRecurringCount > 0) tiles.push({ key: 'recurring', value: nextRecurringCount, label: t('weeklyReview.recurring'), icon: <RefreshCw size={14} className="text-blue-400" /> });
                    if (nextFrameTotalMinutes > 0) tiles.push({ key: 'frames', value: formatMinutes(nextFrameAvailableMinutes), label: t('weeklyReview.frameAvailability'), icon: <CalendarDays size={16} className="text-green-400" /> });
                    if (tiles.length === 0) return null;
                    return (
                      <div className="grid grid-cols-2 gap-3 mb-4">
                        {tiles.map((t, i) => (
                          <StatCard key={t.key} value={t.value} label={t.label} icon={t.icon}
                            className={tiles.length % 2 !== 0 && i === tiles.length - 1 ? 'col-span-2' : ''}
                          />
                        ))}
                      </div>
                    );
                  })()}

                  {/* Goals and projects due this week */}
                  {goalsProjectsEnabled && nextWeekDue.length > 0 && (
                    <div className="mb-4">
                      <div className={`text-xs font-semibold uppercase ${textSecondary} tracking-wider mb-2`}>{t('weeklyReview.dueThisWeek')}</div>
                      <div className="space-y-2">
                        {nextWeekDue.map(g => (
                          <div key={`${g.kind}-${g.id}`} data-due-this-week-kind={g.kind} className={`rounded-lg border p-3 ${darkMode ? 'border-gray-600 bg-gray-700/40' : 'border-stone-200 bg-stone-50'}`}>
                            <div className={`flex items-start justify-between gap-2 ${g.progressPct !== null || g.totalTasks > 0 ? 'mb-2' : ''}`}>
                              <div className="flex items-center gap-1.5 min-w-0">
                                {g.kind === 'project'
                                  ? <Target size={13} className="text-amber-400 flex-shrink-0" />
                                  : <Flag size={13} className="text-amber-400 flex-shrink-0" />}
                                <span className={`text-sm font-medium ${textPrimary} truncate`}>{g.title}</span>
                              </div>
                              <span className={`text-xs flex-shrink-0 font-medium px-1.5 py-0.5 rounded ${g.progressPct >= 80 ? (darkMode ? 'bg-green-900/40 text-green-300' : 'bg-green-100 text-green-700') : (darkMode ? 'bg-amber-900/40 text-amber-300' : 'bg-amber-100 text-amber-700')}`}>
                                {g.daysLeft === 0 ? t('goals.dueToday') : g.daysLeft === 1 ? t('weeklyReview.dueTomorrow') : t('goals.daysLeft', { count: g.daysLeft })}
                              </span>
                            </div>
                            {(g.progressPct !== null || g.totalTasks > 0) && (
                              <div className="flex items-center gap-2">
                                {g.progressPct !== null && (<>
                                  <div className={`flex-1 h-1.5 rounded-full ${darkMode ? 'bg-gray-600' : 'bg-stone-200'}`}>
                                    <div
                                      className="h-full rounded-full"
                                      style={{ width: `${g.progressPct}%`, backgroundColor: g.progressPct >= 80 ? '#22c55e' : g.progressPct >= 40 ? '#f59e0b' : '#ef4444' }}
                                    />
                                  </div>
                                  <span className={`text-xs ${textSecondary} flex-shrink-0`}>{g.progressPct}%</span>
                                </>)}
                                {g.totalTasks > 0 && (
                                  <span className={`text-xs ${textSecondary} flex-shrink-0`}>{g.completedTasks}/{g.totalTasks}</span>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Standalone projects */}
                  {goalsProjectsEnabled && nextWeekProjects.length > 0 && (
                    <div className="mb-4">
                      <div className={`text-xs font-semibold uppercase ${textSecondary} tracking-wider mb-2`}>{t('goals.standaloneProjects')}</div>
                      <div className="space-y-2">
                        {nextWeekProjects.map(p => {
                          const momentumColor = p.momentum === 'green' ? '#22c55e' : p.momentum === 'amber' ? '#f59e0b' : '#ef4444';
                          const momentumLabel = p.momentum === 'green' ? t('common.active') : p.momentum === 'amber' ? t('weeklyReview.slowing') : t('goals.stalled');
                          const barColor = p.progressPct >= 100 ? '#22c55e' : p.progressPct >= 50 ? '#3b82f6' : p.progressPct >= 20 ? '#f59e0b' : '#ef4444';
                          return (
                            <div key={p.id} className="flex items-center gap-2">
                              <div
                                className="w-2 h-2 rounded-full flex-shrink-0"
                                style={{ backgroundColor: momentumColor }}
                                title={momentumLabel}
                              />
                              <span className={`text-sm ${textPrimary} flex-1 min-w-0 truncate`}>{p.title}</span>
                              <div className={`flex-shrink-0 w-16 h-1.5 rounded-full ${darkMode ? 'bg-gray-600' : 'bg-stone-200'}`}>
                                <div
                                  className="h-full rounded-full"
                                  style={{ width: `${p.progressPct}%`, backgroundColor: barColor }}
                                />
                              </div>
                              <span className={`text-xs ${textSecondary} flex-shrink-0 w-10 text-right`}>{p.completedTasks}/{p.totalTasks}</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* On hold: resume, or archive from the project's form */}
                  {onHoldProjects.length > 0 && (
                    <div className="mb-4" data-weekly-on-hold>
                      <div className={`text-xs font-semibold uppercase ${textSecondary} tracking-wider mb-1`}>{t('goals.onHold')}</div>
                      <p className={`text-xs ${textSecondary} mb-2`}>{t('weeklyReview.onHoldHint')}</p>
                      <div className="space-y-1.5">
                        {onHoldProjects.map(p => (
                          <div key={p.id} className="flex items-center gap-2" data-weekly-on-hold-project={p.id}>
                            <span className={`text-sm ${textPrimary} flex-1 min-w-0 truncate`}>{p.title}</span>
                            {p.goalTitle && <span className={`text-xs ${textSecondary} truncate max-w-[40%]`}>{p.goalTitle}</span>}
                            {typeof updateProject === 'function' && (
                              <button
                                type="button"
                                onClick={() => updateProject(p.id, { status: 'active' })}
                                className="text-xs font-medium text-blue-500 hover:text-blue-600 flex-shrink-0"
                              >
                                {t('weeklyReview.resumeProject')}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Open days nudge */}
                  {openDays.length > 0 && (
                    <div className={`rounded-lg border ${darkMode ? 'border-green-800 bg-green-900/20' : 'border-green-200 bg-green-50'} p-3`}>
                      <div className={`flex items-center gap-2 ${darkMode ? 'text-green-300' : 'text-green-700'} font-medium text-sm`}>
                        <Sparkles size={16} />
                        {t('weeklyReview.openForDeepWork', { count: openDays.length, days: openDayNames.join(', ') })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Dot indicators (mobile + tablet) / Page label (desktop) */}
              <div className={showReport ? 'hidden' : 'flex justify-center items-center gap-2 py-3'}>
                {(isMobile || isTablet) ? (
                  [0, 1].map(i => (
                    <button
                      key={i}
                      className={`w-2.5 h-2.5 rounded-full transition-colors ${mobileReviewPage === i ? 'bg-blue-500' : darkMode ? 'bg-gray-600' : 'bg-stone-300'}`}
                      onClick={() => {
                        reviewScrollRef.current?.scrollTo({ left: i * reviewScrollRef.current.clientWidth, behavior: 'smooth' });
                      }}
                    />
                  ))
                ) : (
                  <span className={`text-xs ${textSecondary}`}>{mobileReviewPage === 0 ? 'Past 7 Days' : 'Next 7 Days'} &middot; {mobileReviewPage + 1}/2</span>
                )}
              </div>
            </div>
          </div>
        );
};

export default WeeklyReviewModal;
