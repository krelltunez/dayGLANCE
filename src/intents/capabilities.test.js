import { describe, it, expect, vi, beforeEach } from 'vitest';

// cloudSyncProviders pulls in window-dependent code at module level; every
// test here injects its own webdavFetch.
vi.mock('../utils/cloudSyncProviders.js', () => ({ webdavFetch: vi.fn() }));

import {
  ACCEPTED_FEATURES, PROTOCOL_FEATURES, deriveIntentsRootKey, deriveEnvelopeKey,
  featuresAvailableOn, openCapabilityRecord,
} from '@glance-apps/intents';
import {
  announceWebdav, announceICloud, announceVault, announceDirectAccess,
  webdavCapabilityStore, icloudCapabilityStore, vaultCapabilityStore, SELF_APP,
} from './capabilities.js';
import { intentRetentionMs, intentRetentionMsFromDays, INTENT_RETENTION_MS } from './retention.js';

// ─────────────────────────────────────────────────────────────────────────────
// Protocol feature negotiation (glance-apps/glance-intents#24): each poll
// announces this device's accepted features on its transport before reading.
// ─────────────────────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-12-07T12:00:00Z');
const CONFIG = { webdavUrl: 'https://dav.example/remote.php/dav/', username: 'u', appPassword: 'p' };

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

/** A WebDAV server over a Map of path → body, with folders that must exist before a PUT. */
function fakeDav({ existingDirs = [] } = {}) {
  const files = new Map();
  const dirs = new Set(existingDirs);
  const calls = [];
  const res = (status, body = '') => ({ status, ok: status >= 200 && status < 300, text: async () => body });
  const webdavFetch = vi.fn(async (method, url, _headers, body) => {
    const path = url.replace(CONFIG.webdavUrl.replace(/\/+$/, ''), '');
    calls.push(`${method} ${path}`);
    if (method === 'MKCOL') { dirs.add(path); return res(201); }
    if (method === 'PUT') {
      const dir = path.replace(/[^/]+$/, '');
      if (!dirs.has(dir)) return res(409);
      files.set(path, body);
      return res(201);
    }
    return res(405);
  });
  return { webdavFetch, files, calls };
}

let storage;
beforeEach(() => { storage = memStorage(); });

