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
//   { op: 'complete', id, instructions, prompt } → { text } | { error }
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

// ── Completion ───────────────────────────────────────────────────────────────

let sequence = 0;

/**
 * One answer from the on-device model: `{ text, truncated: false }`. The
 * framework has no "stopped at the limit" signal: an answer that runs out of
 * window is an error (reason `context`), never a fragment.
 *
 * A model that turns out not to be ready is asked for its status again, so
 * the app stops offering what it cannot run.
 */
export async function appleComplete(instructions, prompt, { signal } = {}) {
  const send = transport();
  if (!send) throw appleError('unavailable');
  if (signal?.aborted) throw abortError();

  const id = `ai-${Date.now().toString(36)}-${++sequence}`;
  // Best effort: the answer is dropped here whether or not the model stops.
  const stop = () => { Promise.resolve().then(() => send({ op: 'cancel', id })).catch(() => {}); };
  let onAbort = null;
  let timer = null;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => { stop(); reject(abortError()); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => { stop(); reject(appleError('timeout')); }, APPLE_TIMEOUT_MS);
  });
  cancelled.catch(() => {});

  let reply;
  try {
    reply = await Promise.race([
      ask(send, { op: 'complete', id, instructions: String(instructions ?? ''), prompt: String(prompt ?? '') }),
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

  if (reply && typeof reply.text === 'string') return { text: reply.text, truncated: false };

  const reason = appleErrorReason(reply?.error);
  if (reason === 'notReady' || reason === 'unavailable') refreshAppleStatus();
  throw appleError(reason, reply?.error?.message);
}

/** Test seam: forget what was learned about the device. */
export function resetAppleIntelligenceForTests() {
  status = UNKNOWN;
  pending = null;
  listeners.clear();
  sequence = 0;
}
