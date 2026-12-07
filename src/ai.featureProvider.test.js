import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A feature's own provider (docs/brain-dump-spec.md, "Model choice"): main
// OpenAI for everything, Anthropic for Brain Dump. What is read from the
// config, what a call is made with, and that neither key ever reaches the
// other provider.

vi.mock('i18next', () => ({ default: { resolvedLanguage: 'en', language: 'en' } }));

import {
  aiComplete, aiConfigForFeature, aiConfigUsesProvider, aiFeatureOn, defaultModelFor, featureModel, featureProvider,
  providerOffersFeature, withFeatureModel, withFeatureProvider,
} from './ai.js';
import { refreshAppleStatus, resetAppleIntelligenceForTests } from './appleIntelligence.js';
import { refreshNanoStatus, resetGeminiNanoForTests } from './geminiNano.js';

const MAIN = {
  enabled: true, provider: 'openai', apiKey: 'sk-main', model: 'gpt-4o-mini', baseUrl: '',
  features: { brainDump: true, aiSubtasks: true },
};
const OWN = { ...MAIN, featureProviders: { brainDump: { provider: 'anthropic', apiKey: 'sk-ant-own', baseUrl: '' } } };

afterEach(() => { delete global.fetch; delete globalThis.window; resetAppleIntelligenceForTests(); resetGeminiNanoForTests(); });

// A device that has Apple's model, and one that has Gemini Nano.
const appleDevice = async () => {
  globalThis.window = { webkit: { messageHandlers: { dgAppleIntelligence: {
    postMessage: async () => JSON.stringify({ availability: 'available', contextSize: 4096 }),
  } } } };
  await refreshAppleStatus();
};
const nanoDevice = async () => {
  const win = {};
  win.DayGlanceGeminiNano = {
    send: (callbackId) => Promise.resolve().then(() => win.__dgGeminiNanoDispatch(callbackId, JSON.stringify({ status: 'AVAILABLE', tokenLimit: 4000, sdk: 36 }))),
  };
  globalThis.window = win;
  await refreshNanoStatus();
};

describe('reading the choice', () => {
  it('is the main provider until one is chosen', () => {
    expect(featureProvider(MAIN, 'brainDump')).toBeNull();
    expect(aiConfigForFeature(MAIN, 'brainDump')).toBe(MAIN);
    for (const entry of [undefined, null, {}, { provider: '' }, { provider: 7 }, { provider: '', last: 'anthropic', apiKey: 'k' }]) {
      expect(featureProvider({ ...MAIN, featureProviders: { brainDump: entry } }, 'brainDump'), JSON.stringify(entry)).toBeNull();
    }
  });

  it('is the feature\'s own provider, key and address', () => {
    expect(featureProvider(OWN, 'brainDump')).toEqual({ provider: 'anthropic', apiKey: 'sk-ant-own', baseUrl: '' });
    expect(featureProvider(OWN, 'aiSubtasks')).toBeNull(); // one feature's choice is no other's
    expect(aiConfigForFeature(OWN, 'aiSubtasks')).toBe(OWN);
  });

  it('is the main provider when the two are the same, and when the name is not a provider', () => {
    expect(featureProvider({ ...OWN, provider: 'anthropic' }, 'brainDump')).toBeNull();
    expect(featureProvider({ ...MAIN, featureProviders: { brainDump: { provider: 'skynet', apiKey: 'k' } } }, 'brainDump')).toBeNull();
  });
});

