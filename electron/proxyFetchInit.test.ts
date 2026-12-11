import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { proxyFetchInit } from './proxyFetchInit';

const signal = new AbortController().signal;

describe('proxyFetchInit', () => {
  it('keeps the HTTP cache out of every request (#2409)', () => {
    const init = proxyFetchInit('GET', { Authorization: 'Basic abc' }, null, signal);
    expect(init.cache).toBe('no-store');
    expect(init.headers['Cache-Control']).toBe('no-cache');
    expect(init.headers.Authorization).toBe('Basic abc');
  });

  it('follows no redirect by itself: the handler re-validates each hop', () => {
    expect(proxyFetchInit('GET', {}, null, signal).redirect).toBe('manual');
  });

  it('carries the method, the signal and a body when there is one', () => {
    const put = proxyFetchInit('PUT', { 'Content-Type': 'application/json', 'If-Match': '"e"' }, '{"a":1}', signal);
    expect(put).toMatchObject({ method: 'PUT', body: '{"a":1}', signal });
    expect(put.headers['If-Match']).toBe('"e"');
    expect('body' in proxyFetchInit('GET', {}, null, signal)).toBe(false);
    expect(proxyFetchInit('PUT', {}, '', signal).body).toBe('');
  });

  it("leaves a caller's own Cache-Control as it is, whatever its case", () => {
    const init = proxyFetchInit('GET', { 'cache-control': 'max-age=0' }, null, signal);
    expect(init.headers).toEqual({ 'cache-control': 'max-age=0' });
  });

  it('does not change the headers it was handed', () => {
    const headers = { Depth: '0' };
    proxyFetchInit('PROPFIND', headers, null, signal);
    expect(headers).toEqual({ Depth: '0' });
  });

  it('tolerates no headers', () => {
    expect(proxyFetchInit('GET', null, null, signal).headers).toEqual({ 'Cache-Control': 'no-cache' });
  });
});

// The handlers have no harness; this holds them to the one place the init is
// built, and to the one redirect loop that re-runs the SSRF guard on every hop.
const main = readFileSync(new URL('./main.ts', import.meta.url), 'utf8');
function block(start: string): string {
  const from = main.slice(main.indexOf(start));
  return from.slice(0, from.indexOf('\n}'));
}

describe('the guarded redirect loop', () => {
  const loop = block('async function fetchFollowingGuardedRedirects(');

  it('sends every hop with proxyFetchInit', () => {
    expect(loop).toContain('send(currentUrl, proxyFetchInit(currentMethod, headers, currentBody, signal))');
    expect(loop).not.toMatch(/redirect: 'manual'/);
  });

  it('re-validates every redirect target as a redirect', () => {
    expect(loop).toContain('await validateProxyUrl(nextUrl, true)');
  });
});

describe('the proxy-fetch handler', () => {
  const body = block("ipcMain.handle('proxy-fetch'");

  it('validates the URL, then sends through the guarded loop', () => {
    expect(body).toContain('await validateProxyUrl(url)');
    expect(body).toContain('fetchFollowingGuardedRedirects(send, url, upperMethod, headers, body, controller.signal)');
  });
});

// #2536: a custom AI endpoint without CORS headers, asked from main.
describe('the ai-fetch handler', () => {
  const body = block("ipcMain.handle('ai-fetch'");

  it('runs the same SSRF guard and the same redirect loop', () => {
    expect(body).toContain('await validateProxyUrl(url)');
    expect(body).toContain('fetchFollowingGuardedRedirects(');
  });

  it('never raises the consent dialog, and answers a refusal as refused', () => {
    expect(body).not.toContain('requestProxyTrust');
    expect(body).toMatch(/catch \(e: unknown\) \{\s*return \{ refused:/);
  });

  it('uses the default session, never the sync proxy', () => {
    expect(body).toContain('net.fetch(target, init)');
    expect(body).not.toContain('getSyncProxySession');
    expect(body).not.toContain('transportFor');
  });

  it('accepts GET and POST only', () => {
    expect(main).toContain("const AI_FETCH_METHODS = new Set(['GET', 'POST']);");
  });
});
