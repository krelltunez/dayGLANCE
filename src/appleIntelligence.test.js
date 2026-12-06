import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Apple Intelligence as a provider (docs/apple-intelligence.md): what the
// device says about the model, what its errors mean, and one answer from it,
// over the two shells that reach it. Everything below the transport is the
// same code for both, so most cases run on one and the shape tests on both.

vi.mock('i18next', () => ({ default: { resolvedLanguage: 'en', language: 'en' } }));

import {
  APPLE_DEFAULT_CONTEXT, APPLE_GUIDED_TIMEOUT_MS, APPLE_MODEL, APPLE_PROVIDER, APPLE_TIMEOUT_MS,
  appleAvailable, appleComplete, appleContextSize, appleErrorReason, appleGuidedCheck, appleGuidedState, appleOffered, appleSchema, appleStatus,
  normalizeAppleStatus, parseAppleReply, refreshAppleStatus, resetAppleIntelligenceForTests, subscribeAppleStatus,
} from './appleIntelligence.js';
import {
  aiActive, aiComplete, aiFeatureOn, aiHasCredentials, aiJSON, isLightModel, supportsTranscription, testConnection,
  AiAbortedError, PROVIDER_LABELS, PROVIDER_MODELS,
} from './ai.js';

/** An iPhone shell: the message handler answers with JSON strings. */
function iphone(handle) {
  const sent = [];
  globalThis.window = {
    webkit: { messageHandlers: { dgAppleIntelligence: {
      postMessage: vi.fn(async (message) => { sent.push(message); return JSON.stringify(await handle(message)); }),
    } } },
  };
  return sent;
}

/** A Mac shell: the preload answers with objects. */
function mac(handle, { supported = true } = {}) {
  const sent = [];
  globalThis.window = {
    electronAPI: { appleIntelligence: {
      supported,
      send: vi.fn(async (message) => { sent.push(message); return handle(message); }),
    } },
  };
  return sent;
}

const available = (contextSize) => ({ availability: 'available', ...(contextSize ? { contextSize } : {}) });
const answering = (status, complete) => (message) => (
  message.op === 'status' ? status : message.op === 'complete' ? complete(message) : { ok: true }
);

beforeEach(() => { resetAppleIntelligenceForTests(); });
afterEach(() => { delete globalThis.window; delete global.fetch; });

describe('where the model can be reached', () => {
  it('is nowhere without a shell that has the bridge', async () => {
    expect(appleStatus()).toEqual({ state: 'none', contextSize: null });
    globalThis.window = {};
    expect(await refreshAppleStatus()).toEqual({ state: 'none', contextSize: null });
    expect(appleOffered()).toBe(false);
    expect(appleAvailable()).toBe(false);
  });

  it('is asked through the iPhone message handler', async () => {
    const sent = iphone(answering(available(4096)));
    expect(appleStatus().state).toBe('unknown');
    await refreshAppleStatus();
    expect(sent).toEqual([{ op: 'status' }]);
    expect(appleStatus()).toEqual({ state: 'available', contextSize: 4096 });
  });

  it('is asked through the desktop preload', async () => {
    mac(answering(available(8192)));
    await refreshAppleStatus();
    expect(appleStatus()).toEqual({ state: 'available', contextSize: 8192 });
  });

  // The preload exists on Windows and Linux too, where there is no helper.
  it('is not reached through a desktop shell that has no helper', async () => {
    const sent = mac(answering(available()), { supported: false });
    await refreshAppleStatus();
    expect(sent).toEqual([]);
    expect(appleStatus().state).toBe('none');
  });
});

