import React from 'react';
import { useTranslation } from 'react-i18next';

/** The "Busy time" switch of the frame forms (utils/busyFrames.js). */
export default function BusyFrameSwitch({ busy, onChange, darkMode, textPrimary, textSecondary }) {
  const { t } = useTranslation();
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <div className="relative flex-shrink-0 mt-0.5">
        <input type="checkbox" data-frame-busy-switch checked={busy} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
        <div className={`w-10 h-5 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 ${busy ? 'bg-blue-600' : darkMode ? 'bg-gray-700' : 'bg-stone-300'}`} />
        <div className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full transition-transform ${busy ? 'translate-x-5' : ''}`} />
      </div>
      <span className="min-w-0">
        <span className={`text-sm block ${textPrimary}`}>{t('frames.busyTime')}</span>
        <span className={`text-xs block ${textSecondary}`}>{t('frames.busyHint')}</span>
      </span>
    </label>
  );
}
