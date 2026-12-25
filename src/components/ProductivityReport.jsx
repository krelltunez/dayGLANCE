import React, { useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, Copy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { dateToString, formatDateRange } from '../utils/taskUtils.js';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { formatDuration } from '../utils/formatDuration.js';
import { REPORT_PERIODS, buildProductivityReport, productivityReportMarkdown, reportDates } from '../utils/productivityReport.js';

// The Weekly Review's productivity report (utils/productivityReport.js): the
// period's tasks by name as Markdown, to copy into a work report. It takes
// the review's own scoped lists, so it lists what the review counts.
const ProductivityReport = ({ tasks, recurringTasks, unscheduledTasks, missedOneOffs, joboRecords, projects, onBack }) => {
  const { darkMode, borderClass, textPrimary, textSecondary, weekStartDay } = useDayPlannerCtx();
  const { t, i18n } = useTranslation();
  const [period, setPeriod] = useState('past7');
  const [copied, setCopied] = useState(null); // null | 'done' | 'failed'
  const textRef = useRef(null);
  const language = i18n.resolvedLanguage || i18n.language;

  const markdown = useMemo(() => {
    const now = new Date();
    const report = buildProductivityReport({
      tasks, recurringTasks, unscheduledTasks, missedOneOffs, joboRecords, projects,
      dates: reportDates(period, { today: now, weekStartDay }),
      todayStr: dateToString(now),
      nowMinutes: now.getHours() * 60 + now.getMinutes(),
    });
    const at = (date) => new Date(date + 'T12:00:00');
    return productivityReportMarkdown(report, {
      t,
      formatDay: (date) => formatLocalizedDate(at(date), { weekday: 'long', month: 'short', day: 'numeric' }),
      formatRange: (start, end) => formatDateRange([at(start), at(end)], t, language),
      formatMinutes: (minutes) => formatDuration(minutes, t),
    });
  }, [tasks, recurringTasks, unscheduledTasks, missedOneOffs, joboRecords, projects, period, weekStartDay, t, language]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied('done');
    } catch {
      // No clipboard here (an older WebView, a page without focus): leave the
      // text selected, so the system's own Copy takes it.
      textRef.current?.focus();
      textRef.current?.select();
      setCopied('failed');
    }
  };

  const tab = (key) => (
    <button
      key={key}
      type="button"
      data-report-period={key}
      aria-pressed={period === key}
      onClick={() => { setPeriod(key); setCopied(null); }}
      className={`flex-1 min-w-0 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors ${period === key
        ? 'bg-blue-600 text-white'
        : darkMode ? 'bg-gray-700 text-gray-200 hover:bg-gray-600' : 'bg-stone-100 text-stone-700 hover:bg-stone-200'}`}
    >
      {t(`weeklyReview.report.${key}`)}
    </button>
  );

  return (
    <div data-productivity-report className="flex-1 min-h-0 h-[60vh] flex flex-col px-4 pb-1">
      <button
        type="button"
        data-report-back
        onClick={onBack}
        className={`self-start flex items-center gap-1 text-xs ${textSecondary} mb-2 -ml-1 ${darkMode ? 'hover:text-white' : 'hover:text-stone-900'}`}
      >
        <ChevronLeft size={14} />
        {t('weeklyReview.report.back')}
      </button>
      <h3 className={`text-xs font-semibold uppercase ${textSecondary} tracking-wider mb-2`}>{t('weeklyReview.report.title')}</h3>
      <div className="flex gap-1.5 mb-2">{REPORT_PERIODS.map(tab)}</div>
      <textarea
        ref={textRef}
        data-report-text
        readOnly
        value={markdown}
        aria-label={t('weeklyReview.report.title')}
        spellCheck={false}
        className={`flex-1 min-h-[14rem] w-full resize-none rounded-lg border ${borderClass} p-3 text-xs leading-relaxed font-mono ${darkMode ? 'bg-gray-900 text-gray-100' : 'bg-white text-stone-900'} ${textPrimary}`}
      />
      <div className="flex items-center gap-3 mt-2">
        <button
          type="button"
          data-report-copy
          onClick={copy}
          className="flex-shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium bg-blue-600 text-white hover:bg-blue-700 transition-colors"
        >
          {copied === 'done' ? <Check size={14} /> : <Copy size={14} />}
          {t(copied === 'done' ? 'weeklyReview.report.copied' : 'weeklyReview.report.copy')}
        </button>
        <p data-report-hint className={`min-w-0 text-xs ${textSecondary}`} aria-live="polite">
          {t(copied === 'failed' ? 'weeklyReview.report.copyFailed' : 'weeklyReview.report.hint')}
        </p>
      </div>
    </div>
  );
};

export default ProductivityReport;
