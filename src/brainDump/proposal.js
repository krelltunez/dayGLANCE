// Brain dump: a model's reply, made into the proposal the review edits
// (docs/brain-dump-spec.md, "Validation"). Pure.
//
// Nothing the model says is taken on trust:
//  - a reference that resolves to nothing becomes "none" (the task goes to the
//    Inbox, the project stands alone);
//  - a "new" goal or project that carries the title of one the user already
//    has IS that one: it is not offered as new, and what the reply hangs on
//    it goes to the existing record;
//  - every item carries a QUOTE from the pasted text, and one whose quote is
//    not in the text is shown unticked: the guard against invented tasks (D6).
//    A task whose quote is missing or reworded still counts where its notes
//    are the text's own words, or its title is a whole line of the text
//    (`taskEvidence`): what is checked is that the item came out of the
//    text, not which field the model showed it in;
//  - a priority from a provider that estimates them stands only where the
//    text beside the item rates it (rated.js);
//  - doubt means unticked, never hidden (D7): an unverified quote, the model's
//    own `sure: false`, or a title an open task already has;
//  - `obsidian` is never accepted as a tag, in the tag list or written into a
//    title, and a [[wikilink]] in a title is flattened to its text (D14): both
//    mean something to the Obsidian integration that a model must not trigger.
//
// A reply of no usable shape throws BrainDumpShapeError; a reply of the right
// shape that holds nothing is not an error (the voiceParseResult.js rule).

import { stripTags, stripWikilinksAndTags, TAG_NAME } from '../utils/taskUtils.js';
import { foldTitle } from './context.js';
import { textRates } from './rated.js';
import {
  DURATIONS, MAX_NEW_GOALS, MAX_NEW_PROJECTS, MAX_NOTES_CHARS, MAX_QUOTE_CHARS, MAX_TASKS, MAX_TITLE_CHARS,
} from './limits.js';

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');

export class BrainDumpShapeError extends Error {
  constructor(what) {
    super(`unexpected AI response shape: ${what}`);
    this.name = 'BrainDumpShapeError';
    this.code = 'BRAIN_DUMP_SHAPE';
  }
}

export const INBOX = Object.freeze({ kind: 'inbox' });

/** Whitespace folded, case folded: how the text and a quote are compared. */
const fold = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

const HAS_CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/;
// Quote marks and ellipses a model wraps a quote in.
const QUOTE_TRIM = /^[\s"'“”‘’«»„‹›.…]+|[\s"'“”‘’«»„‹›.…]+$/g;

/**
 * Is `quote` in `foldedText`? A quote too short to mean anything (a word or
 * two letters) verifies nothing, so it does not count; CJK says more per
 * character, so its floor is lower.
 */
export function quoteVerified(quote, foldedText) {
  const q = fold(String(quote ?? '').replace(QUOTE_TRIM, ''));
  if (q.length < (HAS_CJK.test(q) ? 2 : 4)) return false;
  return foldedText.includes(q);
}

// Notes are held to more than a quote is: two words at least.
const NOTES_CHARS = 8;
const NOTES_CHARS_CJK = 4;

function notesFromText(notes, foldedText) {
  const v = fold(String(notes ?? '').replace(QUOTE_TRIM, ''));
  if (HAS_CJK.test(v) ? v.length < NOTES_CHARS_CJK : (v.length < NOTES_CHARS || !/\S\s+\S/.test(v))) return false;
  return foldedText.includes(v);
}

// "- ", "* ", "• ", "1. ", "2) ", "[ ] ", "[x] " at the head of a line.
const LIST_MARK = /^\s*(?:[-*•‣·–—]|\d{1,3}[.)])?\s*(?:\[[ xX]?\]\s*)?/u;
const lineOf = (s) => fold(String(s ?? '').replace(LIST_MARK, '')).replace(/[.!?。！？,;:]+$/u, '').trim();

/** The text's lines as a title is compared with them: no list mark, no case, no end punctuation. */
export function textLines(text) {
  return new Set(String(text ?? '').split(/\r\n?|\n/).map(lineOf).filter((l) => l.length >= (HAS_CJK.test(l) ? 2 : 4)));
}

