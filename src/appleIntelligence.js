// Apple Intelligence as an AI provider: the language model that ships with
// the system, running on the device (docs/apple-intelligence.md). No key, no
// account, nothing sent to a server.
//
// It is reached through the native shell, never by fetch:
//   iPhone   a WebKit message handler (AppleIntelligenceMessageHandler.swift)
//   Mac      a bundled Swift helper, driven by the main process
//            (electron/intelligence.ts)
// Both speak the same three messages and answer the same shapes, so this
// module is the only place that knows there are two:
//   { op: 'status' }                           → { availability, contextSize? }
//   { op: 'complete', id, instructions, prompt, schema? } → { text } | { error }
//   { op: 'cancel', id }                       → { ok }
//
// The native side is kept as thin as it can be: it reports the framework's
// own words (the availability case, the error's case name) and every decision
// about what they mean is made here, where it is tested.

/** The provider id in the AI config. */
export const APPLE_PROVIDER = 'apple';
/** The config's `model` while this provider is selected: there is one, the system's. */
export const APPLE_MODEL = 'apple-on-device';
/** The framework's documented window, used until the device reports its own. */
export const APPLE_DEFAULT_CONTEXT = 4096;
/**
 * How long one answer may take. A full window at an on-device pace is about a
 * minute; past this the call is cancelled and reported, because a shell that
 * never answers would otherwise leave a spinner up for good.
 */
export const APPLE_TIMEOUT_MS = 180_000;
/**
 * How long an answer held to a schema may take before the question is asked
 * again in plain words. Guided generation is the part of the framework this
 * app knows least: its first real call on a Mac ran for three minutes and
 * never answered, where the plain call had answered in seconds. So it gets a
 * short lead, and the plain call is always behind it.
 */
export const APPLE_GUIDED_TIMEOUT_MS = 60_000;

// ── Transport ────────────────────────────────────────────────────────────────

function transport() {
  if (typeof window === 'undefined') return null;
  const ios = window.webkit?.messageHandlers?.dgAppleIntelligence;
  if (typeof ios?.postMessage === 'function') return (message) => ios.postMessage(message);
  const desktop = window.electronAPI?.appleIntelligence;
  if (desktop?.supported === true && typeof desktop.send === 'function') return (message) => desktop.send(message);
  return null;
}

