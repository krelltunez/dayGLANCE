import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The per-call options aiComplete takes (docs/brain-dump-spec.md, "AI client
// changes"): what each provider is sent for them, how a cut-off answer and a
// cancelled call are told apart from a failure, and a feature's own model.

vi.mock('i18next', () => ({ default: { resolvedLanguage: 'de', language: 'de' } }));

import {
  aiComplete, aiCompleteDetailed, aiConfigForFeature, aiJSON, featureModel, isLightModel,
  AiAbortedError, AiTruncatedError,
} from './ai.js';
import { withLanguage } from './utils/aiLanguage.js';

const REPLIES = {
  openai: (text, end) => ({ choices: [{ message: { content: text }, finish_reason: end ? 'length' : 'stop' }] }),
  openrouter: (text, end) => ({ choices: [{ message: { content: text }, finish_reason: end ? 'length' : 'stop' }] }),
  custom: (text, end) => ({ choices: [{ message: { content: text }, finish_reason: end ? 'length' : 'stop' }] }),
  anthropic: (text, end) => ({ content: [{ type: 'text', text }], stop_reason: end ? 'max_tokens' : 'end_turn' }),
  gemini: (text, end) => ({ candidates: [{ content: { parts: [{ text }] }, finishReason: end ? 'MAX_TOKENS' : 'STOP' }] }),
  ollama: (text, end) => ({ message: { content: text }, done_reason: end ? 'length' : 'stop' }),
};
const PROVIDERS = Object.keys(REPLIES);
const config = (provider) => ({ enabled: true, provider, apiKey: 'k', model: 'm', baseUrl: provider === 'custom' ? 'https://llm.example/v1' : '' });

function mockFetch(responder) {
  const calls = [];
  global.fetch = vi.fn(async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body), signal: init.signal });
    return responder(calls.length, init);
  });
  return calls;
}
const ok = (reply) => ({ ok: true, json: async () => reply });
const refuse = (status, message) => ({ ok: false, status, json: async () => ({ error: { message } }) });

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(() => { delete global.fetch; vi.useRealTimers(); });

describe('a call without options', () => {
  // The five existing features call aiComplete(system, user, config): what
  // they send must not have changed.
  it('sends each provider exactly what it sent before', async () => {
    const bodies = {};
    for (const provider of PROVIDERS) {
      const calls = mockFetch(() => ok(REPLIES[provider]('hi')));
      expect(await aiComplete('S', 'U', config(provider))).toBe('hi');
      bodies[provider] = calls[0].body;
    }
    const S = withLanguage('S', 'de');
    const chat = { model: 'm', messages: [{ role: 'system', content: S }, { role: 'user', content: 'U' }], temperature: 0.3 };
    expect(bodies.openai).toEqual(chat);
    expect(bodies.openrouter).toEqual(chat);
    expect(bodies.custom).toEqual(chat);
    // 8192, not the 1024 it was: the limit covers thinking too, and a model
    // that thinks first could spend 1024 before a word of the answer.
    expect(bodies.anthropic).toEqual({ model: 'm', max_tokens: 8192, system: S, messages: [{ role: 'user', content: 'U' }] });
    expect(bodies.gemini).toEqual({
      systemInstruction: { parts: [{ text: S }] }, contents: [{ parts: [{ text: 'U' }] }], generationConfig: { temperature: 0.3 },
    });
    expect(bodies.ollama).toEqual({ model: 'm', messages: chat.messages, stream: false });
  });
});

