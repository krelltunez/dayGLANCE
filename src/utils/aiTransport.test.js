import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// #2536: a custom AI endpoint that sends no CORS headers for the desktop app's
// origin is asked again from the main process. The renderer asks first, a
// refusal by the main process's SSRF guard keeps the renderer's error, and
// nothing changes outside Electron.

vi.mock('i18next', () => ({ default: { resolvedLanguage: 'en', language: 'en' } }));

import { customEndpointFetch, _resetAiTransport } from './aiTransport.js';
import { aiComplete, fetchProviderModels } from '../ai.js';

const corsFailure = () => new TypeError('Failed to fetch');
const reply = (text) => JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] });

function installBridge(answer) {
  const calls = [];
  const aborts = [];
  globalThis.window = globalThis.window || {};
  window.electronAPI = {
    aiFetch: vi.fn(async (...args) => { calls.push(args); return answer(args, calls.length); }),
    aiFetchAbort: vi.fn(async (id) => { aborts.push(id); }),
  };
  return { calls, aborts };
}

beforeEach(() => { _resetAiTransport(); });
afterEach(() => {
  if (globalThis.window) delete globalThis.window.electronAPI;
  delete global.fetch;
  vi.restoreAllMocks();
});

describe('customEndpointFetch', () => {
  it('outside Electron, is fetch and nothing else', async () => {
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    await expect(customEndpointFetch('https://lumo.example/v1/models', {})).rejects.toThrow('Failed to fetch');
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('a direct answer is used as it is, and main is never asked', async () => {
    const { calls } = installBridge(() => ({ status: 200, body: '{}' }));
    const res = { ok: true, status: 200, json: async () => ({ a: 1 }) };
    global.fetch = vi.fn(async () => res);
    expect(await customEndpointFetch('https://lumo.example/v1/models', {})).toBe(res);
    expect(calls).toHaveLength(0);
  });

  it('a direct HTTP error is the answer too: only a failure with no response goes to main', async () => {
    const { calls } = installBridge(() => ({ status: 200, body: '{}' }));
    global.fetch = vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }));
    expect((await customEndpointFetch('https://lumo.example/v1/models', {})).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('a CORS failure is sent again from main, with the same method, headers and body', async () => {
    const { calls } = installBridge(() => ({ status: 200, statusText: 'OK', body: reply('hi') }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    const res = await customEndpointFetch('https://lumo.example/v1/chat/completions', {
      method: 'post', headers: { Authorization: 'Bearer k', 'Content-Type': 'application/json' }, body: '{"x":1}',
    });
    expect(res.ok).toBe(true);
    expect((await res.json()).choices[0].message.content).toBe('hi');
    const [id, method, url, headers, body] = calls[0];
    expect(id).toMatch(/^[A-Za-z0-9-]{1,64}$/);
    expect([method, url, headers, body]).toEqual([
      'POST', 'https://lumo.example/v1/chat/completions',
      { Authorization: 'Bearer k', 'Content-Type': 'application/json' }, '{"x":1}',
    ]);
  });

  it('an HTTP error from main is a response, not a network failure', async () => {
    installBridge(() => ({ status: 401, statusText: 'Unauthorized', body: '{"error":{"message":"bad key"}}' }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    const res = await customEndpointFetch('https://lumo.example/v1/models', {});
    expect(res.ok).toBe(false);
    expect(res.status).toBe(401);
    expect((await res.json()).error.message).toBe('bad key');
  });

  it('a refusal by the SSRF guard keeps the renderer error, so a LAN server says what it said before', async () => {
    installBridge(() => ({ refused: 'Private/reserved address' }));
    const original = corsFailure();
    global.fetch = vi.fn(async () => { throw original; });
    await expect(customEndpointFetch('http://192.168.1.5:1234/v1/models', {})).rejects.toBe(original);
  });

  it('a network failure in main is a TypeError, so the retry loop treats it as one', async () => {
    installBridge(() => ({ status: 0, error: 'net::ERR_NAME_NOT_RESOLVED' }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    const err = await customEndpointFetch('https://lumo.example/v1/models', {}).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err.message).toBe('net::ERR_NAME_NOT_RESOLVED');
  });

  it('a cancelled request is not sent again, and a cancel reaches main by its id', async () => {
    const controller = new AbortController();
    const { aborts, calls } = installBridge(async () => {
      controller.abort();
      return { aborted: true };
    });
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    const err = await customEndpointFetch('https://lumo.example/v1/models', { signal: controller.signal }).catch((e) => e);
    expect(err.name).toBe('AbortError');
    expect(aborts).toEqual([calls[0][0]]);
  });

  it('an abort error from the renderer is never retried in main', async () => {
    const { calls } = installBridge(() => ({ status: 200, body: '{}' }));
    const controller = new AbortController();
    controller.abort();
    global.fetch = vi.fn(async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; });
    await expect(customEndpointFetch('https://lumo.example/v1/models', { signal: controller.signal })).rejects.toThrow('aborted');
    expect(calls).toHaveLength(0);
  });

  it('a FormData upload is not sent over IPC', async () => {
    const { calls } = installBridge(() => ({ status: 200, body: '{}' }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    await expect(customEndpointFetch('https://lumo.example/v1/audio/transcriptions', { method: 'POST', body: new FormData() }))
      .rejects.toThrow('Failed to fetch');
    expect(calls).toHaveLength(0);
  });

  it('once an origin needed main, later requests go there first', async () => {
    const { calls } = installBridge(() => ({ status: 200, body: '{}' }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    await customEndpointFetch('https://lumo.example/v1/models', {});
    await customEndpointFetch('https://lumo.example/v1/chat/completions', { method: 'POST', body: '{}' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    // Another origin starts from the renderer again.
    await customEndpointFetch('https://other.example/v1/models', {});
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('a later refusal forgets the shortcut and lets the renderer answer', async () => {
    installBridge((_args, n) => (n === 1 ? { status: 200, body: '{}' } : { refused: 'Private/reserved address' }));
    const original = corsFailure();
    global.fetch = vi.fn(async () => { throw original; });
    await customEndpointFetch('https://lumo.example/v1/models', {});
    await expect(customEndpointFetch('https://lumo.example/v1/models', {})).rejects.toBe(original);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('the AI module on desktop', () => {
  const custom = { enabled: true, provider: 'custom', apiKey: 'k', model: 'lumo', baseUrl: 'https://lumo-api.example/v1' };

  it('a custom endpoint that refuses the origin answers through main', async () => {
    const { calls } = installBridge(() => ({ status: 200, body: reply('Connection successful') }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    expect(await aiComplete('S', 'U', custom)).toBe('Connection successful');
    expect(calls[0][2]).toBe('https://lumo-api.example/v1/chat/completions');
    expect(calls[0][3].Authorization).toBe('Bearer k');
  });

  it('its model list does too', async () => {
    installBridge(() => ({ status: 200, body: JSON.stringify({ data: [{ id: 'lumo' }] }) }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    expect(await fetchProviderModels(custom)).toEqual([{ id: 'lumo', label: 'lumo' }]);
  });

  it('a built-in provider never goes through main', async () => {
    vi.useFakeTimers();
    const { calls } = installBridge(() => ({ status: 200, body: reply('hi') }));
    global.fetch = vi.fn(async () => { throw corsFailure(); });
    const done = aiComplete('S', 'U', { ...custom, provider: 'openai', baseUrl: '' }).catch((e) => e);
    await vi.runAllTimersAsync();
    expect((await done).message).toBe('Failed to fetch');
    expect(calls).toHaveLength(0);
    vi.useRealTimers();
  });
});
