import { describe, it, expect } from 'vitest';
import { shredState, applyRemoteEntity } from '@glance-apps/dayglance-vault';
import { mergeSyncData } from '../mergeSync.js';

// Cross-tier integration: Aspire's notebook (#1686) through the two real
// transports. The pure merge is covered in the package's wishes.test.js; these
// prove the WIRING: the vault shreds and applies the slice as a bundle with
// its own merge (not the default overwrite), and the file-tier wrapper routes
// it (the upstream merge drops unknown keys).

const T1 = '2026-12-20T10:00:00.000Z';
const T2 = '2026-12-21T10:00:00.000Z';
const row = (id, extra = {}) => ({ id, kind: 'wish', text: `text ${id}`, order: 1, createdAt: T1, updatedAt: T1, ...extra });
const tomb = (id, at) => row(id, { text: '', deleted: true, updatedAt: at });

const emptyData = () => ({
  tasks: [], unscheduledTasks: [], recycleBin: [], recurringTasks: [],
  completedTaskUids: [], deletedTaskIds: {},
  syncUrl: null, taskCalendarUrl: null,
  routineDefinitions: {}, todayRoutines: [], routinesDate: '',
  minimizedSections: {}, use24HourClock: false,
});

describe('GLANCEvault tier: wishes singleton bundle', () => {
  it('shreds the map as one singleton row', () => {
    const rows = shredState({ ...emptyData(), wishes: { a: row('a') } });
    const mine = rows.filter((r) => r.entity._kind === 'singleton' && r.entity._key === 'wishes');
    expect(mine).toHaveLength(1);
    expect(mine[0].entity.value.a).toEqual(row('a'));
  });

  it('merges a pulled row per id: a newer edit wins, a local-only wish survives', () => {
    const data = { ...emptyData(), wishes: { a: row('a'), b: row('b') } };
    applyRemoteEntity(data, { _kind: 'singleton', _key: 'wishes', value: { a: row('a', { text: 'rewritten', updatedAt: T2 }) } });
    expect(data.wishes.a.text).toBe('rewritten');
    expect(data.wishes.b).toEqual(row('b'));
  });

  it('a pulled removal removes the local row, and an older pulled copy does not bring it back', () => {
    const data = { ...emptyData(), wishes: { a: row('a') } };
    applyRemoteEntity(data, { _kind: 'singleton', _key: 'wishes', value: { a: tomb('a', T2) } });
    expect(data.wishes.a.deleted).toBe(true);
    applyRemoteEntity(data, { _kind: 'singleton', _key: 'wishes', value: { a: row('a') } });
    expect(data.wishes.a.deleted).toBe(true);
  });
});

describe('file tier: mergeSyncData wrapper routes wishes', () => {
  it('merges per id across devices and flags both sides for the heal', () => {
    const deviceA = { ...emptyData(), wishes: { a: row('a') } };
    const deviceB = { ...emptyData(), wishes: { b: row('b') } };
    const { data, localChanged, remoteChanged } = mergeSyncData(deviceA, deviceB);
    expect(Object.keys(data.wishes).sort()).toEqual(['a', 'b']);
    expect(localChanged).toBe(true);
    expect(remoteChanged).toBe(true);
  });

  it('keeps the notebook when the remote file was written by a client without the slice', () => {
    const local = { ...emptyData(), wishes: { a: row('a') } };
    const { data, remoteChanged } = mergeSyncData(local, emptyData());
    expect(data.wishes.a).toEqual(row('a'));
    expect(remoteChanged).toBe(true);
  });

  it('keeps an old tombstone through a merge with a sync horizon', () => {
    const old = '2020-01-01T00:00:00.000Z';
    const local = { ...emptyData(), wishes: { a: tomb('a', old) } };
    const remote = { ...emptyData(), wishes: { a: row('a', { updatedAt: '2019-01-01T00:00:00.000Z' }) } };
    const { data } = mergeSyncData(local, remote, 30);
    expect(data.wishes.a.deleted).toBe(true);
  });

  it('identical maps raise no change flags from this slice', () => {
    const map = { a: row('a') };
    const { localChanged, remoteChanged } = mergeSyncData(
      { ...emptyData(), wishes: { ...map } }, { ...emptyData(), wishes: { ...map } },
    );
    expect(localChanged).toBe(false);
    expect(remoteChanged).toBe(false);
  });
});
