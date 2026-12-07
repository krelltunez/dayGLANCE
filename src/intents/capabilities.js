/**
 * Protocol feature negotiation (glance-apps/glance-intents#24): this device
 * announces, on each intents transport it receives on, which protocol
 * features its installed @glance-apps/intents accepts, so a sender (lastGLANCE)
 * only uses a new create field once every dayGLANCE device that has received
 * recently can read it.
 *
 * The package does the deciding: `beginReceive` keeps this device's record
 * fresh (rewritten once a day, and at once when what it says changes), seals
 * it with the intents key when the transport's intents are encrypted, and
 * carries the package's own ACCEPTED_FEATURES. This module wires it to each
 * transport, the way the pollers wire event reads:
 *
 *   • WebDAV: GLANCE/capabilities/app.dayglance/<device id>.json beside
 *     GLANCE/events/, sealed when the WebDAV intents config has
 *     encryptionEnabled. With encryption on and the key not cached yet, nothing
 *     is written: a record is never written in plaintext in place of a sealed
 *     one, the same rule the file-tier deliverer follows for envelopes.
 *   • iCloud: the same path in the iCloud container, plain (the iCloud
 *     transport never carries encrypted envelopes).
 *   • GLANCEvault: the server's capabilities endpoint (glance-vault#46),
 *     always sealed with the vault intents key, as vault intents are; with the
 *     key not cached yet, nothing is written. Quiet while the vault client's
 *     rate-limit brake is on.
 *   • Direct Access: no capability store (one bookmarked file, which cannot
 *     list a folder). beginReceive runs with no store, so nothing is announced
 *     there, and a sender on it keeps today's payload.
 *
 * Announcing runs at the start of each poll, before any envelope is read, and
 * never stops the poll: a failed write is retried on the next one, and until
 * then senders only see fewer records, which keeps them on today's payload.
 */

import {
  beginReceive,
  capabilitiesDir,
  capabilitiesPath,
  deriveEnvelopeKey,
  parseVaultCapabilityList,
  SOURCE_APPS,
  vaultCapabilityListPath,
  vaultCapabilityPath,
  vaultCapabilityPutBody,
} from '@glance-apps/intents';
import { isVaultRateLimited as defaultIsRateLimited } from '@glance-apps/sync';
import { webdavFetch as defaultWebdavFetch } from '../utils/cloudSyncProviders.js';
import { loadIntentsRootKey, loadVaultIntentsRootKey } from './intentsKeyStore.js';
import * as defaultICloud from './icloudFileTransport.js';

export const SELF_APP = SOURCE_APPS.DAYGLANCE;

const defaultStorage = () => (typeof localStorage !== 'undefined' ? localStorage : null);

const webdavBase = (config) => (config?.webdavUrl ?? '').replace(/\/+$/, '');

function authHeaders(config) {
  const cred = btoa(`${config.username}:${config.appPassword}`);
  return { 'X-WebDAV-Auth': `Basic ${cred}` };
}

// ─── stores ──────────────────────────────────────────────────────────────────

/** A CapabilityStore over the WebDAV intents connection. */
export function webdavCapabilityStore(config, { webdavFetch = defaultWebdavFetch } = {}) {
  const base = webdavBase(config);
  const headers = authHeaders(config);
  return {
    async readRecords(app) {
      const dir = `${base}/${capabilitiesDir(app)}`;
      const res = await webdavFetch('PROPFIND', dir, headers, undefined, { Depth: '1' });
      if (res.status === 404) return [];
      if (!res.ok) throw new Error(`capabilities PROPFIND ${res.status}`);
      const doc = new DOMParser().parseFromString(await res.text(), 'application/xml');
      const names = [...doc.querySelectorAll('response href')]
        .map((el) => decodeURIComponent(el.textContent.trim().split('/').filter(Boolean).pop()))
        .filter((name) => name.endsWith('.json'));
      const records = [];
      for (const name of names) {
        const fileRes = await webdavFetch('GET', `${dir}${name}`, headers);
        if (fileRes.status === 404) continue;
        if (!fileRes.ok) throw new Error(`capabilities GET ${fileRes.status}`);
        records.push(await fileRes.text());
      }
      return records;
    },
    async writeRecord(app, deviceId, record) {
      const url = `${base}/${capabilitiesPath(app, deviceId)}`;
      const putHeaders = { ...headers, 'Content-Type': 'application/json' };
      let res = await webdavFetch('PUT', url, putHeaders, record);
      if (res.status === 403 || res.status === 404 || res.status === 409) {
        // First record on this server: create GLANCE/capabilities/ and the
        // app's folder (MKCOL makes one level at a time), then retry once.
        await webdavFetch('MKCOL', `${base}/${capabilitiesDir(app).replace(/[^/]+\/$/, '')}`, headers);
        await webdavFetch('MKCOL', `${base}/${capabilitiesDir(app)}`, headers);
        res = await webdavFetch('PUT', url, putHeaders, record);
      }
      if (!res.ok) throw new Error(`capabilities PUT ${res.status}`);
    },
  };
}

