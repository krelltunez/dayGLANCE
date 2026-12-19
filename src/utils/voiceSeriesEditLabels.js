/**
 * The words the voice review shows for an edit to a repeating series
 * (utils/voiceSeriesEdits.js): how far it reaches, on which day, and, when
 * it cannot be applied, why. One copy for the review modal and the tray.
 */
import { getRecurrenceLabel } from './taskUtils.js';

const SCOPE_KEYS = {
  occurrence: ['modal.editThisOccurrence', 'This occurrence'],
  series: ['modal.editAllOccurrences', 'All occurrences'],
  following: ['modal.deleteThisAndFuture', 'This and all future'],
};

const UNSUPPORTED_DEFAULTS = {
  priority: "A repeating task has no priority. Only Inbox tasks do.",
  moveDate: "A repeating task can't be moved to another day by voice. Change its time, or its repeat.",
  repeat: "That repeat isn't one the app can follow.",
  notOccurrence: "It doesn't happen on {{date}}.",
  noOccurrence: "It has no day left to change.",
  nothing: "Nothing to change.",
  failed: "This change can't be made.",
};

export const formatOccurrenceDate = (dateStr, language) =>
  new Date(dateStr + 'T12:00:00').toLocaleDateString(language || undefined, { weekday: 'short', month: 'short', day: 'numeric' });

export function voiceSeriesEditText(edit, t, language) {
  const date = edit.occurrenceDate ? formatOccurrenceDate(edit.occurrenceDate, language) : null;
  const [scopeKey, scopeDefault] = SCOPE_KEYS[edit.scope] ?? [];
  const reason = edit.unsupported
    ? t(`voice.unsupported.${edit.unsupported}`, { date, defaultValue: UNSUPPORTED_DEFAULTS[edit.unsupported] ?? UNSUPPORTED_DEFAULTS.failed })
    : null;
  return {
    scopeLabel: scopeKey ? t(scopeKey, { defaultValue: scopeDefault }) : null,
    // The whole series has no one day to name.
    dateLabel: edit.scope === 'series' ? null : date,
    reason,
    repeatLabel: edit.action === 'changeRepeat' && !edit.unsupported
      ? getRecurrenceLabel(edit.preview ?? { ...edit.recurrence, startDate: edit.occurrenceDate }, t, language)
      : null,
  };
}
