// How the desktop app reaches a custom (OpenAI-compatible) AI endpoint that
// sends no CORS headers for the app's origin (#2536).
//
// The renderer asks first, as it always has: a local LM Studio or llama.cpp
// server, and every endpoint that does send CORS headers, keeps working exactly
// as before. Only when that request fails the way a CORS refusal fails (a
// TypeError, with no response to read) and the app is the Electron build is the
// same request sent again from the main process (`ai-fetch` in
// electron/main.ts), where no browser origin applies. Proton Lumo's API is one
// such endpoint: it answers the preflight with 200 and no
// Access-Control-Allow-Origin.
//
// What the main process does NOT do is widen the SSRF guard: it runs the same
// check as the sync proxy (electron/proxyUrlPolicy.ts), never raises the
// consent dialog, and refuses a private address nobody granted. A refusal is
// answered here with the renderer's own error, so a LAN server keeps the
// message it had.
//
// Once an origin has needed the main process, later requests to it go there
// first, so a long session does not pay a failed preflight on every call.
//
// Only a text body travels: a FormData upload (transcription) is not sent
// over IPC, and keeps the renderer's error.

const viaMain = new Set();

function mainBridge() {
  const api = typeof window !== 'undefined' ? window.electronAPI : undefined;
  return typeof api?.aiFetch === 'function' ? api : null;
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return null; }
}

function abortError() {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

function headersObject(headers) {
  if (!headers) return {};
  if (typeof Headers !== 'undefined' && headers instanceof Headers) return Object.fromEntries(headers.entries());
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  return { ...headers };
}

function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The subset of a Response the AI callers read. */
function responseFrom(result) {
  const body = typeof result.body === 'string' ? result.body : '';
  return {
    ok: result.status >= 200 && result.status < 300,
    status: result.status,
    statusText: result.statusText || '',
    text: async () => body,
    json: async () => JSON.parse(body),
  };
}

/**
 * Send one request through the main process. Resolves to a response, or to
 * `null` when the main process refused the URL (its SSRF guard), in which case
 * the caller keeps the error it already had. A network failure there rejects
 * with a TypeError, as fetch would, so the retry loop treats it the same.
 */
async function fetchViaMain(api, url, init) {
  const { signal } = init;
  if (signal?.aborted) throw abortError();
  const id = newId();
  const onAbort = () => { try { api.aiFetchAbort?.(id); } catch { /* best effort */ } };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    const result = await api.aiFetch(id, (init.method || 'GET').toUpperCase(), url, headersObject(init.headers), init.body ?? null);
    if (signal?.aborted) throw abortError();
    if (!result || typeof result !== 'object') throw new TypeError('Network error');
    if (result.refused) return null;
    if (result.aborted) throw abortError();
    if (!result.status) throw new TypeError(result.error || 'Network error');
    return responseFrom(result);
  } finally {
    signal?.removeEventListener?.('abort', onAbort);
  }
}

/**
 * fetch() for a custom AI endpoint. Same arguments, and a result with the
 * `ok`, `status`, `json()` and `text()` the AI module reads.
 */
export async function customEndpointFetch(url, init = {}) {
  const api = mainBridge();
  const textBody = init.body == null || typeof init.body === 'string';
  const origin = originOf(url);
  const canUseMain = !!api && textBody && !!origin;

  if (canUseMain && viaMain.has(origin)) {
    const res = await fetchViaMain(api, url, init);
    if (res) return res;
    // Refused now (a grant was revoked, or DNS changed): forget the shortcut
    // and let the renderer try, so the error is the one it would have had.
    viaMain.delete(origin);
  }

  try {
    return await fetch(url, init);
  } catch (err) {
    if (!canUseMain || err?.name !== 'TypeError' || init.signal?.aborted) throw err;
    const res = await fetchViaMain(api, url, init);
    if (!res) throw err;
    viaMain.add(origin);
    return res;
  }
}

/** For tests: forget which origins went through the main process. */
export function _resetAiTransport() {
  viaMain.clear();
}
