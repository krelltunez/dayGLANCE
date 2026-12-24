/**
 * Editing a repeating task by voice.
 *
 * The voice prompt lists the user's repeating series beside their one-off
 * tasks (voiceSeriesContextLines), and an edit to one says which day it
 * means (`occurrenceDate`) and how far it reaches (`scope`): that day, every
 * occurrence, or, for a delete, that day and the ones after. Nothing the
 * model says is trusted here either:
 *
 *  - The day must be one the series falls on. A day it does not is shown on
 *    the review card and not applied; no day at all is the one nearest today
 *    (defaultOccurrence).
 *  - A scope the action cannot take is replaced by one it can, and the card
 *    lets the user switch between those (SERIES_SCOPES). Completing is
 *    always one day.
 *  - What the app cannot do to a series is shown, not guessed at
 *    (`unsupported`): a priority (series have none), moving an occurrence to
 *    another day, a repeat the engine cannot follow (voiceRecurrenceOf).
 *
 * The writes go through the app's own planners: applyUpdateRecurringTask (the
 * editor's save for one occurrence or the series), applySetCompletion, and
 * deleteRecurring (the delete dialog's three choices). Everything here is
 * pure; the hook records a deleted series' tombstone.
 */
import { getOccurrencesInRange, recurrenceInterval, recurrenceUnit } from './recurrenceEngine.js';
import { applyUpdateRecurringTask, applySetCompletion } from './taskMutations.js';
import { deleteRecurring } from './recurringDelete.js';
import { voiceRecurrenceOf } from './voiceParseResult.js';
import { dateToString, extractTags, stripWikilinks } from './taskUtils.js';

/** At most this many series are listed for the model (the prompt has a budget). */
export const VOICE_SERIES_LIMIT = 15;
/** How far ahead a series' next occurrence is looked for. */
const AHEAD_DAYS = 400;
/** How far back "mark it done" looks for the occurrence meant. */
const BACK_DAYS = 31;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ORDINALS = ['', '1st', '2nd', '3rd', '4th', '5th'];

const addDays = (dateStr, n) => {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return dateToString(d);
};

/** Which scopes each action can take on a series; the first is its default. */
export const SERIES_SCOPES = Object.freeze({
  move: ['occurrence', 'series'],
  changeDuration: ['occurrence', 'series'],
  rename: ['occurrence', 'series'],
  addTag: ['occurrence', 'series'],
  removeTag: ['occurrence', 'series'],
  delete: ['occurrence', 'following', 'series'],
  complete: ['occurrence'],
  uncomplete: ['occurrence'],
  changeRepeat: ['series'],
  changePriority: [],
});

export const isOccurrenceOf = (template, dateStr) =>
  DATE.test(dateStr || '') && getOccurrencesInRange(template, dateStr, dateStr, 1).includes(dateStr);

/** The first occurrence on or after `fromStr`, or null. */
export const nextOccurrence = (template, fromStr) =>
  getOccurrencesInRange(template, fromStr, addDays(fromStr, AHEAD_DAYS), 1)[0] ?? null;

/** The last occurrence before `beforeStr`, within a month, or null. */
const previousOccurrence = (template, beforeStr) => {
  const dates = getOccurrencesInRange(template, addDays(beforeStr, -BACK_DAYS), addDays(beforeStr, -1));
  return dates.length ? dates[dates.length - 1] : null;
};

/**
 * The day an edit means when the words name none: today if the series falls
 * on it, else, to mark one done or not done, the last one before today
 * (within a month), else the next one.
 */
export function defaultOccurrence(template, action, todayStr) {
  if (isOccurrenceOf(template, todayStr)) return todayStr;
  if (action === 'complete' || action === 'uncomplete') {
    const before = previousOccurrence(template, todayStr);
    if (before) return before;
  }
  return nextOccurrence(template, todayStr);
}

/** A series' pattern in plain English, for the model (never shown to the user). */
export function describeRepeatForAI(rec) {
  if (!rec) return 'repeating';
  const start = DATE.test(rec.startDate || '') ? new Date(rec.startDate + 'T12:00:00') : null;
  const days = (rec.daysOfWeek?.length ? rec.daysOfWeek : (start ? [start.getDay()] : []))
    .map((d) => DAY_NAMES[d]).filter(Boolean).join(', ');
  let text;
  switch (rec.type) {
    case 'daily': text = 'daily'; break;
    case 'weekly': text = `weekly on ${days}`; break;
    case 'biweekly': text = `every 2 weeks on ${days}`; break;
    case 'monthly':
      if (rec.monthWeekday) text = `monthly on the ${ORDINALS[rec.monthWeekday.week] || `${rec.monthWeekday.week}th`} ${DAY_NAMES[rec.monthWeekday.day]}`;
      else text = `monthly on day ${rec.monthDay || (start ? start.getDate() : '?')}`;
      break;
    case 'yearly': text = start ? `yearly on ${MONTH_NAMES[start.getMonth()]} ${start.getDate()}` : 'yearly'; break;
    default: text = 'repeating';
  }
  // A spacing (every 3 months): said first, with the pattern's day after it.
  const every = rec.type === 'biweekly' ? 1 : recurrenceInterval(rec);
  if (every > 1 && recurrenceUnit(rec)) text = `every ${every} ${recurrenceUnit(rec)}s (${text})`;
  if (rec.endDate) text += `, until ${rec.endDate}`;
  return text;
}

