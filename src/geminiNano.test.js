import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Gemini Nano as a provider (docs/gemini-nano.md): what the device says about
// the model, what its errors mean, the download the user starts, and one
// answer from it, over a stand-in for the Android shell's bridge.

vi.mock('i18next', () => ({ default: { resolvedLanguage: 'en', language: 'en' } }));

import {
  NANO_DEFAULT_OUTPUT_TOKENS, NANO_DEFAULT_TOKEN_LIMIT, NANO_MAX_OUTPUT_TOKENS, NANO_MODEL, NANO_PROVIDER, NANO_STATUS_TIMEOUT_MS, NANO_TIMEOUT_MS,
  nanoAvailable, nanoCeilingState, nanoComplete, nanoError, nanoErrorReason, nanoOffered, nanoStatus, nanoTokenLimit,
  normalizeNanoStatus, parseNanoReply, refreshNanoStatus, resetGeminiNanoForTests, startNanoDownload, subscribeNanoStatus,
} from './geminiNano.js';
import {
  aiActive, aiComplete, aiConfigForFeature, aiFeatureOn, aiHasCredentials, aiJSON, isLightModel, supportsTranscription, testConnection,
  AiAbortedError, AiTruncatedError, PROVIDER_LABELS, PROVIDER_MODELS,
} from './ai.js';
import { ON_DEVICE_PROVIDERS, isOnDeviceProvider, onDeviceAvailable, onDeviceOffered } from './onDeviceAi.js';
import { APPLE_PROVIDER } from './appleIntelligence.js';
import { limitsFor, nanoLimits } from './brainDump/limits.js';

/**
 * An Android shell: `send(callbackId, messageJson)` returns nothing and the
 * answer arrives later through the window's dispatcher, as JSON text. A
 * handler that returns `undefined` never answers.
 */
function android(handle) {
  const sent = [];
  const ids = [];
  const win = {};
  win.DayGlanceGeminiNano = {
    send: vi.fn((callbackId, messageJson) => {
      const message = JSON.parse(messageJson);
      sent.push(message);
      ids.push(callbackId);
      Promise.resolve(handle(message)).then((reply) => {
        if (reply !== undefined) win.__dgGeminiNanoDispatch(callbackId, JSON.stringify(reply));
      });
    }),
  };
  globalThis.window = win;
  sent.ids = ids;
  sent.event = (event) => win.__dgGeminiNanoEvent(JSON.stringify(event));
  return sent;
}

const available = (extra = {}) => ({ status: 'AVAILABLE', tokenLimit: 4000, model: 'nano-v3', sdk: 36, ...extra });
const answering = (status, complete) => (message) => (
  message.op === 'status' ? status : message.op === 'complete' ? complete(message) : { ok: true }
);
const completes = (sent) => sent.filter((m) => m.op === 'complete');

beforeEach(() => { resetGeminiNanoForTests(); });
afterEach(() => { delete globalThis.window; delete global.fetch; });

describe('where the model can be reached', () => {
  it('is nowhere without the Android shell\'s bridge', async () => {
    expect(nanoStatus().state).toBe('none');
    globalThis.window = {};
    expect((await refreshNanoStatus()).state).toBe('none');
    expect(nanoOffered()).toBe(false);
    expect(nanoAvailable()).toBe(false);
    await expect(nanoComplete('i', 'p')).rejects.toMatchObject({ code: 'AI_NANO', reason: 'unavailable' });
  });

  it('is asked through the bridge, with an id the shell accepts', async () => {
    const sent = android(answering(available()));
    await expect(refreshNanoStatus()).resolves.toMatchObject({ state: 'available', tokenLimit: 4000, model: 'nano-v3', sdk: 36 });
    expect([...sent]).toEqual([{ op: 'status' }]);
    // GeminiNanoProtocol.kt refuses any other shape, silently.
    expect(sent.ids[0]).toMatch(/^[a-z0-9_]{1,40}$/);
  });

  it('is not offered before the device has answered', () => {
    android(() => undefined);
    expect(nanoStatus().state).toBe('unknown');
    expect(nanoOffered()).toBe(false);
    expect(nanoAvailable()).toBe(false);
  });
});