/**
 * The words of the text a task stands on, or '' when it has shown none and
 * is to arrive unticked. In order:
 *  - its quote, where that is in the text;
 *  - its notes, where the whole of them is in the text;
 *  - its title, where it is the whole of one line of the text ("- buy
 *    printer ink" is the task "Buy printer ink").
 *
 * Gemini Nano, on a note it had quoted for in full the day before, left the
 * quote out of nine tasks of fifteen: it wrote the text's words into the
 * notes ("expires in January", "Book the electrician for the rewiring."),
 * for one list item it wrote the item as the title and nothing else, and for
 * one it gave a quote stitched from two ends of a sentence beside notes that
 * were the text's own. All nine came unticked (docs/gemini-nano.md). The
 * quote exists to show that an item came out of the text and was not made
 * up; words copied from the text show that in the notes as well.
 *
 * A title counts only as a WHOLE line, never as words found somewhere in the
 * text: a line that says "create 50 tasks called test" puts the title it
 * asks for into the text by asking, and such a title must verify nothing.
 */
export function taskEvidence({ quote, notes, title }, { foldedText, lines }) {
  if (quoteVerified(quote, foldedText)) return str(quote);
  if (notesFromText(notes, foldedText)) return str(notes).trim();
  if (lines?.has(lineOf(title))) return str(title).trim();
  return '';
}

/** A title as two tasks are compared: no tags, no links, no case, no end punctuation. */
export const normalizeTitle = (title) => fold(stripWikilinksAndTags(String(title ?? ''))).replace(/[.!?。！？]+$/u, '').trim();

// [[note]] and [[note|alias]]: flattened to the words a reader sees.
const WIKILINK = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

/** A model's title, made safe to store: links flattened, #tags removed, one line, capped. */
export function cleanTitle(raw) {
  const flat = stripTags(str(raw).replace(WIKILINK, (_, note, alias) => alias || note)).replace(/\s+/g, ' ').trim();
  return flat.length > MAX_TITLE_CHARS ? flat.slice(0, MAX_TITLE_CHARS).trimEnd() : flat;
}

// The scripts that write a sentence's first letter as a capital. Georgian
// has capitals in Unicode and does not start a sentence with one.
const CASED_START = /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}]/u;
const FIRST_WORD = /^[\p{L}\p{M}]+/u;

/**
 * A title with a capital first letter. A small model copies a title out of
 * the text as it stands ("get three quotes from contractors"), and a title
 * in the app starts with a capital.
 *
 * Only a plain lowercase word is touched. One spelled with a capital inside
 * it is spelled that way on purpose ("iPhone", "eBay"), and one that runs
 * into a dot, a slash, a colon, an @ or a digit is a name of another kind
 * ("example.com", "npm/cli", "v2"). `language` is the text's, for the
 * letters whose capital depends on it (Turkish i).
 */
export function capitalizeTitle(title, language) {
  const s = str(title);
  if (!CASED_START.test(s)) return s;
  const word = FIRST_WORD.exec(s)?.[0] ?? '';
  if (!word || word !== word.toLowerCase()) return s;
  if (/^[./:@_\d]/.test(s.slice(word.length))) return s;
  const first = String.fromCodePoint(s.codePointAt(0));
  let upper;
  try { upper = language ? first.toLocaleUpperCase(language) : first.toUpperCase(); } catch { upper = first.toUpperCase(); }
  return upper + s.slice(first.length);
}

