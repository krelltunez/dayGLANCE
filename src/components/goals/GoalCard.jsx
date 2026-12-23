import React, { forwardRef } from 'react';
import { AlertTriangle, BookOpen, Calendar, CircleCheckBig, Compass, Edit2, FileText, FolderOpen, Layers, Link2, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';
import { useSyncCtx } from '../../context/SyncContext.jsx';
import { noteLinkOf } from '../../utils/obsidianProjectNotes.js';
import { calculateGoalProgress } from '../../utils/goalProgress.js';
import { wishForGoal } from '../../utils/goalWish.js';
import { hasStalledChild } from '../../utils/stalledBadge.js';
import GoalProgress from './GoalProgress.jsx';
import GoalNotes from './GoalNotes.jsx';

/**
 * GoalCard — a single goal node in the dashboard flowchart.
 *
 * Used in both the desktop flowchart (as a node with SVG line anchor)
 * and as the header card on each mobile carousel page.
 *
 * `ref` is forwarded so GoalDashboard can measure the card's position
 * for drawing SVG connector lines to child ProjectCards.
 *
 * Props:
 *   goal             — the goal object
 *   projects         — child projects (goalId === goal.id, non-archived)
 *   isCollapsed      — whether child projects are hidden
 *   onToggleCollapse — called when the collapse chevron is clicked
 *   onEdit           — called when the edit button is clicked
 *   onNewProject     — called from the "+ Add" / "Add Project" affordance
 *   compactEmpty     — with no projects, keep the count row ("0 projects + Add")
 *                      instead of the folder empty state; the desktop space
 *                      shows its own empty state under the card
 */
const GoalCard = forwardRef(
  ({ goal, projects, onEdit, onNewProject, compactEmpty = false }, ref) => {
    const {
      tasks, unscheduledTasks, recurringTasks, currentTimeMinutes,
      darkMode,
      borderClass, textPrimary, textSecondary, hoverBg,
    } = useDayPlannerCtx();
    const { updateGoal, isVisibleForUser, areas = [], aspireEnabled = false, wishes } = useFeaturesCtx();
    // The wish this goal answers (#1686): its why, kept in sight on the card.
    const wish = aspireEnabled ? wishForGoal(goal, wishes) : null;
    const { openInObsidian } = useSyncCtx();
    // Goal note (companion §4.3, ruling E): open the linked note, or warn while it is missing.
    const noteLink = noteLinkOf(goal);
    const { t } = useTranslation();

    // Multi-user: progress and stalled state reflect only the current user's tasks.
    const allTasks = [...tasks, ...unscheduledTasks].filter(isVisibleForUser);
    const progress = calculateGoalProgress(goal.id, projects, allTasks);
    const goalColor = goal.color || 'bg-blue-500';
    const area = goal.areaId ? areas.find(a => a.id === goal.areaId) : null;

    // Days remaining until target date
    let daysLabel = null;
    let daysUrgent = false;
    let isOverdue = false;
    if (goal.targetDate) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const target = new Date(goal.targetDate + 'T00:00:00');
      const diff = Math.ceil((target - today) / (1000 * 60 * 60 * 24));
      if (diff === 0) { daysLabel = t('goals.dueToday'); daysUrgent = true; }
      else if (diff < 0) { daysLabel = t('goals.daysOverdue', { count: Math.abs(diff) }); daysUrgent = true; isOverdue = true; }
      else if (diff <= 7) { daysLabel = t('goals.daysLeft', { count: diff }); daysUrgent = true; }
      else { daysLabel = t('goals.daysLeft', { count: diff }); }
    }

    // Caution: goal is overdue or has at least one stalled child project
    // Per-goal opt-out: hideStalled suppresses the stalled contribution to the
    // caution indicator (overdue-based caution is unaffected).
    const hasStalledProject = hasStalledChild(goal, projects, allTasks, recurringTasks, currentTimeMinutes);
    const showCaution = isOverdue || hasStalledProject;
    // All non-archived projects complete → offer one-click completion
    const nonArchivedProjects = projects.filter(p => p.status !== 'archived');
    const allProjectsDone = nonArchivedProjects.length > 0 && progress >= 1;
    const isCompleted = goal.status === 'completed';

    return (
      <div
        ref={ref}
        className={`rounded-xl overflow-hidden border-2 w-full ${
          darkMode ? 'border-gray-600' : 'border-stone-200'
        }`}
        style={{ opacity: isCompleted ? 0.45 : 1, borderTopColor: 'transparent', borderLeftColor: 'transparent', borderRightColor: 'transparent' }}
      >
        {/* Colored header */}
        <div className={`${goalColor} px-3 py-2.5 flex items-center gap-2`}>
          <span className="flex-1 text-white font-semibold text-sm leading-tight truncate">
            {goal.title}
          </span>
          {noteLink && (
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); if (!noteLink.missing) openInObsidian?.(noteLink.name); }}
              className={`flex-shrink-0 ${noteLink.missing ? 'text-amber-200' : 'text-white/70 hover:text-white'}`}
              title={noteLink.missing ? `Obsidian note missing: ${noteLink.name}` : `Open "${noteLink.name}" in Obsidian`}
              aria-label={noteLink.missing ? 'Obsidian note missing' : 'Open goal note in Obsidian'}
            >
              {noteLink.missing ? <AlertTriangle size={12} /> : <BookOpen size={12} />}
            </button>
          )}
          {(goal.source_app === 'app.lifeglance' || goal.synced_to_lifeglance) && (
            <span title={t('goals.linkedWithLifeGlance')} className="flex-shrink-0 text-white/70">
              <Link2 size={12} />
            </span>
          )}
          <button
            onClick={onEdit}
            className="flex-shrink-0 text-white/70 hover:text-white transition-colors p-0.5 rounded"
            aria-label={t('goals.editGoal')}
          >
            <Edit2 size={13} />
          </button>
        </div>

        {/* Body */}
        <div
          className={`px-3 py-2 flex flex-col gap-2 ${
            darkMode ? 'bg-gray-800' : 'bg-white'
          }`}
        >
          {/* Area badge */}
          {area && (
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${area.color || 'bg-blue-500'}`} />
              <span className={`text-[11px] font-medium ${textSecondary} truncate`}>
                {area.name || t('goals.untitledArea')}
              </span>
            </div>
          )}

          {/* The goal's wish, whole: it is the reason, and a cut reason is no reason */}
          {wish && (
            <div className="flex items-start gap-1.5 min-w-0" data-goal-why={goal.id} aria-label={`${t('goals.wish')}: ${wish.text}`}>
              <Compass size={12} className={`flex-shrink-0 mt-[3px] ${darkMode ? 'text-amber-300' : 'text-amber-600'}`} aria-hidden="true" />
              <span className={`font-brand italic text-[13px] leading-snug min-w-0 break-words ${textPrimary}`}>{wish.text}</span>
            </div>
          )}

          {/* Target date + caution, or Completed label */}
          {isCompleted ? (
            <p className="text-xs text-emerald-500">{t('common.completed')}</p>
          ) : (daysLabel || showCaution || allProjectsDone) ? (
            <div className="flex items-center gap-1.5">
              {daysLabel && (
                <>
                  <Calendar size={12} className={daysUrgent ? 'text-amber-500' : textSecondary} />
                  <span className={`text-xs font-medium ${daysUrgent ? 'text-amber-500' : textSecondary}`}>
                    {daysLabel}
                  </span>
                </>
              )}
              {showCaution && !allProjectsDone && (
                <AlertTriangle size={12} className="text-amber-500 ml-auto flex-shrink-0" />
              )}
              {allProjectsDone && (
                <button
                  onClick={() => updateGoal(goal.id, { status: 'completed' })}
                  className="ml-auto flex-shrink-0 text-emerald-500 hover:text-emerald-400 transition-colors"
                  aria-label={t('goals.markGoalComplete')}
                >
                  <CircleCheckBig size={13} />
                </button>
              )}
            </div>
          ) : null}

          {/* Notes: the goal's description, formatted and editable in place
              (#2076). The header above already names a linked note. */}
          <GoalNotes key={goal.id} goal={goal} showLabel={false} />

          {/* Progress */}
          <GoalProgress progress={progress} color={goalColor} />

          {/* Project count + percentage, or empty state */}
          {projects.length === 0 && !compactEmpty ? (
            <div className="flex flex-col items-center gap-1.5 py-2">
              <FolderOpen size={18} className={`${textSecondary} opacity-50`} />
              <span className={`text-xs ${textSecondary} opacity-60`}>{t('goals.noProjectsYet')}</span>
              {onNewProject && (
                <button
                  type="button"
                  onClick={onNewProject}
                  className="flex items-center gap-1 text-xs text-emerald-500 hover:text-emerald-600 transition-colors"
                >
                  <Layers size={11} /> {t('common.addProject')}
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className={`text-xs ${textSecondary}`}>
                  {t('goals.projectCount', { count: projects.length })}
                </span>
                {onNewProject && (
                  <button
                    type="button"
                    onClick={onNewProject}
                    className={`flex items-center gap-0.5 text-xs ${textSecondary} opacity-60 hover:opacity-100 transition-opacity`}
                  >
                    <Plus size={10} /> {t('common.add')}
                  </button>
                )}
              </div>
              <span className={`text-xs font-medium ${progress >= 1 ? 'text-green-500' : textSecondary}`}>
                {Math.round(progress * 100)}%
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }
);

GoalCard.displayName = 'GoalCard';

export default GoalCard;
