import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// What Settings says under an on-device provider, in place of a key and a
// model: what it is, and why it cannot run when it cannot. Gemini Nano's
// model is a download the user starts from here (docs/gemini-nano.md).

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key) }),
}));

const { default: OnDeviceModelNotice, appleStatusKey, downloadPercent } = await import('./OnDeviceModelNotice.jsx');
const { NANO_PROVIDER, refreshNanoStatus, resetGeminiNanoForTests, startNanoDownload } = await import('../../geminiNano.js');
const { APPLE_PROVIDER } = await import('../../appleIntelligence.js');

/** An Android shell that says `status`, and whose download ends as told. */
function android(status, { download } = {}) {
  const win = {};
  win.DayGlanceGeminiNano = {
    send: (callbackId, messageJson) => {
      const { op } = JSON.parse(messageJson);
      if (op === 'download' && !download) return;
      const reply = op === 'status' ? status : op === 'download' ? download : { ok: true };
      Promise.resolve().then(() => win.__dgGeminiNanoDispatch(callbackId, JSON.stringify(reply)));
    },
  };
  globalThis.window = win;
  return win;
}

const render = (provider = NANO_PROVIDER) => renderToStaticMarkup(<OnDeviceModelNotice provider={provider} textSecondary="" />);

beforeEach(() => { resetGeminiNanoForTests(); });
afterEach(() => { delete globalThis.window; });

describe('Gemini Nano in Settings', () => {
  it('says what it is and nothing more while the model can answer', async () => {
    android({ status: 'AVAILABLE', sdk: 36 });
    await refreshNanoStatus();
    const html = render();
    expect(html).toContain('data-ai-nano-info="available"');
    expect(html).toContain('settings.aiNanoInfo');
    expect(html).not.toMatch(/data-ai-nano-(problem|download|downloading|downloadable)/);
  });

  it('offers the download where the model has to be fetched first', async () => {
    android({ status: 'DOWNLOADABLE', sdk: 36 });
    await refreshNanoStatus();
    const html = render();
    expect(html).toContain('data-ai-nano-downloadable');
    expect(html).toContain('data-ai-nano-download=');
    expect(html).toContain('settings.aiNanoDownload');
    expect(html).not.toContain('data-ai-nano-problem');
  });

  it('shows a download on its way, with how far once the size is known', async () => {
    const win = android({ status: 'DOWNLOADING', sdk: 36 });
    await refreshNanoStatus();
    let html = render();
    expect(html).toContain('data-ai-nano-downloading');
    expect(html).toContain('settings.aiNanoDownloading');
    expect(html).not.toContain('data-ai-nano-download=');

    startNanoDownload();
    win.__dgGeminiNanoEvent(JSON.stringify({ type: 'download', done: 300, total: 1200 }));
    html = render();
    expect(html).toContain('settings.aiNanoDownloadingPercent:{&quot;percent&quot;:25}');
  });

  // The word goes with it so a report from a phone says which case it was.
  it('says the device cannot run it, with the library\'s own word', async () => {
    android({ error: { case: 'NOT_AVAILABLE' }, sdk: 36 });
    await refreshNanoStatus();
    const html = render();
    expect(html).toContain('data-ai-nano-problem="NOT_AVAILABLE"');
    expect(html).toContain('settings.aiNanoUnavailable (NOT_AVAILABLE)');
  });

  it('says it without a word when the library gave none', async () => {
    android({ status: 'UNAVAILABLE', sdk: 36 });
    await refreshNanoStatus();
    const html = render();
    expect(html).toContain('data-ai-nano-problem="unavailable"');
    expect(html).toMatch(/settings\.aiNanoUnavailable</);
  });

  it('says so on a platform with no bridge to the model', () => {
    globalThis.window = {};
    expect(render()).toContain('data-ai-nano-problem="none"');
  });

  it('says nothing about a problem before the device has answered', () => {
    android({ status: 'AVAILABLE', sdk: 36 });
    const html = render();
    expect(html).toContain('data-ai-nano-info="unknown"');
    expect(html).not.toContain('data-ai-nano-problem');
  });

  it('says why a download did not finish, and offers it again', async () => {
    android({ status: 'DOWNLOADABLE', sdk: 36 }, { download: { error: { case: 'NOT_ENOUGH_DISK_SPACE' } } });
    await refreshNanoStatus();
    await startNanoDownload();
    const html = render();
    expect(html).toContain('data-ai-nano-download-error');
    expect(html).toContain('There is not enough free storage for the Gemini Nano model');
    expect(html).toContain('data-ai-nano-download=');
  });
});

describe('the notice for each provider', () => {
  it('is Apple\'s for Apple Intelligence, with its own reason', () => {
    globalThis.window = {};
    const html = render(APPLE_PROVIDER);
    expect(html).toContain('data-ai-apple-info');
    expect(html).toContain('settings.aiAppleInfo');
    expect(html).not.toContain('data-ai-nano');
  });

  it('is nothing for a provider that is not on the device', () => {
    expect(render('openai')).toBe('');
    expect(render(null)).toBe('');
  });

  it('names why Apple Intelligence cannot be called', () => {
    expect(appleStatusKey('available')).toBe(null);
    expect(appleStatusKey('notEnabled')).toBe('settings.aiAppleNotEnabled');
    expect(appleStatusKey('modelNotReady')).toBe('settings.aiAppleNotReady');
    expect(appleStatusKey('unavailable')).toBe('settings.aiAppleUnavailable');
    expect(appleStatusKey('none')).toBe('settings.aiAppleUnavailable');
  });
});

describe('how far a download is', () => {
  it('is a whole percent between 0 and 100', () => {
    expect(downloadPercent({ done: 0, total: 1000 })).toBe(0);
    expect(downloadPercent({ done: 999, total: 1000 })).toBe(99);
    expect(downloadPercent({ done: 1000, total: 1000 })).toBe(100);
    expect(downloadPercent({ done: 5000, total: 1000 })).toBe(100);
  });

  it('is unknown until the size is', () => {
    expect(downloadPercent(null)).toBe(null);
    expect(downloadPercent({ done: 10, total: null })).toBe(null);
    expect(downloadPercent({ done: 10, total: 0 })).toBe(null);
    expect(downloadPercent({ done: 'x', total: 100 })).toBe(null);
  });
});