describe('announceWebdav', () => {
  it('writes the record beside GLANCE/events/, creating the folders on first use', async () => {
    const dav = fakeDav({ existingDirs: ['/GLANCE/'] });
    const r = await announceWebdav(CONFIG, { webdavFetch: dav.webdavFetch, storage, now: NOW });
    expect(r.announce).toEqual({ status: 'written' });
    const path = `/GLANCE/capabilities/app.dayglance/${r.deviceId}.json`;
    expect(dav.calls).toContain('MKCOL /GLANCE/capabilities/');
    expect(dav.calls).toContain('MKCOL /GLANCE/capabilities/app.dayglance/');
    expect(await openCapabilityRecord(dav.files.get(path))).toEqual({
      readable: true, device_id: r.deviceId, features: [...ACCEPTED_FEATURES], written_at: NOW.toISOString(),
    });
  });

  it('writes again only after a day', async () => {
    const dav = fakeDav({ existingDirs: ['/GLANCE/', '/GLANCE/capabilities/', '/GLANCE/capabilities/app.dayglance/'] });
    await announceWebdav(CONFIG, { webdavFetch: dav.webdavFetch, storage, now: NOW });
    const again = await announceWebdav(CONFIG, { webdavFetch: dav.webdavFetch, storage, now: new Date(NOW.getTime() + DAY / 2) });
    expect(again.announce).toEqual({ status: 'fresh' });
    expect(dav.calls.filter((c) => c.startsWith('PUT'))).toHaveLength(1);
  });

  it('seals the record when WebDAV intents are encrypted', async () => {
    const rootKey = await deriveIntentsRootKey('correct horse', new Uint8Array(16));
    const dav = fakeDav({ existingDirs: ['/GLANCE/', '/GLANCE/capabilities/', '/GLANCE/capabilities/app.dayglance/'] });
    const r = await announceWebdav({ ...CONFIG, encryptionEnabled: true }, {
      webdavFetch: dav.webdavFetch, storage, now: NOW, loadKey: async () => rootKey,
    });
    const blob = dav.files.get(`/GLANCE/capabilities/app.dayglance/${r.deviceId}.json`);
    expect(JSON.parse(blob)).toMatchObject({ encrypted: true });
    expect(blob).not.toContain(r.deviceId);
    expect(await openCapabilityRecord(blob, (salt) => deriveEnvelopeKey(rootKey, salt))).toMatchObject({ readable: true });
  });

  it('writes nothing while encryption is on and the key is not cached (never plaintext instead)', async () => {
    const dav = fakeDav({ existingDirs: ['/GLANCE/'] });
    const r = await announceWebdav({ ...CONFIG, encryptionEnabled: true }, {
      webdavFetch: dav.webdavFetch, storage, now: NOW, loadKey: async () => null,
    });
    expect(r.announce).toEqual({ status: 'no-store' });
    expect(dav.calls).toEqual([]);
  });

  it('reports a failed write and does not throw (the poll goes on), warning once', async () => {
    const webdavFetch = vi.fn(async () => ({ status: 500, ok: false, text: async () => '' }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await announceWebdav(CONFIG, { webdavFetch, storage, now: NOW });
    expect(r.announce.status).toBe('failed');
    expect((await announceWebdav(CONFIG, { webdavFetch, storage, now: NOW })).announce.status).toBe('failed');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('does nothing without a WebDAV connection', async () => {
    expect(await announceWebdav(null, { storage })).toBeNull();
  });
});

describe('announceICloud', () => {
  function fakeICloud() {
    const files = new Map();
    const dirs = new Set();
    return {
      files,
      listFiles: async (dir) => [...files.keys()].filter((p) => p.startsWith(dir)).map((p) => p.slice(dir.length)),
      readFile: async (p) => files.get(p) ?? null,
      writeFile: async (p, body) => {
        if (!dirs.has(p.replace(/[^/]+$/, ''))) return false;
        files.set(p, body);
        return true;
      },
      makeDir: async (d) => { dirs.add(d); return true; },
    };
  }

  it('writes a plain record, creating the folder, and a sender can read it back', async () => {
    const iCloud = fakeICloud();
    const r = await announceICloud({ iCloud, storage, now: NOW });
    expect(r.announce).toEqual({ status: 'written' });
    expect(iCloud.files.has(`GLANCE/capabilities/app.dayglance/${r.deviceId}.json`)).toBe(true);
    const available = await featuresAvailableOn({
      app: SELF_APP, stores: [icloudCapabilityStore({ iCloud })],
      features: [PROTOCOL_FEATURES.CREATE_SOURCE_ENTITY_KIND], now: NOW,
    });
    expect(available).toBe(true);
  });

  it('skips a record still downloading', async () => {
    const iCloud = fakeICloud();
    iCloud.files.set('GLANCE/capabilities/app.dayglance/x.json', '{"downloading":true}');
    expect(await icloudCapabilityStore({ iCloud }).readRecords(SELF_APP)).toEqual([]);
  });
});

describe('announceVault', () => {
  const CONNECTION = { vaultUrl: 'https://vault.example/', vaultToken: 'tok', accountId: 'house 1' };

  /** The positional platform fetch, over an in-memory /capabilities endpoint. */
  function fakeVault() {
    const records = new Map();
    const calls = [];
    const vaultFetch = vi.fn(async (method, url, headers, body) => {
      calls.push({ method, url, headers });
      if (method === 'PUT') {
        const { accountId, record } = JSON.parse(body);
        records.set(`${accountId}|${url}`, record);
        return { status: 200, ok: true, body: '{"serverMtime":"2026-12-07T12:00:00.000Z"}' };
      }
      return { status: 200, ok: true, body: JSON.stringify({ records: [...records.values()] }) };
    });
    return { vaultFetch, records, calls };
  }

  it('writes a record sealed with the vault intents key to the capabilities endpoint', async () => {
    const rootKey = await deriveIntentsRootKey('vault passphrase', new Uint8Array(16));
    const vault = fakeVault();
    const r = await announceVault({ connection: CONNECTION, vaultFetch: vault.vaultFetch, loadKey: async () => rootKey, storage, now: NOW });
    expect(r.announce).toEqual({ status: 'written' });
    expect(vault.calls[0]).toMatchObject({
      method: 'PUT',
      url: `https://vault.example/capabilities/app.dayglance/${r.deviceId}`,
      headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
    });
    const [stored] = vault.records.values();
    expect(JSON.parse(stored)).toMatchObject({ encrypted: true });
    expect(await openCapabilityRecord(stored, (salt) => deriveEnvelopeKey(rootKey, salt))).toMatchObject({
      readable: true, features: [...ACCEPTED_FEATURES],
    });

    // A sender reading the same endpoint with the key sees every feature.
    const available = await featuresAvailableOn({
      app: SELF_APP,
      stores: [vaultCapabilityStore(CONNECTION, { vaultFetch: vault.vaultFetch, isRateLimited: () => false })],
      features: [PROTOCOL_FEATURES.CREATE_DURATION_UNTIMED],
      deriveKey: (salt) => deriveEnvelopeKey(rootKey, salt),
      now: NOW,
    });
    expect(available).toBe(true);
    expect(vault.calls.at(-1).url).toBe('https://vault.example/capabilities?app=app.dayglance&accountId=house%201');
  });

  it('writes nothing while the vault intents key is not cached', async () => {
    const vault = fakeVault();
    const r = await announceVault({ connection: CONNECTION, vaultFetch: vault.vaultFetch, loadKey: async () => null, storage });
    expect(r.announce).toEqual({ status: 'no-store' });
    expect(vault.calls).toEqual([]);
  });

  it('stays off the wire while the vault client is rate limited, and reports it', async () => {
    const rootKey = await deriveIntentsRootKey('vault passphrase', new Uint8Array(16));
    const vault = fakeVault();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = vaultCapabilityStore(CONNECTION, { vaultFetch: vault.vaultFetch, isRateLimited: () => true });
    const r = await announceVault({ connection: CONNECTION, store, loadKey: async () => rootKey, storage });
    expect(r.announce.status).toBe('failed');
    expect(vault.calls).toEqual([]);
    warn.mockRestore();
  });

  it('refuses a list response of any other shape', async () => {
    const vaultFetch = async () => ({ status: 200, ok: true, body: '{"rows":[]}' });
    await expect(vaultCapabilityStore(CONNECTION, { vaultFetch, isRateLimited: () => false }).readRecords(SELF_APP)).rejects.toThrow();
  });

  it('does nothing without a vault connection', async () => {
    expect(await announceVault({ storage })).toBeNull();
  });
});

describe('Direct Access', () => {
  it('announces nothing (no capability store), keeping the one device id', async () => {
    const a = await announceDirectAccess({ storage });
    expect(a.announce).toEqual({ status: 'no-store' });
    const b = await announceICloud({ storage, store: { readRecords: async () => [], writeRecord: async () => {} } });
    expect(b.deviceId).toBe(a.deviceId);
  });
});

describe('webdavCapabilityStore paths', () => {
  it('puts each device under the app folder', async () => {
    const dav = fakeDav({ existingDirs: ['/GLANCE/capabilities/app.dayglance/'] });
    await webdavCapabilityStore(CONFIG, { webdavFetch: dav.webdavFetch }).writeRecord(SELF_APP, 'device-0001', '{}');
    expect(dav.calls).toEqual(['PUT /GLANCE/capabilities/app.dayglance/device-0001.json']);
  });
});

describe('retention', () => {
  it('never goes under INTENT_RETENTION_MS (30 days)', () => {
    expect(INTENT_RETENTION_MS).toBe(30 * DAY);
    expect(intentRetentionMs(undefined)).toBe(30 * DAY);
    expect(intentRetentionMs(7 * DAY)).toBe(30 * DAY);
    expect(intentRetentionMs(60 * DAY)).toBe(60 * DAY);
    expect(intentRetentionMsFromDays(7)).toBe(30 * DAY);
    expect(intentRetentionMsFromDays('45')).toBe(45 * DAY);
    expect(intentRetentionMsFromDays(null)).toBe(30 * DAY);
  });
});
