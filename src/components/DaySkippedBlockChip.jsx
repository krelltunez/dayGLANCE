// DAY's header chip for the skipped 8-hour block (#2469): shows the block
// for now and hides it again, and says when tasks lie in it, so a skipped
// block never hides anything silently. Rendered only while a block is
// skipped; the rule for which columns DAY draws is utils/dayViewColumns.js.
import React, { useMemo } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { countSkippedRows } from '../utils/dayViewColumns.js';
import useMissedRows from '../hooks/useMissedRows.js';
import { continuationLayoutRow } from '../utils/continuations.js';
import { compactHourLabel } from '../utils/weekWindow.js';

const DaySkippedBlockChip = () => {
  const { t } = useTranslation();
  const {
    dayViewSkipBlock, showSkippedDayBlock, setShowSkippedDayBlock,
    dayViewColumns, dayViewSkippedBlocks,
    getDayDisplayForDate, getCalendarTasksForDate, getTasksForDate, getContinuationsForDate,
    use24HourClock, darkMode,
  } = useDayPlannerCtx();
  const missed = useMissedRows();

  // The rows DAY would draw for a date: the same read its columns use, and the
  // previous night's pieces that run past midnight (#2278).
  const count = useMemo(() => {
    if (showSkippedDayBlock || !dayViewSkippedBlocks?.length) return 0;
    const readDay = getDayDisplayForDate || getCalendarTasksForDate || getTasksForDate;
    if (typeof readDay !== 'function') return 0;
    return countSkippedRows(dayViewSkippedBlocks, dayViewColumns, (date) => [
      ...(readDay(date) || []),
      ...(getContinuationsForDate ? getContinuationsForDate(date).map(continuationLayoutRow) : []),
      // A missed task in the hidden hours is hidden too (#2261).
      ...missed.timedOn(date), ...missed.continuationsOn(date).map(continuationLayoutRow),
    ]);
  }, [showSkippedDayBlock, dayViewSkippedBlocks, dayViewColumns, getDayDisplayForDate, getCalendarTasksForDate, getTasksForDate, getContinuationsForDate, missed]);

  if (dayViewSkipBlock === null || dayViewSkipBlock === undefined) return null;

  // The compact form WEEK's hour toggle uses ("00:00", "12AM"), so the two
  // toggles name hours alike and follow the 12/24-hour setting.
  const range = `${compactHourLabel(dayViewSkipBlock, use24HourClock)}\u2013${compactHourLabel(dayViewSkipBlock + 8, use24HourClock)}`;
  const label = showSkippedDayBlock
    ? t('settings.dayViewSkippedHide', { range })
    : t('settings.dayViewSkippedHidden', { range });
  const title = showSkippedDayBlock
    ? t('settings.dayViewSkippedHide', { range })
    : [t('settings.dayViewSkippedShow', { range }), count ? t('settings.dayViewSkippedCount', { count }) : null].filter(Boolean).join(' · ');
  const Icon = showSkippedDayBlock ? EyeOff : Eye;

  return (
    <button
      type="button"
      data-testid="day-skipped-block-chip"
      aria-pressed={showSkippedDayBlock}
      onClick={(e) => { e.stopPropagation(); setShowSkippedDayBlock(v => !v); }}
      title={title}
      aria-label={title}
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium leading-none transition-colors ${
        darkMode ? 'bg-white/10 text-gray-300 hover:bg-white/20' : 'bg-stone-200/80 text-stone-600 hover:bg-stone-300'
      }`}
    >
      <Icon size={12} />
      <span>{label}</span>
      {count > 0 && (
        <span className="ml-0.5 px-1.5 rounded-full bg-blue-600 text-white">{count}</span>
      )}
    </button>
  );
};

export default DaySkippedBlockChip;
