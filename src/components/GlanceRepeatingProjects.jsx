import React, { useState } from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getProjectColor, TAILWIND_TO_HEX } from '../utils/colorUtils.js';
import { stripWikilinks } from '../utils/taskUtils.js';
import { SeriesTaskRow } from './projects/RecurringSeriesRow.jsx';

// GLANCE's "Repeating projects": today's tasks of every repeating project the
// agenda leaves out (set to one chip a day or not shown on the calendar,
// utils/calendarFilter.js), one line per project with what is done, opening
// to its tasks drawn as the project card draws them (SeriesTaskRow).
//
// It reads like the Routines row: GLANCE shows what is left, so a project
// done for the day leaves, and once all are done one quiet line stays. A
// project open in place stays until it is closed, so the last tick does not
// pull the list from under the finger. With none today it draws nothing.

export default function GlanceRepeatingProjects({
  summaries, isDesktop = false, borderClass = '', textSecondary = '', darkMode = false,
  goals = [], recurringTasks = [], onToggle, openTask,
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => new Set());
  if (!summaries?.length) return null;

  const title = t('glance.repeatingProjects');
  const frame = isDesktop ? `rounded-lg border ${borderClass} p-3` : `mt-3 pt-3 border-t ${borderClass}`;
  const left = summaries.filter((s) => s.done < s.total || open.has(s.projectId));

  if (left.length === 0) {
    return (
      <div
        data-glance-repeating-all-done
        className={`flex items-center gap-2 ${isDesktop ? `rounded-lg border ${borderClass} px-3 py-2` : `mt-3 pt-3 border-t ${borderClass}`}`}
      >
        <span className={`text-xs font-semibold uppercase tracking-wide ${textSecondary}`}>{title}</span>
        <span className={`flex items-center gap-1 text-xs ${textSecondary}`}>
          <Check size={12} className="text-teal-500" aria-hidden="true" />
          {t('routines.allDone')}
        </span>
      </div>
    );
  }

  const toggleOpen = (id) => setOpen((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const recurrenceOf = (task) => recurringTasks.find((x) => x.id === task.recurringTemplateId)?.recurrence;

  return (
    <div data-glance-repeating className={frame}>
      <div className={`text-xs font-semibold uppercase tracking-wide mb-2 ${textSecondary}`}>{title}</div>
      <div className="space-y-1">
        {left.map((summary) => {
          const { project, projectId, tasks, done, total } = summary;
          const name = stripWikilinks(project?.title || '');
          const color = getProjectColor(project, goals.find((g) => g.id === project?.goalId));
          const hex = TAILWIND_TO_HEX[color] || '#3b82f6';
          const isOpen = open.has(projectId);
          const Chevron = isOpen ? ChevronDown : ChevronRight;
          return (
            <div key={projectId} data-glance-repeating-project={projectId}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={t('goals.seriesSummaryLabel', { title: name, done, total })}
                onClick={() => toggleOpen(projectId)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-opacity ${isDesktop ? 'hover:opacity-80' : 'active:opacity-70'} ${darkMode ? 'bg-white/5' : 'bg-stone-50'}`}
              >
                <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${color}`} aria-hidden="true" />
                <span className={`text-sm font-medium min-w-0 flex-1 truncate ${darkMode ? 'text-gray-200' : 'text-stone-800'}`}>{name}</span>
                <span className={`text-xs tabular-nums flex-shrink-0 ${textSecondary}`}>{done}/{total}</span>
                <Chevron size={14} className={`flex-shrink-0 ${textSecondary}`} aria-hidden="true" />
              </button>
              {isOpen && (
                <div className="mt-1 ml-1 space-y-0.5">
                  {tasks.map((task) => (
                    <SeriesTaskRow
                      key={task.id}
                      data-glance-repeating-row={task.id}
                      instance={task}
                      recurrence={recurrenceOf(task)}
                      projectHex={hex}
                      wrapTitle
                      onToggle={onToggle}
                      openTask={openTask}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
