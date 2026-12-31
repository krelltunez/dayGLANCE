import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BatteryMedium, Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ENERGY_MAX, ENERGY_MIN, isEnergyValue } from '@glance-apps/dayglance-vault';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { dateToString } from '../utils/taskUtils.js';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { keyboardSheet } from '../utils/keyboardInset.js';
import useBackClose from '../hooks/useBackClose.js';
import EnergySlider, { stepEnergy } from './EnergySlider.jsx';

// The phone sheet sits on the soft keyboard, which comes up only when the number
// itself is tapped (utils/keyboardInset.js).
const SHEET = keyboardSheet('100dvh');

/** What was typed, as a score: a whole number from 0 to 100, or null. */
export const parseEnergy = (text) => {
  const s = String(text ?? '').trim();
  return /^\d{1,3}$/.test(s) && isEnergyValue(Number(s)) ? Number(s) : null;
};

// Today's Energy score: swiped to, stepped by one, or typed. The field has the
// focus on the desktop, where a keyboard is at hand; on a phone the slider has
// it, so no keyboard comes up over a number that is mostly a guess. It is about
// today alone: the day is the one it opened on, so a value entered as midnight
// passes is still that day's.
function EnergyEntry({ onClose }) {
  const { t } = useTranslation();
  const { isMobile, darkMode, cardBg, borderClass, textPrimary, textSecondary, hoverBg } = useDayPlannerCtx();
  const { energyFor, setEnergy } = useFeaturesCtx();
  const [dateStr] = useState(() => dateToString(new Date()));
  const current = energyFor(dateStr)?.value ?? null;
  const [text, setText] = useState(current === null ? '' : String(current));
  const inputRef = useRef(null);
  const sliderRef = useRef(null);
  const [startsOnSlider] = useState(!!isMobile);
  useEffect(() => {
    if (startsOnSlider) { sliderRef.current?.focus({ preventScroll: true }); return; }
    inputRef.current?.focus();
    inputRef.current?.select?.();
  }, [startsOnSlider]);
  useBackClose({ open: !!isMobile, key: 'dgEnergy', onClose });

  const value = parseEnergy(text);
  const invalid = text.trim() !== '' && value === null;
  const setValue = (next) => setText(next === null ? '' : String(next));
  const saveOnEnter = (e) => { if (e.key === 'Enter' && !e.nativeEvent?.isComposing) { e.preventDefault(); save(); } };
  const stepButton = (by, label, Icon) => (
    <button
      type="button"
      onClick={() => setValue(stepEnergy(value, by))}
      disabled={value === (by < 0 ? ENERGY_MIN : ENERGY_MAX)}
      aria-label={label}
      title={label}
      data-energy-step={by}
      className={`flex-shrink-0 w-11 h-11 flex items-center justify-center rounded-full border ${borderClass} ${hoverBg} ${textPrimary} disabled:opacity-40`}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
  const save = () => {
    if (value === null) return;
    setEnergy(dateStr, value);
    onClose();
  };

  return (
    <div
      className={`fixed inset-0 bg-black/50 flex justify-center z-[70] ${isMobile ? 'items-end' : 'items-center'}`}
      style={isMobile ? SHEET.overlay : undefined}
      onClick={onClose}
      data-energy-dialog
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="energy-dialog-title"
        className={`${cardBg} ${borderClass} border shadow-xl w-full p-5 space-y-3 ${isMobile
          ? 'rounded-t-2xl max-w-none overflow-y-auto pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]'
          : 'rounded-lg max-w-xs mx-4'}`}
        style={isMobile ? SHEET.sheet : undefined}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}
      >
        <div className="flex items-center gap-3">
          <BatteryMedium size={20} className={`${textSecondary} flex-shrink-0`} aria-hidden="true" />
          <div className="min-w-0">
            <h3 id="energy-dialog-title" className={`text-base font-semibold ${textPrimary}`}>{t('energyScore.title')}</h3>
            <p className={`text-sm ${textSecondary}`}>
              {formatLocalizedDate(new Date(`${dateStr}T12:00:00`), { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-center gap-4">
          {stepButton(-1, t('energyScore.lower'), Minus)}
          <input
            ref={inputRef}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={3}
            placeholder="–"
            value={text}
            data-energy-input
            onChange={(e) => setText(e.target.value)}
            onFocus={(e) => e.target.select?.()}
            onKeyDown={saveOnEnter}
            aria-labelledby="energy-dialog-title"
            aria-describedby="energy-dialog-hint"
            aria-invalid={invalid}
            className={`w-24 px-2 py-1 rounded-lg border text-center tabular-nums ${invalid ? 'border-red-500' : borderClass} ${darkMode ? 'bg-gray-800 text-gray-100' : 'bg-white text-gray-900'} text-3xl font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500`}
          />
          {stepButton(1, t('energyScore.raise'), Plus)}
        </div>
        <EnergySlider
          value={value}
          onChange={setValue}
          inputRef={sliderRef}
          trackClass={darkMode ? 'bg-gray-700' : 'bg-stone-200'}
          onKeyDown={saveOnEnter}
          aria-labelledby="energy-dialog-title"
          aria-describedby="energy-dialog-hint"
        />
        <p id="energy-dialog-hint" className={`text-xs ${invalid ? 'text-red-500' : textSecondary}`}>
          {t('energyScore.hint', { min: ENERGY_MIN, max: ENERGY_MAX })}
        </p>
        <div className="flex flex-wrap gap-2 justify-end">
          {current !== null && (
            <button type="button" data-energy-clear onClick={() => { setEnergy(dateStr, null); onClose(); }} className={`px-3 py-2 text-sm rounded-lg mr-auto ${hoverBg} ${textSecondary}`}>
              {t('common.clear')}
            </button>
          )}
          <button type="button" onClick={onClose} className={`px-3 py-2 text-sm rounded-lg ${hoverBg} ${textSecondary}`}>
            {t('common.cancel')}
          </button>
          <button type="button" data-energy-save disabled={value === null} onClick={save} className="px-4 py-2 text-sm rounded-lg font-medium bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50">
            {t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function EnergyDialog() {
  const { showEnergyDialog, setShowEnergyDialog } = useFeaturesCtx();
  if (!showEnergyDialog) return null;
  const entry = <EnergyEntry onClose={() => setShowEnergyDialog(false)} />;
  return typeof document === 'undefined' ? entry : createPortal(entry, document.body);
}
