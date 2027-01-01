import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import React from 'react';
import { act, create } from 'react-test-renderer';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from '../../public/locales/en/translation.json';
import CloudSyncSettingsForm from './CloudSyncSettingsForm.jsx';

// #2695: under a server's address on Android, for that server alone.
describe('CloudSyncSettingsForm installed certificates', () => {
  let root;
  const originalStorage = globalThis.localStorage;
  beforeAll(async () => {
    await i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } }, interpolation: { escapeValue: false } });
  });
  beforeEach(() => {
    globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
    globalThis.window = {};
  });
  afterEach(() => {
    act(() => root.unmount());
    delete globalThis.window;
    globalThis.localStorage = originalStorage;
  });

  const open = (webdavUrl) => {
    act(() => {
      root = create(
        <CloudSyncSettingsForm
          darkMode={false} textPrimary="" textSecondary="" borderClass="" hoverBg="" currentProvider="webdav"
          cloudSyncConfig={{ enabled: true, provider: 'webdav', webdavUrl, username: 'u', appPassword: 'p' }}
          setCloudSyncConfig={() => {}}
        />,
      );
    });
    return input();
  };
  const input = () => root.root.findAll((n) => n.type === 'input' && 'data-installed-ca-trust' in n.props)[0]?.props ?? null;
  const press = (checked) => act(() => { input().onChange({ target: { checked } }); });
  const shell = (hosts) => {
    window.DayGlanceNative = {
      isInstalledCaTrusted: (u) => hosts.has(new URL(u).hostname),
      setInstalledCaTrusted: (u, on) => { const h = new URL(u).hostname; if (on) hosts.add(h); else hosts.delete(h); return true; },
      keepInstalledCaTrust: (json) => { const keep = JSON.parse(json).map((u) => new URL(u).hostname); [...hosts].forEach((h) => keep.includes(h) || hosts.delete(h)); },
    };
    return hosts;
  };

  it('is off until pressed, and then on for that host at once', () => {
    const hosts = shell(new Set());
    expect(open('https://dav.home.arpa').checked).toBe(false);
    expect(JSON.stringify(root.toJSON())).toContain('dav.home.arpa only');
    press(true);
    expect([...hosts]).toEqual(['dav.home.arpa']);
    expect(input().checked).toBe(true);
    press(false);
    expect(hosts.size).toBe(0);
    expect(input().checked).toBe(false);
  });

  it('forgets a host that was never saved when the form opens', () => {
    const hosts = shell(new Set(['dav.home.arpa', 'typed.home.arpa']));
    expect(open('https://dav.home.arpa').checked).toBe(true);
    expect([...hosts]).toEqual(['dav.home.arpa']);
  });

  it('is not there on a LAN address, or off Android', () => {
    shell(new Set());
    expect(open('https://192.168.1.4')).toBe(null);
    act(() => root.unmount());
    delete window.DayGlanceNative;
    expect(open('https://dav.home.arpa')).toBe(null);
  });
});
