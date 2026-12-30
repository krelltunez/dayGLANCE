import React from 'react';
import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const schedulePush = vi.hoisted(() => vi.fn());
vi.mock('../sync/dirtyTracker.js', async (original) => ({ ...(await original()), schedulePush }));

import { setSyncPassphrase } from '@glance-apps/sync';
import useEnergyScores from './useEnergyScores.js';
import { createDbEngine } from '../sync/dbEngine.js';
import { setVaultConfig } from '../sync/vaultConfig.js';
import { createMemoryKeyValue } from '../utils/idbKeyValue.js';
import { mergeSyncData } from '../mergeSync.js';
import { energyBackupField, restoreEnergyScores } from '../utils/energyPrefs.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// Whole devices: the real hook over a storage of its own, joined to the real
// vault engine and file-tier merge as useSyncEngineData joins them (send what
// energyForSync gives, apply what comes to applyRemoteEnergy).
const DAY = '2026-12-10';
const KEY = 'day-planner-energy-scores';

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear(), get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null };
};

function memoryVault() {
  const salts = new Map();
  const log = new Map();
  let seq = 0;
  let failNextList = false;
  const pulls = [];
  return {
    log,
    pulls, // the cursor of each pull
    failNext() { failNextList = true; },
    async getSalt(id) { return salts.get(id) || null; },
    async putSalt(id, fresh) { if (!salts.has(id)) salts.set(id, fresh); return salts.get(id); },
    async batch(app, { rows }) {
      for (const r of rows) log.set(r.entityId, { entityId: r.entityId, seq: ++seq, envelope: r.envelope, deleted: false });
      return { maxSeq: seq };
    },
    async deleteRow(app, entityId) { log.set(entityId, { entityId, seq: ++seq, envelope: null, deleted: true }); return { seq }; },
    async list(app, { since }) {
      pulls.push(since);
      if (failNextList) { failNextList = false; throw new Error('network down'); }
      return { rows: [...log.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq), hasMore: false };
    },
    async device() { return { updated: true }; },
  };
}

const EMPTY = {
  tasks: [], unscheduledTasks: [], recurringTasks: [], recycleBin: [], todayRoutines: [], habits: [], goals: [],
  projects: [], gtdFrames: [], users: [], dailyNotes: {}, completedTaskUids: [], deletedTaskIds: {}, joboRecords: [],
};
const task = (id) => ({ id, title: id, duration: 30, completed: false, notes: '', subtasks: [], lastModified: '2026-12-10T08:00:00.000Z' });

const open = [];
function device(vault, { owner = null, tidy = true, tasks = [] } = {}) {
  const ls = memStorage();
  let app; let root; let me = owner; let engine; let nativeKey = null;
  let rest = { ...EMPTY, tasks };
  const enter = () => {
    globalThis.localStorage = ls;
    setVaultConfig({ enabled: true, vaultUrl: 'https://vault.test', vaultToken: 'tok', accountId: 'acct' });
    setSyncPassphrase('correct horse battery staple');
  };
  function Host() { app = useEnergyScores({ owner: me, tidy }); return null; }
  const data = () => {
    const rows = app.energyForSync();
    return JSON.parse(JSON.stringify({ ...rest, ...(rows !== undefined ? { energyScores: rows } : {}) }));
  };
  const apply = ({ energyScores, ...others }) => act(() => {
    rest = others;
    if (Array.isArray(energyScores)) app.applyRemoteEnergy(energyScores);
  });
  enter();
  act(() => { root = create(<Host />); });
  if (vault) {
    engine = createDbEngine({
      vaultClient: vault, deviceId: `d${open.length}`, snapshotStore: createMemoryKeyValue(),
      nativeGetSyncKey: () => nativeKey, nativeStoreSyncKey: (v) => { nativeKey = v; },
      getData: data, commitData: apply,
    });
  }
  const d = {
    ls, data, apply,
    get app() { return app; },
    get rest() { return rest; },
    run(fn) { enter(); act(() => { fn(app); }); },
    set(date, value, source) { d.run((a) => a.setEnergy(date, value, source)); },
    sync(on) { d.run((a) => a.setEnergySync(on)); },
    become(next) { enter(); me = next; act(() => root.update(<Host />)); },
    async cycle() { enter(); await act(async () => { await engine.dbSyncCycle(); }); },
    async failedCycle() { enter(); await act(async () => { await engine.dbSyncCycle().catch(() => {}); }); },
    read: (date = DAY) => app.energyFor(date)?.value ?? null,
    stored: () => JSON.parse(ls.getItem(KEY) || '[]'),
    reload() { enter(); act(() => root.unmount()); act(() => { root = create(<Host />); }); },
    close: () => act(() => root.unmount()),
  };
  open.push(d);
  return d;
}
const energyRows = (vault) => [...vault.log.keys()].filter((id) => id.startsWith('energyScores:'));
const cycles = async (...devices) => { for (let i = 0; i < 3; i++) for (const d of devices) await d.cycle(); };

