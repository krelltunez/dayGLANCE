import React from 'react';
import { Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDuration } from '../utils/formatDuration.js';

/**
 * GLANCE's "now" line: how much free time there is, or, inside a busy frame,
 * until when the time is taken. One copy for the desktop sidebar and the phone.
 *
 * @param {object} props.marker    utils/todayAgenda.js buildAgendaNowMarker
 * @param {Function} [props.onNudge] asks for a suggestion; absent, no button
 */
export default function GlanceNowMarker({ marker, formatTime, onNudge = null, className = 'py-2.5' }) {
  const { t } = useTranslation();
  const { gapMinutes, nowTimeStr, busyUntil, inboxCount, showNudge } = marker;
  const time = formatTime(nowTimeStr);
  return (
    <div data-glance-now={busyUntil ? 'busy' : 'free'} className={`flex gap-2.5 ${className}`}>
      <div className="w-1.5 rounded-full flex-shrink-0 bg-red-500" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-red-500">
          {busyUntil
            ? t('glance.busyUntilMessage', { time, until: formatTime(busyUntil) })
            : t('glance.freeTimeMessage', { time, duration: formatDuration(gapMinutes, t) })}
        </div>
        {busyUntil ? null : gapMinutes < 30 ? (
          <div className="text-xs italic text-red-500 mt-0.5">{t('app.getReadyToBeProductive')}</div>
        ) : inboxCount > 0 ? (
          <div className="flex items-center gap-1.5 mt-0.5">
            <span className="text-xs italic text-red-500">{t('app.maybeTackleInbox')}</span>
            {showNudge && onNudge && (
              <button onClick={onNudge} className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-teal-500/20 hover:bg-teal-500/30 text-teal-600 dark:text-teal-400 transition-colors">
                <Sparkles size={9} />AI
              </button>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
