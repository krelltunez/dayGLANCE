import React from 'react';
import { Pause, Target } from 'lucide-react';
import { useTranslation } from 'react-i18next';

// The way back to a focus session left for the calendar (#2629): paused, with
// the time it holds. It stands above the slot the toasts and the Refocus
// timeline pill share, and between the phone's two columns of round buttons
// (test/layout/returnToFocus.layout.js). Below the forms and dialogs.
export default function ReturnToFocusPill({ seconds, phase, isMobile = false, onReturn }) {
  const { t } = useTranslation();
  const time = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <div
      className="fixed left-1/2 -translate-x-1/2 z-40 pointer-events-auto w-max max-w-[calc(100vw-9.5rem)]"
      style={{ bottom: isMobile ? 'calc(8.75rem + env(safe-area-inset-bottom, 0px))' : '6rem' }}
    >
      <button
        type="button"
        data-return-to-focus
        onClick={onReturn}
        className={`flex items-center gap-2 max-w-full ${isMobile ? 'px-3' : 'px-4'} py-2.5 rounded-full shadow-lg text-sm font-medium text-white transition-colors ${
          phase === 'work' ? 'bg-blue-600 hover:bg-blue-700' : phase === 'longBreak' ? 'bg-purple-600 hover:bg-purple-700' : 'bg-green-700 hover:bg-green-800'
        }`}
      >
        <Target size={14} className="shrink-0" />
        <span className="truncate min-w-0">{t('focus.returnToFocus')}</span>
        {/* No room for it on a phone, where the words come first. */}
        {!isMobile && <Pause size={12} className="shrink-0 opacity-80" aria-hidden="true" />}
        <span className="shrink-0 tabular-nums">{time}</span>
      </button>
    </div>
  );
}