describe('options', () => {
  const OPTIONS = { maxOutputTokens: 16000, json: true, numCtx: 8192, language: null };

  it('asks each provider for JSON its own way, and never a custom endpoint', async () => {
    const bodies = {};
    for (const provider of PROVIDERS) {
      const calls = mockFetch(() => ok(REPLIES[provider]('{}')));
      await aiComplete('S', 'U', config(provider), OPTIONS);
      bodies[provider] = calls[0].body;
    }
    expect(bodies.openai.response_format).toEqual({ type: 'json_object' });
    expect(bodies.openrouter.response_format).toEqual({ type: 'json_object' });
    expect(bodies.custom).not.toHaveProperty('response_format');
    expect(bodies.gemini.generationConfig).toEqual({ temperature: 0.3, responseMimeType: 'application/json' });
    expect(bodies.ollama.format).toBe('json');
  });

  // MUTATION: leave Anthropic at 1024, and every brain dump of more than a
  // dozen tasks is cut off.
  it('states the output limit where the provider needs one', async () => {
    const calls = mockFetch(() => ok(REPLIES.anthropic('{}')));
    await aiComplete('S', 'U', config('anthropic'), OPTIONS);
    expect(calls[0].body.max_tokens).toBe(16000);
  });

  // MUTATION: drop num_ctx, and Ollama silently truncates the pasted text to
  // its default window and answers about the first part of it only.
  it('states Ollama\'s context window, and only Ollama\'s', async () => {
    const calls = mockFetch(() => ok(REPLIES.ollama('{}')));
    await aiComplete('S', 'U', config('ollama'), OPTIONS);
    expect(calls[0].body.options).toEqual({ num_ctx: 8192 });
    const other = mockFetch(() => ok(REPLIES.openai('{}')));
    await aiComplete('S', 'U', config('openai'), OPTIONS);
    expect(JSON.stringify(other[0].body)).not.toContain('num_ctx');
  });

  it('leaves the language paragraph out when the prompt states the language itself', async () => {
    const calls = mockFetch(() => ok(REPLIES.openai('{}')));
    await aiComplete('S', 'U', config('openai'), { language: null });
    expect(calls[0].body.messages[0].content).toBe('S');
  });

  it('asks once more without JSON mode when the provider refuses the parameter', async () => {
    const calls = mockFetch((n) => (n === 1 ? refuse(400, 'response_format is not supported by this model') : ok(REPLIES.openai('{"a":1}'))));
    expect(await aiJSON('S', 'U', config('openai'), { json: true })).toEqual({ a: 1 });
    expect(calls).toHaveLength(2);
    expect(calls[0].body.response_format).toBeDefined();
    expect(calls[1].body).not.toHaveProperty('response_format');
  });

  it('does not ask again for a refusal that is not about the request', async () => {
    const calls = mockFetch(() => refuse(401, 'Incorrect API key provided'));
    await expect(aiJSON('S', 'U', config('openai'), { json: true })).rejects.toThrow('Incorrect API key provided');
    expect(calls).toHaveLength(1);
  });
});

describe('a cut-off answer', () => {
  it('is reported by each provider\'s own signal', async () => {
    for (const provider of PROVIDERS) {
      mockFetch(() => ok(REPLIES[provider]('{"tasks":[{"title":"a"}', true)));
      expect(await aiCompleteDetailed('S', 'U', config(provider))).toEqual({ text: '{"tasks":[{"title":"a"}', truncated: true });
      mockFetch(() => ok(REPLIES[provider]('{}', false)));
      expect((await aiCompleteDetailed('S', 'U', config(provider))).truncated).toBe(false);
    }
  });

  // MUTATION: parse what came back anyway, and the extractor (first brace to
  // last) reads a cut-off list as its first complete element: one task
  // proposed out of forty, with nothing to say the rest were lost.
  it('is refused by aiJSON before it is read, naming the model', async () => {
    for (const provider of PROVIDERS) {
      mockFetch(() => ok(REPLIES[provider]('{"tasks":[{"title":"a"},{"title":"b"}', true)));
      let thrown;
      try { await aiJSON('S', 'U', config(provider)); } catch (err) { thrown = err; }
      expect(thrown).toBeInstanceOf(AiTruncatedError);
      expect(thrown).toMatchObject({ code: 'AI_TRUNCATED', model: 'm' });
    }
  });

  it('with no text at all is still a cut-off answer, not an unexpected format', async () => {
    mockFetch(() => ok({ choices: [{ message: { content: null }, finish_reason: 'length' }] }));
    await expect(aiJSON('S', 'U', config('openai'))).rejects.toMatchObject({ code: 'AI_TRUNCATED' });
    mockFetch(() => ok({ content: [], stop_reason: 'max_tokens' }));
    await expect(aiJSON('S', 'U', config('anthropic'))).rejects.toMatchObject({ code: 'AI_TRUNCATED' });
  });

  it('tags an answer that is not JSON, so it is told apart from a provider failure', async () => {
    mockFetch(() => ok(REPLIES.openai('I could not find any tasks.')));
    await expect(aiJSON('S', 'U', config('openai'))).rejects.toMatchObject({ code: 'AI_JSON' });
    mockFetch(() => ok(REPLIES.openai('{"tasks": [oops]}')));
    await expect(aiJSON('S', 'U', config('openai'))).rejects.toMatchObject({ code: 'AI_JSON' });
  });
});

