import React, { useState } from 'react';
import { CalendarCheck, Check, ChevronDown, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useSyncCtx } from '../context/SyncContext.jsx';
import { renderTitle } from '../utils/textFormatting.jsx';

/**
 * The task calendar's tasks with no date, at the foot of the Inbox (#2661;
 * hooks/useUndatedTasks.js). They can be read and ticked, and nothing else:
 * no drag, menu or editor, since the server holds them.
 */
const InboxUndatedBar = () => {
  const { t } = useTranslation();
  const { darkMode, textPrimary, textSecondary, hoverBg, borderClass } = useDayPlannerCtx();
  const { undatedTasks, undatedExpanded: expanded, setUndatedExpanded, toggleUndatedTask } = useSyncCtx();
  const [notesOpen, setNotesOpen] = useState(null);

  if (!undatedTasks?.length) return null;

  return (
    <div data-undated-tasks className={`border-t ${borderClass} mt-1 flex-shrink-0`}>
      <button
        onClick={() => setUndatedExpanded((v) => !v)}
        aria-expanded={expanded}
        className={`flex items-center gap-2 text-xs ${textSecondary} ${hoverBg} px-3 py-2 w-full transition-colors`}
      >
        <CalendarCheck size={13} className="flex-shrink-0" />
        <span className="font-medium text-left">{t('inbox.undatedCount', { count: undatedTasks.filter((task) => !task.completed).length })}</span>
        <ChevronDown
          size={13}
          className={`ml-auto flex-shrink-0 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>
      {expanded && (
        <div data-undated-list className={`pb-2 px-2 flex flex-col gap-0.5 max-h-[40vh] overflow-y-auto ${darkMode ? 'dark-scrollbar' : ''}`}>
          {undatedTasks.map((task) => (
            <div key={task.uid} data-undated-task={task.uid} className="flex items-start gap-2 px-2 py-1.5 rounded-lg min-w-0 flex-shrink-0">
              <button
                role="checkbox"
                aria-checked={!!task.completed}
                aria-label={task.title}
                onClick={() => toggleUndatedTask(task)}
                className={`mt-0.5 w-4 h-4 rounded border-2 flex-shrink-0 flex items-center justify-center transition-colors ${
                  task.completed ? 'bg-green-500 border-green-500 text-white' : darkMode ? 'border-gray-500' : 'border-stone-400'
                }`}
              >
                {task.completed && <Check size={10} strokeWidth={3} />}
              </button>
              <div className="flex-1 min-w-0">
                <div className={`text-sm break-words ${textPrimary} ${task.completed ? 'line-through opacity-60' : ''}`}>
                  {renderTitle(task.title)}
                </div>
                {task.notes && notesOpen === task.uid && (
                  <p className={`text-xs ${textSecondary} mt-1 whitespace-pre-wrap break-words`}>{task.notes}</p>
                )}
              </div>
              {task.notes && (
                <button
                  onClick={() => setNotesOpen((open) => (open === task.uid ? null : task.uid))}
                  aria-expanded={notesOpen === task.uid}
                  aria-label={t('task.notes')}
                  title={t('task.notes')}
                  className={`flex-shrink-0 p-0.5 rounded ${textSecondary} ${hoverBg}`}
                >
                  <FileText size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default InboxUndatedBar;
