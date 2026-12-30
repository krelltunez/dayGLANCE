import React from 'react';
import { BatteryMedium } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { dateToString } from '../utils/taskUtils.js';

/**
 * A day's Energy score in its header, beside the note and focus buttons
 * (hooks/useEnergyScores.js). Today it is a button that opens the entry; a day
 * with nothing set shows the icon dimmed there, as an empty note does. Any
 * other day only shows a value it has, since the app sets today alone: an
 * empty icon would offer something it does not do.
 *
 * `icon={false}` where the drawn width has no room for both
 * (hooks/useStripDateFormat.js): the number stands alone, and the icon only
 * where there is no number.
 */
export default function DayEnergy({ dateStr, size = 14, icon = true }) {
  const { t } = useTranslation();
  const { energyFor, setShowEnergyDialog } = useFeaturesCtx();
  const value = energyFor?.(dateStr)?.value ?? null;
  const isToday = dateStr === dateToString(new Date());
  if (value === null && !isToday) return null;
  const label = value === null ? t('energyScore.set') : t('energyScore.value', { value });
  const content = (
    <>
      {(icon || value === null) && <BatteryMedium size={size} aria-hidden="true" />}
      {value !== null && <span className="text-xs font-semibold tabular-nums leading-none">{value}</span>}
    </>
  );
  const shared = {
    title: label,
    'aria-label': label,
    'data-day-energy': value === null ? 'empty' : 'present',
  };
  if (!isToday) return <span role="img" {...shared} className="inline-flex items-center gap-0.5 p-0.5">{content}</span>;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); setShowEnergyDialog?.(true); }}
      {...shared}
      className={`inline-flex items-center gap-0.5 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors ${value === null ? 'opacity-50' : ''}`}
    >
      {content}
    </button>
  );
}