// The current Anthropic models think by default, so a reply opens with a
// thinking block (its text empty unless a summary is asked for) and the
// answer follows it.
describe('an Anthropic reply with thinking', () => {
  const thinking = { type: 'thinking', thinking: '', signature: 'sig' };

  // MUTATION: read content[0] alone, and every call to a model that thinks
  // fails with "Unexpected response format from Anthropic API" (the first
  // brain dump on Claude Opus 5.5 did).
  it('is read from its text blocks, not from the first block', async () => {
    mockFetch(() => ok({ content: [thinking, { type: 'text', text: '{"tasks":[]}' }], stop_reason: 'end_turn' }));
    expect(await aiJSON('S', 'U', config('anthropic'), { json: true, maxOutputTokens: 16000 })).toEqual({ tasks: [] });
    mockFetch(() => ok({ content: [thinking, { type: 'text', text: 'Guten ' }, { type: 'text', text: 'Morgen.' }], stop_reason: 'end_turn' }));
    expect(await aiComplete('S', 'U', config('anthropic'))).toBe('Guten Morgen.');
  });

  it('with no text block at all is still an unexpected format', async () => {
    mockFetch(() => ok({ content: [thinking], stop_reason: 'end_turn' }));
    await expect(aiComplete('S', 'U', config('anthropic'))).rejects.toThrow('Unexpected response format from Anthropic API');
  });

  // The limit covers thinking too. MUTATION: return the empty text, and a
  // morning summary whose limit went on thinking shows as a blank card.
  it('cut off before any answer is an error for a plain call too, never an empty answer', async () => {
    mockFetch(() => ok({ content: [thinking], stop_reason: 'max_tokens' }));
    await expect(aiComplete('S', 'U', config('anthropic'))).rejects.toMatchObject({ code: 'AI_TRUNCATED', model: 'm' });
    // Cut off part-way, a plain call still returns what there is, as before.
    mockFetch(() => ok({ content: [thinking, { type: 'text', text: 'Guten Mor' }], stop_reason: 'max_tokens' }));
    expect(await aiComplete('S', 'U', config('anthropic'))).toBe('Guten Mor');
  });

  it('declined by the model says so, and is not retried', async () => {
    const calls = mockFetch(() => ok({ content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null } }));
    await expect(aiJSON('S', 'U', config('anthropic'), { json: true })).rejects.toThrow('The model declined this request');
    expect(calls).toHaveLength(1);
  });
});