const listable = (t, isVisible) => !!t?.recurrence && !t.isExample && !t.archived && isVisible(t);

/**
 * The series the model may edit, one line each, soonest first:
 *   "Water plants" — REPEATING weekly on Mon, Thu; next 2026-12-21 at 08:00, 30min
 * A series with no occurrence ahead (ended) is left out.
 */
export function voiceSeriesContextLines(recurringTasks, { todayStr, isVisible = () => true, limit = VOICE_SERIES_LIMIT }) {
  return (recurringTasks ?? [])
    .filter((t) => listable(t, isVisible))
    .map((t) => ({ t, next: nextOccurrence(t, todayStr) }))
    .filter(({ next }) => next)
    .sort((a, b) => a.next.localeCompare(b.next))
    .slice(0, limit)
    .map(({ t, next }) => {
      let line = `"${stripWikilinks(t.title)}" — REPEATING ${describeRepeatForAI(t.recurrence)}; next ${next}`;
      line += t.isAllDay ? ', all day' : `${t.startTime ? ` at ${t.startTime}` : ''}, ${t.duration || 30}min`;
      return line;
    });
}

/** The series whose title holds `lower` (shortest title wins, as for tasks), or null. */
export function matchSeries(recurringTasks, lower, isVisible = () => true) {
  if (!lower) return null;
  const hits = (recurringTasks ?? [])
    .filter((t) => listable(t, isVisible) && (t.title || '').toLowerCase().includes(lower));
  if (!hits.length) return null;
  return [...hits].sort((a, b) => a.title.length - b.title.length)[0];
}

/** Whether the model's edit says it is about a repeating task. */
export const editNamesSeries = (edit) =>
  ['occurrence', 'series', 'following'].includes(edit?.scope) || DATE.test(edit?.occurrenceDate || '') || edit?.action === 'changeRepeat';

const scopeFor = (action, asked) => {
  const scopes = SERIES_SCOPES[action] ?? [];
  if (scopes.includes(asked)) return asked;
  // "From now on" for anything but a delete reaches every occurrence.
  if (asked === 'following' && scopes.includes('series')) return 'series';
  return scopes[0] ?? null;
};

/**
 * The model's edit to a series, made ready for the review card:
 * { ...edit, resolvedTask: template, source: 'series', occurrenceDate,
 *   scope, scopes, unsupported, recurrence?, preview? }.
 * `unsupported` is null or one of 'priority', 'moveDate', 'repeat',
 * 'notOccurrence', 'noOccurrence', 'nothing', 'failed': the card says why,
 * and the edit is not applied.
 */
export function planVoiceSeriesEdit(edit, template, { recurringTasks, projects = [], todayStr, nowIso }) {
  const action = edit.action;
  const scopes = SERIES_SCOPES[action] ?? [];
  const planned = {
    ...edit, resolvedTask: template, source: 'series',
    scope: scopeFor(action, edit.scope), scopes, unsupported: null,
  };
  if (!Object.hasOwn(SERIES_SCOPES, action)) return { ...planned, unsupported: 'nothing' };
  if (action === 'changePriority') return { ...planned, unsupported: 'priority' };

  if (DATE.test(edit.occurrenceDate || '')) {
    planned.occurrenceDate = edit.occurrenceDate;
    if (!isOccurrenceOf(template, edit.occurrenceDate)) return { ...planned, unsupported: 'notOccurrence' };
  } else {
    planned.occurrenceDate = defaultOccurrence(template, action, todayStr);
    if (!planned.occurrenceDate) return { ...planned, unsupported: 'noOccurrence' };
  }

  if (action === 'move') {
    if (DATE.test(edit.date || '') && edit.date !== planned.occurrenceDate) return { ...planned, unsupported: 'moveDate' };
    if (!TIME.test(edit.time || '')) return { ...planned, unsupported: 'nothing' };
  }
  if (action === 'changeDuration' && !(Number.isInteger(edit.duration) && edit.duration > 0)) {
    return { ...planned, unsupported: 'nothing' };
  }
  if (action === 'rename' && !(typeof edit.newTitle === 'string' && edit.newTitle.trim())) {
    return { ...planned, unsupported: 'nothing' };
  }
  if ((action === 'addTag' || action === 'removeTag') && !(typeof edit.tag === 'string' && /^[\w-]+$/.test(edit.tag))) {
    return { ...planned, unsupported: 'nothing' };
  }
  if (action === 'changeRepeat') {
    const rule = voiceRecurrenceOf(edit.recurrence);
    if (!rule) return { ...planned, unsupported: 'repeat' };
    planned.recurrence = rule;
  }

  // A dry run against the list as it is now: what the card shows is what
  // Apply would write (the new pattern's start, for a repeat), and an edit
  // the planner refuses is shown as such rather than dropped at Apply.
  const run = runVoiceSeriesEdit(recurringTasks, planned, { projects, nowIso });
  if (!run.ok) return { ...planned, unsupported: 'failed' };
  if (action === 'changeRepeat') {
    planned.preview = run.recurringTasks.find((t) => String(t.id) === String(template.id))?.recurrence ?? null;
  }
  return planned;
}

