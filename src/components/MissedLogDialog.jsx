import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { missedTarget } from '../missedLog/core.js';
import { stripWikilinks } from '../utils/taskUtils.js';
import { keyboardSheet } from '../utils/keyboardInset.js';

// The phone sheet sits on the soft keyboard rather than under it: the field
// is focused as the sheet opens, so the keyboard is always up with it, and
// the Android shell does not resize the page for the keyboard
// (utils/keyboardInset.js). Without this the field and both buttons were
// behind the keyboard.
const MISSED_SHEET = keyboardSheet('100dvh');

// The reason prompt of Log as missed (docs/missed-tasks-log.md): one line,
// "Why? (optional)". Enter logs, with or without text; Escape cancels and
// changes nothing. A small sheet on a phone, a small dialog elsewhere. The
// action itself is useMissedLog's: this only asks. For a task that is a line
// in the Obsidian vault (`vaultLine`) the hint says the line is cancelled.
// Whichever it is, the hint says the day still shows it. A one-off task also
// gets "Log and reschedule" (#2667): `onConfirm(reason, { reschedule: true })`.
// Enter is always the plain Log.
export function MissedLogPrompt({ task, kind = 'missed', vaultLine = false, onConfirm, onCancel, isMobile, darkMode, cardBg, borderClass, textPrimary, textSecondary, hoverBg }) {
  const { t, i18n } = useTranslation();
  const [reason, setReason] = useState('');
  const inputRef = useRef(null);
  // Once: Enter held down, or pressed twice before the prompt has closed,
  // is one answer.
  const answered = useRef(false);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const target = missedTarget(task);
  if (!target) return null;
  const day = new Date(`${target.date}T12:00:00`).toLocaleDateString(i18n.resolvedLanguage || i18n.language || undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const title = kind === 'skip' ? t('missedLog.skipTitle') : t('missedLog.title');
  const confirm = (reschedule = false) => {
    if (answered.current) return;
    answered.current = true;
    onConfirm(reason, { reschedule });
  };
  return (
    // z-[110]: above everything it opens from: the planner, the task editor,
    // and JOBO's Check (z-[100]), whose Skip opens it. Below the toast.
    <div
      className={`fixed inset-0 bg-black/50 flex justify-center z-[110] ${isMobile ? 'items-end' : 'items-center'}`}
      style={isMobile ? MISSED_SHEET.overlay : undefined}
      onClick={onCancel}
      data-missed-log-dialog
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="missed-log-title"
        className={`${cardBg} ${borderClass} border shadow-xl w-full p-5 space-y-3 ${isMobile
          ? 'rounded-t-2xl max-w-none overflow-y-auto pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]'
          : 'rounded-lg max-w-sm mx-4'}`}
        style={isMobile ? MISSED_SHEET.sheet : undefined}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-full ${darkMode ? 'bg-red-900/30' : 'bg-red-100'}`}>
            <XCircle size={20} className={darkMode ? 'text-red-400' : 'text-red-600'} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 id="missed-log-title" className={`text-base font-semibold ${textPrimary}`}>{title}</h3>
            <p className={`text-sm ${textSecondary} truncate`}>{stripWikilinks(task.title || '')}</p>
          </div>
        </div>
        <input
          ref={inputRef}
          type="text"
          value={reason}
          data-missed-log-reason
          onChange={(e) => setReason(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); confirm(); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); }
          }}
          placeholder={t('missedLog.reasonPlaceholder')}
          aria-label={t('missedLog.reasonPlaceholder')}
          className={`w-full px-3 py-2 rounded-lg border ${borderClass} ${darkMode ? 'bg-gray-800 text-gray-100' : 'bg-white text-gray-900'} text-base focus:outline-none focus:ring-2 focus:ring-blue-500`}
        />
        <div className={`text-xs space-y-1 ${textSecondary}`}>
          <p>{t(target.kind === 'occurrence' ? 'missedLog.hintOccurrence' : vaultLine ? 'missedLog.hintVaultTask' : 'missedLog.hintTask', { day })}</p>
          <p>{t('missedLog.hintStays')}</p>
        </div>
        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" onClick={onCancel} className={`px-3 py-2 text-sm rounded-lg ${hoverBg} ${textSecondary}`}>
            {t('common.cancel')}
          </button>
          {target.kind === 'task' && (
            <button type="button" data-missed-log-reschedule onClick={() => confirm(true)} className={`px-3 py-2 text-sm rounded-lg font-medium border ${borderClass} ${hoverBg} ${textPrimary}`}>
              {t('missedLog.confirmReschedule')}
            </button>
          )}
          <button type="button" data-missed-log-confirm onClick={() => confirm()} className="px-4 py-2 text-sm rounded-lg font-medium bg-blue-600 hover:bg-blue-700 text-white">
            {t('missedLog.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function MissedLogDialog() {
  const ctx = useDayPlannerCtx();
  const prompt = ctx.missedLog?.prompt;
  if (!prompt) return null;
  // On the body, as the Check is: the app shell is a stacking context of its
  // own, so inside it no z-index would put the prompt over the Check.
  const dialog = (
    <MissedLogPrompt
      task={prompt.task}
      kind={prompt.kind}
      vaultLine={!!ctx.missedLog.hasVaultLine?.(prompt.task)}
      onConfirm={(reason, options) => ctx.missedLog.confirmLogMissed(reason, options)}
      onCancel={() => ctx.missedLog.closeLogMissed()}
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
