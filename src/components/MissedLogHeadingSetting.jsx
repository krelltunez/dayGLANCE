import React, { useState } from 'react';
import { XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { defaultMissedLogHeading, readMissedLogHeading, saveMissedLogHeading } from '../hooks/useMissedLog.js';

/**
 * Settings › Features › Missed tasks: the heading Log as missed writes its
 * lines under, on this device (docs/missed-tasks-log.md, decision 3). It is
 * the app's language's "Missed tasks" until the first miss, and kept from
 * then on, so a later change of language does not start a second section.
 * Saved when the field is left or Enter is pressed; blank goes back to the
 * default.
 */
export default function MissedLogHeadingSetting() {
  const { t } = useTranslation();
  const { darkMode, borderClass, textPrimary, textSecondary } = useDayPlannerCtx();
  const [draft, setDraft] = useState(() => readMissedLogHeading() ?? defaultMissedLogHeading(t));
  const commit = () => {
    saveMissedLogHeading(draft);
    setDraft(readMissedLogHeading() ?? defaultMissedLogHeading(t));
  };
  return (
    <div className="space-y-3" data-missed-log-setting>
      <label htmlFor="missed-log-heading" className={`font-medium ${textPrimary} flex items-center gap-2`}>
        <XCircle size={16} className={textSecondary} />
        {t('missedLog.settingTitle')}
      </label>
      <div>
        <div className={`text-sm ${textSecondary} mb-1`}>{t('missedLog.settingLabel')}</div>
        <input
          id="missed-log-heading"
          type="text"
          value={draft}
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          className={`w-64 px-3 py-2 border ${borderClass} rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 ${darkMode ? 'bg-gray-700 text-white' : 'bg-white text-stone-900'} text-sm`}
        />
        <p className={`text-xs ${textSecondary} mt-1`}>{t('missedLog.settingHint')}</p>
      </div>
    </div>
  );
}
