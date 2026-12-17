import React from 'react';
import { Repeat } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The quick-add's repeat switch, in a repeating project only (the card's and
 * the Planner's). On, which is where it starts, the new task is a series on
 * the project's cadence (utils/repeatingProject.js); off, it is a one-off,
 * made as in any other project: an extra task beside the ones that repeat.
 */
const QuickAddRepeatToggle = ({ on, onToggle, cadenceLabel, iconSize = 12, className = '', activeHex, offClass = '' }) => {
  const { t } = useTranslation();
  const title = on
    ? t('goals.quickAddRepeats', { cadence: cadenceLabel })
    : t('goals.quickAddOnce');
  return (
    <button
      type="button"
      data-quick-add-repeat={on ? 'on' : 'off'}
      onClick={onToggle}
      // The title field keeps the focus (and the phone its keyboard): the
      // switch is a setting of the task being typed, not a step after it.
      onMouseDown={(e) => e.preventDefault()}
      aria-pressed={on}
      aria-label={t('goals.quickAddRepeatLabel')}
      title={title}
      className={`flex-shrink-0 rounded-lg transition-colors ${on ? '' : `${offClass} opacity-50`} ${className}`}
      style={on && activeHex ? { color: activeHex } : undefined}
    >
      <Repeat size={iconSize} />
    </button>
  );
};

export default QuickAddRepeatToggle;