beforeEach(() => { vi.useFakeTimers({ now: new Date('2026-12-10T09:00:00Z'), toFake: ['Date'] }); schedulePush.mockClear(); });
afterEach(() => { while (open.length) open.pop().close(); vi.useRealTimers(); delete globalThis.localStorage; });
const later = (min = 1) => vi.setSystemTime(new Date(Date.now() + min * 60000));

describe('on one device', () => {
  it('a value is stored as it is set, survives a restart, and clears', () => {
    const d = device(null);
    d.set(DAY, 62);
    expect(d.read()).toBe(62);
    expect(d.stored()).toEqual([expect.objectContaining({ date: DAY, value: 62, source: 'manual', owner: null })]);
    d.set(DAY, null);
    expect(d.read()).toBeNull();
  });
});

describe('sync is off until turned on here', () => {
  it('nothing leaves the device and nothing comes in', async () => {
    const vault = memoryVault();
    const a = device(vault, { tasks: [task('t1')] });
    const b = device(vault);
    b.sync(true);
    a.set(DAY, 62);
    b.set('2026-12-09', 10);
    await cycles(a, b);
    expect(b.rest.tasks.map((t) => t.id)).toEqual(['t1']); // the channel works
    expect(a.data()).not.toHaveProperty('energyScores');
    expect(energyRows(vault)).toEqual(['energyScores:2026-12-09']);
    expect(a.read('2026-12-09')).toBeNull();
    expect(b.read()).toBeNull();
  });

  it('the file tier leaves what the file holds alone', () => {
    const a = device(null);
    a.set(DAY, 62);
    const remote = { ...EMPTY, energyScores: [{ id: '2026-12-09', date: '2026-12-09', owner: null, value: 10, source: 'manual', setAt: '2026-12-09T08:00:00.000Z' }] };
    const { data } = mergeSyncData(a.data(), remote, 0);
    expect(data.energyScores).toEqual(remote.energyScores);
    a.run(() => {});
    a.apply(data);
    expect(a.read('2026-12-09')).toBeNull();
    expect(a.read()).toBe(62);
  });
});

describe('turning sync on', () => {
  it('sends the days already here and reads the ones that went by while it was off', async () => {
    const vault = memoryVault();
    const a = device(vault);
    const b = device(vault);
    a.sync(true);
    a.set('2026-12-08', 30);
    a.set(DAY, 62);
    b.set('2026-12-09', 45);
    await cycles(a, b); // the rows pass b's cursor unapplied
    expect(b.read()).toBeNull();
    b.sync(true);
    await cycles(b, a);
    expect(['2026-12-08', '2026-12-09', DAY].map((d) => b.read(d))).toEqual([30, 45, 62]);
    expect(a.read('2026-12-09')).toBe(45);
  });

  it('still reads them after a first try that failed', async () => {
    const vault = memoryVault();
    const a = device(vault);
    const b = device(vault);
    a.sync(true);
    a.set(DAY, 62);
    await cycles(a, b);
    b.sync(true);
    vault.failNext();
    await b.failedCycle();
    expect(b.read()).toBeNull();
    await b.cycle(); // held back by the engine's brake
    expect(b.read()).toBeNull();
    later(60);
    await b.cycle();
    expect(b.read()).toBe(62);
  });

  it('settles: once read, a cycle neither reads nor writes the whole set again', async () => {
    const vault = memoryVault();
    const a = device(vault, { tasks: [task('t1')] });
    const b = device(vault);
    a.sync(true);
    a.set(DAY, 62);
    await cycles(a, b);
    const t1 = vault.log.get('tasks:t1').seq;
    b.sync(true);
    await cycles(b, a);
    expect(vault.log.get('tasks:t1').seq, 'the other kinds are not pushed again').toBe(t1);
    const seen = [...vault.log.values()].map((r) => r.seq);
    vault.pulls.length = 0;
    await cycles(a, b);
    expect([...vault.log.values()].map((r) => r.seq)).toEqual(seen);
    expect(Math.min(...vault.pulls)).toBeGreaterThan(0);
  });

  it('gets back the days this device lost while it was off, and deletes none of them', async () => {
    const vault = memoryVault();
    const a = device(vault);
    const b = device(vault);
    a.sync(true); b.sync(true);
    a.set(DAY, 62);
    await cycles(a, b);
    b.sync(false);
    await cycles(b);
    b.run(() => restoreEnergyScores({ energyScores: [] })); // a backup from before
    b.reload();
    b.sync(true);
    await cycles(b, a);
    expect(vault.log.get(`energyScores:${DAY}`).deleted).toBe(false);
    expect(b.read()).toBe(62);
  });

  it('a value changed on both devices keeps the newer, and a clear travels', async () => {
    const vault = memoryVault();
    const a = device(vault);
    const b = device(vault);
    a.sync(true); b.sync(true);
    a.set(DAY, 62);
    later();
    b.set(DAY, 20);
    await cycles(a, b);
    expect([a.read(), b.read()]).toEqual([20, 20]);
    later();
    a.set(DAY, null);
    await cycles(a, b);
    expect([a.read(), b.read()]).toEqual([null, null]);
  });
});

