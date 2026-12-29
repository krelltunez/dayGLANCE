import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { setSyncPassphrase } from '@glance-apps/sync';
import { createDbEngine } from './dbEngine.js';
import { setVaultConfig } from './vaultConfig.js';
import { __resetWarGuardForTests } from './reconcileWarGuard.js';
import { mergeSyncData } from '../mergeSync.js';
import { stampTimestamps } from '../utils/stampTimestamps.js';
import { restampMovedRows, stampAfter } from '../utils/listMoves.js';

// #2668: a task deleted, then brought back with Cmd+Z, went to the bin again a
// few seconds later, by itself. Undo restored it with the timestamp it had
// before the delete, so the bin's copy was the newer one and won the next sync.
// A drop on the Trash, or a drag out of the bin or to the Inbox, was unstamped
// the same way. Walked through the real vault engine.

function memLocalStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k), clear: () => m.clear(),
  };
}
function createMemoryVault() {
  const salts = new Map();
  const log = new Map();
  let seq = 0;
  return {
    async getSalt(a) { return salts.get(a) || null; },
    async putSalt(a, fresh) { if (!salts.has(a)) salts.set(a, fresh); return salts.get(a); },
    async batch(app, { rows }) {
      for (const r of rows) log.set(r.entityId, { entityId: r.entityId, seq: ++seq, envelope: r.envelope, deleted: false });
      return { maxSeq: seq };
    },
    async deleteRow(app, entityId) { log.set(entityId, { entityId, seq: ++seq, envelope: null, deleted: true }); return { seq }; },
    async list(app, { since }) {
      return { rows: [...log.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq), hasMore: false };
    },
    async device() { return { updated: true }; },
    async getRow(app, id) { const r = log.get(id); return r && !r.deleted ? r : null; },
  };
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const LISTS = ['tasks', 'unscheduledTasks', 'recycleBin', 'recurringTasks'];
const EMPTY = {
  tasks: [], unscheduledTasks: [], recurringTasks: [], recycleBin: [], todayRoutines: [], habits: [], goals: [], projects: [],
  gtdFrames: [], users: [], dailyNotes: {}, completedTaskUids: [], deletedTaskIds: {},
};
const START = '2026-07-10T09:00:00.000Z';
const TASK = { id: 'x', title: 'Test 2', date: '2026-07-10', startTime: '14:30', duration: 30, isAllDay: false, completed: false, notes: '', subtasks: [], lastModified: START };

function device(name, vault, initial) {
  let data = clone(initial);
  // What the save pass last wrote: it keeps the stamp a moved row arrives with.
  let stored = clone(initial);
  let key = null;
  const engine = createDbEngine({
    vaultClient: vault, storageKeyPrefix: `dev-${name}`, deviceId: `device-${name}`,
    nativeGetSyncKey: () => key, nativeStoreSyncKey: (v) => { key = v; },
    getData: () => clone(data),
    commitData: (d) => { data = clone(d); stored = clone(d); },
  });
  return {
    get data() { return data; },
    edit(change) {
      data = { ...data, ...clone(change(clone(data))) };
      for (const k of LISTS) data[k] = stampTimestamps(data[k], stored[k], new Date().toISOString());
      stored = clone(data);
    },
    sync: () => engine.dbSyncCycle(),
    where: () => LISTS.filter((k) => data[k].some((t) => t.id === 'x')).join(),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-10T12:00:00.000Z'));
  global.localStorage = memLocalStorage();
  setVaultConfig({ enabled: true, vaultUrl: 'https://vault.test', vaultToken: 't', accountId: 'acct' });
  setSyncPassphrase('correct horse battery staple');
  __resetWarGuardForTests();
});
afterEach(() => { vi.useRealTimers(); });
afterAll(() => { delete global.localStorage; });

const tick = () => vi.setSystemTime(Date.now() + 5000);
const bin = (d) => {
  const stamp = stampAfter(d.tasks[0], Date.now());
  return { tasks: [], recycleBin: [{ ...d.tasks[0], _deletedFrom: 'calendar', deletedAt: stamp, lastModified: stamp }] };
};
const undoTo = (snapshot) => (d) => restampMovedRows(snapshot, d, Date.now());

async function settled(dev, other, list) {
  for (let i = 0; i < 4; i += 1) {
    tick();
    await dev.sync();
    expect(dev.where(), `here, after sync ${i + 1}`).toBe(list);
  }
  await other.sync();
  expect(other.where(), 'on the other device').toBe(list);
}

// The app's two merges, one device to the other through a file.
const file = (local, remote) => mergeSyncData(local, remote, 90).data;
const holds = (data) => LISTS.filter((k) => (data[k] || []).some((t) => t.id === 'x')).join();

describe('a task moved between lists stays where it was put (#2668)', () => {
  it('a delete, its undo and its redo, each with a sync between', async () => {
    const vault = createMemoryVault();
    const mac = device('mac', vault, { ...EMPTY, tasks: [TASK] });
    const phone = device('phone', vault, EMPTY);
    await mac.sync(); await phone.sync();
    const before = clone(mac.data);
    tick();
    mac.edit(bin);
    await settled(mac, phone, 'recycleBin');
    const deleted = clone(mac.data);
    tick();
    mac.edit(undoTo(before));
    await settled(mac, phone, 'tasks');
    tick();
    mac.edit(undoTo(deleted));
    await settled(mac, phone, 'recycleBin');
  });

  // Undo of a Restore: the entry is the one it was, so a logged miss still
  // knows it by its `deletedAt`, and it outranks the copy it replaces.
  it('undo of a Restore, on both tiers', async () => {
    const vault = createMemoryVault();
    const mac = device('mac', vault, { ...EMPTY, tasks: [TASK] });
    const phone = device('phone', vault, EMPTY);
    mac.edit(bin);
    await mac.sync(); await phone.sync();
    const binned = clone(mac.data);
    tick();
    mac.edit((d) => ({ recycleBin: [], tasks: [{ ...TASK, lastModified: stampAfter(d.recycleBin[0]) }] }));
    await settled(mac, phone, 'tasks');
    const restored = clone(phone.data);
    tick();
    mac.edit(undoTo(binned));
    await settled(mac, phone, 'recycleBin');
    for (const merged of [file(mac.data, restored), file(restored, mac.data)]) {
      expect(holds(merged)).toBe('recycleBin');
      expect(merged.recycleBin[0].deletedAt).toBe(binned.recycleBin[0].deletedAt);
    }
  });

  it('a file sync keeps a delete undone, and a redo of it', () => {
    vi.setSystemTime(Date.now());
    const before = { ...EMPTY, tasks: [TASK] };
    const deleted = { ...EMPTY, ...bin(before) };
    tick();
    const undone = { ...EMPTY, ...undoTo(before)(deleted) };
    expect(holds(file(undone, deleted))).toBe('tasks');
    tick();
    const again = { ...EMPTY, ...undoTo(deleted)(undone) };
    expect(holds(file(again, undone))).toBe('recycleBin');
  });
});

describe('restampMovedRows', () => {
  it('stamps only what comes back from another list', () => {
    const still = { id: 'still', lastModified: START };
    const gone = { id: 'gone', lastModified: START };
    const out = restampMovedRows(
      { tasks: [TASK, still, gone], unscheduledTasks: [], recycleBin: [], recurringTasks: [] },
      { tasks: [still], unscheduledTasks: [], recycleBin: [{ ...TASK, lastModified: '2026-07-10T13:00:00.000Z' }], recurringTasks: [] },
      Date.now(),
    );
    // Past the bin's copy, though that one is ahead of this clock.
    expect(out.tasks[0].lastModified).toBe('2026-07-10T13:00:01.000Z');
    expect(out.tasks[1]).toBe(still);
    expect(out.tasks[2]).toBe(gone);
  });
});