/** A reply is a JSON string from iOS and an object from the desktop. Anything else is no reply. */
export function parseAppleReply(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function ask(send, message) {
  return parseAppleReply(await send(message));
}

// ── Status ───────────────────────────────────────────────────────────────────
//
// `state` is one of:
//   none               this platform has no bridge to the model (Android, the
//                      web, Windows, Linux, an older shell)
//   unknown            there is a bridge and it has not answered yet
//   unsupported        the system is older than the framework
//   deviceNotEligible  the hardware cannot run Apple Intelligence
//   notEnabled         Apple Intelligence is switched off in the system's settings
//   modelNotReady      it is on, and the model is still downloading
//   unavailable        the framework said no and gave a reason this app does not know
//   available          it can be called

const NONE = Object.freeze({ state: 'none', contextSize: null });
const UNKNOWN = Object.freeze({ state: 'unknown', contextSize: null });

const AVAILABILITY = {
  available: 'available',
  unsupported: 'unsupported',
  deviceNotEligible: 'deviceNotEligible',
  appleIntelligenceNotEnabled: 'notEnabled',
  modelNotReady: 'modelNotReady',
};

/** The native status reply, as this app's state. Pure. */
export function normalizeAppleStatus(reply) {
  if (!reply || typeof reply.availability !== 'string') return UNKNOWN;
  const state = AVAILABILITY[reply.availability] || 'unavailable';
  const size = Number(reply.contextSize);
  return {
    state,
    // Only a model that can answer has a window worth sizing anything by.
    contextSize: state === 'available' ? (Number.isFinite(size) && size >= 1024 ? Math.floor(size) : APPLE_DEFAULT_CONTEXT) : null,
  };
}

let status = UNKNOWN;
let pending = null;
const listeners = new Set();

/**
 * What is known about the model on this device, without asking. The same
 * object until it changes, so it can be a `useSyncExternalStore` snapshot.
 */
export function appleStatus() {
  return transport() ? status : NONE;
}

export function subscribeAppleStatus(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function setStatus(next) {
  if (next.state === status.state && next.contextSize === status.contextSize) return;
  status = next;
  for (const listener of [...listeners]) {
    try { listener(); } catch { /* one listener must not stop the others */ }
  }
}

/**
 * Ask the device. Callers that arrive while a question is out share its
 * answer. A bridge that fails to answer leaves the state as it was: a model
 * that was available a moment ago is not switched off by one lost message.
 */
export function refreshAppleStatus() {
  const send = transport();
  if (!send) return Promise.resolve(NONE);
  if (!pending) {
    pending = ask(send, { op: 'status' })
      .then((reply) => { const next = normalizeAppleStatus(reply); if (next !== UNKNOWN) setStatus(next); })
      .catch(() => {})
      .then(() => { pending = null; return status; });
  }
  return pending;
}

/** Can the model be called right now. */
export function appleAvailable() {
  return appleStatus().state === 'available';
}

/**
 * Is this provider worth listing in Settings: the device could run it, even
 * if it is switched off or still downloading. A device that never can is not
 * offered a provider it would only see an apology for.
 */
export function appleOffered() {
  return ['available', 'notEnabled', 'modelNotReady', 'unavailable'].includes(appleStatus().state);
}

/** The model's context window in tokens: the device's own figure, or the documented one. */
export function appleContextSize() {
  return appleStatus().contextSize || APPLE_DEFAULT_CONTEXT;
}

// ── Errors ───────────────────────────────────────────────────────────────────

const MESSAGES = {
  context: 'This is too long for the on-device model',
  guardrail: 'The on-device model’s safety filter blocked this request',
  refusal: 'The model declined this request',
  language: 'The on-device model does not support this language',
  rateLimited: 'Apple Intelligence is busy. Try again in a moment',
  notReady: 'The Apple Intelligence model is not ready on this device yet',
  timeout: 'The on-device model took too long to answer',
  unavailable: 'Apple Intelligence is not available on this device',
  failed: 'Apple Intelligence could not answer',
};

// The framework's error cases, old names (iOS 26) and new (iOS 27), by what
// they mean here. Matched against the case name alone, lowercased.
const REASONS = [
  [/contextsize|contextwindow/, 'context'],
  [/guardrail/, 'guardrail'],
  [/refusal/, 'refusal'],
  [/unsupportedlanguage/, 'language'],
  [/ratelimited|concurrentrequests/, 'rateLimited'],
  [/assetsunavailable|modelnotready/, 'notReady'],
  [/timeout/, 'timeout'],
  // Sent by the shell itself when the model cannot be reached at all.
  [/^unavailable$|noteligible|notenabled/, 'unavailable'],
];

/**
 * The reason behind a native error: `{ case, type, message }`, where `case` is
 * the Swift enum case as reflection names it. The case is read on its own
 * word, never out of the message: an error's description is free text and
 * could mention any of these.
 */
export function appleErrorReason(error) {
  const name = String(error?.case || '').split('(')[0].toLowerCase();
  if (!name) return 'failed';
  for (const [pattern, reason] of REASONS) if (pattern.test(name)) return reason;
  return 'failed';
}

/** An error a caller can show: a plain message, `code: 'AI_APPLE'`, and the `reason`. */
export function appleError(reason, detail) {
  const known = MESSAGES[reason] ? reason : 'failed';
  const said = typeof detail === 'string' ? detail.trim() : '';
  // An unclassified failure says what the system said, when it said anything.
  const message = known === 'failed' && said ? `${MESSAGES.failed}: ${said}` : MESSAGES[known];
  return Object.assign(new Error(message), { code: 'AI_APPLE', reason: known });
}

function abortError() {
  const err = new Error('The AI request was cancelled');
  err.name = 'AbortError';
  return err;
}

// ── The answer's shape ───────────────────────────────────────────────────────
//
// Asked for JSON in plain words, this model gets the brackets wrong often
// enough to matter (`{ "subtasks": [ { … } } }`). The framework can instead
// hold it to a schema while it writes, and then the structure cannot be
// wrong. A caller that wants JSON back says what shape, in this notation:
//
//   { kind: 'object', description?, properties: [{ name, description?, optional?, value: <schema> }] }
//   { kind: 'array', items: <schema>, min?, max? }
//   { kind: 'string', anyOf?: [...] }
//   { kind: 'integer', min?, max? }   { kind: 'number' }   { kind: 'boolean' }
//
// The root is an object. Properties are a list because the model writes them
// in the order given. It is this app's own notation, not JSON Schema: small
// enough that the Swift that turns it into the framework's types
// (AppleIntelligenceCore.swift) can be read in one sitting.

const MAX_SCHEMA_DEPTH = 6;

const count = (value) => (Number.isInteger(value) && value >= 0 ? value : undefined);

function schemaNode(node, depth) {
  if (!node || typeof node !== 'object' || depth > MAX_SCHEMA_DEPTH) return null;
  switch (node.kind) {
    case 'object': {
      if (!Array.isArray(node.properties) || node.properties.length === 0) return null;
      const names = new Set();
      const properties = [];
      for (const property of node.properties) {
        // A name is a JSON key and part of a type name on the native side.
        if (!property || typeof property.name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(property.name)) return null;
        if (names.has(property.name)) return null;
        names.add(property.name);
        const value = schemaNode(property.value, depth + 1);
        if (!value) return null;
        properties.push({
          name: property.name,
          ...(typeof property.description === 'string' && property.description ? { description: property.description } : {}),
          ...(property.optional === true ? { optional: true } : {}),
          value,
        });
      }
      return {
        kind: 'object',
        ...(typeof node.description === 'string' && node.description ? { description: node.description } : {}),
        properties,
      };
    }
    case 'array': {
      const items = schemaNode(node.items, depth + 1);
      if (!items) return null;
      const min = count(node.min);
      const max = count(node.max);
      if (min !== undefined && max !== undefined && min > max) return null;
      return { kind: 'array', items, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
    }
    case 'string': {
      if (node.anyOf === undefined) return { kind: 'string' };
      if (!Array.isArray(node.anyOf) || node.anyOf.length === 0 || node.anyOf.some((choice) => typeof choice !== 'string' || !choice)) return null;
      return { kind: 'string', anyOf: [...node.anyOf] };
    }
    case 'integer': {
      const min = Number.isInteger(node.min) ? node.min : undefined;
      const max = Number.isInteger(node.max) ? node.max : undefined;
      if (min !== undefined && max !== undefined && min > max) return null;
      return { kind: 'integer', ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}) };
    }
    case 'number':
      return { kind: 'number' };
    case 'boolean':
      return { kind: 'boolean' };
    default:
      return null;
  }
}

/**
 * A schema as the native side takes it: a clean copy holding only what the
 * notation knows, or null when it is not a schema (the call then goes out
 * without one, as before). Pure.
 */
export function appleSchema(schema) {
  return schema?.kind === 'object' ? schemaNode(schema, 0) : null;
}

// The native side's ways of saying "not with this schema": its own
// `badSchema`, the framework's cases for a guide it does not support or an
// answer it could not hold to the shape, and a window the schema's own text
// overflowed. The question itself is fine, so it is asked once more in plain
// words.
const SCHEMA_REFUSALS = /^(badschema|unsupportedguide|unsupportedgenerationguide|decodingfailure|exceededcontextwindowsize|contextsizeexceeded)$/;

function schemaRefused(error) {
  return SCHEMA_REFUSALS.test(String(error?.case || '').split('(')[0].toLowerCase());
}

// Whether answers held to a schema work on this device, as far as this run
// of the app has seen:
//   untried  nothing has been asked with a schema yet
//   ok       one came back
//   off      one ran out of time: no more are tried until the app restarts,
//            so a device where guided generation hangs pays for it once
let guided = 'untried';

/** `untried`, `ok` or `off` (see above). */
export function appleGuidedState() {
  return guided;
}

// ── Completion ───────────────────────────────────────────────────────────────

let sequence = 0;

/**
 * One answer from the on-device model: `{ text, truncated: false }`. The
 * framework has no "stopped at the limit" signal: an answer that runs out of
 * window is an error (reason `context`), never a fragment.
 *
 * `schema` holds the model to a shape (see above), and `text` is then JSON.
 * A shell or a system that will not take the schema is asked once more
 * without it: the schema is a help, the question does not depend on it.
 *
 * A model that turns out not to be ready is asked for its status again, so
 * the app stops offering what it cannot run.
 */
export async function appleComplete(instructions, prompt, { signal, schema } = {}) {
  const send = transport();
  if (!send) throw appleError('unavailable');
  if (signal?.aborted) throw abortError();

  const shape = guided === 'off' ? null : appleSchema(schema);
  let reply;
  if (shape) reply = await completeGuided(send, instructions, prompt, signal, shape);
  if (reply === undefined) reply = await completeOnce(send, instructions, prompt, signal, null, APPLE_TIMEOUT_MS);

  if (reply && typeof reply.text === 'string') return { text: reply.text, truncated: false };

  const reason = appleErrorReason(reply?.error);
  if (reason === 'notReady' || reason === 'unavailable') refreshAppleStatus();
  throw appleError(reason, reply?.error?.message);
}

/**
 * The answer held to a schema, or `undefined` when the question should be
 * asked in plain words instead: the device refused the schema, or it ran out
 * of its (short) time. Nothing of the user's is logged: the case, and the
 * native side's own words about the schema.
 */
async function completeGuided(send, instructions, prompt, signal, shape) {
  let reply;
  try {
    reply = await completeOnce(send, instructions, prompt, signal, shape, APPLE_GUIDED_TIMEOUT_MS);
  } catch (err) {
    if (err?.reason !== 'timeout') throw err;
    guided = 'off';
    console.warn('[apple-intelligence] an answer held to a schema ran out of time; asking in plain words, and for the rest of this session');
    return undefined;
  }
  if (schemaRefused(reply?.error)) {
    console.warn('[apple-intelligence] the schema was refused, asking without it:', reply.error.case, reply.error.message || '');
    return undefined;
  }
  if (typeof reply?.text === 'string') guided = 'ok';
  return reply ?? null;
}

// A question of the kind the features ask: a short list of small objects,
// with a count and a number range. Made up, so nothing of the user's is in it.
const CHECK = {
  instructions: 'Break the task into steps. Return ONLY valid JSON: { "steps": [{ "title": "Short step", "minutes": 5 }] }',
  prompt: 'Task: "Make a cup of tea"',
  schema: {
    kind: 'object',
    properties: [{
      name: 'steps',
      value: {
        kind: 'array',
        min: 2,
        max: 4,
        items: { kind: 'object', properties: [{ name: 'title', value: { kind: 'string' } }, { name: 'minutes', value: { kind: 'integer', min: 1, max: 60 } }] },
      },
    }],
  },
};

/**
 * Whether answers held to a schema work on this device, found by asking for
 * one: `{ ok: true, ms }` or `{ ok: false, why }`. For Test Connection, so a
 * person can see it (and report it) without reading a console. A failure
 * here switches guided answers off for the session, like any other.
 */
export async function appleGuidedCheck({ timeoutMs = 30_000 } = {}) {
  const send = transport();
  if (!send) return { ok: false, why: 'unavailable' };
  const started = Date.now();
  try {
    const reply = await completeOnce(send, CHECK.instructions, CHECK.prompt, undefined, CHECK.schema, timeoutMs);
    if (typeof reply?.text === 'string') {
      JSON.parse(reply.text);
      guided = 'ok';
      return { ok: true, ms: Date.now() - started };
    }
    return { ok: false, why: String(reply?.error?.case || 'no answer').split('(')[0] };
  } catch (err) {
    if (err?.reason === 'timeout') guided = 'off';
    return { ok: false, why: err?.reason === 'timeout' ? 'timeout' : err instanceof SyntaxError ? 'not JSON' : (err?.reason || 'failed') };
  }
}

/** One `complete` message and its reply, as it came. Throws for a cancel, a timeout or a broken bridge. */
async function completeOnce(send, instructions, prompt, signal, shape, timeoutMs) {
  if (signal?.aborted) throw abortError();
  const id = `ai-${Date.now().toString(36)}-${++sequence}`;
  // Best effort: the answer is dropped here whether or not the model stops.
  const stop = () => { Promise.resolve().then(() => send({ op: 'cancel', id })).catch(() => {}); };
  let onAbort = null;
  let timer = null;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => { stop(); reject(abortError()); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => { stop(); reject(appleError('timeout')); }, timeoutMs);
  });
  cancelled.catch(() => {});

  try {
    return await Promise.race([
      ask(send, {
        op: 'complete',
        id,
        instructions: String(instructions ?? ''),
        prompt: String(prompt ?? ''),
        ...(shape ? { schema: JSON.stringify(shape) } : {}),
      }),
      cancelled,
    ]);
  } catch (err) {
    if (err?.name === 'AbortError' || err?.code === 'AI_APPLE') throw err;
    // The bridge itself failed (the helper died, the handler refused).
    throw appleError('failed', err?.message);
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    clearTimeout(timer);
  }
}

/** Test seam: forget what was learned about the device. */
export function resetAppleIntelligenceForTests() {
  status = UNKNOWN;
  guided = 'untried';
  pending = null;
  listeners.clear();
  sequence = 0;
}