describe('what the device says', () => {
  it.each([
    ['AVAILABLE', 'available'],
    ['DOWNLOADABLE', 'downloadable'],
    ['DOWNLOADING', 'downloading'],
    ['UNAVAILABLE', 'unavailable'],
  ])('reads %s as %s', (status, state) => {
    expect(normalizeNanoStatus({ status }).state).toBe(state);
    expect(normalizeNanoStatus({ status }).reason).toBe(null);
  });

  it('cannot call a status it has no word for, and keeps the word', () => {
    expect(normalizeNanoStatus({ status: 'STATUS_7', sdk: 36 })).toMatchObject({ state: 'unavailable', reason: 'STATUS_7', sdk: 36 });
  });

  it('keeps the limit the device reports, and the documented one when it reports none', () => {
    expect(normalizeNanoStatus({ status: 'AVAILABLE', tokenLimit: 12000 }).tokenLimit).toBe(12000);
    expect(normalizeNanoStatus({ status: 'AVAILABLE' }).tokenLimit).toBe(NANO_DEFAULT_TOKEN_LIMIT);
    expect(normalizeNanoStatus({ status: 'AVAILABLE', tokenLimit: 'many' }).tokenLimit).toBe(NANO_DEFAULT_TOKEN_LIMIT);
  });

  it('has no limit and no model name for a model that cannot answer', () => {
    expect(normalizeNanoStatus({ status: 'DOWNLOADABLE', tokenLimit: 4000, model: 'x' })).toMatchObject({ tokenLimit: null, model: null });
  });

  it('reads a library that could not be asked as a device without the model', () => {
    expect(normalizeNanoStatus({ error: { case: 'NOT_AVAILABLE' }, sdk: 33 })).toMatchObject({ state: 'unavailable', reason: 'NOT_AVAILABLE', sdk: 33 });
    expect(normalizeNanoStatus({ error: { case: 'UnsatisfiedLinkError' } })).toMatchObject({ state: 'unavailable', reason: 'UnsatisfiedLinkError', sdk: null });
    expect(normalizeNanoStatus({ error: {} }).reason).toBe('failed');
  });

  it('reads no status out of a reply that is not one', () => {
    for (const reply of [null, undefined, 'AVAILABLE', {}, { status: '' }, { status: 3 }, { ok: true }]) {
      expect(normalizeNanoStatus(reply).state).toBe('unknown');
    }
    expect(parseNanoReply('not json')).toBe(null);
    expect(parseNanoReply('"text"')).toBe(null);
    expect(parseNanoReply('{"ok":true}')).toEqual({ ok: true });
  });

  // "Unavailable" is also what a supported phone answers until it has
  // fetched its configuration.
  // MUTATION: drop the system-version test and every old phone lists a
  // provider it can only apologise for; require `available` and a new phone
  // that has not synced yet shows nothing and no reason.
  it('offers the provider where the model is, or may yet be', async () => {
    const offeredFor = async (status) => {
      resetGeminiNanoForTests();
      android(answering(status));
      await refreshNanoStatus();
      return nanoOffered();
    };
    expect(await offeredFor({ status: 'AVAILABLE', sdk: 36 })).toBe(true);
    expect(await offeredFor({ status: 'DOWNLOADABLE', sdk: 36 })).toBe(true);
    expect(await offeredFor({ status: 'DOWNLOADING', sdk: 36 })).toBe(true);
    expect(await offeredFor({ status: 'UNAVAILABLE', sdk: 36 })).toBe(true);
    expect(await offeredFor({ status: 'UNAVAILABLE', sdk: 34 })).toBe(true);
    expect(await offeredFor({ status: 'UNAVAILABLE', sdk: 33 })).toBe(false);
    expect(await offeredFor({ status: 'UNAVAILABLE' })).toBe(false);
    expect(await offeredFor({ error: { case: 'NOT_AVAILABLE' }, sdk: 29 })).toBe(false);
    expect(await offeredFor({ error: { case: 'NOT_AVAILABLE' }, sdk: 36 })).toBe(true);
  });
});

