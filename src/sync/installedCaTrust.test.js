import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import i18n from 'i18next';
import en from '../../public/locales/en/translation.json';
import { installedCaHost, isInstalledCaTrusted, keepInstalledCaTrust, setInstalledCaTrusted } from './installedCaTrust.js';
import { nativeHttpRequest } from '../native.js';
import { syncErrorText } from './syncErrors.js';
import { testFileTierConnection } from './proxyTrustPreflight.js';
import { testVaultConnection } from './vaultConnectionTest.js';

// A shell as InstalledCaHosts.kt keeps it: one answer per https host.
const shell = (extra = {}) => {
  const hosts = new Set();
  const hostOf = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.hostname : null; } catch { return null; } };
  return {
    hosts,
    isInstalledCaTrusted: (u) => hosts.has(hostOf(u)),
    setInstalledCaTrusted: (u, on) => { const h = hostOf(u); if (!h) return false; if (on) hosts.add(h); else hosts.delete(h); return true; },
    keepInstalledCaTrust: (json) => { const keep = JSON.parse(json).map(hostOf); [...hosts].forEach((h) => { if (!keep.includes(h)) hosts.delete(h); }); },
    ...extra,
  };
};

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
});
beforeEach(() => { globalThis.window = {}; });
afterEach(() => { delete globalThis.window; });

describe('trusting certificates installed on the phone', () => {
  it('is about one https server under a public name', () => {
    window.DayGlanceNative = shell();
    expect(installedCaHost('https://vault.home.arpa:8443/x')).toBe('vault.home.arpa');
    // A LAN host trusts them already; http has no certificate.
    for (const u of ['https://192.168.1.4', 'https://nas.local', 'http://vault.home.arpa', 'vault.home.arpa', '', undefined]) {
      expect(installedCaHost(u), String(u)).toBe(null);
    }
  });

  it('is not offered off Android, or by a shell without it', () => {
    expect(installedCaHost('https://vault.home.arpa')).toBe(null);
    window.DayGlanceNative = { httpRequest() {} };
    expect(installedCaHost('https://vault.home.arpa')).toBe(null);
    // iOS: a Proxy on which every method exists.
    window.DayGlanceIOS = true;
    window.DayGlanceNative = new Proxy({}, { get: () => () => true });
    expect(installedCaHost('https://vault.home.arpa')).toBe(null);
    expect(isInstalledCaTrusted('https://vault.home.arpa')).toBe(false);
  });

  it('reports what the shell stored, not what was asked', () => {
    window.DayGlanceNative = shell();
    expect(setInstalledCaTrusted('https://vault.home.arpa', true)).toBe(true);
    expect(isInstalledCaTrusted('https://other.home.arpa')).toBe(false);
    expect(setInstalledCaTrusted('https://vault.home.arpa', false)).toBe(false);
    window.DayGlanceNative = shell({ setInstalledCaTrusted: () => false });
    expect(setInstalledCaTrusted('https://vault.home.arpa', true)).toBe(false);
  });

  it('keeps only the saved servers', () => {
    window.DayGlanceNative = shell();
    setInstalledCaTrusted('https://vault.home.arpa', true);
    setInstalledCaTrusted('https://typed.home.arpa', true);
    keepInstalledCaTrust(['https://vault.home.arpa/', null, undefined]);
    expect([...window.DayGlanceNative.hosts]).toEqual(['vault.home.arpa']);
  });
});

describe('a certificate the phone refused', () => {
  const refuse = (extra) => shell({
    httpRequest: () => JSON.stringify({ status: 0, ok: false, body: '', error: 'Trust anchor for certification path not found.', ...extra }),
  });

  it('names the switch while it is off', async () => {
    window.DayGlanceNative = refuse({ errorCode: 'CERT_UNTRUSTED', installedCas: false });
    const r = await nativeHttpRequest('GET', 'https://vault.home.arpa');
    expect(r.error).toContain(`“${en.sync.certificate.trustInstalled}”`);
  });

  it('asks for the root certificate once installed ones are accepted', async () => {
    window.DayGlanceNative = refuse({ errorCode: 'CERT_UNTRUSTED', installedCas: true });
    expect((await nativeHttpRequest('GET', 'https://vault.home.arpa')).error).toBe(en.sync.certificate.notInstalled);
  });

  it('says a certificate is for another name', async () => {
    window.DayGlanceNative = refuse({ errorCode: 'CERT_WRONG_HOST', installedCas: true });
    expect((await nativeHttpRequest('GET', 'https://vault.home.arpa')).error).toBe(en.sync.certificate.wrongHost);
  });

  it('leaves every other failure and every answer as it was', async () => {
    window.DayGlanceNative = refuse({});
    expect((await nativeHttpRequest('GET', 'https://h')).error).toBe('Trust anchor for certification path not found.');
  });

  it('is what a failed sync shows, not "check your connection"', () => {
    const t = i18n.t.bind(i18n);
    const text = en.sync.certificate.notInstalled;
    expect(syncErrorText(t, `Download failed: 0 ${text}`, 'NETWORK_ERROR')).toBe(text);
    expect(syncErrorText(t, 'Failed to fetch', 'NETWORK_ERROR')).toBe(en.sync.errors.NETWORK_ERROR);
  });

  it('is all a WebDAV Test Connection says', async () => {
    const text = en.sync.certificate.notInstalled;
    const probe = async () => ({ success: false, error: `Unexpected response: 0 ${text}` });
    expect((await testFileTierConnection({}, { probe })).error).toBe(text);
  });

  it('reaches the vault\'s Test Connection', async () => {
    window.DayGlanceNative = refuse({ errorCode: 'CERT_UNTRUSTED', installedCas: false });
    const r = await testVaultConnection({ vaultUrl: 'https://vault.home.arpa', vaultToken: 't', accountId: 'a' });
    expect(r.ok).toBe(false);
    expect(r.message).toContain(en.sync.certificate.trustInstalled);
  });
});
