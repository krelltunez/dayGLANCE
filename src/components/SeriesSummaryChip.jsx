import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Repeat } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { getProjectColor } from '../utils/colorUtils.js';
import { renderTitle } from '../utils/textFormatting.jsx';
import { stripWikilinks } from '../utils/taskUtils.js';

// One chip for a repeating project's all-day tasks on one day, in place of a
// chip per task (the project's setting "On the calendar: One chip a day",
// utils/calendarFilter.js seriesSummaries). It shows the project and how many
// of the day's tasks are done; pressed, it lists them to tick or open. Once
// every one is done it stays, dimmed with a check, so the day reads as done.
//
// The list is drawn in a portal, fixed beside the chip, so the all-day strips
// that clip their overflow do not cut it off.

const POPOVER_W = 260;

export default function SeriesSummaryChip({ summary, compact = false, className = '' }) {
  const { t } = useTranslation();
  const { darkMode, toggleComplete, openMobileEditTask } = useDayPlannerCtx() ?? {};
  const { goals } = useFeaturesCtx() ?? {};
  const [anchor, setAnchor] = useState(null);
  const buttonRef = useRef(null);
  const popoverRef = useRef(null);
  const { project, tasks, done, total, projectId } = summary;
  const allDone = total > 0 && done === total;
  const title = stripWikilinks(project?.title || '');
  // The project's colour as its card has it: its own, else its goal's.
  const color = getProjectColor(project, (goals || []).find((g) => g.id === project?.goalId));

  useEffect(() => {
    if (!anchor) return undefined;
    const onDown = (e) => {
      if (popoverRef.current?.contains(e.target) || buttonRef.current?.contains(e.target)) return;
      setAnchor(null);
    };
    const onKey = (e) => { if (e.key === 'Escape') setAnchor(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anchor]);

  const toggle = (e) => {
    e.stopPropagation();
    if (anchor) { setAnchor(null); return; }
    const r = e.currentTarget.getBoundingClientRect();
    setAnchor({ left: r.left, top: r.top, bottom: r.bottom });
  };

  const placement = () => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : POPOVER_W + 16;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
    const width = Math.min(POPOVER_W, vw - 16);
    const left = Math.max(8, Math.min(anchor.left, vw - width - 8));
    // Below the chip, or above it when the chip sits in the lower half.
    return anchor.bottom > vh / 2
      ? { left, width, bottom: vh - anchor.top + 4, maxHeight: anchor.top - 12 }
      : { left, width, top: anchor.bottom + 4, maxHeight: vh - anchor.bottom - 12 };
  };

  const label = t('goals.seriesSummaryLabel', { title, done, total });

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-series-summary={projectId}
        data-series-summary-done={allDone ? 'true' : undefined}
        aria-label={label}
        aria-expanded={!!anchor}
        title={label}
        onClick={toggle}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className={`${color} inline-flex items-center gap-1 max-w-full rounded-full text-white font-medium ${compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'} ${allDone ? 'opacity-60' : 'hover:opacity-90'} transition-opacity ${className}`}
      >
        {allDone
          ? <Check size={compact ? 10 : 12} strokeWidth={3} className="flex-shrink-0" aria-hidden="true" />
          : <Repeat size={compact ? 10 : 12} className="flex-shrink-0" aria-hidden="true" />}
        <span className="truncate min-w-0">{title}</span>
        <span className="flex-shrink-0 tabular-nums opacity-90">{done}/{total}</span>
      </button>
      {anchor && typeof document !== 'undefined' && createPortal(
        <div
          ref={popoverRef}
          data-series-summary-list={projectId}
          role="dialog"
          aria-label={title}
          className={`fixed z-[70] overflow-y-auto rounded-xl border shadow-xl p-2 ${darkMode ? 'bg-gray-800 border-gray-700' : 'bg-white border-stone-200'}`}
          style={placement()}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2 px-1 pb-1.5">
            <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${color}`} />
            <span className={`text-xs font-semibold truncate flex-1 ${darkMode ? 'text-gray-200' : 'text-stone-800'}`}>{title}</span>
            <span className={`text-xs tabular-nums ${darkMode ? 'text-gray-400' : 'text-stone-500'}`}>{done}/{total}</span>
          </div>
          <ul className="space-y-0.5">
            {tasks.map((task) => (
              <li key={task.id} data-series-summary-row={task.id} className={`flex items-center gap-2 rounded-lg px-1 py-1 ${darkMode ? 'hover:bg-gray-700/60' : 'hover:bg-stone-100'}`}>
                <button
                  type="button"
                  aria-label={task.completed ? t('goals.seriesSummaryUntick', { title: stripWikilinks(task.title || '') }) : t('goals.seriesSummaryTick', { title: stripWikilinks(task.title || '') })}
                  aria-pressed={!!task.completed}
                  onClick={() => toggleComplete?.(task.id)}
                  className={`w-4 h-4 rounded border-2 flex-shrink-0 flex items-center justify-center ${task.completed ? `${color} border-transparent text-white` : (darkMode ? 'border-gray-500' : 'border-stone-400')}`}
                >
                  {task.completed && <Check size={10} strokeWidth={3} />}
                </button>
                <button
                  type="button"
                  onClick={() => { setAnchor(null); openMobileEditTask?.(task, false); }}
                  className={`flex-1 min-w-0 text-left text-sm truncate ${task.completed ? 'line-through opacity-60' : ''} ${darkMode ? 'text-gray-100' : 'text-stone-800'}`}
                  title={stripWikilinks(task.title || '')}
                >
                  {renderTitle(task.title)}
                </button>
              </li>
            ))}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
