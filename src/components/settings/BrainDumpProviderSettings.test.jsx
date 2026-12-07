import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// Settings → AI Features → Brain Dump's own provider. Brain Dump is not
// offered on the on-device models (ai.js, `providerOffersFeature`;
// docs/apple-intelligence.md, docs/gemini-nano.md), and this is where the
// user is told, and where they give the feature another provider.

vi.mock('i18next', () => ({ default: { resolvedLanguage: 'en', language: 'en' } }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key) }),
}));

const { default: BrainDumpProviderSettings } = await import('./BrainDumpProviderSettings.jsx');
const { refreshAppleStatus, resetAppleIntelligenceForTests } = await import('../../appleIntelligence.js');
const { refreshNanoStatus, resetGeminiNanoForTests } = await import('../../geminiNano.js');

const appleDevice = async () => {
  globalThis.window = { webkit: { messageHandlers: { dgAppleIntelligence: {
    postMessage: async () => JSON.stringify({ availability: 'available', contextSize: 4096 }),
  } } } };
  await refreshAppleStatus();
};
/** An Android phone whose Gemini Nano model is ready. */
const nanoDevice = async () => {
  const win = {};
  win.DayGlanceGeminiNano = {
    send: (callbackId) => Promise.resolve().then(() => win.__dgGeminiNanoDispatch(callbackId, JSON.stringify({ status: 'AVAILABLE', tokenLimit: 4000, sdk: 36 }))),
  };
  globalThis.window = win;
  await refreshNanoStatus();
};
const render = (aiConfig) => renderToStaticMarkup(
  <BrainDumpProviderSettings aiConfig={aiConfig} setAiConfig={() => {}} darkMode={false} borderClass="" textSecondary="" />,
);
const options = (html) => [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);

const APPLE = { enabled: true, provider: 'apple', apiKey: '', model: 'apple-on-device', features: { brainDump: true } };
const OPENAI = { enabled: true, provider: 'openai', apiKey: 'sk-main', model: 'gpt-4o-mini', features: { brainDump: true } };

const NANO = { enabled: true, provider: 'nano', apiKey: '', model: 'gemini-nano-on-device', features: { brainDump: true } };

afterEach(() => { delete globalThis.window; resetAppleIntelligenceForTests(); resetGeminiNanoForTests(); });

describe('Brain Dump with Apple Intelligence as the main provider', () => {
  // MUTATION: drop the notice, and the switch is on with nothing to say why
  // the button never appears.
  it('says it does not run there, and offers the other providers', async () => {
    await appleDevice();
    const html = render(APPLE);
    expect(html).toContain('data-ai-brain-dump-not-offered');
    expect(html).toContain('settings.aiBrainDumpNotOffered');
    expect(options(html)).toEqual(expect.arrayContaining(['', 'openai', 'anthropic']));
  });

  it('says nothing of the kind once another provider is chosen for it', async () => {
    await appleDevice();
    const html = render({ ...APPLE, featureProviders: { brainDump: { provider: 'anthropic', apiKey: 'sk-ant-own', baseUrl: '' } } });
    expect(html).not.toContain('data-ai-brain-dump-not-offered');
    expect(html).toContain('data-ai-brain-dump-provider-key');
    expect(html).toContain('data-ai-brain-dump-provider-test');
  });
});

describe('Brain Dump with another main provider', () => {
  // MUTATION: list every provider the device could run, and Apple
  // Intelligence can be chosen for a feature that will not run on it.
  it('does not list Apple Intelligence as a provider for it, on a device that has it', async () => {
    await appleDevice();
    const html = render(OPENAI);
    expect(options(html)).not.toContain('apple');
    expect(options(html)).toContain('anthropic');
    expect(html).not.toContain('data-ai-brain-dump-not-offered');
  });

  it('keeps a choice of Apple Intelligence saved before in the list, with the notice and nothing to test', async () => {
    await appleDevice();
    const html = render({ ...OPENAI, featureProviders: { brainDump: { provider: 'apple', apiKey: '', baseUrl: '' } } });
    expect(options(html)).toContain('apple');
    expect(html).toContain('data-ai-brain-dump-not-offered');
    expect(html).not.toContain('data-ai-brain-dump-provider-test');
  });
});

describe('Brain Dump on a phone with Gemini Nano', () => {
  // MUTATION: offer the feature on this provider again, and the notice and
  // the filter both go.
  it('says it does not run on the on-device model, and offers the other providers', async () => {
    await nanoDevice();
    const html = render(NANO);
    expect(html).toContain('data-ai-brain-dump-not-offered');
    expect(html).toContain('settings.aiBrainDumpNotOffered');
    expect(options(html)).toEqual(expect.arrayContaining(['', 'openai', 'anthropic']));
    expect(options(html)).not.toContain('apple');
  });

  it('does not list Gemini Nano as a provider for it under another main provider', async () => {
    await nanoDevice();
    const html = render(OPENAI);
    expect(options(html)).not.toContain('nano');
    expect(html).not.toContain('data-ai-brain-dump-not-offered');
  });

  it('runs elsewhere once another provider is chosen for it', async () => {
    await nanoDevice();
    const html = render({ ...NANO, featureProviders: { brainDump: { provider: 'anthropic', apiKey: 'sk-ant-own', baseUrl: '' } } });
    expect(html).not.toContain('data-ai-brain-dump-not-offered');
    expect(html).toContain('data-ai-brain-dump-provider-test');
  });
});