describe('turning sync off again', () => {
  it('stops this device and deletes nothing anywhere', async () => {
    const vault = memoryVault();
    const a = device(vault);
    const b = device(vault);
    a.sync(true); b.sync(true);
    a.set(DAY, 62);
    await cycles(a, b);
    b.sync(false);
    later();
    a.set(DAY, 80);
    b.set('2026-12-11', 5);
    await cycles(b, a);
    expect(energyRows(vault)).toEqual([`energyScores:${DAY}`]);
    expect(vault.log.get(`energyScores:${DAY}`).deleted).toBe(false);
    expect([a.read(), b.read(), a.read('2026-12-11')]).toEqual([80, 62, null]);
  });
});

describe('members', () => {
  it("each device shows its own user's value; both hold both", async () => {
    const vault = memoryVault();
    const ann = device(vault, { owner: 'ann' });
    const bob = device(vault, { owner: 'bob' });
    ann.sync(true); bob.sync(true);
    ann.set(DAY, 20);
    bob.set(DAY, 90);
    await cycles(ann, bob);
    expect([ann.read(), bob.read()]).toEqual([20, 90]);
    expect(ann.stored()).toHaveLength(2);
  });

  it('the values from before the household became the user\'s who named themselves here', async () => {
    const vault = memoryVault();
    const ann = device(vault);
    ann.sync(true);
    ann.set(DAY, 62);
    ann.become('ann');
    expect(ann.read()).toBe(62);
    const bob = device(vault, { owner: 'bob' });
    bob.sync(true);
    await cycles(ann, bob);
    expect(bob.read()).toBeNull();
    // Named on ann's phone too, where it was already in the vault.
    const phone = device(vault, { owner: 'ann' });
    phone.sync(true);
    await cycles(phone);
    expect(phone.read()).toBe(62);
  });

  it('happens once: an unowned row that arrives later is not taken', () => {
    const ann = device(null, { owner: 'ann' });
    ann.sync(true);
    ann.run((a) => a.applyRemoteEnergy([{ id: DAY, date: DAY, owner: null, value: 33, source: 'manual', setAt: '2026-12-10T08:00:00.000Z' }]));
    ann.become('ann');
    ann.become('bob'); // "Me" chosen again on this device
    expect(ann.stored()).toHaveLength(1);
    expect(ann.read()).toBeNull();
  });

  it('waits where this instance may not write (the tray, a headless run)', () => {
    const d = device(null, { tidy: false });
    d.set(DAY, 62);
    d.become('ann');
    expect(d.stored()).toHaveLength(1);
  });
});

describe('backups', () => {
  it('one on this device holds the values; one on a server only where they sync', () => {
    const d = device(null);
    d.set(DAY, 62);
    d.run(() => {
      expect(energyBackupField().energyScores).toHaveLength(1);
      expect(energyBackupField({ remote: true })).toEqual({});
    });
    d.sync(true);
    d.run(() => expect(energyBackupField({ remote: true }).energyScores).toHaveLength(1));
  });

  it('a restore puts them back with sync off, for the user named by then', () => {
    const old = device(null);
    old.set(DAY, 62);
    let backup;
    old.run(() => { backup = JSON.parse(JSON.stringify(energyBackupField())); });
    const d = device(null, { owner: 'ann' });
    d.run(() => restoreEnergyScores(backup));
    // The reload.
    const ls = d.ls;
    let app; let root;
    function Host() { app = useEnergyScores({ owner: 'ann', tidy: true }); return null; }
    globalThis.localStorage = ls;
    act(() => { root = create(<Host />); });
    expect(app.energyFor(DAY)?.value).toBe(62);
    expect(app.energySyncEnabled).toBe(false);
    act(() => root.unmount());
  });

  it('a backup without the field leaves the values alone', () => {
    const d = device(null);
    d.set(DAY, 62);
    d.run(() => restoreEnergyScores({ tasks: [] }));
    expect(d.stored()).toHaveLength(1);
  });
});
