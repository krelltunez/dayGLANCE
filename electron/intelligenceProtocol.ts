// The wire protocol between the Electron main process and the Apple
// Intelligence helper (electron/native/intelligence-helper), and the
// resolution of where that helper lives. Pure functions, no Electron imports,
// so all of it is unit tested without a runtime; electron/intelligence.ts is
// the thin plumbing over it. docs/apple-intelligence.md.
//
// The renderer sends the three messages src/appleIntelligence.js speaks:
//   { op: 'status' }
//   { op: 'complete', id, instructions, prompt, schema? }
//   { op: 'cancel', id }
// and each becomes one line to the helper, with a frame id of the main
// process's own; the helper answers every line with one line carrying the
// same id. The helper's `reply` is a JSON document inside a string (the Swift
// core's answer, passed through whole), which is opened here.

export const HELPER_NAME = 'dayglance-intelligence-helper';

/**
 * The most text one call may carry, in characters. The model's window is a
 * few thousand tokens, so anything near this is refused by the model anyway;
 * the cap only keeps a runaway caller from pushing megabytes down a pipe.
 */
export const MAX_REQUEST_CHARS = 400_000;

/**
 * Where to look for the helper binary: bundled under
 * Contents/Resources/intelligence-helper in packaged builds (electron-builder
 * extraResources), or the local build output in dev. The same resolution as
 * the calendar and speech helpers.
 */
export function helperCandidates(opts: {
  isPackaged: boolean;
  resourcesPath: string;
  devRoot: string;
  join: (...parts: string[]) => string;
}): string[] {
  const { isPackaged, resourcesPath, devRoot, join } = opts;
  return isPackaged
    ? [join(resourcesPath, 'intelligence-helper', HELPER_NAME)]
    : [join(devRoot, 'electron', 'native', 'intelligence-helper', 'build', HELPER_NAME)];
}

/**
 * macOS only, and only when the helper shipped. Whether THIS Mac can run the
 * model is the helper's to say (its `status` reply), not something decided
 * here: an Intel Mac and a Mac on an older system both have the helper and
 * are told "unsupported" by it.
 */
export function isIntelligenceSupported(platform: string, helperExists: boolean): boolean {
  return platform === 'darwin' && helperExists;
}

export type HelperFrame =
  | { kind: 'status' | 'complete' | 'cancel'; frameId: string; line: string }
  | { kind: 'refused'; reason: string };

/** The helper's id for a renderer's call: unique across windows, and the same for the call and its cancel. */
export function callFrameId(senderId: number, callId: string): string {
  return `call:${senderId}:${callId}`;
}

/**
 * One renderer message as a line for the helper. `nextId` supplies the frame
 * id for a status or a cancel; a completion's is derived from the call's own
 * id, so its cancel can name it. Anything malformed is refused here and
 * never reaches the helper.
 */
export function helperFrame(message: unknown, senderId: number, nextId: () => string): HelperFrame {
  if (!message || typeof message !== 'object') return { kind: 'refused', reason: 'not a message' };
  const m = message as Record<string, unknown>;
  switch (m.op) {
    case 'status': {
      const frameId = nextId();
      return { kind: 'status', frameId, line: JSON.stringify({ id: frameId, op: 'status' }) + '\n' };
    }
    case 'complete': {
      if (typeof m.id !== 'string' || !m.id) return { kind: 'refused', reason: 'missing id' };
      if (typeof m.prompt !== 'string') return { kind: 'refused', reason: 'missing prompt' };
      const instructions = typeof m.instructions === 'string' ? m.instructions : '';
      // The answer's shape, as the JSON string the renderer made of it. Passed
      // on as it is: the Swift core reads it, and answers "badSchema" to one
      // it cannot use. Anything that is not a string is no schema.
      const schema = typeof m.schema === 'string' && m.schema ? m.schema : undefined;
      if (instructions.length + m.prompt.length + (schema?.length ?? 0) > MAX_REQUEST_CHARS) return { kind: 'refused', reason: 'too long' };
      const frameId = callFrameId(senderId, m.id);
      return {
        kind: 'complete',
        frameId,
        line: JSON.stringify({ id: frameId, op: 'complete', instructions, prompt: m.prompt, ...(schema ? { schema } : {}) }) + '\n',
      };
    }
    case 'cancel': {
      if (typeof m.id !== 'string' || !m.id) return { kind: 'refused', reason: 'missing id' };
      const frameId = nextId();
      return {
        kind: 'cancel',
        frameId,
        line: JSON.stringify({ id: frameId, op: 'cancel', target: callFrameId(senderId, m.id) }) + '\n',
      };
    }
    default:
      return { kind: 'refused', reason: 'unknown op' };
  }
}

/**
 * One line of helper stdout: the frame it answers, and the answer opened.
 * A line that is not a well-formed answer yields null rather than throwing:
 * a stray log line from a framework must not take the helper's other calls
 * down. An answer whose `reply` cannot be opened is still an answer, with a
 * null reply, so its caller is released instead of waiting for ever.
 */
export function parseReplyLine(line: string): { frameId: string; reply: Record<string, unknown> | null } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj: unknown;
  try { obj = JSON.parse(trimmed); } catch { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const rec = obj as Record<string, unknown>;
  if (typeof rec.id !== 'string' || !rec.id) return null;
  let reply: Record<string, unknown> | null = null;
  if (typeof rec.reply === 'string') {
    try {
      const parsed: unknown = JSON.parse(rec.reply);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) reply = parsed as Record<string, unknown>;
    } catch { /* an unreadable reply is a null reply */ }
  }
  return { frameId: rec.id, reply };
}

/**
 * Splits a stdout chunk into complete lines, carrying the unterminated tail
 * forward. A pipe delivers bytes, not frames: one read may hold two answers,
 * or half of one (an answer is as long as the model's text).
 */
export function splitLines(buffered: string): { lines: string[]; rest: string } {
  const parts = buffered.split('\n');
  const rest = parts.pop() ?? '';
  return { lines: parts, rest };
}

/** The reply a caller gets when the helper could not be asked at all. */
export function failureReply(name: string, message: string): Record<string, unknown> {
  return { error: { case: name, type: '', message } };
}
