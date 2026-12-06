// Gemini Nano as an AI provider: the language model that ships with Android
// (Google's AICore), running on the device (docs/gemini-nano.md). No key, no
// account, nothing sent to a server. The Android counterpart of
// appleIntelligence.js.
//
// It is reached through the Android shell, never by fetch:
//   window.DayGlanceGeminiNano.send(callbackId, messageJson)
// answered later through window.__dgGeminiNanoDispatch(callbackId, replyText)
// (GeminiNanoBridge.kt, which calls ML Kit's GenAI Prompt API):
//   { op: 'status' }    → { status, tokenLimit?, model?, sdk? } | { error, sdk? }
//   { op: 'download' }  → { ok } | { error }          when the download ends
//   { op: 'complete', id, text, maxOutputTokens? } → { text, stopped? } | { error }
//   { op: 'cancel', id } → { ok }
// While a download runs, window.__dgGeminiNanoEvent(text) carries
// { type: 'download', done, total }.
//
// The native side reports the library's own words (the status name, the error
// name) and every decision about what they mean is made here, where it is
// tested.

/** The provider id in the AI config. */
export const NANO_PROVIDER = 'nano';
/** The config's `model` while this provider is selected: there is one, the system's. */
export const NANO_MODEL = 'gemini-nano-on-device';
/** The documented input limit, used until the device reports its own. */
export const NANO_DEFAULT_TOKEN_LIMIT = 4000;
/** The documented ceiling for one answer. */
export const NANO_MAX_OUTPUT_TOKENS = 4096;
/**
 * The ceiling stated with a call that names none. The library's own default
 * has been as low as a few hundred tokens, which cuts a list of subtasks
 * short, so one is always stated.
 */
export const NANO_DEFAULT_OUTPUT_TOKENS = 2048;
/** How long one answer may take before the call is cancelled and reported. */
export const NANO_TIMEOUT_MS = 180_000;
/** How long the device may take to say whether it has the model. */
export const NANO_STATUS_TIMEOUT_MS = 20_000;
/** Android 14: the oldest system any phone with AICore has shipped with. */
const NANO_MIN_SDK = 34;

const DISPATCH = '__dgGeminiNanoDispatch';
const EVENT = '__dgGeminiNanoEvent';

// ── Transport ────────────────────────────────────────────────────────────────

let sequence = 0;
const waiting = new Map();

function bridge() {
  if (typeof window === 'undefined') return null;
  const native = window.DayGlanceGeminiNano;
  return typeof native?.send === 'function' ? native : null;
}

