import React from 'react';
import { Loader, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { isTrayMode } from '../utils/trayMode.js';

/**
 * The tray's hand-off: the reason prompt and the note write have one home,
 * the main window, as Reschedule does (openMainAt). Only what identifies the
 * task travels; the main window logs the task as it stands there.
 */
export function logMissedHandoff(task) {
  return {
    action: 'log-missed',
    task: {
      id: task.id, title: task.title, date: task.date ?? null, deadline: task.deadline ?? null,
      recurringTemplateId: task.recurringTemplateId ?? null,
    },
  };
}

/**
 * Log as missed on a row (docs/missed-tasks-log.md): Overdue, today's agenda.
 * Shown only where the action is offered; while the action is held for the
 * notes to load, the row says "Logging…" and a press takes it back.
 */
export default function LogMissedButton({ task, className = '', iconSize = 14 }) {
  const { t } = useTranslation();
  const { missedLog } = useDayPlannerCtx();
  if (!missedLog || !task || !missedLog.canLogMissed(task)) return null;
  const held = missedLog.isMissedHeld(task);
  const label = held ? t('missedLog.logging') : t('missedLog.action');
  return (
    <button
      type="button"
      data-log-missed={task.id}
      data-log-missed-held={held ? '' : undefined}
      onClick={(e) => {
        e.stopPropagation();
        if (held) { missedLog.cancelHeldMissed(task); return; }
        if (isTrayMode) { window.electronAPI?.openMainAt?.(logMissedHandoff(task)); return; }
        missedLog.openLogMissed(task);
      }}
      className={className}
      title={held ? `${label} · ${t('missedLog.cancelHeld')}` : label}
      aria-label={held ? `${label} · ${t('missedLog.cancelHeld')}` : label}
    >
      {held ? <Loader size={iconSize} className="animate-spin" aria-hidden="true" /> : <XCircle size={iconSize} aria-hidden="true" />}
    </button>
  );
}