describe('what the device says', () => {
  it.each([
    ['available', 'available'],
    ['appleIntelligenceNotEnabled', 'notEnabled'],
    ['modelNotReady', 'modelNotReady'],
    ['deviceNotEligible', 'deviceNotEligible'],
    ['unsupported', 'unsupported'],
    // A reason a later system adds is still a no, not a crash and not a yes.
    ['regionRestricted', 'unavailable'],
  ])('%s is %s', (availability, state) => {
    expect(normalizeAppleStatus({ availability }).state).toBe(state);
  });

  it('keeps the window the device reports, and the documented one when it reports none', () => {
    expect(normalizeAppleStatus(available(8192)).contextSize).toBe(8192);
    expect(normalizeAppleStatus(available()).contextSize).toBe(APPLE_DEFAULT_CONTEXT);
    expect(normalizeAppleStatus({ availability: 'available', contextSize: 'lots' }).contextSize).toBe(APPLE_DEFAULT_CONTEXT);
    expect(normalizeAppleStatus({ availability: 'available', contextSize: 12 }).contextSize).toBe(APPLE_DEFAULT_CONTEXT);
  });

  it('has no window for a model that cannot answer', () => {
    expect(normalizeAppleStatus({ availability: 'modelNotReady', contextSize: 4096 }).contextSize).toBeNull();
  });

  it('reads no status out of a reply that is not one', () => {
    for (const reply of [null, undefined, {}, { availability: 7 }, 'yes']) {
      expect(normalizeAppleStatus(reply).state).toBe('unknown');
    }
    expect(parseAppleReply('not json')).toBeNull();
    expect(parseAppleReply('"a string"')).toBeNull();
    expect(parseAppleReply(42)).toBeNull();
  });

  // Offered means listed in Settings: only a device that could run it.
  it.each([
    ['available', true], ['appleIntelligenceNotEnabled', true], ['modelNotReady', true], ['regionRestricted', true],
    ['deviceNotEligible', false], ['unsupported', false],
  ])('a device answering %s is offered the provider: %s', async (availability, offered) => {
    iphone(answering({ availability }));
    await refreshAppleStatus();
    expect(appleOffered()).toBe(offered);
    expect(appleAvailable()).toBe(availability === 'available');
  });

  it('is not offered before the device has answered', () => {
    iphone(answering(available()));
    expect(appleOffered()).toBe(false);
  });
});

describe('keeping the status current', () => {
  it('asks once for callers that arrive together', async () => {
    const sent = iphone(answering(available()));
    await Promise.all([refreshAppleStatus(), refreshAppleStatus(), refreshAppleStatus()]);
    expect(sent).toHaveLength(1);
    await refreshAppleStatus();
    expect(sent).toHaveLength(2);
  });

  it('tells its listeners when the state changes, and only then', async () => {
    let reply = { availability: 'modelNotReady' };
    iphone((message) => (message.op === 'status' ? reply : { ok: true }));
    const seen = vi.fn();
    const stop = subscribeAppleStatus(seen);
    await refreshAppleStatus();
    expect(seen).toHaveBeenCalledTimes(1);
    const first = appleStatus();
    await refreshAppleStatus();
    expect(seen).toHaveBeenCalledTimes(1);
    // The same object while nothing changed: a render reads it as unchanged.
    expect(appleStatus()).toBe(first);
    reply = available(4096);
    await refreshAppleStatus();
    expect(seen).toHaveBeenCalledTimes(2);
    stop();
    reply = { availability: 'modelNotReady' };
    await refreshAppleStatus();
    expect(seen).toHaveBeenCalledTimes(2);
  });

  // MUTATION: take a failed question as "unknown", and one lost message
  // locks every AI feature until the next one gets through.
  it('keeps what it knew when the bridge fails to answer', async () => {
    let fail = false;
    globalThis.window = { webkit: { messageHandlers: { dgAppleIntelligence: {
      postMessage: async () => { if (fail) throw new Error('gone'); return JSON.stringify(available(4096)); },
    } } } };
    await refreshAppleStatus();
    fail = true;
    await refreshAppleStatus();
    expect(appleStatus()).toEqual({ state: 'available', contextSize: 4096 });
  });

  // The desktop answers for a helper that died with an error, not a status.
  // MUTATION: store whatever came back, and that reads as "unknown".
  it('keeps what it knew when the answer is not a status', async () => {
    let reply = available(8192);
    mac((message) => (message.op === 'status' ? reply : { ok: true }));
    await refreshAppleStatus();
    reply = { error: { case: 'helperExited', type: '', message: 'the Apple Intelligence helper exited' } };
    await refreshAppleStatus();
    expect(appleStatus()).toEqual({ state: 'available', contextSize: 8192 });
  });

  it('sizes by the documented window until the device has answered', async () => {
    iphone(answering(available(8192)));
    expect(appleContextSize()).toBe(APPLE_DEFAULT_CONTEXT);
    await refreshAppleStatus();
    expect(appleContextSize()).toBe(8192);
  });
});

