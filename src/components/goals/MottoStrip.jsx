import React from 'react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../../context/FeaturesContext.jsx';

/**
 * The notebook's mottos, in one quiet row over the Aspire view (#1686): where
 * the Projects tab's deadline strip stands, between the view toggle and what
 * scrolls. Every motto is drawn whole, so the row wraps onto as many lines
 * as it needs, up to a few; past that it scrolls on its own. It is not drawn
 * at all when no motto is written.
 *
 * It is a button: the mottos are edited in the notebook, and this is the way
 * there.
 */
export default function MottoStrip({ onOpenNotebook, className = '', insetClass = 'px-6' }) {
  const { darkMode, textSecondary } = useDayPlannerCtx();
  const { mottos = [] } = useFeaturesCtx();
  const { t } = useTranslation();
  if (mottos.length === 0) return null;
  return (
    <button
      type="button"
      onClick={onOpenNotebook}
      aria-label={`${t('aspire.mottos')}: ${mottos.map((m) => m.text).join('; ')}`}
      data-motto-strip
      className={`flex-shrink-0 w-full text-left flex flex-wrap items-baseline gap-x-5 gap-y-1 py-2 max-h-28 overflow-y-auto ${insetClass} ${darkMode ? 'hover:bg-white/5' : 'hover:bg-stone-900/5'} ${className}`}
    >
      <span className={`text-[11px] font-semibold uppercase tracking-wide ${textSecondary}`} data-motto-strip-label>{t('aspire.mottos')}</span>
      {mottos.map((motto) => (
        <span key={motto.id} data-motto={motto.id} className="min-w-0 max-w-full flex items-start gap-2">
          <span aria-hidden="true" style={{ marginTop: 7 }} className={`flex-shrink-0 w-1.5 h-1.5 rounded-full ${darkMode ? 'bg-amber-400' : 'bg-amber-500'}`} />
          <span className={`font-brand italic text-sm min-w-0 break-words ${darkMode ? 'text-stone-100' : 'text-stone-800'}`} data-motto-text>{motto.text}</span>
        </span>
      ))}
    </button>
  );
}
