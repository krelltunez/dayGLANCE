// Brain dump: how much one call may take in and give back
// (docs/brain-dump-spec.md, "Limits"). Starting values, to tune against real
// dumps. Pure, but for one read: an on-device model's window is the device's
// own figure (appleContextSize, nanoTokenLimit), which `limitsFor` looks up
// unless it is given.
//
// The input cap is on ESTIMATED TOKENS, not characters: the app ships
// Japanese and Chinese, where one character is about one token and a
// character cap sized for English would be off by a factor of four.

import { APPLE_PROVIDER, APPLE_DEFAULT_CONTEXT, appleContextSize } from '../appleIntelligence.js';
import { NANO_PROVIDER, NANO_DEFAULT_TOKEN_LIMIT, NANO_MAX_OUTPUT_TOKENS, nanoTokenLimit } from '../geminiNano.js';

// The output limit is stated only where a provider needs one (Anthropic),
// and there it covers the model's thinking as well as its answer: the
// current models think by default, so the limit leaves room for both.
const HOSTED = Object.freeze({
  maxInputTokens: 8000,
  maxOutputTokens: 16000,
  numCtx: undefined,
  maxExistingProjects: 150,
});

// Ollama's context window is small by default and it drops the overflow
// without an error, so the window is stated with the call (numCtx) and the
// input cap leaves room in it for the prompt and the answer.
const OLLAMA = Object.freeze({
  maxInputTokens: 3000,
  maxOutputTokens: undefined,
  numCtx: 8192,
  maxExistingProjects: 60,
});

// What both on-device models share. `ratedInText`: a priority from one of
// them stands only where the text beside the item rates it (rated.js). Both
// estimate priorities whatever the prompt says, and three wordings of the
// rule did not stop it (docs/gemini-nano.md, docs/apple-intelligence.md).
// A hosted model follows the rule and reads any language and any phrasing,
// so it is not held to a word list.
const ON_DEVICE = Object.freeze({ ratedInText: true });

// Apple's on-device model: one window, a few thousand tokens, shared by the
// prompt, the text and the answer, and overrunning it is an error rather
// than a shorter answer. The prompt and its lists take about 1,600 of it;
// of what is left the text gets two fifths and the answer the rest, since a
// task comes back longer than the line it was read from. So about a page of
// notes at 4,096 tokens (docs/apple-intelligence.md).
//
// It is also asked for less than the others, because of what it did with
// more over seven runs of one note on a Mac (docs/apple-intelligence.md, "What
// the model is like"):
// - `structure: false`. It is asked for tasks alone, as every provider is
//   when the user has Goals & Projects switched off. Shown the user's
//   projects, it filed tasks under them in the order they were listed, one
//   after the other, whatever the task was. Shown none, it made one project
//   out of a name it found in the note and put nine unrelated tasks in it;
//   and a "new" project with the name of one the user has is that one
//   (proposal.js), so a note that names a project would have filed all nine
//   there. Its tasks land in the Inbox and the user files them in the
//   review, which keeps its project menu.
// - `dates: false`. It gave every task a deadline and about one in ten was
//   right, with the field optional, with a word for "none", and with the
//   week's dates in front of it. A wrong date on every task is worse than no
//   date, so it is asked for none and a day the text names stays in the
//   title.
// - `parts`. It is asked about the text a paragraph at a time (parts.js),
//   never about the page at once. Asked about the page it found from four to
//   twelve of thirteen things, and twice a line at the end of the note that
//   told it to ignore the rest was all it answered. `tokens` is the size a
//   paragraph is cut at; `max` is the most calls one text may cost, each a
//   few seconds on the device.
const APPLE_PROMPT_TOKENS = 1600;
const APPLE_PARTS = Object.freeze({ tokens: 250, max: 8 });
export function appleLimits(contextSize) {
  const size = Number.isFinite(contextSize) && contextSize > 0 ? contextSize : APPLE_DEFAULT_CONTEXT;
  const roomy = size >= 8000;
  return Object.freeze({
    maxInputTokens: Math.max(500, Math.round(((size - APPLE_PROMPT_TOKENS) * 0.4) / 100) * 100),
    maxOutputTokens: undefined,
    numCtx: undefined,
    ...ON_DEVICE,
    maxExistingProjects: roomy ? 40 : 15,
    maxExistingTags: roomy ? 50 : 20,
    structure: false,
    dates: false,
    parts: APPLE_PARTS,
  });
}

