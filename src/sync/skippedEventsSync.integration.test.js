import { describe, it, expect } from 'vitest';
import { shredState, applyRemoteEntity, skippedEventKey } from '@glance-apps/dayglance-vault';
import { mergeSyncData } from '../mergeSync.js';

// Cross-tier integration: the skippedEvents slice (#2554) through the two real
// transports. The pure merge is covered in the package's skippedEvents.test.js;
// these prove the WIRING: the vault shreds and applies the slice as a bundle
// with its own merge (not the default overwrite), and the file-tier wrapper
// routes it (the upstream merge drops unknown keys).

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const keyOn = (n, title) => skippedEventKey({ date: day(n), startTime: '09:30', title });
const on = (at) => ({ skipped: true, at });
const off = (at) => ({ skipped: false, at });

const emptyData = () => ({
  tasks: [], unscheduledTasks: [], recycleBin: [], recurringTasks: [],
  completedTaskUids: [], deletedTaskIds: {},
  syncUrl: null, taskCalendarUrl: null,
  routineDefinitions: {}, todayRoutines: [], routinesDate: '',
  minimizedSections: {}, use24HourClock: false,
});

const A = keyOn(1, 'Standup');
const B = keyOn(2, 'Review');

describe('GLANCEvault tier: skippedEvents singleton bundle', () => {
  it('shreds the map as one singleton row', () => {
    const rows = shredState({ ...emptyData(), skippedEvents: { [A]: on('2026-12-14T10:00:00Z') } });
    const mine = rows.filter((r) => r.entity._kind === 'singleton' && r.entity._key === 'skippedEvents');
    expect(mine).toHaveLength(1);
    expect(mine[0].entity.value[A]).toEqual(on('2026-12-14T10:00:00Z'));
  });

  it('merges a pulled row per key: a newer un-skip wins, a local-only mark survives', () => {
    const data = { ...emptyData(), skippedEvents: { [A]: on('2026-12-14T10:00:00Z'), [B]: on('2026-12-14T10:00:00Z') } };
    applyRemoteEntity(data, { _kind: 'singleton', _key: 'skippedEvents', value: { [A]: off('2026-12-14T11:00:00Z') } });
    expect(data.skippedEvents[A]).toEqual(off('2026-12-14T11:00:00Z'));
    expect(data.skippedEvents[B]).toEqual(on('2026-12-14T10:00:00Z'));
  });

  it('an older pulled mark does not undo a newer local one', () => {
    const data = { ...emptyData(), skippedEvents: { [A]: off('2026-12-14T12:00:00Z') } };
    applyRemoteEntity(data, { _kind: 'singleton', _key: 'skippedEvents', value: { [A]: on('2026-12-14T10:00:00Z') } });
    expect(data.skippedEvents[A]).toEqual(off('2026-12-14T12:00:00Z'));
  });
});

describe('file tier: mergeSyncData wrapper routes skippedEvents', () => {
  it('merges per key across devices and flags both sides for the heal', () => {
    const deviceA = { ...emptyData(), skippedEvents: { [A]: on('2026-12-14T10:00:00Z') } };
    const deviceB = { ...emptyData(), skippedEvents: { [B]: on('2026-12-14T10:00:00Z') } };
    const { data, localChanged, remoteChanged } = mergeSyncData(deviceA, deviceB);
    expect(Object.keys(data.skippedEvents).sort()).toEqual([A, B].sort());
    expect(localChanged).toBe(true);
    expect(remoteChanged).toBe(true);
  });

  it('keeps local marks when the remote file was written by a client without the slice', () => {
    const local = { ...emptyData(), skippedEvents: { [A]: on('2026-12-14T10:00:00Z') } };
    const { data, remoteChanged } = mergeSyncData(local, emptyData());
    expect(data.skippedEvents[A]).toEqual(on('2026-12-14T10:00:00Z'));
    expect(remoteChanged).toBe(true);
  });

  it('identical maps raise no change flags from this slice', () => {
    const map = { [A]: on('2026-12-14T10:00:00Z') };
    const { localChanged, remoteChanged } = mergeSyncData(
      { ...emptyData(), skippedEvents: { ...map } }, { ...emptyData(), skippedEvents: { ...map } },
    );
    expect(localChanged).toBe(false);
    expect(remoteChanged).toBe(false);
  });
});
