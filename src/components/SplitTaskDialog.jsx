import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Minus, Plus, Split, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { DurationField } from './TaskTimeFields.jsx';
import { stripWikilinks } from '../utils/taskUtils.js';
import { formatDuration } from '../utils/formatDuration.js';
import { keyboardSheet } from '../utils/keyboardInset.js';
import { MAX_PARTS, MIN_PARTS, splitMinutes } from '../utils/splitTask.js';
import useBackClose, { ABOVE_EDITORS } from '../hooks/useBackClose.js';

const SPLIT_SHEET = keyboardSheet('90dvh');

/**
 * "Split…" (#2666): how many parts, how long each is, and which part each
 * subtask goes to. A sheet on a phone, a small dialog elsewhere. It only asks;
 * hooks/useSplitTask.js writes. A new number of parts shares the task's time
 * out again.
 */
export function SplitTaskPrompt({ task, onConfirm, onCancel, isMobile, darkMode, cardBg, borderClass, textPrimary, textSecondary, hoverBg }) {
  const { t } = useTranslation();
  const [parts, setParts] = useState(() => splitMinutes(task.duration, MIN_PARTS));
  const [subtaskParts, setSubtaskParts] = useState({});
  const boxRef = useRef(null);
  const answered = useRef(false);
  useEffect(() => { boxRef.current?.focus(); }, []);
  // The editor's own back entry: a split from the editor takes it over as the
  // editor closes. With one of its own, the editor's was popped a tick later
  // and that closed this dialog.
  useBackClose({ open: !!isMobile, key: 'dgTaskEditor', onClose: onCancel, coveredBy: ABOVE_EDITORS });

  const count = parts.length;
  const setCount = (next) => { if (next >= MIN_PARTS && next <= MAX_PARTS) setParts(splitMinutes(task.duration, next)); };
  const subtasks = task.subtasks || [];
  const partFor = (id) => Math.min(subtaskParts[id] || 1, count);
  const confirm = () => {
    if (answered.current) return;
    answered.current = true;
    onConfirm({ parts, subtaskParts: Object.fromEntries(subtasks.map((s) => [s.id, partFor(s.id)])) });
  };
  const field = `px-2 py-1.5 rounded-lg border ${borderClass} ${darkMode ? 'bg-gray-700 text-white' : 'bg-white text-stone-900'} text-sm focus:outline-none focus:ring-2 focus:ring-blue-500`;
  const step = `p-2 rounded-lg border ${borderClass} ${hoverBg} ${textPrimary} disabled:opacity-40`;
  const heading = `text-sm font-medium ${textPrimary}`;

  return (
    <div
      className={`fixed inset-0 bg-black/50 flex justify-center z-[80] ${isMobile ? 'items-end' : 'items-center'}`}
      style={isMobile ? SPLIT_SHEET.overlay : undefined}
      onClick={onCancel}
      data-split-dialog
    >
      <form
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="split-task-title"
        className={`sheet-scroll ${cardBg} ${borderClass} border shadow-xl w-full overflow-y-auto focus:outline-none ${isMobile
          ? 'rounded-t-2xl max-w-none pb-[env(safe-area-inset-bottom,0px)]'
          : 'rounded-lg max-w-md mx-4 max-h-[85vh]'}`}
        style={isMobile ? SPLIT_SHEET.sheet : undefined}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); confirm(); }}
        onKeyDown={(e) => {
          // The planner's own keys (views, undo, Escape) are not this dialog's.
          e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
          else if (e.key === 'Enter' && e.target === boxRef.current) { e.preventDefault(); confirm(); }
        }}
      >
        <div className={`sheet-head flex items-center gap-3 p-4 short:py-2 border-b ${borderClass} ${cardBg}`}>
          <Split size={20} className={`flex-shrink-0 ${textSecondary}`} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h3 id="split-task-title" className={`text-base font-semibold ${textPrimary}`}>{t('split.title')}</h3>
            <p className={`text-sm ${textSecondary} truncate`}>{stripWikilinks(task.title || '')}</p>
          </div>
          <button type="button" onClick={onCancel} aria-label={t('common.close')} className={`p-2 rounded-lg ${hoverBg} ${textSecondary}`}><X size={18} /></button>
        </div>
        <div className="p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <span id="split-count-label" className={heading}>{t('split.parts')}</span>
            <div className="flex items-center gap-2" role="group" aria-labelledby="split-count-label">
              <button type="button" data-split-fewer disabled={count <= MIN_PARTS} onClick={() => setCount(count - 1)} aria-label={t('split.fewer')} className={step}><Minus size={16} /></button>
              <span data-split-count aria-live="polite" className={`w-6 text-center text-base font-semibold ${textPrimary}`}>{count}</span>
              <button type="button" data-split-more disabled={count >= MAX_PARTS} onClick={() => setCount(count + 1)} aria-label={t('split.more')} className={step}><Plus size={16} /></button>
            </div>
          </div>
          <div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2">
              {parts.map((minutes, i) => (
                <div key={i} data-split-part={i + 1} role="group" aria-label={t('split.part', { number: i + 1 })} className="flex items-center justify-between gap-2 min-w-0">
                  <span className={`text-sm whitespace-nowrap ${textSecondary}`}>{t('split.part', { number: i + 1 })}</span>
                  <DurationField
                    value={minutes}
                    onChange={(value) => setParts((prev) => prev.map((m, at) => (at === i ? value : m)))}
                    className={`${field} min-w-0 w-24`}
                  />
                </div>
              ))}
            </div>
            <p data-split-total className={`text-xs mt-2 ${textSecondary}`}>{t('split.total', { duration: formatDuration(parts.reduce((a, b) => a + b, 0), t) })}</p>
          </div>
          {subtasks.length > 0 && (
            <div className="space-y-2">
              <span className={heading}>{t('split.subtasks')}</span>
              {subtasks.map((subtask) => (
                <div key={subtask.id} className="flex items-center gap-2">
                  {subtask.completed && <Check size={14} className={`flex-shrink-0 ${textSecondary}`} aria-hidden="true" />}
                  <span className={`flex-1 min-w-0 text-sm break-words ${subtask.completed ? `line-through ${textSecondary}` : textPrimary}`}>{subtask.title}</span>
                  <select
                    data-split-subtask={subtask.id}
                    value={partFor(subtask.id)}
                    onChange={(e) => setSubtaskParts((prev) => ({ ...prev, [subtask.id]: Number(e.target.value) }))}
                    aria-label={t('split.subtaskPart', { title: subtask.title })}
                    className={`${field} flex-shrink-0`}
                  >
                    {parts.map((_, i) => <option key={i} value={i + 1}>{t('split.part', { number: i + 1 })}</option>)}
                  </select>
                </div>
              ))}
            </div>
          )}
          <p className={`text-xs ${textSecondary}`}>{t('split.hint')}</p>
          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" onClick={onCancel} className={`px-3 py-2 text-sm rounded-lg ${hoverBg} ${textSecondary}`}>{t('common.cancel')}</button>
            <button type="submit" data-split-confirm className="px-4 py-2 text-sm rounded-lg font-medium bg-blue-600 hover:bg-blue-700 text-white">{t('split.confirm')}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

export default function SplitTaskDialog() {
  const ctx = useDayPlannerCtx();
  const split = ctx.splitTask;
  if (!split?.task) return null;
  const dialog = (
    <SplitTaskPrompt
      key={split.task.id}
      task={split.task}
      onConfirm={split.confirm}
      onCancel={split.close}
      isMobile={ctx.isMobile}
      darkMode={ctx.darkMode}
      cardBg={ctx.cardBg}
      borderClass={ctx.borderClass}
      textPrimary={ctx.textPrimary}
      textSecondary={ctx.textSecondary}
      hoverBg={ctx.hoverBg}
    />
  );
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}

/** "Split…" in the task editor: saves what was typed there first. */
export function SplitFromEditorButton({ className = '' }) {
  const { t } = useTranslation();
  const { splitTask } = useDayPlannerCtx();
  if (!splitTask?.canSplitFromEditor) return null;
  return (
    <button type="button" data-editor-split onClick={splitTask.openFromEditor} className={className}>
      <Split size={16} aria-hidden="true" />
      {t('split.action')}
    </button>
  );
}