/** A CapabilityStore over the iCloud container. */
export function icloudCapabilityStore({ iCloud = defaultICloud } = {}) {
  return {
    async readRecords(app) {
      const dir = capabilitiesDir(app);
      const names = (await iCloud.listFiles(dir)).filter((n) => n.endsWith('.json'));
      const records = [];
      for (const name of names) {
        const text = await iCloud.readFile(dir + name);
        if (text === null || text === 'null') continue;
        try {
          if (JSON.parse(text)?.downloading === true) continue;
        } catch { /* not JSON: the opener ignores it */ }
        records.push(text);
      }
      return records;
    },
    async writeRecord(app, deviceId, record) {
      const path = capabilitiesPath(app, deviceId);
      let ok = await iCloud.writeFile(path, record);
      if (!ok) {
        await iCloud.makeDir(capabilitiesDir(app));
        ok = await iCloud.writeFile(path, record);
      }
      if (!ok) throw new Error('capabilities iCloud write failed');
    },
  };
}

/**
 * A CapabilityStore over GLANCEvault. `vaultFetch` is the positional platform
 * fetch the DB intents transport uses (method, url, headers, body) =>
 * { status, ok, body }. The vault client (@glance-apps/sync) has no
 * capabilities methods yet, so this calls the endpoint directly, and stays off
 * the wire while that client's rate-limit brake is on.
 */
export function vaultCapabilityStore(connection, { vaultFetch, isRateLimited = defaultIsRateLimited } = {}) {
  const base = connection.vaultUrl.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${connection.vaultToken}` };
  const call = async (method, path, body) => {
    if (isRateLimited()) throw new Error('vault rate limited');
    const res = await vaultFetch(
      method,
      base + path,
      body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body === undefined ? undefined : JSON.stringify(body),
    );
    if (!res?.ok) throw new Error(`capabilities ${method} ${res?.status}`);
    return res;
  };
  return {
    async readRecords(app) {
      const res = await call('GET', vaultCapabilityListPath(app, connection.accountId));
      return parseVaultCapabilityList(typeof res.body === 'string' ? JSON.parse(res.body) : res.body);
    },
    async writeRecord(app, deviceId, record) {
      await call('PUT', vaultCapabilityPath(app, deviceId), vaultCapabilityPutBody(connection.accountId, record));
    },
  };
}

// ─── announcing, one per transport ───────────────────────────────────────────

// One warning per transport per session: a server without the endpoint yet,
// or a store that is down, fails on every poll until it is back.
const warned = new Set();

function report(transport, result) {
  if (result?.announce?.status === 'failed' && !warned.has(transport)) {
    warned.add(transport);
    console.warn(`[intent/capabilities] ${transport}: announce failed, retrying next poll:`,
      result.announce.error?.message ?? result.announce.error);
  }
  return result;
}

async function announce(transport, store, deriveKey, deps) {
  try {
    return report(transport, await beginReceive({
      app: SELF_APP,
      transport,
      store,
      storage: deps.storage ?? defaultStorage(),
      ...(deriveKey ? { deriveKey } : {}),
      ...(deps.now ? { now: deps.now } : {}),
    }));
  } catch (err) {
    // Storage unavailable (the device id can't be kept): announce nothing.
    console.warn(`[intent/capabilities] ${transport}: not announced:`, err?.message ?? err);
    return null;
  }
}

/**
 * Before a WebDAV poll. Sealed when the WebDAV intents config encrypts; with
 * encryption on and no key cached, nothing is written this time.
 */
export async function announceWebdav(config, deps = {}) {
  if (!config?.webdavUrl || !config?.username || !config?.appPassword) return null;
  let deriveKey;
  let store = deps.store ?? webdavCapabilityStore(config, deps);
  if (config.encryptionEnabled) {
    const rootKey = await (deps.loadKey ?? loadIntentsRootKey)().catch(() => null);
    if (rootKey) deriveKey = (salt) => deriveEnvelopeKey(rootKey, salt);
    else store = null;
  }
  return announce('webdav', store, deriveKey, deps);
}

/** Before an iCloud poll. */
export function announceICloud(deps = {}) {
  return announce('icloud', deps.store ?? icloudCapabilityStore(deps), undefined, deps);
}

/**
 * Before a GLANCEvault poll. Sealed with the vault intents key (vault intents
 * are always encrypted); with no key cached, nothing is written this time.
 * deps.connection and deps.vaultFetch are the poll's own.
 */
export async function announceVault(deps = {}) {
  if (!deps.connection?.vaultUrl || !deps.connection?.vaultToken || !deps.connection?.accountId) return null;
  const rootKey = await (deps.loadKey ?? loadVaultIntentsRootKey)().catch(() => null);
  const store = rootKey ? (deps.store ?? vaultCapabilityStore(deps.connection, deps)) : null;
  const deriveKey = rootKey ? (salt) => deriveEnvelopeKey(rootKey, salt) : undefined;
  return announce('vault', store, deriveKey, deps);
}

/** Before a Direct Access cycle: no store (one bookmarked file, no folder to list). */
export function announceDirectAccess(deps = {}) {
  return announce('direct-access', null, undefined, deps);
}
