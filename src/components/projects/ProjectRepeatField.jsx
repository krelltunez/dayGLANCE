import React from 'react';
import { useTranslation } from 'react-i18next';
import { getRecurrencePresets } from '../../utils/recurrenceEngine.js';
import { getRecurrenceLabel } from '../../utils/taskUtils.js';
import { normalizeProjectRecurrence } from '../../utils/repeatingProject.js';
import { SERIES_EACH, SERIES_HIDDEN, SERIES_SUMMARY } from '../../utils/calendarFilter.js';

// The project form's Repeat (utils/repeatingProject.js): the cadence a new
// task in the project takes, as a series. Controlled: `value` is the cadence
// as stored ({ type, …, startDate }) or null.
//
// The task editor's presets, anchored on the cadence's first day, which the
// date field sets: "Every week on Friday" is Every week from a Friday. A
// change of the first day keeps the kind of preset ("every week on that
// day"), so the two fields can be set in either order. A stored cadence no
// preset reads (a weekly one on several days, from the task editor's grid) is
// kept as an option of its own until another is picked.
//
// Below it, while the project repeats, how its tasks stand on the calendar
// (`calendarMode`, stored as project.seriesOnCalendar, utils/calendarFilter.js):
// each task as its own chip, one chip a day for the project
// (SeriesSummaryChip), or not shown (ticked on the project card alone). Either
// of the last two keeps them out of the GLANCE agenda and Overdue.

const patternOf = (rec) => {
  if (!rec) return null;
  const { startDate: _s, endDate: _e, maxOccurrences: _m, ...pattern } = rec;
  return JSON.stringify(normalizeProjectRecurrence({ ...pattern }) || null);
};

export default function ProjectRepeatField({
  value, onChange, todayStr, darkMode, borderClass, textSecondary,
  calendarMode = SERIES_EACH, onCalendarModeChange,
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || 'en';
  const anchor = value?.startDate || todayStr;
  const presets = getRecurrencePresets(anchor, t, locale);
  const index = value ? presets.findIndex((p) => p.value && patternOf(p.value) === patternOf(value)) : 0;
  const own = value && index === -1;

  const pick = (e) => {
    if (e.target.value === 'own') return;
    const preset = presets[Number(e.target.value)];
    onChange(preset?.value ? normalizeProjectRecurrence({ ...preset.value, startDate: anchor }) : null);
  };

  const setStart = (e) => {
    const date = e.target.value;
    if (!date || !value) return;
    // The same kind of preset, from the new day. Every day and every
    // weekday read no day from it, and stay as they are.
    const moved = index >= 3 ? getRecurrencePresets(date, t, locale)[index]?.value : null;
    onChange(normalizeProjectRecurrence({ ...(moved || value), startDate: date }));
  };

  const field = `px-3 py-2 text-sm rounded-lg border ${borderClass} focus:outline-none focus:ring-2 focus:ring-blue-500 ${
    darkMode ? 'bg-gray-700 text-gray-100' : 'bg-white text-stone-900'
  }`;

  return (
    <div className="flex flex-col gap-1" data-project-repeat-field>
      <label className={`text-xs font-medium ${textSecondary}`} htmlFor="project-repeat">{t('goals.repeatLabel')}</label>
      <select id="project-repeat" value={own ? 'own' : String(index)} onChange={pick} className={`${field} w-full min-w-0`}>
        {presets.map((preset, i) => (
          <option key={i} value={String(i)}>{preset.label}</option>
        ))}
        {own && <option value="own">{getRecurrenceLabel(value, t, locale)}</option>}
      </select>
      {/* On a row of its own: beside the select, a phone cut the preset's day off. */}
      {value && (
        <div className="flex items-center gap-2">
          <label className={`text-xs ${textSecondary} whitespace-nowrap`} htmlFor="project-repeat-start">{t('goals.repeatStart')}</label>
          <input
            id="project-repeat-start"
            type="date"
            value={anchor}
            onChange={setStart}
            className={`${field} flex-1 min-w-0`}
            data-project-repeat-start
          />
        </div>
      )}
      {value && <p className={`text-xs ${textSecondary} opacity-60`}>{t('goals.repeatHint')}</p>}
      {value && onCalendarModeChange && (
        <div className="flex flex-col gap-1 mt-1" data-project-series-calendar>
          <label className={`text-xs font-medium ${textSecondary}`} htmlFor="project-series-calendar">{t('goals.seriesOnCalendar')}</label>
          <select
            id="project-series-calendar"
            value={calendarMode}
            onChange={(e) => onCalendarModeChange(e.target.value)}
            className={`${field} w-full min-w-0`}
          >
            <option value={SERIES_EACH}>{t('goals.seriesEach')}</option>
            <option value={SERIES_SUMMARY}>{t('goals.seriesSummary')}</option>
            <option value={SERIES_HIDDEN}>{t('goals.seriesHidden')}</option>
          </select>
          {calendarMode !== SERIES_EACH && (
            <p className={`text-xs ${textSecondary} opacity-60`}>
              {t(calendarMode === SERIES_SUMMARY ? 'goals.seriesSummaryHint' : 'goals.seriesHiddenHint')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