describe('keeping the status current', () => {
  it('asks once for callers that arrive together', async () => {
    const sent = android(answering(available()));
    const [a, b] = await Promise.all([refreshNanoStatus(), refreshNanoStatus()]);
    expect(a).toBe(b);
    expect(sent).toHaveLength(1);
    await refreshNanoStatus();
    expect(sent).toHaveLength(2);
  });

  it('tells its listeners when the state changes, and only then', async () => {
    let status = { status: 'DOWNLOADABLE', sdk: 36 };
    android((message) => (message.op === 'status' ? status : { ok: true }));
    const listener = vi.fn();
    const unsubscribe = subscribeNanoStatus(listener);
    await refreshNanoStatus();
    expect(listener).toHaveBeenCalledTimes(1);
    const snapshot = nanoStatus();
    await refreshNanoStatus();
    expect(listener).toHaveBeenCalledTimes(1);
    // The same object until it changes: it is a useSyncExternalStore snapshot.
    expect(nanoStatus()).toBe(snapshot);
    status = available();
    await refreshNanoStatus();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    status = { status: 'UNAVAILABLE', sdk: 36 };
    await refreshNanoStatus();
    expect(listener).toHaveBeenCalledTimes(2);
  });

  // MUTATION: take a lost message for "not there", and a model that was
  // answering a moment ago switches every AI feature off.
  it('keeps what it knew when the shell does not answer', async () => {
    vi.useFakeTimers();
    try {
      let answer = true;
      android((message) => (message.op === 'status' && answer ? available() : undefined));
      await refreshNanoStatus();
      answer = false;
      const asked = refreshNanoStatus();
      await vi.advanceTimersByTimeAsync(NANO_STATUS_TIMEOUT_MS);
      await expect(asked).resolves.toMatchObject({ state: 'available' });
      expect(nanoAvailable()).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps what it knew when the bridge throws, or the answer is not a status', async () => {
    android(answering(available()));
    await refreshNanoStatus();
    window.DayGlanceGeminiNano.send = () => { throw new Error('gone'); };
    await expect(refreshNanoStatus()).resolves.toMatchObject({ state: 'available' });
    android(answering({ ok: true }));
    await expect(refreshNanoStatus()).resolves.toMatchObject({ state: 'available' });
  });

  it('sizes by the documented limit until the device has answered', async () => {
    android(answering(available({ tokenLimit: 12000 })));
    expect(nanoTokenLimit()).toBe(NANO_DEFAULT_TOKEN_LIMIT);
    await refreshNanoStatus();
    expect(nanoTokenLimit()).toBe(12000);
  });
});

describe('the download the user starts', () => {
  /** A shell whose download ends when the test says so. */
  function downloading(first = { status: 'DOWNLOADABLE', sdk: 36 }) {
    const shell = { status: first, end: null };
    shell.sent = android((message) => {
      if (message.op === 'status') return shell.status;
      if (message.op === 'download') return new Promise((resolve) => { shell.end = resolve; });
      return { ok: true };
    });
    return shell;
  }

  it('says downloading at once, follows the progress, and ends available', async () => {
    const shell = downloading();
    await refreshNanoStatus();
    expect(nanoStatus().state).toBe('downloadable');

    const done = startNanoDownload();
    expect(nanoStatus()).toMatchObject({ state: 'downloading', download: null, downloadError: null });
    expect(shell.sent.filter((m) => m.op === 'download')).toHaveLength(1);

    shell.sent.event({ type: 'download', done: 250, total: 1000 });
    expect(nanoStatus().download).toEqual({ done: 250, total: 1000 });
    // A status asked meanwhile does not wipe the progress.
    shell.status = { status: 'DOWNLOADING', sdk: 36 };
    await refreshNanoStatus();
    expect(nanoStatus()).toMatchObject({ state: 'downloading', download: { done: 250, total: 1000 } });

    shell.status = available();
    shell.end({ ok: true });
    await expect(done).resolves.toMatchObject({ state: 'available', download: null, downloadError: null });
    expect(nanoAvailable()).toBe(true);
  });

  it('says why a download did not finish, and keeps saying it until one does', async () => {
    const shell = downloading();
    await refreshNanoStatus();
    const done = startNanoDownload();
    await Promise.resolve();
    shell.end({ error: { case: 'NOT_ENOUGH_DISK_SPACE', code: 20 } });
    await expect(done).resolves.toMatchObject({
      state: 'downloadable', download: null, downloadError: 'There is not enough free storage for the Gemini Nano model',
    });
    // Still there after the next look at the device.
    await refreshNanoStatus();
    expect(nanoStatus().downloadError).toBeTruthy();
    // Gone when the next download starts.
    startNanoDownload();
    expect(nanoStatus().downloadError).toBe(null);
  });

  it('is not a failure that one is already running', async () => {
    const shell = downloading({ status: 'DOWNLOADING', sdk: 36 });
    await refreshNanoStatus();
    const done = startNanoDownload();
    await Promise.resolve();
    shell.end({ error: { case: 'alreadyDownloading' } });
    await expect(done).resolves.toMatchObject({ state: 'downloading', downloadError: null });
  });

  it('is a failure when the bridge breaks', async () => {
    android(answering({ status: 'DOWNLOADABLE', sdk: 36 }));
    await refreshNanoStatus();
    const send = window.DayGlanceGeminiNano.send;
    window.DayGlanceGeminiNano.send = (id, json) => { if (JSON.parse(json).op === 'download') throw new Error('refused'); send(id, json); };
    await expect(startNanoDownload()).resolves.toMatchObject({ state: 'downloadable', downloadError: 'Gemini Nano could not answer: refused' });
  });

  it('ignores an event that is not download progress', async () => {
    const sent = android(answering(available()));
    await refreshNanoStatus();
    sent.event({ type: 'something' });
    sent.event('nonsense');
    expect(nanoStatus()).toMatchObject({ state: 'available', download: null });
  });

  it('does nothing without a bridge', async () => {
    globalThis.window = {};
    await expect(startNanoDownload()).resolves.toMatchObject({ state: 'none' });
  });
});

describe('what an error means', () => {
  it.each([
    ['REQUEST_TOO_LARGE', 'context'],
    ['PER_APP_BATTERY_USE_QUOTA_EXCEEDED', 'quota'],
    ['BUSY', 'busy'],
    ['BACKGROUND_USE_BLOCKED', 'background'],
    ['NOT_ENOUGH_DISK_SPACE', 'noSpace'],
    ['NEEDS_SYSTEM_UPDATE', 'update'],
    ['AICORE_INCOMPATIBLE', 'update'],
    ['REQUEST_PROCESSING_ERROR', 'blocked'],
    ['RESPONSE_PROCESSING_ERROR', 'blocked'],
    ['RESPONSE_GENERATION_ERROR', 'blocked'],
    ['NOT_AVAILABLE', 'unavailable'],
    ['CANCELLED', 'failed'],
    ['CODE_99', 'failed'],
    ['IllegalStateException', 'failed'],
    ['', 'failed'],
  ])('reads %s as %s', (name, reason) => {
    expect(nanoErrorReason({ case: name })).toBe(reason);
  });

  it('has words for every reason, and falls back to the general ones', () => {
    for (const reason of ['context', 'busy', 'quota', 'background', 'noSpace', 'update', 'blocked', 'notReady', 'timeout', 'unavailable', 'failed']) {
      const err = nanoError(reason);
      expect(err).toMatchObject({ code: 'AI_NANO', reason });
      expect(err.message.length).toBeGreaterThan(10);
    }
    expect(nanoError('never-heard-of-it')).toMatchObject({ reason: 'failed', message: 'Gemini Nano could not answer' });
  });

  it('never reads the reason out of the message', () => {
    expect(nanoErrorReason({ case: 'CODE_3', message: 'BUSY: request too large, quota exceeded' })).toBe('failed');
    expect(nanoErrorReason(null)).toBe('failed');
  });
});

describe('one answer', () => {
  it('sends the instructions and the prompt as one text, and returns the answer', async () => {
    const sent = android(answering(available(), () => ({ text: 'Hello' })));
    await expect(nanoComplete('Be brief.', 'Say hello.')).resolves.toEqual({ text: 'Hello', truncated: false });
    const [call] = completes(sent);
    expect(call.text).toBe('Be brief.\n\nSay hello.');
    expect(call.id).toBeTruthy();
    expect(sent.ids.every((id) => /^[a-z0-9_]{1,40}$/.test(id))).toBe(true);
  });

  it('sends the prompt alone when there are no instructions', async () => {
    const sent = android(answering(available(), () => ({ text: 'x' })));
    await nanoComplete('  ', 'Only this.');
    expect(completes(sent)[0].text).toBe('Only this.');
  });

  // The library's own default has been a few hundred tokens: a list of
  // subtasks stops in the middle.
  // MUTATION: state none, and every longer answer comes back cut short.
  it('always states an output ceiling, and never more than the model has', async () => {
    const sent = android(answering(available(), () => ({ text: 'x' })));
    await nanoComplete('i', 'p');
    await nanoComplete('i', 'p', { maxOutputTokens: 900 });
    await nanoComplete('i', 'p', { maxOutputTokens: 16000 });
    await nanoComplete('i', 'p', { maxOutputTokens: -3 });
    expect(completes(sent).map((m) => m.maxOutputTokens)).toEqual([NANO_DEFAULT_OUTPUT_TOKENS, 900, NANO_MAX_OUTPUT_TOKENS, NANO_DEFAULT_OUTPUT_TOKENS]);
    expect(nanoCeilingState()).toBe('ok');
  });

  it('says when the model stopped at the ceiling', async () => {
    android(answering(available(), () => ({ text: '{"subtasks":[', stopped: 'MAX_TOKENS' })));
    await expect(nanoComplete('i', 'p')).resolves.toEqual({ text: '{"subtasks":[', truncated: true });
  });

  it('gives each call its own id', async () => {
    const sent = android(answering(available(), () => ({ text: 'x' })));
    await nanoComplete('i', 'p');
    await nanoComplete('i', 'p');
    const [a, b] = completes(sent);
    expect(a.id).not.toBe(b.id);
  });

  it('turns a native error into one a person can read, with its reason', async () => {
    android(answering(available(), () => ({ error: { case: 'REQUEST_TOO_LARGE', code: 12, message: 'internal words' } })));
    await expect(nanoComplete('i', 'p')).rejects.toMatchObject({
      code: 'AI_NANO', reason: 'context', message: 'This is too long for the on-device model',
    });
  });

  it('is a failure when the bridge itself breaks', async () => {
    android(answering(available()));
    window.DayGlanceGeminiNano.send = () => { throw new Error('refused'); };
    await expect(nanoComplete('i', 'p')).rejects.toMatchObject({ code: 'AI_NANO', reason: 'failed', message: 'Gemini Nano could not answer: refused' });
  });

  it('asks the device again when the model turns out not to be there', async () => {
    let status = available();
    const sent = android((message) => (
      message.op === 'status' ? status : message.op === 'complete' ? { error: { case: 'NOT_AVAILABLE', code: 8 } } : { ok: true }
    ));
    await refreshNanoStatus();
    status = { status: 'UNAVAILABLE', sdk: 36 };
    await expect(nanoComplete('i', 'p')).rejects.toMatchObject({ reason: 'unavailable' });
    await refreshNanoStatus();
    expect(sent.filter((m) => m.op === 'status').length).toBeGreaterThanOrEqual(2);
    expect(nanoAvailable()).toBe(false);
  });

  describe('against the clock', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it('gives up on a model that never answers, and tells it to stop', async () => {
      const sent = android((message) => (message.op === 'complete' ? undefined : { ok: true }));
      const call = nanoComplete('i', 'p');
      const failed = expect(call).rejects.toMatchObject({ code: 'AI_NANO', reason: 'timeout' });
      await vi.advanceTimersByTimeAsync(NANO_TIMEOUT_MS - 1);
      expect(sent.some((m) => m.op === 'cancel')).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await failed;
      expect(sent.find((m) => m.op === 'cancel')).toMatchObject({ id: completes(sent)[0].id });
      // A timeout is not asked again without a ceiling: it would wait as long.
      expect(completes(sent)).toHaveLength(1);
    });

    it('leaves no timer behind an answer', async () => {
      android(answering(available(), () => ({ text: 'x' })));
      const call = nanoComplete('i', 'p');
      await vi.advanceTimersByTimeAsync(0);
      await call;
      expect(vi.getTimerCount()).toBe(0);
    });

    // MUTATION: report BUSY at once, and the second tap on "Generate
    // subtasks" fails for a model that needed one more second.
    it('asks a busy model again, after the wait it names', async () => {
      const replies = [{ error: { case: 'BUSY', code: 9, retryDelayMs: 3000 } }, { text: 'done' }];
      const sent = android(answering(available(), () => replies.shift()));
      const call = nanoComplete('i', 'p');
      await vi.advanceTimersByTimeAsync(2999);
      expect(completes(sent)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(call).resolves.toEqual({ text: 'done', truncated: false });
      expect(completes(sent)).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('waits a second, then two, when the model names no wait, and then says it is busy', async () => {
      const sent = android(answering(available(), () => ({ error: { case: 'BUSY', code: 9 } })));
      const call = nanoComplete('i', 'p');
      const failed = expect(call).rejects.toMatchObject({ reason: 'busy', message: 'Gemini Nano is busy. Try again in a moment' });
      await vi.advanceTimersByTimeAsync(999);
      expect(completes(sent)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(completes(sent)).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(2000);
      await failed;
      expect(completes(sent)).toHaveLength(3);
    });

    it('never waits longer than ten seconds on the model\'s word', async () => {
      const replies = [{ error: { case: 'BUSY', retryDelayMs: 3_600_000 } }, { text: 'done' }];
      const sent = android(answering(available(), () => replies.shift()));
      const call = nanoComplete('i', 'p');
      await vi.advanceTimersByTimeAsync(10_000);
      await expect(call).resolves.toMatchObject({ text: 'done' });
      expect(completes(sent)).toHaveLength(2);
    });

    it('stops waiting on a busy model when the call is cancelled', async () => {
      const sent = android(answering(available(), () => ({ error: { case: 'BUSY', retryDelayMs: 5000 } })));
      const controller = new AbortController();
      const call = nanoComplete('i', 'p', { signal: controller.signal });
      const failed = expect(call).rejects.toMatchObject({ name: 'AbortError' });
      await vi.advanceTimersByTimeAsync(100);
      controller.abort();
      await failed;
      await vi.advanceTimersByTimeAsync(10_000);
      expect(completes(sent)).toHaveLength(1);
    });

    it('stops waiting when the call is cancelled, and tells the shell', async () => {
      const sent = android((message) => (message.op === 'complete' ? undefined : { ok: true }));
      const controller = new AbortController();
      const call = nanoComplete('i', 'p', { signal: controller.signal });
      const failed = expect(call).rejects.toMatchObject({ name: 'AbortError' });
      await vi.advanceTimersByTimeAsync(10);
      controller.abort();
      await failed;
      expect(sent.find((m) => m.op === 'cancel')).toMatchObject({ id: completes(sent)[0].id });
    });
  });

  it('does not start a call that is already cancelled', async () => {
    const sent = android(answering(available(), () => ({ text: 'x' })));
    const controller = new AbortController();
    controller.abort();
    await expect(nanoComplete('i', 'p', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(sent).toHaveLength(0);
  });
});

// The ceiling is a help, and nothing on a real device has yet shown that
// every one accepts it: a call must not depend on it.
describe('when the device will not take an output ceiling', () => {
  const refusesCeiling = () => android(answering(available(), (message) => (
    'maxOutputTokens' in message ? { error: { case: 'CODE_3', message: 'invalid config' } } : { text: 'plain answer' }
  )));

  // MUTATION: no second call, and such a device answers nothing at all.
  it('asks again without one, and answers', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const sent = refusesCeiling();
      await expect(nanoComplete('i', 'p')).resolves.toEqual({ text: 'plain answer', truncated: false });
      expect(completes(sent).map((m) => 'maxOutputTokens' in m)).toEqual([true, false]);
      expect(nanoCeilingState()).toBe('off');
    } finally {
      warn.mockRestore();
    }
  });

  it('pays for it once: the rest of the session states none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const sent = refusesCeiling();
      await nanoComplete('i', 'p');
      await nanoComplete('i', 'p', { maxOutputTokens: 900 });
      expect(completes(sent).map((m) => 'maxOutputTokens' in m)).toEqual([true, false, false]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  it('reports the first failure when the plain call fails too, and keeps the ceiling', async () => {
    const sent = android(answering(available(), () => ({ error: { case: 'CODE_3', message: 'broken' } })));
    await expect(nanoComplete('i', 'p')).rejects.toMatchObject({ reason: 'failed', message: 'Gemini Nano could not answer: broken' });
    expect(completes(sent)).toHaveLength(2);
    expect(nanoCeilingState()).toBe('untried');
  });

  it('does not ask again for an error it understands', async () => {
    for (const name of ['REQUEST_TOO_LARGE', 'PER_APP_BATTERY_USE_QUOTA_EXCEEDED', 'BACKGROUND_USE_BLOCKED', 'RESPONSE_GENERATION_ERROR', 'NOT_AVAILABLE']) {
      resetGeminiNanoForTests();
      const sent = android(answering(available(), () => ({ error: { case: name } })));
      await expect(nanoComplete('i', 'p')).rejects.toMatchObject({ code: 'AI_NANO' });
      expect(completes(sent)).toHaveLength(1);
    }
  });
});

describe('the on-device providers together', () => {
  it('are these two, and no other', () => {
    expect(ON_DEVICE_PROVIDERS).toEqual([APPLE_PROVIDER, NANO_PROVIDER]);
    expect(isOnDeviceProvider(NANO_PROVIDER)).toBe(true);
    expect(isOnDeviceProvider(APPLE_PROVIDER)).toBe(true);
    for (const other of ['openai', 'ollama', 'custom', undefined, null, '']) {
      expect(isOnDeviceProvider(other)).toBe(false);
      expect(onDeviceAvailable(other)).toBe(false);
      expect(onDeviceOffered(other)).toBe(false);
    }
  });

  it('each answers for its own device', async () => {
    android(answering(available()));
    await refreshNanoStatus();
    expect(onDeviceAvailable(NANO_PROVIDER)).toBe(true);
    expect(onDeviceOffered(NANO_PROVIDER)).toBe(true);
    // An Android phone has no Apple model.
    expect(onDeviceAvailable(APPLE_PROVIDER)).toBe(false);
    expect(onDeviceOffered(APPLE_PROVIDER)).toBe(false);
  });
});

describe('the provider in the AI client', () => {
  const config = { enabled: true, provider: NANO_PROVIDER, apiKey: '', model: NANO_MODEL, features: { aiSubtasks: true } };

  it('is listed with one model, marked as a small one', () => {
    expect(PROVIDER_LABELS[NANO_PROVIDER]).toBeTruthy();
    expect(PROVIDER_MODELS[NANO_PROVIDER].map((m) => m.id)).toEqual([NANO_MODEL]);
    expect(isLightModel(NANO_PROVIDER, NANO_MODEL)).toBe(true);
    expect(supportsTranscription(config)).toBe(false);
  });

  it('needs no key, and needs the model to be there', async () => {
    expect(aiHasCredentials(config)).toBe(false);
    android(answering({ status: 'DOWNLOADABLE', sdk: 36 }));
    await refreshNanoStatus();
    expect(aiHasCredentials(config)).toBe(false);
    expect(aiFeatureOn(config, 'aiSubtasks')).toBe(false);
    android(answering(available()));
    await refreshNanoStatus();
    expect(aiHasCredentials(config)).toBe(true);
    expect(aiActive(config)).toBe(true);
    expect(aiFeatureOn(config, 'aiSubtasks')).toBe(true);
  });

  // MUTATION: fall through to the key rule, and a key left over from
  // another provider switches every feature on where no model can answer.
  it('is not switched on by a key left from another provider', () => {
    expect(aiHasCredentials({ ...config, apiKey: 'sk-left-over' })).toBe(false);
  });

  it('answers through the shell, and never through the network', async () => {
    const sent = android(answering(available(), () => ({ text: 'Bonjour' })));
    await refreshNanoStatus();
    global.fetch = vi.fn();
    await expect(aiComplete('System.', 'User.', config)).resolves.toBe('Bonjour');
    expect(global.fetch).not.toHaveBeenCalled();
    const [call] = completes(sent);
    // The language paragraph every provider gets, then the prompt, as one text.
    expect(call.text.startsWith('System.')).toBe(true);
    expect(call.text.endsWith('\n\nUser.')).toBe(true);
    expect(call.text.length).toBeGreaterThan('System.\n\nUser.'.length);
  });

  it('passes on the output limit a caller states', async () => {
    const sent = android(answering(available(), () => ({ text: '{"a":1}' })));
    await refreshNanoStatus();
    await aiJSON('s', 'u', config, { maxOutputTokens: 4096 });
    expect(completes(sent)[0].maxOutputTokens).toBe(4096);
  });

  it('refuses a call while the model is not there', async () => {
    android(answering({ status: 'DOWNLOADABLE', sdk: 36 }, () => ({ text: 'x' })));
    await refreshNanoStatus();
    await expect(aiComplete('s', 'u', config)).rejects.toThrow('AI is not configured');
  });

  it('reads JSON out of an answer in prose, in a fence, or nearly right', async () => {
    const replies = [
      'Here you go:\n```json\n{"subtasks":["a","b"]}\n```',
      '{"subtasks":[{"title":"a","duration":30,},{"title":"b"},]}',
    ];
    android(answering(available(), () => ({ text: replies.shift() })));
    await refreshNanoStatus();
    await expect(aiJSON('s', 'u', config, { json: true })).resolves.toEqual({ subtasks: ['a', 'b'] });
    await expect(aiJSON('s', 'u', config)).resolves.toEqual({ subtasks: [{ title: 'a', duration: 30 }, { title: 'b' }] });
  });

  it('says so when the answer is not JSON at all', async () => {
    android(answering(available(), () => ({ text: 'I cannot help with that.' })));
    await refreshNanoStatus();
    await expect(aiJSON('s', 'u', config)).rejects.toMatchObject({ code: 'AI_JSON' });
  });

  // An answer cut at the ceiling is not read as JSON: half a list is not the list.
  it('reports an answer that ran out of room as that', async () => {
    android(answering(available(), () => ({ text: '{"subtasks":[{"title":"a"},', stopped: 'MAX_TOKENS' })));
    await refreshNanoStatus();
    await expect(aiJSON('s', 'u', config)).rejects.toBeInstanceOf(AiTruncatedError);
  });

  it('does not ask again for an error the model will repeat', async () => {
    const sent = android(answering(available(), () => ({ error: { case: 'REQUEST_TOO_LARGE' } })));
    await refreshNanoStatus();
    await expect(aiComplete('s', 'u', config)).rejects.toMatchObject({ reason: 'context' });
    expect(completes(sent)).toHaveLength(1);
  });

  it('reports a cancelled call the way every provider does', async () => {
    android((message) => (message.op === 'status' ? available() : message.op === 'complete' ? undefined : { ok: true }));
    await refreshNanoStatus();
    const controller = new AbortController();
    const call = aiComplete('s', 'u', config, { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(call).rejects.toBeInstanceOf(AiAbortedError);
  });

  it('tests the connection against the device as it is now', async () => {
    // Not downloaded when Settings opened; the user downloads it and comes back.
    let status = { status: 'DOWNLOADABLE', sdk: 36 };
    const sent = android((message) => (message.op === 'status' ? status : { text: 'Connection successful' }));
    await refreshNanoStatus();

    const waiting = await testConnection(config);
    expect(waiting).toMatchObject({ success: false, message: 'The Gemini Nano model is not downloaded on this device yet' });
    expect(completes(sent)).toHaveLength(0);

    status = { status: 'DOWNLOADING', sdk: 36 };
    expect((await testConnection(config)).message).toBe('The Gemini Nano model is not downloaded on this device yet');

    status = { status: 'UNAVAILABLE', sdk: 36 };
    expect((await testConnection(config)).message).toBe('Gemini Nano is not available on this device');

    status = available({ tokenLimit: 4000, model: 'nano-v3' });
    await expect(testConnection(config)).resolves.toMatchObject({
      success: true, message: 'Connection successful', detail: 'Model: nano-v3 · input limit 4000 tokens',
    });
    expect(aiHasCredentials(config)).toBe(true);
  });

  it('names the model plainly when the device will not', async () => {
    android((message) => (message.op === 'status' ? { status: 'AVAILABLE', sdk: 36 } : { text: 'ok' }));
    expect((await testConnection(config)).detail).toBe(`Model: Gemini Nano · input limit ${NANO_DEFAULT_TOKEN_LIMIT} tokens`);
  });

  it('says nothing of the device after testing another provider', async () => {
    global.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }) }));
    const result = await testConnection({ enabled: true, provider: 'openai', apiKey: 'sk-x', model: 'gpt-4o-mini' });
    expect(result.success).toBe(true);
    expect(result.detail).toBeUndefined();
  });

  // Brain Dump with a provider of its own (docs/brain-dump-spec.md): the
  // device's answer is the gate there too, and no key is involved.
  it('can be one feature\'s own provider while a hosted one does the rest', async () => {
    const main = {
      enabled: true, provider: 'openai', apiKey: 'sk-main', model: 'gpt-4o-mini',
      features: { aiBrainDump: true },
      featureProviders: { aiBrainDump: { provider: NANO_PROVIDER, apiKey: '' } },
    };
    expect(aiFeatureOn(main, 'aiBrainDump')).toBe(false);
    android(answering(available()));
    await refreshNanoStatus();
    expect(aiFeatureOn(main, 'aiBrainDump')).toBe(true);
    const own = aiConfigForFeature(main, 'aiBrainDump');
    expect(own).toMatchObject({ provider: NANO_PROVIDER, model: NANO_MODEL });
    // The main key is never the on-device provider's.
    expect(own.apiKey || '').toBe('');
  });
});

describe('Brain Dump\'s sizes on this model', () => {
  it('leaves room in the input for the prompt, and states the model\'s own output ceiling', () => {
    expect(nanoLimits(4000)).toMatchObject({ maxInputTokens: 1400, maxOutputTokens: NANO_MAX_OUTPUT_TOKENS, numCtx: undefined, maxExistingProjects: 15, maxExistingTags: 20 });
    expect(nanoLimits(12000)).toMatchObject({ maxInputTokens: 6200, maxExistingProjects: 40, maxExistingTags: 50 });
  });

  it('never goes below a floor, and uses the documented limit for a figure that is not one', () => {
    expect(nanoLimits(1000).maxInputTokens).toBe(500);
    expect(nanoLimits(undefined)).toEqual(nanoLimits(NANO_DEFAULT_TOKEN_LIMIT));
    expect(nanoLimits(-5)).toEqual(nanoLimits(NANO_DEFAULT_TOKEN_LIMIT));
  });

  it('sizes by what the device reports', async () => {
    expect(limitsFor(NANO_PROVIDER)).toEqual(nanoLimits(NANO_DEFAULT_TOKEN_LIMIT));
    android(answering(available({ tokenLimit: 12000 })));
    await refreshNanoStatus();
    expect(limitsFor(NANO_PROVIDER)).toEqual(nanoLimits(12000));
    expect(limitsFor(NANO_PROVIDER, 4000)).toEqual(nanoLimits(4000));
    // No other provider's sizes moved.
    expect(limitsFor('openai').maxInputTokens).toBe(8000);
  });
});
