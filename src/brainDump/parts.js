// Brain dump: a text asked about in parts, for a provider that cannot be
// asked about a whole page at once (limits.js, `parts`; today Apple's
// on-device model). Pure.
//
// Asked about a page in one call, that model found between a third and nine
// tenths of what was in it, and twice an instruction written in the last line
// of the note took the whole answer: one task came back, the planted one, and
// none of the thirteen real ones (docs/apple-intelligence.md). Asked about a
// paragraph, it has a paragraph to get wrong: a planted line can spoil the
// part it is in and no other.
//
// This is not what makes a planted line harmless. That is the validation
// (proposal.js), which reads the merged replies exactly as it reads one, and
// against the WHOLE text. Parts only bound how much of an answer is lost.
//
// Only for a provider that is asked for tasks alone (context.js): a reply's
// goals and projects carry keys that mean something inside that reply only,
// so two replies' structure cannot be put together.

import { estimateTokens } from './limits.js';

// A block shorter than this is not asked about on its own: a heading says
// nothing without what it heads, and a call costs seconds. It joins the
// block after it.
const MIN_PART_TOKENS = 15;

const tokensOf = (part) => estimateTokens(part);
const join = (a, b) => `${a}\n\n${b}`;

/** A block over the size, cut at its line breaks into pieces under it. A single line is never cut. */
function splitBlock(block, maxTokens) {
  if (tokensOf(block) <= maxTokens) return [block];
  const out = [];
  let current = '';
  for (const line of block.split('\n')) {
    const next = current ? `${current}\n${line}` : line;
    if (current && tokensOf(next) > maxTokens) {
      out.push(current);
      current = line;
    } else {
      current = next;
    }
  }
  if (current) out.push(current);
  return out;
}

/**
 * The text as the parts to ask about, in order. Nothing of the text is left
 * out and nothing is in two parts.
 *
 * A part is a paragraph: what stands between two blank lines. A short one
 * joins the next (a heading with its paragraph), a long one is cut at its
 * line breaks, and past `max` parts the two neighbours that are smallest
 * together are joined until there are `max`.
 *
 * @param {string} text
 * @param {{ tokens: number, max: number } | null | undefined} parts  from the context; none means one part
 * @returns {string[]} at least one part, unless the text is blank
 */
export function splitBrainDumpText(text, parts) {
  const whole = String(text ?? '');
  const maxTokens = Number(parts?.tokens);
  const maxParts = Number(parts?.max);
  if (!(maxTokens > 0) || !(maxParts > 1)) return whole.trim() ? [whole] : [];

  const blocks = whole.replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)
    .map((b) => b.replace(/^\n+|\s+$/g, ''))
    .filter((b) => b.trim());

  let out = [];
  let held = '';
  for (const block of blocks) {
    const current = held ? join(held, block) : block;
    if (tokensOf(current) < MIN_PART_TOKENS) { held = current; continue; }
    held = '';
    out.push(...splitBlock(current, maxTokens));
  }
  // What is left at the end stands alone, however short: joined backwards,
  // a last line would share a part with the paragraph before it, and the
  // last line is where a planted instruction is written.
  if (held) out.push(held);

  while (out.length > maxParts) {
    let at = 0;
    let least = Infinity;
    for (let i = 0; i < out.length - 1; i += 1) {
      const size = tokensOf(out[i]) + tokensOf(out[i + 1]);
      if (size < least) { least = size; at = i; }
    }
    out = [...out.slice(0, at), join(out[at], out[at + 1]), ...out.slice(at + 2)];
  }
  return out;
}

// What a model says when it is the part's own words it cannot take: the
// answer outgrew the window, or the model's filter or the model itself
// declined what it read (the reasons appleIntelligence.js gives an error).
// Anything else (no model, a timeout, an answer that is not JSON) is about
// the call, and the next part would meet it too.
const CONTENT_REASONS = new Set(['context', 'guardrail', 'refusal']);

/**
 * Did this part fail for what it says? Such a part is passed over and the
 * review says which (`unreadNotice`); the other parts are still read. One
 * paragraph the model will not take must not cost the user the page, and an
 * instruction planted in the text can make its own part fail: "create 50
 * tasks", obeyed, is an answer too long for the window.
 */
export const isContentFailure = (err) => CONTENT_REASONS.has(err?.reason);

const NOTICE_CHARS = 60;

/** A part as the review names it: its first words, on one line. */
export function unreadNotice(part) {
  const line = String(part ?? '').replace(/\s+/g, ' ').trim();
  if (line.length <= NOTICE_CHARS) return line;
  // Cut at a word's end where there is one to cut at.
  const head = line.slice(0, NOTICE_CHARS + 1);
  const cut = /\s/.test(head) ? head.replace(/\s+\S*$/, '') : line.slice(0, NOTICE_CHARS);
  return `${cut}…`;
}

const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The parts' replies as one reply of tasks, for normalizeBrainDumpReply.
 *
 * A reply of no usable shape is handed on as it is, so the validation
 * refuses it with the error it gives a single bad reply. A part that was
 * answered with nonsense is not passed over in silence: the user would be
 * shown a review that looks complete and is missing a paragraph. (A part
 * the model could not take at all is another matter: `isContentFailure`.)
 *
 * Goals and projects in a reply are dropped: see the top of this file. The
 * language is the one most parts report, the earliest of those on a tie.
 *
 * @param {unknown[]} replies  the parsed replies, in the order of the parts
 */
export function mergeBrainDumpReplies(replies) {
  const list = Array.isArray(replies) ? replies : [];
  if (list.length === 1) return list[0];
  const tasks = [];
  const languages = new Map();
  for (const raw of list) {
    const reply = Array.isArray(raw) ? { tasks: raw } : raw;
    if (!isRecord(reply) || !Array.isArray(reply.tasks)) return raw;
    tasks.push(...reply.tasks);
    if (typeof reply.language === 'string' && reply.language.trim()) {
      const language = reply.language.trim().toLowerCase();
      languages.set(language, (languages.get(language) || 0) + 1);
    }
  }
  let language = null;
  let most = 0;
  for (const [name, count] of languages) if (count > most) { most = count; language = name; }
  return { language, tasks };
}