describe('what an error means', () => {
  it.each([
    // iOS 26 names
    ['exceededContextWindowSize', 'context'],
    ['guardrailViolation', 'guardrail'],
    ['refusal', 'refusal'],
    ['unsupportedLanguageOrLocale', 'language'],
    ['rateLimited', 'rateLimited'],
    ['concurrentRequests', 'rateLimited'],
    ['assetsUnavailable', 'notReady'],
    // iOS 27 names
    ['contextSizeExceeded', 'context'],
    ['timeout', 'timeout'],
    // the shell's own
    ['unavailable', 'unavailable'],
    // not this app's to explain
    ['decodingFailure', 'failed'],
    ['unsupportedGenerationGuide', 'failed'],
    ['unsupportedCapability', 'failed'],
    ['', 'failed'],
  ])('%s is %s', (name, reason) => {
    expect(appleErrorReason({ case: name })).toBe(reason);
  });

  it('reads the case with its payload attached', () => {
    expect(appleErrorReason({ case: 'exceededContextWindowSize(Context(debugDescription: "…"))' })).toBe('context');
  });

  // MUTATION: search the message too, and any failure whose description
  // happens to mention a guardrail or a context is reported as one.
  it('never reads the reason out of the message', () => {
    expect(appleErrorReason({ case: 'decodingFailure', message: 'the context window size was exceeded by a guardrail' })).toBe('failed');
    expect(appleErrorReason({ message: 'rateLimited' })).toBe('failed');
    expect(appleErrorReason(null)).toBe('failed');
  });
});

