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
 * The day of the year a yearly rule names, as { month, day } (month 1–12), or
 * null when it names none. Asked "every year on March 3rd", a model writes the
 * day into the rule ({"type": "yearly", "month": 3, "day": 3}) more often than
 * it leaves it to the date alone, and the engine reads a yearly series' day
 * from its start date. So the day is accepted here, and withVoiceRecurrence
 * holds it to the task's date: the two must agree, or the day supplies the
 * date. `false` is a day that is named but cannot be one (month 13, Feb 30).
 */
const YEARLY_DAY_KEYS = ['month', 'day', 'monthDay', 'dayOfMonth'];
function yearlyDayOf(raw) {
  const month = absent(raw.month) ? null : raw.month;
  const days = ['day', 'monthDay', 'dayOfMonth'].map((k) => raw[k]).filter((v) => !absent(v));
  if (month === null && days.length === 0) return null;
  if (new Set(days).size > 1) return false;
  const day = days.length ? days[0] : null;
  if (month !== null && !isInt(month, 1, 12)) return false;
  if (day !== null && !isInt(day, 1, 31)) return false;
  // 2024 is a leap year: Feb 29 is a day a yearly series can fall on.
  if (month !== null && day !== null && day > new Date(2024, month, 0).getDate()) return false;
  return { month, day };
}

/** The first date on or after `fromStr` that is that month and day. */
function nextYearlyDate({ month, day }, fromStr) {
  const year = Number(fromStr.slice(0, 4));
  for (let y = year; y < year + 8; y++) {
    const d = new Date(y, month - 1, day);
    if (d.getMonth() !== month - 1) continue; // Feb 29 in a common year
    const str = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (str >= fromStr) return str;
  }
  return null;
}

/**
 * The model's repeat rule, checked, or null. Keys the rule's type does not
 * take must be absent (an `interval` of 1 says nothing and is let through;
 * `startDate` is the task's date and is read by withVoiceRecurrence; a
 * yearly rule's month and day are checked by withVoiceRecurrence against it).
 */
// A rule sent as a bare word: the type alone, or the word for a year.
const REPEAT_WORDS = { daily: 'daily', weekly: 'weekly', biweekly: 'biweekly', monthly: 'monthly', yearly: 'yearly', annually: 'yearly', annual: 'yearly' };

export function voiceRecurrenceOf(raw) {
  if (typeof raw === 'string') {
    const type = REPEAT_WORDS[raw.trim().toLowerCase()];
    return type ? { type } : null;
  }
  if (!isRecord(raw) || !Object.hasOwn(REPEAT_KEYS, raw.type)) return null;
  const allowed = REPEAT_KEYS[raw.type];
  if (raw.type === 'yearly' && yearlyDayOf(raw) === false) return null;
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'type' || key === 'startDate' || absent(value)) continue;
    if (raw.type === 'yearly' && YEARLY_DAY_KEYS.includes(key)) continue;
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
 * dropped. A rule the model did send and the check dropped marks the task
 * `repeatDropped`, so the review card can say the repeat was not kept rather
 * than show a one-off as if none had been asked for. A label the model wrote
 * is never kept; the review card draws the rule in the user's language.
 */
export function withVoiceRecurrence(task, { todayStr }) {
  const { recurrence: raw, recurrenceDisplay: _label, repeatDropped: _dropped, ...rest } = task || {};
  const checked = voiceRecurrenceOf(raw);
  // Anything sent in the rule's place says a repeat was asked for: a
  // record, a word, a flag. Only no value says nothing.
  const sent = !absent(raw) && raw !== false && raw !== '';
  const dropped = () => {
    if (sent) console.warn('[voice] repeat rule not kept:', JSON.stringify(raw));
    return sent ? { ...rest, repeatDropped: true } : rest;
  };
  if (!checked) return dropped();
  const rule = checked;
  // A yearly rule's named day is held to the date: the same day, or the date
  // it is next on when the words gave none. A different day is doubt.
  const named = rule.type === 'yearly' && isRecord(raw) ? yearlyDayOf(raw) : null;
  if (named) {
    const date = DATE.test(rest.date || '') ? rest.date
      : (typeof raw.startDate === 'string' && DATE.test(raw.startDate) ? raw.startDate : null);
    if (date) {
      // Either half the rule names must be the date's own.
      if (named.month !== null && Number(date.slice(5, 7)) !== named.month) return dropped();
      if (named.day !== null && Number(date.slice(8, 10)) !== named.day) return dropped();
      return { ...rest, date, recurrence: rule };
    }
    // With no date, the rule has to name the whole day.
    if (named.month === null || named.day === null) return dropped();
    const next = nextYearlyDate(named, todayStr);
    return next ? { ...rest, date: next, recurrence: rule } : dropped();
  }
  if (DATE.test(rest.date || '')) return { ...rest, recurrence: rule };
  if (typeof raw?.startDate === 'string' && DATE.test(raw.startDate)) return { ...rest, date: raw.startDate, recurrence: rule };
  return { ...rest, date: todayStr, recurrence: rule, repeatSetDate: true };
}

/**
 * The task as a one-off, for the review card's "remove the repeat". A date
 * filled in only because the rule needed a start (today) goes with it, so the
 * task is the one the words described, without the repeat.
 */
export function withoutVoiceRecurrence(task) {
  const { recurrence: _r, recurrenceDisplay: _d, repeatSetDate, repeatDropped: _x, ...rest } = task || {};
  return repeatSetDate ? { ...rest, date: null } : rest;
}

/**
 * The repeat the words said, when the model left it out. Gemini Nano gave
 * "renew passport every year on March 3rd" back as a one-off with no rule at
 * all, so there was nothing to check. The app's own phrase parser reads the
 * same transcript (voiceQuickAdd.js, quickAddParser: English vocabulary), and
 * its rule is a second opinion taken only where it cannot belong to another
 * task: the model gave exactly ONE new task, that task kept no rule, and the
 * parser found exactly one task with a repeat. The rule then goes through
 * withVoiceRecurrence like the model's own, and shows on the review card,
 * where it can be removed. A yearly rule is anchored on the day the words
 * named, which the parser read.
 */
export function withRepeatFromWords(newTasks, parsedFromWords, { todayStr }) {
  if (!Array.isArray(newTasks) || newTasks.length !== 1 || newTasks[0].recurrence) return newTasks;
  if (!Array.isArray(parsedFromWords) || parsedFromWords.length !== 1) return newTasks;
  const words = parsedFromWords[0];
  if (!words?.recurrence) return newTasks;
  const wordsDate = DATE.test(words.date || '') ? words.date : null;
  const task = newTasks[0];
  // The parser dates a repeat with no day in the words today; a yearly series
  // takes its day from the date, so the parser's is used when the words named one.
  const date = words.recurrence.type === 'yearly' && wordsDate && wordsDate !== todayStr ? null : task.date;
  const kept = withVoiceRecurrence(
    // A parser date of today is its default, not a day the words named: left
    // out, the rule starts today the way a dateless model rule does.
    { ...task, date, recurrence: { ...words.recurrence, ...(wordsDate && wordsDate !== todayStr ? { startDate: wordsDate } : {}) } },
    { todayStr },
  );
  return kept.recurrence ? [kept] : newTasks;
}
