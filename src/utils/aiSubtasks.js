// What "Generate subtasks" makes of a model's answer.
//
// The prompt asks for { "subtasks": [{ "title", "duration" }] }. A large model
// returns exactly that. A small one (the on-device model, a local one) returns
// the same list in a slightly different wrapping often enough that reading
// only the exact shape turned a usable answer into nothing at all, silently.
// So the list is taken where it plainly is, and each entry is read for what it
// plainly says. Nothing is invented: an entry without a title is dropped.

/**
 * The answer's shape, for a provider that can be held to one while it writes
 * (the on-device model, `appleIntelligence.js`): the structure the prompt
 * describes in words. Left to itself that model returned one subtask and
 * closed the list with the wrong bracket; held to this it returns valid
 * JSON. The other providers ignore it.
 *
 * The prompt asks every provider for three to eight. This asks for five to
 * eight, because the on-device model stops at whatever the least allowed is:
 * with three it broke "Make pancakes" into heating the stove, mixing the dry
 * ingredients and pouring the batter, and there is no batter in that plan.
 * Five is where a plan of this size stops having room to skip a step.
 */
export const AI_SUBTASKS_SCHEMA = Object.freeze({
  kind: 'object',
  properties: [{
    name: 'subtasks',
    description: 'Every step needed to finish the task, in the order they are done. Do not skip a step.',
    value: {
      kind: 'array',
      min: 5,
      max: 8,
      items: {
        kind: 'object',
        properties: [
          { name: 'title', description: 'A short actionable step, 2 to 8 words', value: { kind: 'string' } },
          { name: 'duration', description: 'Estimated minutes', value: { kind: 'integer', min: 5, max: 240 } },
        ],
      },
    },
  }],
});

const MAX_SUBTASKS = 20;
const MAX_TITLE = 200;
const MAX_MINUTES = 24 * 60;

// The key the prompt names first, then the ones a model reaches for instead.
const LIST_KEYS = ['subtasks', 'tasks', 'steps', 'items'];
const TITLE_KEYS = ['title', 'name', 'task', 'step', 'text'];

function listOf(result) {
  if (Array.isArray(result)) return result;
  if (!result || typeof result !== 'object') return [];
  for (const key of LIST_KEYS) if (Array.isArray(result[key])) return result[key];
  return [];
}

function titleOf(entry) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object') return '';
  for (const key of TITLE_KEYS) if (typeof entry[key] === 'string' && entry[key].trim()) return entry[key];
  return '';
}

// "1. Book the hall", "- Book the hall", "[ ] Book the hall": the marker a
// model puts in front of a line it was asked to return as data.
function cleanTitle(raw) {
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:[-*•]\s+|\d{1,2}[.)]\s+|\[[ xX]?\]\s*)+/, '')
    .trim()
    .slice(0, MAX_TITLE);
}

function durationOf(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry.duration;
  // 30, "30", "30 min": whole minutes. Anything else is no estimate.
  const minutes = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number.parseFloat(raw) : NaN;
  if (!Number.isFinite(minutes) || minutes <= 0 || minutes > MAX_MINUTES) return null;
  return Math.round(minutes);
}

/**
 * The subtasks in a model's parsed answer: `[{ title, duration? }]`, in the
 * order given, at most twenty. Empty when the answer holds none. Pure.
 */
export function readAiSubtasks(result) {
  const out = [];
  for (const entry of listOf(result)) {
    const title = cleanTitle(titleOf(entry));
    if (!title) continue;
    const duration = durationOf(entry);
    out.push(duration ? { title, duration } : { title });
    if (out.length === MAX_SUBTASKS) break;
  }
  return out;
}

const MAX_EXCERPT = 240;

/**
 * The start of what the model said, on one line, for the message shown when
 * its answer could not be used. Shown on this screen only: it is never
 * stored or logged. Empty when the model said nothing.
 */
export function aiAnswerExcerpt(answer) {
  const text = typeof answer === 'string' ? answer.replace(/\s+/g, ' ').trim() : '';
  return text.length > MAX_EXCERPT ? `${text.slice(0, MAX_EXCERPT)}…` : text;
}

/**
 * Why "Generate subtasks" produced nothing: `{ unreadable, detail }`.
 * `unreadable` is "the model answered, and its answer held no subtasks"; the
 * detail is then the answer's first words, so the user (and a bug report) can
 * see what it said. Anything else is the provider's or the device's own
 * message. Pure.
 */
export function aiSubtasksFailure(err, answer) {
  if (!err || err.code === 'AI_JSON') return { unreadable: true, detail: aiAnswerExcerpt(answer) };
  return { unreadable: false, detail: typeof err.message === 'string' ? err.message : '' };
}
