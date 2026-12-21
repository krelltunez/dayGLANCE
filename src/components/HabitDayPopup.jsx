import React, { useEffect } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useDayPlannerCtx } from '../context/DayPlannerContext.jsx';
import { useFeaturesCtx } from '../context/FeaturesContext.jsx';
import { formatLocalizedDate } from '../utils/localeFormatting.js';
import { habitsForDay, isHabitHandEditable } from '../utils/habitDays.js';
import { HabitRing } from './HabitRing.jsx';

// A past day's habits, opened from the rings in that day's header. It used to
// be a read-only summary; a habit done just before midnight then had no way
// in once the day had turned (#2608). Each ring now counts like today's: a tap
// adds one, and the - and + below it correct the count. A habit filled from a
// health app stays read-only, because the next health sync rewrites it.
export default function HabitDayPopup() {
  const { t } = useTranslation();
  const { darkMode, cardBg, borderClass, textPrimary, textSecondary } = useDayPlannerCtx();
  const { habitDayPopup: dateStr, setHabitDayPopup, activeHabits, habitLogs, setHabitCountOn } = useFeaturesCtx();

  useEffect(() => {
    if (!dateStr) return undefined;
    const onKeyDown = (e) => { if (e.key === 'Escape') { e.preventDefault(); setHabitDayPopup(null); } };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [dateStr, setHabitDayPopup]);

  if (!dateStr) return null;

  const close = () => setHabitDayPopup(null);
  const habits = habitsForDay(activeHabits, dateStr);
  const countOf = (habit) => habitLogs?.[dateStr]?.[habit.id] || 0;
  const setCount = (habit, next) => setHabitCountOn?.(dateStr, habit.id, Math.max(0, next));
  const stepBtn = `w-6 h-6 rounded-full flex items-center justify-center transition-colors disabled:opacity-40 ${darkMode ? 'bg-gray-700 text-gray-300 hover:bg-gray-600' : 'bg-stone-100 text-stone-600 hover:bg-stone-200'}`;

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={close}>
      <div
        data-habit-day-popup={dateStr}
        role="dialog"
        aria-modal="true"
        className={`${cardBg} rounded-xl shadow-2xl border ${borderClass} max-w-sm w-full p-5`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <div className={`font-semibold ${textPrimary}`}>
              {formatLocalizedDate(new Date(`${dateStr}T12:00:00`), { weekday: 'long', month: 'long', day: 'numeric' })}
            </div>
            <div className={`text-xs ${textSecondary} mt-0.5`}>{t('habit.pastDayHint')}</div>
          </div>
          <button onClick={close} aria-label={t('common.close')} className={`${textSecondary} hover:${textPrimary} transition-colors`}><X size={18} /></button>
        </div>
        <div className="flex flex-wrap gap-3 justify-center">
          {habits.map((habit) => {
            const count = countOf(habit);
            const editable = isHabitHandEditable(habit);
            return (
              <div key={habit.id} data-habit-day-item={habit.id} className="flex flex-col items-center gap-1">
                <HabitRing
                  size={44}
                  habit={habit}
                  count={count}
                  darkMode={darkMode}
                  autoSynced={!editable}
                  onClick={() => setCount(habit, count + 1)}
                  ariaLabel={editable ? t('habit.increaseCount', { name: habit.name }) : habit.name}
                />
                <span className={`text-[10px] text-center max-w-[52px] truncate ${textSecondary}`}>{habit.name}</span>
                {editable && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      className={stepBtn}
                      disabled={count === 0}
                      onClick={() => setCount(habit, count - 1)}
                      aria-label={t('habit.decreaseCount', { name: habit.name })}
                    >
                      <Minus size={12} />
                    </button>
                    <button
                      type="button"
                      className={stepBtn}
                      onClick={() => setCount(habit, count + 1)}
                      aria-label={t('habit.increaseCount', { name: habit.name })}
                    >
                      <Plus size={12} />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
