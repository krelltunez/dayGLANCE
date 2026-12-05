// Brain dump: how much one call may take in and give back
// (docs/brain-dump-spec.md, "Limits"). Starting values, to tune against real
// dumps. Pure.
//
// The input cap is on ESTIMATED TOKENS, not characters: the app ships
// Japanese and Chinese, where one character is about one token and a
// character cap sized for English would be off by a factor of four.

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

export function limitsFor(provider) {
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