/** A reply is JSON text. Anything else is no reply. */
export function parseNanoReply(raw) {
  if (raw && typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function install() {
  if (typeof window[DISPATCH] !== 'function' || window[DISPATCH].owner !== waiting) {
    const dispatch = (id, raw) => { waiting.get(id)?.(parseNanoReply(raw)); };
    dispatch.owner = waiting;
    window[DISPATCH] = dispatch;
  }
  if (typeof window[EVENT] !== 'function' || window[EVENT].owner !== waiting) {
    const event = (raw) => { onEvent(parseNanoReply(raw)); };
    event.owner = waiting;
    window[EVENT] = event;
  }
}

/**
 * One message and its reply. `timeoutMs` of 0 waits for as long as it takes
 * (a download). A bridge that throws, or never answers in time, rejects.
 */
function ask(message, timeoutMs) {
  const native = bridge();
  if (!native) return Promise.reject(new Error('no bridge'));
  install();
  return new Promise((resolve, reject) => {
    sequence = (sequence + 1) % 1e9;
    // Lowercase letters, digits and underscores only: the shell refuses any other id.
    const id = `gn_${Date.now().toString(36)}_${sequence}`;
    let timer = null;
    const done = (settle, value) => { clearTimeout(timer); waiting.delete(id); settle(value); };
    waiting.set(id, (reply) => done(resolve, reply));
    if (timeoutMs > 0) timer = setTimeout(() => done(reject, new Error('the shell did not answer')), timeoutMs);
    try {
      native.send(id, JSON.stringify(message));
    } catch (err) {
      done(reject, err);
    }
  });
}

// ── Status ───────────────────────────────────────────────────────────────────
//
// `state` is one of:
//   none          this platform has no bridge to the model (iPhone, the
//                 desktop, the web, an older Android shell)
//   unknown       there is a bridge and it has not answered yet
//   unavailable   the device cannot run it, or has not yet learned that it
//                 can (`reason` holds the library's word, when it gave one)
//   downloadable  it can run it, and the model has to be downloaded first
//   downloading   the model is on its way
//   available     it can be called
//
// `download` is `{ done, total }` in bytes while a download this session
// started is reporting progress, else null. `downloadError` is why the last
// download this session asked for did not finish, as a message, else null.

const NONE = Object.freeze({ state: 'none', tokenLimit: null, model: null, sdk: null, reason: null, download: null, downloadError: null });
const UNKNOWN = Object.freeze({ ...NONE, state: 'unknown' });

const STATES = {
  AVAILABLE: 'available',
  DOWNLOADABLE: 'downloadable',
  DOWNLOADING: 'downloading',
  UNAVAILABLE: 'unavailable',
};

const wholeNumber = (value) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : null);

/** The native status reply, as this app's state. Pure. */
export function normalizeNanoStatus(reply) {
  if (!reply || typeof reply !== 'object') return UNKNOWN;
  const sdk = wholeNumber(reply.sdk);
  if (typeof reply.status === 'string' && reply.status) {
    // A status this app has no word for is not one it can call.
    const state = STATES[reply.status.toUpperCase()] || 'unavailable';
    return {
      state,
      // Only a model that can answer has a window worth sizing anything by.
      tokenLimit: state === 'available' ? (wholeNumber(reply.tokenLimit) ?? NANO_DEFAULT_TOKEN_LIMIT) : null,
      model: state === 'available' && typeof reply.model === 'string' && reply.model ? reply.model : null,
      sdk,
      reason: STATES[reply.status.toUpperCase()] ? null : reply.status,
      download: null,
      downloadError: null,
    };
  }
  // The library could not be asked at all (no Google Play services, no
  // AICore, a system too old for it): the device cannot run the model.
  if (reply.error && typeof reply.error === 'object') {
    return { ...NONE, state: 'unavailable', sdk, reason: String(reply.error.case || 'failed').slice(0, 60) };
  }
  return UNKNOWN;
}

let status = UNKNOWN;
let pending = null;
const listeners = new Set();

/**
 * What is known about the model on this device, without asking. The same
 * object until it changes, so it can be a `useSyncExternalStore` snapshot.
 */
export function nanoStatus() {
  return bridge() ? status : NONE;
}

export function subscribeNanoStatus(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const same = (a, b) => a.state === b.state && a.tokenLimit === b.tokenLimit && a.model === b.model && a.sdk === b.sdk
  && a.reason === b.reason && a.downloadError === b.downloadError
  && a.download?.done === b.download?.done && a.download?.total === b.download?.total;

function setStatus(next) {
  if (same(next, status)) return;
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
export function refreshNanoStatus() {
  if (!bridge()) return Promise.resolve(NONE);
  if (!pending) {
    pending = ask({ op: 'status' }, NANO_STATUS_TIMEOUT_MS)
      .then((reply) => {
        const next = normalizeNanoStatus(reply);
        if (next === UNKNOWN) return;
        // Progress and a failed download belong to the download, not to one
        // status answer: they are kept until the next download starts.
        setStatus({
          ...next,
          download: next.state === 'downloading' ? status.download : null,
          downloadError: next.state === 'available' ? null : status.downloadError,
        });
      })
      .catch(() => {})
      .then(() => { pending = null; return status; });
  }
  return pending;
}

function onEvent(event) {
  if (event?.type !== 'download') return;
  const done = wholeNumber(event.done) ?? 0;
  const total = wholeNumber(event.total);
  setStatus({ ...status, state: 'downloading', download: { done, total } });
}

/** Can the model be called right now. */
export function nanoAvailable() {
  return nanoStatus().state === 'available';
}

/**
 * Is this provider worth listing in Settings. A device that has the model, or
 * can fetch it, always. One that says "unavailable" is listed only on a
 * system recent enough to have it: "unavailable" is also what a supported
 * phone answers until it has fetched its configuration, and such a phone
 * should be told so, not shown nothing. An older phone never can, and is not
 * offered a provider it would only see an apology for.
 */
export function nanoOffered() {
  const { state, sdk } = nanoStatus();
  if (state === 'available' || state === 'downloadable' || state === 'downloading') return true;
  return state === 'unavailable' && (sdk ?? 0) >= NANO_MIN_SDK;
}

/** The model's input limit in tokens: the device's own figure, or the documented one. */
export function nanoTokenLimit() {
  return nanoStatus().tokenLimit || NANO_DEFAULT_TOKEN_LIMIT;
}

/**
 * Ask the system to download the model, and resolve with the status once the
 * download has ended, whichever way. It is the system's download: it goes on
 * if the app is closed, and the status says `downloading` meanwhile.
 */
export async function startNanoDownload() {
  if (!bridge()) return NONE;
  setStatus({ ...status, state: 'downloading', download: null, downloadError: null });
  let reply = null;
  try {
    reply = await ask({ op: 'download' }, 0);
  } catch (err) {
    reply = { error: { case: 'failed', message: err?.message } };
  }
  // A second request while one runs is not a failure: the first is still going.
  const failed = reply?.error && reply.error.case !== 'alreadyDownloading'
    ? nanoError(nanoErrorReason(reply.error), reply.error.message).message
    : null;
  setStatus({ ...status, download: null, downloadError: failed });
  // Not the shared question: one asked before the download ended would say so.
  if (pending) await pending;
  return refreshNanoStatus();
}

// ── Errors ───────────────────────────────────────────────────────────────────

const MESSAGES = {
  context: 'This is too long for the on-device model',
  busy: 'Gemini Nano is busy. Try again in a moment',
  quota: 'dayGLANCE has used its on-device AI allowance for now. Try again later',
  background: 'Gemini Nano only answers while dayGLANCE is on screen',
  noSpace: 'There is not enough free storage for the Gemini Nano model',
  update: 'Gemini Nano needs a system update on this device',
  blocked: 'The on-device model would not answer this request',
  notReady: 'The Gemini Nano model is not downloaded on this device yet',
  timeout: 'The on-device model took too long to answer',
  unavailable: 'Gemini Nano is not available on this device',
  failed: 'Gemini Nano could not answer',
};

// The library's error names (GenAiException.ErrorCode), by what they mean
// here. Matched against the name alone, lowercased.
const REASONS = [
  [/too_?large|token_?limit/, 'context'],
  [/quota/, 'quota'],
  [/busy/, 'busy'],
  [/background/, 'background'],
  [/disk_?space/, 'noSpace'],
  [/needs_?system_?update|aicore_?incompatible/, 'update'],
  // The input or the answer did not pass the model's own checks.
  [/request_?processing|response_?processing|response_?generation/, 'blocked'],
  [/timeout/, 'timeout'],
  [/not_?available|^unavailable$/, 'unavailable'],
];

/**
 * The reason behind a native error: `{ case, code?, message?, retryDelayMs? }`.
 * The case is read on its own word, never out of the message: a message is
 * free text and could mention any of these.
 */
export function nanoErrorReason(error) {
  const name = String(error?.case || '').toLowerCase();
  if (!name) return 'failed';
  for (const [pattern, reason] of REASONS) if (pattern.test(name)) return reason;
  return 'failed';
}

/** An error a caller can show: a plain message, `code: 'AI_NANO'`, and the `reason`. */
export function nanoError(reason, detail) {
  const known = MESSAGES[reason] ? reason : 'failed';
  const said = typeof detail === 'string' ? detail.trim() : '';
  // An unclassified failure says what the system said, when it said anything.
  const message = known === 'failed' && said ? `${MESSAGES.failed}: ${said}` : MESSAGES[known];
  return Object.assign(new Error(message), { code: 'AI_NANO', reason: known });
}

function abortError() {
  const err = new Error('The AI request was cancelled');
  err.name = 'AbortError';
  return err;
}

// ── Completion ───────────────────────────────────────────────────────────────

// Whether stating an output ceiling works on this device, as far as this run
// of the app has seen:
//   untried  nothing has been asked with one yet
//   ok       an answer came back
//   off      a call with one failed for no reason this app knows and the same
//            call without one answered: none is stated until the app restarts
let ceiling = 'untried';

/** `untried`, `ok` or `off` (see above). */
export function nanoCeilingState() {
  return ceiling;
}

const BUSY_RETRIES = 2;
const BUSY_WAIT_MS = 1000;
const BUSY_WAIT_MAX_MS = 10_000;

/**
 * One answer from the on-device model: `{ text, truncated }`. `truncated` is
 * the model saying it stopped at the output ceiling.
 *
 * The model takes one text, so the instructions and the prompt go as one,
 * instructions first. It has no JSON mode this app can use (its structured
 * output is fixed at build time): an answer asked for as JSON is read by
 * aiJSON's lenient reader.
 *
 * A model that says it is busy is asked again, twice at most, after the wait
 * it names. One that turns out not to be there is asked for its status
 * again, so the app stops offering what it cannot run.
 */
export async function nanoComplete(instructions, prompt, { signal, maxOutputTokens } = {}) {
  if (!bridge()) throw nanoError('unavailable');
  if (signal?.aborted) throw abortError();

  const head = String(instructions ?? '').trim();
  const text = head ? `${head}\n\n${String(prompt ?? '')}` : String(prompt ?? '');
  const asked = Number.isInteger(maxOutputTokens) && maxOutputTokens > 0 ? maxOutputTokens : NANO_DEFAULT_OUTPUT_TOKENS;
  const stated = ceiling === 'off' ? null : Math.min(asked, NANO_MAX_OUTPUT_TOKENS);

  let reply = await completeWithPatience(text, stated, signal);
  if (stated && typeof reply?.text !== 'string' && nanoErrorReason(reply?.error) === 'failed') {
    // The ceiling is a help: the question does not depend on it.
    const plain = await completeWithPatience(text, null, signal);
    if (typeof plain?.text === 'string') {
      ceiling = 'off';
      console.warn('[gemini-nano] a call with an output ceiling failed and the same call without one answered:', reply?.error?.case || 'no case');
      reply = plain;
    }
  } else if (stated && typeof reply?.text === 'string') {
    ceiling = 'ok';
  }

  if (typeof reply?.text === 'string') return { text: reply.text, truncated: reply.stopped === 'MAX_TOKENS' };

  const reason = nanoErrorReason(reply?.error);
  if (reason === 'unavailable' || reason === 'update') refreshNanoStatus();
  throw nanoError(reason, reply?.error?.message);
}

/** A completion, asked again while the model says it is busy. */
async function completeWithPatience(text, maxOutputTokens, signal) {
  let reply = null;
  for (let attempt = 0; ; attempt += 1) {
    reply = await completeOnce(text, maxOutputTokens, signal);
    if (typeof reply?.text === 'string' || nanoErrorReason(reply?.error) !== 'busy' || attempt === BUSY_RETRIES) return reply;
    const named = wholeNumber(reply.error.retryDelayMs);
    await pause(Math.min(named ?? BUSY_WAIT_MS * 2 ** attempt, BUSY_WAIT_MAX_MS), signal);
  }
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const timer = setTimeout(() => { signal?.removeEventListener?.('abort', stop); resolve(); }, ms);
    function stop() { clearTimeout(timer); reject(abortError()); }
    signal?.addEventListener?.('abort', stop, { once: true });
  });
}

/** One `complete` message and its reply, as it came. Throws for a cancel, a timeout or a broken bridge. */
async function completeOnce(text, maxOutputTokens, signal) {
  if (signal?.aborted) throw abortError();
  sequence = (sequence + 1) % 1e9;
  const id = `ai-${Date.now().toString(36)}-${sequence}`;
  // Best effort: the answer is dropped here whether or not the model stops.
  const stop = () => { ask({ op: 'cancel', id }, 5000).catch(() => {}); };
  let onAbort = null;
  let timer = null;
  const cancelled = new Promise((_, reject) => {
    onAbort = () => { stop(); reject(abortError()); };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    timer = setTimeout(() => { stop(); reject(nanoError('timeout')); }, NANO_TIMEOUT_MS);
  });
  cancelled.catch(() => {});

  try {
    return await Promise.race([
      ask({ op: 'complete', id, text, ...(maxOutputTokens ? { maxOutputTokens } : {}) }, 0),
      cancelled,
    ]);
  } catch (err) {
    if (err?.name === 'AbortError' || err?.code === 'AI_NANO') throw err;
    // The bridge itself failed (the shell refused the call).
    throw nanoError('failed', err?.message);
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
    clearTimeout(timer);
  }
}

/** Test seam: forget what was learned about the device. */
export function resetGeminiNanoForTests() {
  status = UNKNOWN;
  pending = null;
  ceiling = 'untried';
  listeners.clear();
  waiting.clear();
  sequence = 0;
}
