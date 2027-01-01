// THE LINES THIS COPY HAS HELD (2026-12-31, buildout spec 2.11). Pure.
//
// dayGLANCE reads a task line missing from a reported note as removed. But a
// vault is shared by several computers, and one that was asleep reports its
// own copy of a note, days behind, if anything touches it before Obsidian
// Sync catches up. Lines added elsewhere meanwhile are missing there too, and
// their tasks were dropped. Only the copy itself can tell the two apart: a
// line is REMOVED if this copy had it and no longer does.
//
// So each copy keeps, per note, the tokens in the text it last reported and
// the ones gone from it since, with the time they went. A gone token is
// repeated in every later report of the note (a note has one row in the
// stream, and a report nobody pulled yet is replaced by the next) with its
// FIRST time: said again days later, it must not outrank a line that has
// been put back somewhere else.

export interface HeldNote {
  /** Tokens in the note as last reported. */
  has: string[];
  /** Token -> when it was first seen gone. */
  gone: Record<string, string>;
}
/** path -> what this copy has held of it, least recently reported first. */
export type HeldLines = Record<string, HeldNote>;

/** How long a removal is repeated. A device that has not pulled for this long keeps the task. */
export const GONE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** Notes remembered. One dropped is a note reported for the first time again. */
export const HELD_NOTES_MAX = 1000;

const tokensIn = (text: string): Set<string> => new Set([...text.matchAll(/\^dg-([A-Za-z0-9]+)/g)].map((m) => m[1]));

function nextNote(prev: HeldNote | undefined, tokens: Set<string>, at: string): HeldNote {
  const gone: Record<string, string> = {};
  const oldest = Date.parse(at) - GONE_KEEP_MS;
  for (const [token, since] of Object.entries(prev?.gone ?? {})) {
    if (!tokens.has(token) && Date.parse(since) >= oldest) gone[token] = since;
  }
  for (const token of prev?.has ?? []) if (!tokens.has(token)) gone[token] = at;
  return { has: [...tokens], gone };
}

/** The tokens this copy held in the note and `text` no longer has, or undefined for a note it has not reported before. */
export function goneLines(held: HeldLines, path: string, text: string, at: string): Record<string, string> | undefined {
  const prev = held[path];
  return prev ? nextNote(prev, tokensIn(text), at).gone : undefined;
}

/** `held` with the note as it reads now. The same object when nothing changed. */
export function noteLinesSeen(held: HeldLines, path: string, text: string, at: string): HeldLines {
  const prev = held[path];
  const next = nextNote(prev, tokensIn(text), at);
  if (prev && JSON.stringify(prev) === JSON.stringify(next)) return held;
  const out = { ...held };
  delete out[path];
  out[path] = next;
  const paths = Object.keys(out);
  for (const p of paths.slice(0, Math.max(0, paths.length - HELD_NOTES_MAX))) delete out[p];
  return out;
}

/** `held` after the note was deleted here: what it held is gone, in case it comes back without. */
export function noteDeletedHere(held: HeldLines, path: string, at: string): HeldLines {
  return held[path] ? noteLinesSeen(held, path, '', at) : held;
}

/** Whether this copy has, or has had, the line with `token` in the note. False also for a note it has not reported. */
export function everHeld(held: HeldLines, path: string, token: string): boolean {
  const note = held[path];
  return !!note && (note.has.includes(token) || token in note.gone);
}