describe('one answer', () => {
  it('sends the instructions and the prompt, and returns the text', async () => {
    const sent = iphone(answering(available(), () => ({ text: 'Hello' })));
    await expect(appleComplete('Be brief.', 'Hi')).resolves.toEqual({ text: 'Hello', truncated: false });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ op: 'complete', instructions: 'Be brief.', prompt: 'Hi' });
    expect(typeof sent[0].id).toBe('string');
  });

  it('gives up on a shell that never answers, and tells the model to stop', async () => {
    vi.useFakeTimers();
    try {
      const sent = mac((message) => (message.op === 'complete' ? new Promise(() => {}) : { ok: true }));
      const call = appleComplete('a', 'b');
      const failed = expect(call).rejects.toMatchObject({ code: 'AI_APPLE', reason: 'timeout' });
      await vi.advanceTimersByTimeAsync(APPLE_TIMEOUT_MS - 1);
      expect(sent.some((m) => m.op === 'cancel')).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await failed;
      expect(sent.find((m) => m.op === 'cancel')).toMatchObject({ id: sent[0].id });
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no timer behind an answer', async () => {
    vi.useFakeTimers();
    try {
      mac(answering(available(), () => ({ text: 'ok' })));
      await appleComplete('a', 'b');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives each call its own id', async () => {
    const sent = mac(answering(available(), () => ({ text: 'ok' })));
    await appleComplete('a', 'b');
    await appleComplete('a', 'b');
    expect(sent[0].id).not.toBe(sent[1].id);
  });

  it('turns a native error into one a person can read, with its reason', async () => {
    iphone(answering(available(), () => ({ error: { case: 'exceededContextWindowSize', message: 'The operation couldn’t be completed.' } })));
    await expect(appleComplete('a', 'b')).rejects.toMatchObject({
      code: 'AI_APPLE', reason: 'context', message: 'This is too long for the on-device model',
    });
  });

  it('passes on what the system said when it has no better words', async () => {
    iphone(answering(available(), () => ({ error: { case: 'decodingFailure', message: 'Something odd' } })));
    await expect(appleComplete('a', 'b')).rejects.toMatchObject({
      reason: 'failed', message: 'Apple Intelligence could not answer: Something odd',
    });
  });

  it('is a failure, not an empty answer, when the reply is neither text nor error', async () => {
    iphone(answering(available(), () => ({})));
    await expect(appleComplete('a', 'b')).rejects.toMatchObject({ code: 'AI_APPLE', reason: 'failed' });
  });

  it('is a failure when the bridge itself breaks', async () => {
    mac(() => { throw new Error('helper exited'); });
    await expect(appleComplete('a', 'b')).rejects.toMatchObject({
      code: 'AI_APPLE', reason: 'failed', message: 'Apple Intelligence could not answer: helper exited',
    });
  });

  it('refuses without a shell to ask', async () => {
    await expect(appleComplete('a', 'b')).rejects.toMatchObject({ code: 'AI_APPLE', reason: 'unavailable' });
  });

  it('asks the device again when the model turns out not to be ready', async () => {
    let ready = true;
    const sent = iphone((message) => {
      if (message.op === 'status') return ready ? available() : { availability: 'modelNotReady' };
      return { error: { case: 'assetsUnavailable' } };
    });
    await refreshAppleStatus();
    ready = false;
    await expect(appleComplete('a', 'b')).rejects.toMatchObject({ reason: 'notReady' });
    // Nobody asked: the failed call did. Let its question come back.
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(sent.filter((m) => m.op === 'status')).toHaveLength(2);
    expect(appleAvailable()).toBe(false);
  });

  it('stops waiting when the call is cancelled, and tells the shell', async () => {
    let finish;
    const sent = iphone((message) => (
      message.op === 'complete' ? new Promise((resolve) => { finish = resolve; }) : { ok: true }
    ));
    const controller = new AbortController();
    const call = appleComplete('a', 'b', { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(call).rejects.toMatchObject({ name: 'AbortError' });
    await Promise.resolve();
    await Promise.resolve();
    const cancel = sent.find((m) => m.op === 'cancel');
    expect(cancel).toEqual({ op: 'cancel', id: sent[0].id });
    finish({ text: 'too late' });
  });

  it('does not start a call that is already cancelled', async () => {
    const sent = iphone(answering(available(), () => ({ text: 'x' })));
    const controller = new AbortController();
    controller.abort();
    await expect(appleComplete('a', 'b', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(sent).toEqual([]);
  });
});

describe('the answer\'s shape', () => {
  const subtasks = {
    kind: 'object',
    properties: [{
      name: 'subtasks',
      value: { kind: 'array', min: 3, max: 8, items: { kind: 'object', properties: [
        { name: 'title', description: 'A short step', value: { kind: 'string' } },
        { name: 'duration', optional: true, value: { kind: 'integer', min: 5, max: 240 } },
      ] } },
    }],
  };

  it('keeps a schema in the notation, in the order given', () => {
    expect(appleSchema(subtasks)).toEqual(subtasks);
    expect(appleSchema({ kind: 'object', description: 'd', properties: [
      { name: 'a', value: { kind: 'string', anyOf: ['x', 'y'] } },
      { name: 'b', value: { kind: 'number' } },
      { name: 'c', value: { kind: 'boolean' } },
    ] }).properties.map((p) => p.name)).toEqual(['a', 'b', 'c']);
  });

  it('copies only what the notation knows', () => {
    const clean = appleSchema({ kind: 'object', extra: 1, properties: [{ name: 'a', note: 'x', optional: 'yes', value: { kind: 'string', pattern: '.*' } }] });
    expect(clean).toEqual({ kind: 'object', properties: [{ name: 'a', value: { kind: 'string' } }] });
  });

  it.each([
    ['nothing', undefined],
    ['a list at the root', { kind: 'array', items: { kind: 'string' } }],
    ['an object with no properties', { kind: 'object', properties: [] }],
    ['a property with no name', { kind: 'object', properties: [{ value: { kind: 'string' } }] }],
    ['a name that is not a plain key', { kind: 'object', properties: [{ name: 'a b', value: { kind: 'string' } }] }],
    ['the same name twice', { kind: 'object', properties: [{ name: 'a', value: { kind: 'string' } }, { name: 'a', value: { kind: 'string' } }] }],
    ['a kind it does not know', { kind: 'object', properties: [{ name: 'a', value: { kind: 'date' } }] }],
    ['a list of nothing', { kind: 'object', properties: [{ name: 'a', value: { kind: 'array' } }] }],
    ['a list that cannot be filled', { kind: 'object', properties: [{ name: 'a', value: { kind: 'array', items: { kind: 'string' }, min: 5, max: 2 } }] }],
    ['an empty choice', { kind: 'object', properties: [{ name: 'a', value: { kind: 'string', anyOf: [] } }] }],
  ])('is no schema: %s', (_label, schema) => {
    expect(appleSchema(schema)).toBeNull();
  });

  it('is no schema when it nests without end', () => {
    const deep = { kind: 'object', properties: [{ name: 'a', value: null }] };
    deep.properties[0].value = deep;
    expect(appleSchema(deep)).toBeNull();
  });

  it('goes with the call as a JSON string, and the answer is the text', async () => {
    const sent = mac(answering(available(), () => ({ text: '{"subtasks":[]}', guided: true })));
    await expect(appleComplete('i', 'p', { schema: subtasks })).resolves.toEqual({ text: '{"subtasks":[]}', truncated: false });
    expect(typeof sent[0].schema).toBe('string');
    expect(JSON.parse(sent[0].schema)).toEqual(subtasks);
  });

  it('sends none when there is none, or when it is not one', async () => {
    const sent = mac(answering(available(), () => ({ text: 'ok' })));
    await appleComplete('i', 'p');
    await appleComplete('i', 'p', { schema: { kind: 'array', items: { kind: 'string' } } });
    expect(sent.filter((m) => m.op === 'complete').map((m) => 'schema' in m)).toEqual([false, false]);
  });

  it.each(['badSchema', 'unsupportedGuide', 'unsupportedGenerationGuide(FoundationModels.Context)', 'decodingFailure', 'exceededContextWindowSize', 'contextSizeExceeded'])(
    'asks once more in plain words when the device answers %s',
    async (refusal) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const sent = iphone((message) => (
          message.op !== 'complete' ? available()
            : message.schema ? { error: { case: refusal, type: 'T', message: 'Answer has no properties' } }
              : { text: '{"subtasks":[]}' }
        ));
        await expect(appleComplete('i', 'p', { schema: subtasks })).resolves.toEqual({ text: '{"subtasks":[]}', truncated: false });
        const calls = sent.filter((m) => m.op === 'complete');
        expect(calls.map((m) => 'schema' in m)).toEqual([true, false]);
        expect(calls[0].id).not.toBe(calls[1].id);
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('does not ask again for anything else, nor twice', async () => {
    const sent = iphone(answering(available(), () => ({ error: { case: 'guardrailViolation' } })));
    await expect(appleComplete('i', 'p', { schema: subtasks })).rejects.toMatchObject({ reason: 'guardrail' });
    expect(sent.filter((m) => m.op === 'complete')).toHaveLength(1);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const again = mac(answering(available(), () => ({ error: { case: 'decodingFailure' } })));
      await expect(appleComplete('i', 'p', { schema: subtasks })).rejects.toMatchObject({ reason: 'failed' });
      expect(again.filter((m) => m.op === 'complete')).toHaveLength(2);
    } finally {
      warn.mockRestore();
    }
  });

  // The first real call held to a schema ran for three minutes on a Mac and
  // ended in "too long for the on-device model", where the plain call had
  // answered in seconds.
  describe('when the held answer does not come', () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    const hangsWhenHeld = () => mac((message) => (
      message.op !== 'complete' ? { ok: true }
        : message.schema ? new Promise(() => {})
          : { text: '{"subtasks":[{"title":"a"}]}' }
    ));

    it('asks in plain words after a minute, and tells the model to stop', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const sent = hangsWhenHeld();
        const call = appleComplete('i', 'p', { schema: subtasks });
        await vi.advanceTimersByTimeAsync(APPLE_GUIDED_TIMEOUT_MS - 1);
        expect(sent.filter((m) => m.op === 'complete')).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        await expect(call).resolves.toEqual({ text: '{"subtasks":[{"title":"a"}]}', truncated: false });
        const calls = sent.filter((m) => m.op === 'complete');
        expect(calls.map((m) => 'schema' in m)).toEqual([true, false]);
        expect(sent.find((m) => m.op === 'cancel')).toMatchObject({ id: calls[0].id });
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        warn.mockRestore();
      }
    });

    it('pays for it once: the rest of the session asks in plain words', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const sent = hangsWhenHeld();
        expect(appleGuidedState()).toBe('untried');
        const first = appleComplete('i', 'p', { schema: subtasks });
        await vi.advanceTimersByTimeAsync(APPLE_GUIDED_TIMEOUT_MS);
        await first;
        expect(appleGuidedState()).toBe('off');
        await appleComplete('i', 'p', { schema: subtasks });
        expect(sent.filter((m) => m.op === 'complete').map((m) => 'schema' in m)).toEqual([true, false, false]);
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        warn.mockRestore();
      }
    });

    it('the plain question still has its own, longer, time', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        mac((message) => (message.op === 'complete' ? new Promise(() => {}) : { ok: true }));
        const call = appleComplete('i', 'p', { schema: subtasks });
        const failed = expect(call).rejects.toMatchObject({ reason: 'timeout' });
        await vi.advanceTimersByTimeAsync(APPLE_GUIDED_TIMEOUT_MS + APPLE_TIMEOUT_MS - 1);
        await vi.advanceTimersByTimeAsync(1);
        await failed;
      } finally {
        warn.mockRestore();
      }
    });

    it('a cancelled call is cancelled, not asked again', async () => {
      const sent = hangsWhenHeld();
      const controller = new AbortController();
      const call = appleComplete('i', 'p', { schema: subtasks, signal: controller.signal });
      const failed = expect(call).rejects.toMatchObject({ name: 'AbortError' });
      await vi.advanceTimersByTimeAsync(10);
      controller.abort();
      await failed;
      expect(sent.filter((m) => m.op === 'complete')).toHaveLength(1);
      expect(appleGuidedState()).toBe('untried');
    });
  });

  it('a refusal does not switch held answers off: the next schema may be fine', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const sent = mac((message) => (message.op !== 'complete' ? { ok: true } : message.schema ? { error: { case: 'badSchema' } } : { text: 'x' }));
      await appleComplete('i', 'p', { schema: subtasks });
      expect(appleGuidedState()).toBe('untried');
      await appleComplete('i', 'p', { schema: subtasks });
      expect(sent.filter((m) => m.op === 'complete').map((m) => 'schema' in m)).toEqual([true, false, true, false]);
    } finally {
      warn.mockRestore();
    }
  });

  describe('the check behind Test Connection', () => {
    it('asks a made-up question held to a schema, and says how long it took', async () => {
      const sent = mac(answering(available(), () => ({ text: '{"steps":[{"title":"Boil water","minutes":3}]}' })));
      const check = await appleGuidedCheck();
      expect(check.ok).toBe(true);
      expect(typeof check.ms).toBe('number');
      expect(appleGuidedState()).toBe('ok');
      const call = sent.find((m) => m.op === 'complete');
      expect(appleSchema(JSON.parse(call.schema))).toEqual(JSON.parse(call.schema));
      expect(call.prompt).toContain('tea');
    });

    it.each([
      ['the device refuses', () => ({ error: { case: 'unsupportedGuide(x)' } }), 'unsupportedGuide'],
      ['the answer is not JSON', () => ({ text: 'Sure! Step one' }), 'not JSON'],
      ['the window overflows', () => ({ error: { case: 'exceededContextWindowSize' } }), 'exceededContextWindowSize'],
    ])('says why when %s', async (_label, reply, why) => {
      mac(answering(available(), reply));
      await expect(appleGuidedCheck()).resolves.toEqual({ ok: false, why });
    });

    it('gives up after its own short time, and switches held answers off', async () => {
      vi.useFakeTimers();
      try {
        mac((message) => (message.op === 'complete' ? new Promise(() => {}) : { ok: true }));
        const check = appleGuidedCheck({ timeoutMs: 5000 });
        await vi.advanceTimersByTimeAsync(5000);
        await expect(check).resolves.toEqual({ ok: false, why: 'timeout' });
        expect(appleGuidedState()).toBe('off');
      } finally {
        vi.useRealTimers();
      }
    });

    it('is no check where there is no bridge', async () => {
      await expect(appleGuidedCheck()).resolves.toEqual({ ok: false, why: 'unavailable' });
    });

    it('is the second line of Test Connection', async () => {
      const config = { enabled: true, provider: APPLE_PROVIDER, apiKey: '', model: APPLE_MODEL, features: {} };
      iphone((message) => (
        message.op === 'status' ? available()
          : message.schema ? { text: '{"steps":[]}' }
            : { text: 'Connection successful' }
      ));
      const works = await testConnection(config);
      expect(works).toMatchObject({ success: true, message: 'Connection successful' });
      expect(works.detail).toMatch(/^Structured answers: working \(\d+\.\d s\)$/);

      resetAppleIntelligenceForTests();
      iphone((message) => (
        message.op === 'status' ? available()
          : message.schema ? { error: { case: 'decodingFailure' } }
            : { text: 'Connection successful' }
      ));
      const plain = await testConnection(config);
      expect(plain.success).toBe(true);
      expect(plain.detail).toBe('Structured answers: not working here (decodingFailure). The app asks in plain words instead.');
    });
  });

  it('reaches the device from a caller of the AI client', async () => {
    const sent = iphone(answering(available(), () => ({ text: '{"subtasks":[{"title":"a"}]}' })));
    await refreshAppleStatus();
    const config = { enabled: true, provider: APPLE_PROVIDER, apiKey: '', model: APPLE_MODEL, features: {} };
    await expect(aiJSON('s', 'u', config, { schema: subtasks })).resolves.toEqual({ subtasks: [{ title: 'a' }] });
    expect(JSON.parse(sent.find((m) => m.op === 'complete').schema)).toEqual(subtasks);
  });
});

