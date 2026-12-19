/**
 * Normalises whatever the AI returned for a voice transcript into the shape
 * the voice pipeline applies: { newTasks: [], edits: [] }.
 *
 * The prompt (ai-prompts.js, voiceParseSystemPrompt) asks for exactly that
 * object, and the pipeline used to read it with
 *   newTasks = Array.isArray(result.newTasks) ? result.newTasks : []
 * which turns every OTHER shape — a model that answered {"tasks": [...]}, a
 * bare task object, an empty {} — into "nothing to do", with no error and no
 * fallback. The user sees "No tasks or edits were parsed from your input" and
 * has no way to tell that from a transcript that genuinely held no task. That
 * is the report: "AI voice input doesn't give an error, it just says it failed
 * to parse a task."
 *
 * So: the documented shape and its common drifts are accepted; anything else
 * throws VOICE_PARSE_SHAPE, which the pipeline's existing catch turns into the
 * deterministic parser plus a visible "parsed without AI" notice. An answer of
 * the RIGHT shape that is simply empty is not an error — the transcript was
 * heard and held nothing — and is passed through as such.
 */

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const looksLikeTask = (v) => isRecord(v) && typeof v.title === 'string';
const looksLikeEdit = (v) => isRecord(v) && typeof v.action === 'string' && typeof v.taskMatch === 'string';

/** A compact, safe description of a bad response, for the error message. */
export const describeShape = (result) => {
  if (result === null) return 'null';
  if (Array.isArray(result)) return `array of ${result.length}`;
  if (typeof result !== 'object') return typeof result;
  const keys = Object.keys(result);
  return keys.length ? `object with keys ${keys.slice(0, 6).join(', ')}` : 'empty object';
};

export class VoiceParseShapeError extends Error {
  constructor(result) {
    super(`unexpected AI response shape: ${describeShape(result)}`);
    this.name = 'VoiceParseShapeError';
    this.code = 'VOICE_PARSE_SHAPE';
    this.received = describeShape(result);
  }
}

export function normalizeVoiceParseResult(result) {
  // A bare array is the pre-edit-commands shape the prompt once asked for;
  // still honoured. Non-task entries are dropped rather than applied blind.
  if (Array.isArray(result)) {
    return { newTasks: result.filter(looksLikeTask), edits: [] };
  }
  if (!isRecord(result)) throw new VoiceParseShapeError(result);

  const hasNew = Array.isArray(result.newTasks);
  const hasEdits = Array.isArray(result.edits);
  if (hasNew || hasEdits) {
    return {
      newTasks: hasNew ? result.newTasks.filter(looksLikeTask) : [],
      edits: hasEdits ? result.edits.filter(looksLikeEdit) : [],
    };
  }
  // Common drift: the model named the array "tasks".
  if (Array.isArray(result.tasks)) {
    return { newTasks: result.tasks.filter(looksLikeTask), edits: [] };
  }
  // A single task, or a single edit, returned bare.
  if (looksLikeTask(result)) return { newTasks: [result], edits: [] };
  if (looksLikeEdit(result)) return { newTasks: [], edits: [result] };

  throw new VoiceParseShapeError(result);
}

// ---------------------------------------------------------------------------
// A repeating task from the model
//
// The voice prompt asks for an optional `recurrence` on each new task, in the
// shape the deterministic parser produces (quickAddParser.js) and the
// recurrence engine reads. Nothing the model says is trusted: the rule is
// taken whole or not at all. Anything the engine cannot represent (an
// interval, "the last Friday", a day number out of range, a key it does not
// know) drops the rule, and the task is made as a one-off, never as a
// repaired guess at what was meant. The review card shows what was kept, so
// a dropped rule is visible there.
// ---------------------------------------------------------------------------

const REPEAT_KEYS = {
  daily: [],
  weekly: ['daysOfWeek'],
  biweekly: ['daysOfWeek'],
  monthly: ['monthDay', 'monthWeekday'],
  yearly: [],
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const absent = (v) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);

/**
 * The model's repeat rule, checked, or null. Keys the rule's type does not
 * take must be absent (an `interval` of 1 says nothing and is let through;
 * `startDate` is the task's date and is read by withVoiceRecurrence).
 */
export function voiceRecurrenceOf(raw) {
  if (!isRecord(raw) || !Object.hasOwn(REPEAT_KEYS, raw.type)) return null;
  const allowed = REPEAT_KEYS[raw.type];
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'type' || key === 'startDate' || absent(value)) continue;
    if (key === 'interval' && value === 1) continue;
    if (!allowed.includes(key)) return null;
  }
  const out = { type: raw.type };
  if (!absent(raw.daysOfWeek) && allowed.includes('daysOfWeek')) {
    if (!Array.isArray(raw.daysOfWeek) || !raw.daysOfWeek.every((d) => isInt(d, 0, 6))) return null;
    out.daysOfWeek = [...new Set(raw.daysOfWeek)].sort((a, b) => a - b);
  }
  if (raw.type === 'monthly') {
    const hasDay = !absent(raw.monthDay);
    const hasWeekday = !absent(raw.monthWeekday);
    if (hasDay && hasWeekday) return null;
    if (hasDay) {
      if (!isInt(raw.monthDay, 1, 31)) return null;
      out.monthDay = raw.monthDay;
    }
    if (hasWeekday) {
      const mw = raw.monthWeekday;
      if (!isRecord(mw) || !isInt(mw.week, 1, 5) || !isInt(mw.day, 0, 6)) return null;
      out.monthWeekday = { week: mw.week, day: mw.day };
    }
  }
  return out;
}

/**
 * A parsed task with the model's repeat rule checked: kept as `recurrence`
 * (a rule with no date starts today, as the deterministic parser's does), or
 * dropped. A label the model wrote is never kept; the review card draws the
 * rule in the user's language.
 */
export function withVoiceRecurrence(task, { todayStr }) {
  const { recurrence: raw, recurrenceDisplay: _label, ...rest } = task || {};
  const rule = voiceRecurrenceOf(raw);
  if (!rule) return rest;
  if (DATE.test(rest.date || '')) return { ...rest, recurrence: rule };
  if (typeof raw.startDate === 'string' && DATE.test(raw.startDate)) return { ...rest, date: raw.startDate, recurrence: rule };
  return { ...rest, date: todayStr, recurrence: rule, repeatSetDate: true };
}

/**
 * The task as a one-off, for the review card's "remove the repeat". A date
 * filled in only because the rule needed a start (today) goes with it, so the
 * task is the one the words described, without the repeat.
 */
export function withoutVoiceRecurrence(task) {
  const { recurrence: _r, recurrenceDisplay: _d, repeatSetDate, ...rest } = task || {};
  return repeatSetDate ? { ...rest, date: null } : rest;
}