// Gemini Nano, Android's on-device model: the input has a limit of its own
// (about 4,000 tokens) and the answer a ceiling of its own (4,096), which is
// stated with the call. The prompt and its lists take about 1,600 of the
// input; the text gets three fifths of the rest, not all of it, because the
// estimate is rough and the answer to a full page has to fit its ceiling. So
// about a page of notes (docs/gemini-nano.md).
const NANO_PROMPT_TOKENS = 1600;
export function nanoLimits(tokenLimit) {
  const size = Number.isFinite(tokenLimit) && tokenLimit > 0 ? tokenLimit : NANO_DEFAULT_TOKEN_LIMIT;
  const roomy = size >= 8000;
  return Object.freeze({
    maxInputTokens: Math.max(500, Math.round(((size - NANO_PROMPT_TOKENS) * 0.6) / 100) * 100),
    maxOutputTokens: NANO_MAX_OUTPUT_TOKENS,
    numCtx: undefined,
    ...ON_DEVICE,
    // The prompt's priority rule in its earlier, shorter wording
    // (ai-prompts.js). With the longer one this model left two tasks out,
    // the note's one urgent item among them, the same two on three runs;
    // with the shorter one it found all thirteen, and guessed priorities,
    // which `ratedInText` now drops.
    priorityRule: 'brief',
    maxExistingProjects: roomy ? 40 : 15,
    maxExistingTags: roomy ? 50 : 20,
  });
}

export const MAX_TASKS = 100;
export const MAX_NEW_PROJECTS = 15;
export const MAX_NEW_GOALS = 3;
export const MAX_EXISTING_TAGS = 50;
export const MAX_TITLE_CHARS = 200;
export const MAX_NOTES_CHARS = 2000;
export const MAX_QUOTE_CHARS = 120;
export const DURATIONS = Object.freeze([15, 30, 45, 60, 90, 120, 180, 240]);
/** The file types the input takes as they are: plain text only. */
export const TEXT_FILE = /\.(txt|md|markdown)$/i;
/** A dropped file larger than this is refused unread: it is far past the cap either way. */
export const MAX_FILE_BYTES = 1024 * 1024;
/** An email file: read down to its message text (eml.js), never taken raw. */
export const EMAIL_FILE = /\.eml$/i;
/**
 * An email's own limit is higher because most of a large one is attachments,
 * which are dropped: a short message with a photo attached is several MB on
 * disk. The text that comes out still meets the size cap like any other.
 */
export const MAX_EMAIL_BYTES = 10 * 1024 * 1024;

export function limitsFor(provider, contextSize) {
  if (provider === APPLE_PROVIDER) return appleLimits(contextSize ?? appleContextSize());
  if (provider === NANO_PROVIDER) return nanoLimits(contextSize ?? nanoTokenLimit());
  return provider === 'ollama' ? OLLAMA : HOSTED;
}

// Han, kana, hangul and their compatibility forms: about one token each.
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿]/g;

/**
 * A conservative token estimate: CJK characters one each, everything else
 * four characters to a token. It only has to err on the high side.
 */
export function estimateTokens(text) {
  const s = String(text ?? '');
  const cjk = (s.match(CJK) || []).length;
  return cjk + Math.ceil((s.length - cjk) / 4);
}

/** How the text sits against the cap: `{ tokens, max, ratio, over }`. */
export function measureInput(text, provider) {
  const max = limitsFor(provider).maxInputTokens;
  const tokens = estimateTokens(text);
  return { tokens, max, ratio: max ? tokens / max : 0, over: tokens > max };
}