describe('a cancelled call', () => {
  const aborting = () => {
    const err = new Error('The operation was aborted.');
    err.name = 'AbortError';
    return err;
  };

  it('passes the signal to fetch on every provider', async () => {
    const controller = new AbortController();
    for (const provider of PROVIDERS) {
      const calls = mockFetch(() => ok(REPLIES[provider]('{}')));
      await aiComplete('S', 'U', config(provider), { signal: controller.signal });
      expect(calls[0].signal).toBe(controller.signal);
    }
  });

  // MUTATION: let the abort fall into the retry loop, and Cancel waits out
  // three more attempts (a TypeError-shaped failure is retried).
  it('ends at once and is not retried', async () => {
    const controller = new AbortController();
    const calls = mockFetch(() => { controller.abort(); throw aborting(); });
    let thrown;
    try { await aiJSON('S', 'U', config('openai'), { signal: controller.signal, json: true }); } catch (err) { thrown = err; }
    expect(thrown).toBeInstanceOf(AiAbortedError);
    expect(thrown).toMatchObject({ code: 'AI_ABORTED', name: 'AbortError' });
    expect(calls).toHaveLength(1);
  });

  it('does not start a call that was cancelled before it began', async () => {
    const controller = new AbortController();
    controller.abort();
    const calls = mockFetch(() => ok(REPLIES.openai('{}')));
    await expect(aiComplete('S', 'U', config('openai'), { signal: controller.signal })).rejects.toBeInstanceOf(AiAbortedError);
    expect(calls).toHaveLength(0);
  });

  it('ends the wait between attempts', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const calls = mockFetch(() => refuse(503, 'Service unavailable: 503'));
    const pending = aiComplete('S', 'U', config('openai'), { signal: controller.signal }).catch((err) => err);
    await vi.advanceTimersByTimeAsync(10); // the first attempt has failed; the backoff is running
    expect(calls).toHaveLength(1);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(await pending).toBeInstanceOf(AiAbortedError);
    expect(calls).toHaveLength(1);
  });
});

describe('a feature\'s own model', () => {
  const base = { enabled: true, provider: 'openai', apiKey: 'k', model: 'gpt-4o-mini' };

  it('is the main model until one is chosen', () => {
    expect(featureModel(base, 'brainDump')).toBeNull();
    expect(aiConfigForFeature(base, 'brainDump')).toBe(base);
    expect(aiConfigForFeature({ ...base, featureModels: { brainDump: { openai: '   ' } } }, 'brainDump').model).toBe('gpt-4o-mini');
  });

  it('replaces the model for that feature only, keeping the provider and key', () => {
    const cfg = { ...base, featureModels: { brainDump: { openai: 'gpt-4.1' } } };
    expect(aiConfigForFeature(cfg, 'brainDump')).toEqual({ ...cfg, model: 'gpt-4.1' });
    expect(aiConfigForFeature(cfg, 'subtasks').model).toBe('gpt-4o-mini');
    expect(cfg.model).toBe('gpt-4o-mini');
  });

  // MUTATION: key the choice by feature alone, and a model id chosen for
  // OpenAI is sent to Anthropic after a provider switch.
  it('is kept per provider, and never sent to another one', () => {
    const cfg = { ...base, featureModels: { brainDump: { openai: 'gpt-4.1', anthropic: 'claude-opus-5-5' } } };
    expect(aiConfigForFeature({ ...cfg, provider: 'anthropic', model: 'claude-haiku-4-5' }, 'brainDump').model).toBe('claude-opus-5-5');
    expect(aiConfigForFeature({ ...cfg, provider: 'gemini', model: 'gemini-2.5-flash' }, 'brainDump').model).toBe('gemini-2.5-flash');
    expect(aiConfigForFeature({ ...cfg, provider: 'openai' }, 'brainDump').model).toBe('gpt-4.1');
  });

  it('calls only a listed light model light', () => {
    expect(isLightModel('openai', 'gpt-4.1-nano')).toBe(true);
    expect(isLightModel('openai', 'gpt-4.1')).toBe(false);
    expect(isLightModel('ollama', 'llama3.2')).toBe(true);
    expect(isLightModel('ollama', 'something-typed-by-hand')).toBe(false);
    expect(isLightModel('custom', 'gpt-4.1-nano')).toBe(false);
  });
});
