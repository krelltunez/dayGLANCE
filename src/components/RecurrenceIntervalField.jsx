import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MAX_RECURRENCE_INTERVAL, RECURRENCE_UNITS, recurrenceInterval, recurrenceUnit, setRecurrenceEvery,
} from '../utils/recurrenceEngine.js';

const UNIT_KEYS = { day: 'recurrence.unitDays', week: 'recurrence.unitWeeks', month: 'recurrence.unitMonths', year: 'recurrence.unitYears' };

/**
 * "Every [3] [months]": the spacing the presets cannot say (quarterly, every
 * two months, every ten days). One row, shared by the task form's Repeat
 * popover and the series' own repeat dialog.
 *
 * It reflects whatever is selected, as the weekday grid does: a preset shows
 * as every 1 of its period, and changing the number keeps the preset's day.
 * Choosing a period with nothing selected starts a series from the task's
 * date. The rules are `setRecurrenceEvery` (packages/agenda-core); this
 * draws them.
 *
 * @param recurrence  the current pattern, or null
 * @param dateStr     the date a new pattern takes its day from
 * @param onChange    called with the new recurrence
 */
export default function RecurrenceIntervalField({
  recurrence, dateStr, onChange, darkMode = false, borderClass = '', textSecondary = '', className = '',
}) {
  const { t } = useTranslation();
  const unit = recurrenceUnit(recurrence);
  const every = recurrenceInterval(recurrence);
  // What is typed, which is briefly not a number ("" while replacing 3 by 6).
  const [draft, setDraft] = useState(String(every));
  useEffect(() => { setDraft(String(every)); }, [every, unit]);

  const field = `px-2 py-1 text-sm rounded-md border ${borderClass} focus:outline-none focus:ring-2 focus:ring-blue-500 ${
    darkMode ? 'bg-gray-700 text-gray-100' : 'bg-white text-stone-900'
  }`;
  const setCount = (event) => {
    const text = event.target.value;
    setDraft(text);
    const n = Number(text);
    if (unit && Number.isInteger(n) && n >= 1 && n <= MAX_RECURRENCE_INTERVAL) onChange(setRecurrenceEvery(recurrence, unit, n, dateStr));
  };
  const setUnit = (event) => {
    if (event.target.value) onChange(setRecurrenceEvery(recurrence, event.target.value, every, dateStr));
  };

  return (
    <div data-recurrence-every className={`flex items-center gap-1.5 ${className}`}>
      <span className={`text-xs font-medium ${textSecondary} flex-shrink-0`}>{t('recurrence.every')}</span>
      <input
        type="number" inputMode="numeric" min={1} max={MAX_RECURRENCE_INTERVAL} step={1}
        value={draft} disabled={!unit} onChange={setCount} onBlur={() => setDraft(String(every))}
        aria-label={t('recurrence.intervalCount')} data-recurrence-every-count
        className={`${field} w-14 flex-shrink-0 tabular-nums disabled:opacity-50`}
      />
      <select
        value={unit || ''} onChange={setUnit} aria-label={t('recurrence.intervalUnit')} data-recurrence-every-unit
        className={`${field} flex-1 min-w-0`}
      >
        {!unit && <option value="">{t('task.noRepeat')}</option>}
        {RECURRENCE_UNITS.map((key) => <option key={key} value={key}>{t(UNIT_KEYS[key], { count: every })}</option>)}
      </select>
    </div>
  );
}