/** The title an occurrence shows: its own, else the series'. */
const occurrenceTitle = (template, dateStr) => template.exceptions?.[dateStr]?.title ?? template.title;

const retagged = (title, action, tag) => {
  if (action === 'addTag') {
    return extractTags(title).includes(tag.toLowerCase()) ? title : `${title} #${tag}`;
  }
  return title.replace(new RegExp(`\\s*#${tag}\\b`, 'gi'), '');
};

/**
 * Apply one planned series edit to the list. Returns
 * { ok: true, recurringTasks, tombstoneId } or { ok: false, error }.
 * The template is looked up again in `recurringTasks`, so a list changed
 * since the review opened (another edit in the same Apply) is edited as it
 * is now.
 */
export function runVoiceSeriesEdit(recurringTasks, edit, { projects = [], nowIso = new Date().toISOString() } = {}) {
  const list = recurringTasks ?? [];
  if (edit.unsupported) return { ok: false, error: { code: 'unsupported', message: edit.unsupported } };
  const template = list.find((t) => String(t.id) === String(edit.resolvedTask?.id));
  if (!template) return { ok: false, error: { code: 'not_found', message: 'series not found' } };
  const dateStr = edit.occurrenceDate;
  const taskId = `recurring-${template.id}-${dateStr}`;

  if (edit.action === 'complete' || edit.action === 'uncomplete') {
    const res = applySetCompletion({ recurringTasks: list }, { taskId, completed: edit.action === 'complete', nowIso });
    return res.ok ? { ok: true, recurringTasks: res.recurringTasks, tombstoneId: null } : res;
  }
  if (edit.action === 'delete') {
    if (!isOccurrenceOf(template, dateStr)) return { ok: false, error: { code: 'not_found', message: 'not an occurrence' } };
    const mode = { occurrence: 'this', following: 'future', series: 'series' }[edit.scope];
    if (!mode) return { ok: false, error: { code: 'validation', message: 'scope' } };
    return { ok: true, ...deleteRecurring(list, { templateId: template.id, dateStr, mode, nowIso }) };
  }

  const scope = edit.scope === 'series' ? 'series' : 'occurrence';
  const set = {};
  switch (edit.action) {
    case 'move': set.startTime = edit.time; break;
    case 'changeDuration': set.durationMinutes = edit.duration; break;
    case 'rename': set.title = edit.newTitle.trim(); break;
    case 'addTag':
    case 'removeTag': {
      const title = scope === 'series' ? template.title : occurrenceTitle(template, dateStr);
      set.title = retagged(title, edit.action, edit.tag);
      break;
    }
    case 'changeRepeat': {
      // The pattern is what the words changed; the series keeps its end.
      const old = template.recurrence || {};
      set.recurrence = {
        ...edit.recurrence,
        ...(old.endDate ? { endDate: old.endDate } : {}),
        ...(old.maxOccurrences ? { maxOccurrences: old.maxOccurrences } : {}),
      };
      break;
    }
    default:
      return { ok: false, error: { code: 'validation', message: `unknown action ${edit.action}` } };
  }
  const res = applyUpdateRecurringTask({ recurringTasks: list, projects }, { taskId, scope, set, nowIso });
  return res.ok ? { ok: true, recurringTasks: res.recurringTasks, tombstoneId: null } : res;
}

/** The scope after the review card's switch is pressed: the next one the action takes. */
export function nextVoiceSeriesScope(edit) {
  const scopes = edit?.scopes ?? [];
  if (scopes.length < 2) return edit?.scope ?? null;
  return scopes[(scopes.indexOf(edit.scope) + 1) % scopes.length];
}

/** Whether Apply will write this edit: resolved, and nothing the card flagged. */
export const voiceEditApplies = (edit) => !!edit?.resolvedTask && !edit.unsupported;