describe('the config a call is made with', () => {
  // MUTATION: spread the main config last (or keep its key when the
  // feature's is empty), and the OpenAI key is sent to Anthropic.
  it('carries the feature\'s key, never the main one', () => {
    const cfg = aiConfigForFeature(OWN, 'brainDump');
    expect(cfg).toMatchObject({ provider: 'anthropic', apiKey: 'sk-ant-own', baseUrl: '' });
    const empty = aiConfigForFeature({ ...MAIN, featureProviders: { brainDump: { provider: 'anthropic' } } }, 'brainDump');
    expect(empty.apiKey).toBe('');
    expect(JSON.stringify(empty)).not.toContain('sk-main');
  });

  // MUTATION: fall back to `config.model`, and "gpt-4o-mini" is asked of Anthropic.
  it('uses that provider\'s default model, never the main model', () => {
    expect(aiConfigForFeature(OWN, 'brainDump').model).toBe('claude-sonnet-5-5');
    const refreshed = { ...OWN, modelLists: { anthropic: [{ id: 'claude-next', label: 'Next' }] } };
    expect(aiConfigForFeature(refreshed, 'brainDump').model).toBe('claude-next');
  });

  it('uses the model chosen for the feature on that provider', () => {
    const cfg = { ...OWN, featureModels: { brainDump: { openai: 'gpt-4.1', anthropic: 'claude-opus-5-5' } } };
    expect(featureModel(cfg, 'brainDump')).toBe('claude-opus-5-5');
    expect(aiConfigForFeature(cfg, 'brainDump').model).toBe('claude-opus-5-5');
    // Back on the main provider, the choice made for it is the one in force.
    expect(aiConfigForFeature({ ...cfg, featureProviders: {} }, 'brainDump').model).toBe('gpt-4.1');
  });

  it('does not carry the main address to a provider that has its own', () => {
    const custom = { ...MAIN, provider: 'custom', baseUrl: 'https://llm.example/v1', featureProviders: OWN.featureProviders };
    expect(aiConfigForFeature(custom, 'brainDump').baseUrl).toBe('');
    const ollama = { ...MAIN, featureProviders: { brainDump: { provider: 'ollama', apiKey: '', baseUrl: 'http://box:11434' } } };
    expect(aiConfigForFeature(ollama, 'brainDump')).toMatchObject({ provider: 'ollama', baseUrl: 'http://box:11434', apiKey: '' });
  });

  it('leaves the stored config as it was', () => {
    const before = JSON.stringify(OWN);
    aiConfigForFeature(OWN, 'brainDump');
    expect(JSON.stringify(OWN)).toBe(before);
  });

  it('knows a default model for every listed provider, and none for a custom endpoint', () => {
    expect(defaultModelFor(MAIN, 'openai')).toBeTruthy();
    expect(defaultModelFor(MAIN, 'gemini')).toBe('gemini-2.5-flash');
    expect(defaultModelFor(MAIN, 'apple')).toBe('apple-on-device');
    expect(defaultModelFor(MAIN, 'custom')).toBe('');
  });
});

