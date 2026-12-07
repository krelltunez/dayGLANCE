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
  webdavCapabilityStore, icloudCapabilityStore, SELF_APP,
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

  it('reports a failed write and does not throw (the poll goes on)', async () => {
    const webdavFetch = vi.fn(async () => ({ status: 500, ok: false, text: async () => '' }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await announceWebdav(CONFIG, { webdavFetch, storage, now: NOW });
    expect(r.announce.status).toBe('failed');
    expect(warn).toHaveBeenCalled();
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

describe('transports without a capability store', () => {
  it('announce nothing on GLANCEvault and Direct Access', async () => {
    expect((await announceVault({ storage })).announce).toEqual({ status: 'no-store' });
    expect((await announceDirectAccess({ storage })).announce).toEqual({ status: 'no-store' });
  });

  it('keep one device id across transports', async () => {
    const a = await announceVault({ storage });
    const b = await announceDirectAccess({ storage });
    expect(a.deviceId).toBe(b.deviceId);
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