describe('the provider in the AI client', () => {
  const config = { enabled: true, provider: APPLE_PROVIDER, apiKey: '', model: APPLE_MODEL, features: { aiSubtasks: true } };

  it('is listed with one model, marked as a small one', () => {
    expect(PROVIDER_LABELS[APPLE_PROVIDER]).toBeTruthy();
    expect(PROVIDER_MODELS[APPLE_PROVIDER].map((m) => m.id)).toEqual([APPLE_MODEL]);
    expect(isLightModel(APPLE_PROVIDER, APPLE_MODEL)).toBe(true);
    expect(supportsTranscription(config)).toBe(false);
  });

  it('needs no key, and needs the model to be there', async () => {
    expect(aiHasCredentials(config)).toBe(false);
    iphone(answering({ availability: 'modelNotReady' }));
    await refreshAppleStatus();
    expect(aiHasCredentials(config)).toBe(false);
    expect(aiFeatureOn(config, 'aiSubtasks')).toBe(false);
    iphone(answering(available()));
    await refreshAppleStatus();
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
    const sent = iphone(answering(available(), () => ({ text: 'Bonjour' })));
    await refreshAppleStatus();
    global.fetch = vi.fn();
    await expect(aiComplete('System.', 'User.', config)).resolves.toBe('Bonjour');
    expect(global.fetch).not.toHaveBeenCalled();
    const call = sent.find((m) => m.op === 'complete');
    expect(call.prompt).toBe('User.');
    // The language paragraph every provider gets.
    expect(call.instructions.startsWith('System.')).toBe(true);
    expect(call.instructions.length).toBeGreaterThan('System.'.length);
  });

  it('refuses a call while the model is not there', async () => {
    iphone(answering({ availability: 'appleIntelligenceNotEnabled' }, () => ({ text: 'x' })));
    await refreshAppleStatus();
    await expect(aiComplete('s', 'u', config)).rejects.toThrow('AI is not configured');
  });

  it('reads JSON out of an answer in prose or in a code fence', async () => {
    const replies = ['Here you go:\n```json\n{"subtasks":["a","b"]}\n```', '{"subtasks":["a","b"]}'];
    iphone(answering(available(), () => ({ text: replies.shift() })));
    await refreshAppleStatus();
    await expect(aiJSON('s', 'u', config, { json: true })).resolves.toEqual({ subtasks: ['a', 'b'] });
    await expect(aiJSON('s', 'u', config, { json: true })).resolves.toEqual({ subtasks: ['a', 'b'] });
  });

  it('reads an answer a small model got nearly right', async () => {
    const replies = [
      // A comma after the last entry.
      '{"subtasks":[{"title":"a","duration":30,},{"title":"b"},]}',
      // A fence that holds a sentence as well as the object.
      '```\nHere are the subtasks:\n{"subtasks":[{"title":"a"}]}\n```',
    ];
    iphone(answering(available(), () => ({ text: replies.shift() })));
    await refreshAppleStatus();
    await expect(aiJSON('s', 'u', config)).resolves.toEqual({ subtasks: [{ title: 'a', duration: 30 }, { title: 'b' }] });
    await expect(aiJSON('s', 'u', config)).resolves.toEqual({ subtasks: [{ title: 'a' }] });
  });

  it('says so when the answer is not JSON at all', async () => {
    const replies = ['I cannot help with that.', '{"subtasks": [{"title": "a"'];
    iphone(answering(available(), () => ({ text: replies.shift() })));
    await refreshAppleStatus();
    await expect(aiJSON('s', 'u', config)).rejects.toMatchObject({ code: 'AI_JSON' });
    await expect(aiJSON('s', 'u', config)).rejects.toMatchObject({ code: 'AI_JSON' });
  });

  it('does not ask again for an error the model will repeat', async () => {
    const sent = iphone(answering(available(), () => ({ error: { case: 'exceededContextWindowSize' } })));
    await refreshAppleStatus();
    await expect(aiComplete('s', 'u', config)).rejects.toMatchObject({ reason: 'context' });
    expect(sent.filter((m) => m.op === 'complete')).toHaveLength(1);
  });

  it('reports a cancelled call the way every provider does', async () => {
    iphone((message) => (message.op === 'status' ? available() : message.op === 'complete' ? new Promise(() => {}) : { ok: true }));
    await refreshAppleStatus();
    const controller = new AbortController();
    const call = aiComplete('s', 'u', config, { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(call).rejects.toBeInstanceOf(AiAbortedError);
  });

  it('tests the connection against the device as it is now', async () => {
    // Off when Settings opened; the user switches it on and comes back.
    let availability = { availability: 'appleIntelligenceNotEnabled' };
    const sent = iphone((message) => (message.op === 'status' ? availability : { text: 'Connection successful' }));
    await refreshAppleStatus();

    const off = await testConnection(config);
    expect(off).toMatchObject({ success: false, message: 'Apple Intelligence is not available on this device' });
    expect(sent.some((m) => m.op === 'complete')).toBe(false);

    availability = { availability: 'modelNotReady' };
    expect((await testConnection(config)).message).toBe('The Apple Intelligence model is not ready on this device yet');

    availability = available();
    await expect(testConnection(config)).resolves.toMatchObject({ success: true, message: 'Connection successful' });
    expect(aiHasCredentials(config)).toBe(true);
  });
});