describe('the request', () => {
  let calls;
  beforeEach(() => {
    calls = [];
    global.fetch = vi.fn(async (url, init) => {
      calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return { ok: true, json: async () => ({ content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' }) };
    });
  });

  it('goes to the feature\'s provider with the feature\'s key, and nowhere else', async () => {
    expect(await aiComplete('S', 'U', aiConfigForFeature(OWN, 'brainDump'))).toBe('ok');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0].headers['x-api-key']).toBe('sk-ant-own');
    expect(calls[0].body.model).toBe('claude-sonnet-5-5');
    expect(JSON.stringify(calls)).not.toContain('sk-main');
    expect(JSON.stringify(calls)).not.toContain('openai');
  });
});

describe('whether the feature is on', () => {
  it('is, with a provider of its own that can answer', () => {
    expect(aiFeatureOn(OWN, 'brainDump')).toBe(true);
    expect(aiFeatureOn(OWN, 'aiSubtasks')).toBe(true);
  });

  // MUTATION: return true as soon as the main provider is ready, and a Brain
  // Dump whose own provider has no key is offered, then fails on Analyze; or
  // worse, a later "fallback" sends the text to the main provider.
  it('is not, while its own provider has no key: it does not fall back to the main one', () => {
    const noKey = { ...MAIN, featureProviders: { brainDump: { provider: 'anthropic', apiKey: '  ', baseUrl: '' } } };
    expect(aiFeatureOn(noKey, 'brainDump')).toBe(false);
    expect(aiFeatureOn(noKey, 'aiSubtasks')).toBe(true); // the rest of the app is untouched
  });

  it('is not, on a custom endpoint with no model named', () => {
    const custom = { ...MAIN, featureProviders: { brainDump: { provider: 'custom', apiKey: 'k', baseUrl: 'https://llm.example/v1' } } };
    expect(aiFeatureOn(custom, 'brainDump')).toBe(false);
    expect(aiFeatureOn(withFeatureModel(custom, 'brainDump', 'my-model'), 'brainDump')).toBe(true);
  });

  it('still needs AI switched on and the feature switched on', () => {
    expect(aiFeatureOn({ ...OWN, enabled: false }, 'brainDump')).toBe(false);
    expect(aiFeatureOn({ ...OWN, features: { brainDump: false } }, 'brainDump')).toBe(false);
    expect(aiFeatureOn({ ...OWN, apiKey: '' }, 'brainDump')).toBe(false);
  });

  // Brain Dump is offered on neither on-device model today (below), so the
  // rule is held with a feature that is: the code is the same for any key.
  it('follows the device when the feature\'s provider is the on-device model', async () => {
    const nano = { ...MAIN, features: { aiSubtasks: true }, featureProviders: { aiSubtasks: { provider: 'nano', apiKey: '', baseUrl: '' } } };
    resetGeminiNanoForTests();
    expect(aiFeatureOn(nano, 'aiSubtasks')).toBe(false); // no device has answered
    await nanoDevice();
    expect(aiFeatureOn(nano, 'aiSubtasks')).toBe(true);
    expect(aiConfigForFeature(nano, 'aiSubtasks')).toMatchObject({ provider: 'nano', model: 'gemini-nano-on-device' });
  });
});

// Brain Dump is not offered on the on-device models. Apple's
// (docs/apple-intelligence.md): what it could be made to return is a flat
// list of titles, which is not the feature. Gemini Nano
// (docs/gemini-nano.md): it reads the note well, and what it gets wrong (a
// task left out, a deadline on the wrong day) cannot be seen in the review.
describe('a feature a provider is not offered', () => {
  const APPLE_MAIN = { enabled: true, provider: 'apple', apiKey: '', model: 'apple-on-device', baseUrl: '', features: { brainDump: true, aiSubtasks: true } };
  const NANO_MAIN = { enabled: true, provider: 'nano', apiKey: '', model: 'gemini-nano-on-device', baseUrl: '', features: { brainDump: true, aiSubtasks: true } };

  it('is Brain Dump on the two on-device models, and nothing else', () => {
    expect(providerOffersFeature('apple', 'brainDump')).toBe(false);
    expect(providerOffersFeature('nano', 'brainDump')).toBe(false);
    for (const provider of ['openai', 'anthropic', 'gemini', 'openrouter', 'ollama', 'custom']) expect(providerOffersFeature(provider, 'brainDump'), provider).toBe(true);
    for (const provider of ['apple', 'nano']) {
      for (const feature of ['aiSubtasks', 'voiceTaskInput', 'durationEstimate', 'frameNudge', 'morningSummary', 'weeklySummary']) expect(providerOffersFeature(provider, feature), `${provider} ${feature}`).toBe(true);
    }
  });

  // MUTATION: take Gemini Nano out of the list, and the button is back on a
  // phone whose only provider is the on-device model.
  it('is off on a phone with Gemini Nano as the main provider, as the feature\'s own, and on again elsewhere', async () => {
    await nanoDevice();
    expect(aiFeatureOn(NANO_MAIN, 'brainDump')).toBe(false);
    expect(aiFeatureOn(NANO_MAIN, 'aiSubtasks')).toBe(true);
    // As the feature's own provider: off, and no fallback to the main one.
    const own = { ...MAIN, featureProviders: { brainDump: { provider: 'nano', apiKey: '', baseUrl: '' } } };
    expect(aiFeatureOn(own, 'brainDump')).toBe(false);
    expect(aiConfigForFeature(own, 'brainDump').provider).toBe('nano');
    // Given a provider that is offered it, with a key: on, on the same phone.
    const elsewhere = withFeatureProvider(NANO_MAIN, 'brainDump', 'anthropic');
    const keyed = { ...elsewhere, featureProviders: { brainDump: { ...elsewhere.featureProviders.brainDump, apiKey: 'sk-ant-own' } } };
    expect(aiFeatureOn(keyed, 'brainDump')).toBe(true);
    expect(aiFeatureOn(keyed, 'aiSubtasks')).toBe(true);
  });

  // MUTATION: leave the check out of aiFeatureOn, and the button is back on
  // a Mac whose only provider is Apple Intelligence.
  it('is off with that provider as the main one, with the device ready and the switch on', async () => {
    await appleDevice();
    expect(aiFeatureOn(APPLE_MAIN, 'brainDump')).toBe(false);
    // The provider's other features are untouched.
    expect(aiFeatureOn(APPLE_MAIN, 'aiSubtasks')).toBe(true);
  });

  it('is off with that provider as the feature\'s own, and never falls back to the main one', async () => {
    await appleDevice();
    const own = { ...MAIN, featureProviders: { brainDump: { provider: 'apple', apiKey: '', baseUrl: '' } } };
    expect(aiFeatureOn(own, 'brainDump')).toBe(false);
    expect(aiConfigForFeature(own, 'brainDump').provider).toBe('apple');
  });

  it('is on again once the feature is given a provider that is offered it', async () => {
    await appleDevice();
    const elsewhere = withFeatureProvider(APPLE_MAIN, 'brainDump', 'anthropic');
    expect(aiFeatureOn(elsewhere, 'brainDump')).toBe(false); // no key yet
    const keyed = { ...elsewhere, featureProviders: { brainDump: { ...elsewhere.featureProviders.brainDump, apiKey: 'sk-ant-own' } } };
    expect(aiFeatureOn(keyed, 'brainDump')).toBe(true);
    expect(aiConfigForFeature(keyed, 'brainDump')).toMatchObject({ provider: 'anthropic', apiKey: 'sk-ant-own' });
  });
});

describe('which providers a config calls', () => {
  it('counts the main one and a feature\'s own', () => {
    expect(aiConfigUsesProvider(OWN, 'openai')).toBe(true);
    expect(aiConfigUsesProvider(OWN, 'anthropic')).toBe(true);
    expect(aiConfigUsesProvider(OWN, 'apple')).toBe(false);
    expect(aiConfigUsesProvider(MAIN, 'anthropic')).toBe(false);
    // An entry set aside ("Same as above") calls nothing.
    expect(aiConfigUsesProvider({ ...MAIN, featureProviders: { brainDump: { provider: '', last: 'apple' } } }, 'apple')).toBe(false);
    expect(aiConfigUsesProvider(null, 'apple')).toBe(false);
  });
});

describe('choosing in Settings', () => {
  it('starts a provider with no key', () => {
    const next = withFeatureProvider(MAIN, 'brainDump', 'anthropic');
    expect(next.featureProviders.brainDump).toEqual({ provider: 'anthropic', apiKey: '', baseUrl: '' });
    expect(MAIN.featureProviders).toBeUndefined();
    expect(withFeatureProvider(MAIN, 'brainDump', 'ollama').featureProviders.brainDump.baseUrl).toBe('http://localhost:11434');
  });

  it('keeps the key across "Same as above" and back', () => {
    const same = withFeatureProvider(OWN, 'brainDump', '');
    expect(featureProvider(same, 'brainDump')).toBeNull();
    expect(aiConfigForFeature(same, 'brainDump').apiKey).toBe('sk-main');
    const back = withFeatureProvider(same, 'brainDump', 'anthropic');
    expect(featureProvider(back, 'brainDump')).toEqual({ provider: 'anthropic', apiKey: 'sk-ant-own', baseUrl: '' });
  });

  // MUTATION: keep the entry and only swap its provider, and the Anthropic
  // key is sent to Gemini.
  it('drops the key when another provider is chosen, also by way of "Same as above"', () => {
    expect(withFeatureProvider(OWN, 'brainDump', 'gemini').featureProviders.brainDump).toEqual({ provider: 'gemini', apiKey: '', baseUrl: '' });
    const viaSame = withFeatureProvider(withFeatureProvider(OWN, 'brainDump', ''), 'brainDump', 'gemini');
    expect(JSON.stringify(viaSame.featureProviders)).not.toContain('sk-ant-own');
  });

  it('treats the main provider as "Same as above", and leaves nothing behind when nothing was set', () => {
    expect(withFeatureProvider(MAIN, 'brainDump', 'openai').featureProviders).toEqual({});
    expect(withFeatureProvider(MAIN, 'brainDump', '').featureProviders).toEqual({});
  });

  it('stores a model under the provider the feature runs on', () => {
    expect(withFeatureModel(OWN, 'brainDump', 'claude-opus-5-5').featureModels).toEqual({ brainDump: { anthropic: 'claude-opus-5-5' } });
    expect(withFeatureModel(MAIN, 'brainDump', 'gpt-4.1').featureModels).toEqual({ brainDump: { openai: 'gpt-4.1' } });
    const both = withFeatureModel({ ...OWN, featureModels: { brainDump: { openai: 'gpt-4.1', anthropic: 'claude-opus-5-5' } } }, 'brainDump', null);
    expect(both.featureModels).toEqual({ brainDump: { openai: 'gpt-4.1' } });
  });
});