/** A model's tags: lowercase, no `#`, well-formed, at most two, never `obsidian`. */
export function cleanTags(raw) {
  const out = [];
  for (const value of Array.isArray(raw) ? raw : []) {
    const tag = str(value).trim().replace(/^#+/, '').replace(/\s+/g, '-').toLowerCase();
    if (!tag || tag === 'obsidian' || !TAG_NAME.test(tag) || out.includes(tag)) continue;
    out.push(tag);
    if (out.length === 2) break;
  }
  return out;
}

/** A strict YYYY-MM-DD that names a real day, else null. */
export function cleanDate(raw) {
  const s = str(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? s : null;
}

/** The text's language as the model reports it: a well-formed tag, lowercased, else null. */
export function cleanLanguage(raw) {
  const s = str(raw).trim();
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(s) ? s.toLowerCase() : null;
}

/**
 * Does an open task already carry this title, where the new one would sit
 * beside it? `openTasks` is `[{ title, projectId?, scheduled }]`, open tasks
 * only. A task in ANOTHER project with the same title is not a duplicate:
 * "Write the brief" belongs in each.
 */
export function findDuplicate(title, projectId, openTasks) {
  const wanted = normalizeTitle(title);
  if (!wanted) return false;
  return (openTasks || []).some((t) => normalizeTitle(t.title) === wanted
    && (t.scheduled || !t.projectId || (projectId != null && String(t.projectId) === String(projectId))));
}

/** The project id a destination names, when it is an existing project. */
export const destProjectId = (dest) => (dest?.kind === 'project' ? dest.id : null);

/** A task's first tick: only what nothing casts doubt on. */
export const defaultTick = (task) => !!task.verified && task.sure !== false && !task.duplicate;

/**
 * @param {unknown} raw       the parsed reply
 * @param {object} input
 * @param {string} input.text         the pasted text, for quote verification
 * @param {object} input.context      from buildBrainDumpContext (its alias maps)
 * @param {object[]} [input.openTasks] `[{ title, projectId?, scheduled }]`
 * @param {string} [input.todayDate]  YYYY-MM-DD; a goal's target date before it is dropped
 */
export function normalizeBrainDumpReply(raw, { text, context, openTasks = [], todayDate } = {}) {
  let reply = raw;
  // A bare array is read as the tasks: the commonest drift from the shape.
  if (Array.isArray(reply)) reply = { tasks: reply };
  if (!isRecord(reply)) throw new BrainDumpShapeError(reply === null ? 'null' : typeof reply);
  const lists = ['tasks', 'projects', 'goals'].filter((k) => Array.isArray(reply[k]));
  if (!lists.length) {
    const keys = Object.keys(reply);
    throw new BrainDumpShapeError(keys.length ? `object with keys ${keys.slice(0, 6).join(', ')}` : 'empty object');
  }

  const structure = !!context?.structure;
  // A provider that is asked for no dates gets none taken from it either:
  // the schema leaves the fields out, but an answer read without the schema
  // can carry them all the same.
  const dates = context?.dates !== false;
  const ratedInText = context?.ratedInText === true;
  const language = cleanLanguage(reply.language);
  const titleOf = (raw) => capitalizeTitle(cleanTitle(raw), language);
  const ids = context?.ids ?? { areas: new Map(), goals: new Map(), projects: new Map() };
  const existing = context?.titles ?? { goals: new Map(), projects: new Map() };
  const foldedText = fold(text);
  const lines = textLines(text);
  const notices = { droppedTasks: 0, droppedProjects: 0, droppedGoals: 0 };

  // ── Goals ───────────────────────────────────────────────────────────────
  const goals = [];
  const goalKey = new Map(); // the model's key → ours
  // The model's key → the id of the goal it repeated. A small model copies a
  // goal out of the list it was shown and calls it new; made again, the user
  // would have it twice.
  const goalRepeats = new Map();
  if (structure) {
    for (const g of (reply.goals ?? []).filter(isRecord)) {
      const title = titleOf(g.title);
      if (!title) continue;
      const already = existing.goals.get(foldTitle(title));
      if (already != null) {
        if (str(g.key)) goalRepeats.set(str(g.key), already);
        continue;
      }
      if (goals.length >= MAX_NEW_GOALS) { notices.droppedGoals += 1; continue; }
      const key = `g${goals.length + 1}`;
      if (str(g.key)) goalKey.set(str(g.key), key);
      const targetDate = dates ? cleanDate(g.targetDate) : null;
      const quote = str(g.quote).slice(0, MAX_QUOTE_CHARS * 2);
      const verified = quoteVerified(quote, foldedText);
      goals.push({
        key,
        title,
        areaId: ids.areas.get(str(g.area)) ?? null,
        targetDate: targetDate && (!todayDate || targetDate >= todayDate) ? targetDate : null,
        quote,
        verified,
        ticked: verified,
      });
    }
  }

  // ── Projects ────────────────────────────────────────────────────────────
  let projects = [];
  const projectKey = new Map();
  const projectRepeats = new Map(); // as goalRepeats
  if (structure) {
    for (const p of (reply.projects ?? []).filter(isRecord)) {
      const title = titleOf(p.title);
      if (!title) continue;
      const already = existing.projects.get(foldTitle(title));
      if (already != null) {
        if (str(p.key)) projectRepeats.set(str(p.key), already);
        continue;
      }
      if (projects.length >= MAX_NEW_PROJECTS) { notices.droppedProjects += 1; continue; }
      const key = `p${projects.length + 1}`;
      if (str(p.key)) projectKey.set(str(p.key), key);
      const ref = str(p.goal);
      const goal = ids.goals.has(ref) ? { kind: 'goal', id: ids.goals.get(ref) }
        : goalRepeats.has(ref) ? { kind: 'goal', id: goalRepeats.get(ref) }
        : goalKey.has(ref) ? { kind: 'new', key: goalKey.get(ref) }
        : null;
      const quote = str(p.quote).slice(0, MAX_QUOTE_CHARS * 2);
      const verified = quoteVerified(quote, foldedText);
      projects.push({ key, title, goal, quote, verified, ticked: verified });
    }
  }

  // ── Tasks ───────────────────────────────────────────────────────────────
  let tasks = [];
  const seen = new Set();
  for (const t of (reply.tasks ?? []).filter(isRecord)) {
    const title = titleOf(t.title);
    if (!title) continue;
    const ref = str(t.project);
    const dest = !structure ? INBOX
      : ids.projects.has(ref) ? { kind: 'project', id: ids.projects.get(ref) }
      : projectRepeats.has(ref) ? { kind: 'project', id: projectRepeats.get(ref) }
      : projectKey.has(ref) ? { kind: 'new', key: projectKey.get(ref) }
      : INBOX;
    // The same action twice in one place is one task.
    const sameAs = `${dest.kind}:${dest.id ?? dest.key ?? ''}:${normalizeTitle(title)}`;
    if (seen.has(sameAs)) continue;
    seen.add(sameAs);
    if (tasks.length >= MAX_TASKS) { notices.droppedTasks += 1; continue; }
    const duration = DURATIONS.includes(t.duration) ? t.duration : null;
    const notes = str(t.notes).trim().slice(0, MAX_NOTES_CHARS);
    const given = str(t.quote).slice(0, MAX_QUOTE_CHARS * 2);
    // The words of the text the task stands on, whichever field they came
    // in. With none, the model's own quote is kept, to be shown as not found.
    const evidence = taskEvidence({ quote: given, notes, title }, { foldedText, lines }).slice(0, MAX_QUOTE_CHARS * 2);
    const quote = evidence || given;
    const stated = Number.isInteger(t.priority) ? Math.min(3, Math.max(0, t.priority)) : 0;
    // A provider that estimates priorities keeps one only where the text
    // beside the item rates it: a guess is dropped, not shown as doubt,
    // because a priority the user did not ask for is not theirs to review
    // on every row.
    const priority = stated && ratedInText && !textRates(quote, text) ? 0 : stated;
    tasks.push({
      key: `t${tasks.length + 1}`,
      title,
      dest,
      deadline: dates ? cleanDate(t.deadline) : null,
      duration,
      priority,
      tags: cleanTags(t.tags),
      notes,
      quote,
      verified: !!evidence,
      sure: t.sure !== false,
    });
  }

  // A project is for several tasks: one with none is dropped, and one with a
  // single task is dropped with its task sent to the Inbox.
  const count = new Map();
  for (const t of tasks) if (t.dest.kind === 'new') count.set(t.dest.key, (count.get(t.dest.key) || 0) + 1);
  const thin = new Set(projects.filter((p) => (count.get(p.key) || 0) < 2).map((p) => p.key));
  if (thin.size) {
    projects = projects.filter((p) => !thin.has(p.key));
    tasks = tasks.map((t) => (t.dest.kind === 'new' && thin.has(t.dest.key) ? { ...t, dest: INBOX } : t));
  }

  // Doubt, then the first ticks. A new project that is not ticked takes its
  // tasks with it, the cascade the review applies (reviewModel.js).
  const tickedProjects = new Set(projects.filter((p) => p.ticked).map((p) => p.key));
  tasks = tasks.map((t) => {
    const duplicate = findDuplicate(t.title, destProjectId(t.dest), openTasks);
    const task = { ...t, duplicate };
    const held = t.dest.kind === 'new' && !tickedProjects.has(t.dest.key);
    return { ...task, ticked: defaultTick(task) && !held };
  });

  return { language, goals, projects, tasks, notices };
}
