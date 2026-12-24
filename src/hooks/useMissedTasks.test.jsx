import { act, create } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { MISSED_TASKS_STORAGE_KEY } from '@glance-apps/dayglance-vault';
import { missedRowsReader } from '@glance-apps/jobo-core';

const schedulePush = vi.hoisted(() => vi.fn());
vi.mock('../sync/dirtyTracker.js', () => ({ schedulePush }));

import useMissedLog from './useMissedLog.js';
import useMissedTasks from './useMissedTasks.js';
import useRecycleBin from './useRecycleBin.js';
import useUndo from './useUndo.js';
import { mergeSyncData } from '../mergeSync.js';
import { applyRemoteEntity, shredState } from '@glance-apps/dayglance-vault';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// The app around the record, on real React and with the real hooks: Log as
// missed, the undo history, the Recycle Bin and the slice. What the day would
// show is read with the views' own reader.
const NOW = new Date('2026-12-10T09:00:00.000Z');
const DAY = '2026-12-08';
const call = {
  id: 'c1', title: 'Call the bank #home', date: DAY, startTime: '14:00', duration: 15, color: 'bg-blue-600',
  projectId: 'p1', notes: 'ask about fees', lastModified: '2026-12-08T10:00:00.000Z',
};
const t = (key) => key;

let disk;
const storage = () => ({ getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, String(v)), removeItem: (k) => disk.delete(k) });

function device({ tasks = [], inbox = [], tidy = true } = {}) {
  let app;
  function App() {
    const [list, setTasks] = useState(tasks);
    const [unscheduledTasks, setUnscheduledTasks] = useState(inbox);
    const [recycleBin, setRecycleBin] = useState([]);
    const [recurringTasks, setRecurringTasks] = useState([]);
    const [dailyNotes, setDailyNotes] = useState({});
    const missed = useMissedTasks({ tasks: list, unscheduledTasks, recycleBin, tidy });
    const state = { tasks: list, unscheduledTasks, recycleBin, recurringTasks, setTasks, setUnscheduledTasks, setRecycleBin, setRecurringTasks };
    const undo = useUndo({ ...state, playUISound: () => {}, t });
    const log = useMissedLog({
      ...state, dailyNotes, setDailyNotes, dataLoaded: true, obsidianConfig: { enabled: false }, dailyNoteTemplate: '',
      projects: [], pushUndoAction: undo.pushUndoAction, setUndoToast: undo.setUndoToast, playUISound: () => {}, t,
      recordMiss: missed.recordMiss, removeMiss: missed.removeMiss, notesSyncable: () => true,
    });
    const bin = useRecycleBin({ ...state, pushUndo: undo.pushUndo, playUISound: () => {} });
    app = { ...state, ...missed, undo, log, bin };
    return null;
  }
  let root;
  act(() => { root = create(<App />); });
  const run = async (fn) => { await act(async () => { await fn(app); }); };
  const day = (date = DAY) => missedRowsReader(app)(date).map((row) => row.title);
  return { run, day, get app() { return app; }, close: () => act(() => root.unmount()) };
}
const later = () => vi.setSystemTime(new Date(Date.now() + 60000));

beforeEach(() => {
  disk = new Map();
  vi.stubGlobal('localStorage', storage());
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  schedulePush.mockClear();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('a one-off task logged as missed', () => {
  it('leaves its plan and reason on its day, stored and pushed; the record is no copy of the task', async () => {
    const d = device({ tasks: [call] });
    await d.run((a) => a.log.logMissed(call, 'no time'));
    expect(d.app.tasks).toEqual([]);
    expect(d.day()).toEqual([call.title]);
    const [row] = Object.values(JSON.parse(disk.get(MISSED_TASKS_STORAGE_KEY)));
    expect(row).toEqual({
      taskId: 'c1', date: DAY, title: call.title, color: 'bg-blue-600', projectId: 'p1', reason: 'no time',
      plan: { startTime: '14:00', duration: 15, isAllDay: false }, at: d.app.recycleBin[0].deletedAt, updatedAt: d.app.recycleBin[0].deletedAt,
    });
    expect(schedulePush).toHaveBeenCalled();
    d.close();
  });

  it('Undo takes it off the day, Redo puts it back', async () => {
    const d = device({ tasks: [call] });
    await d.run((a) => a.log.logMissed(call, 'no time'));
    later();
    await d.run((a) => a.undo.performUndo());
    expect([d.app.tasks.length, d.day()]).toEqual([1, []]);
    later();
    await d.run((a) => a.undo.performRedo());
    expect([d.app.tasks.length, d.day()]).toEqual([0, [call.title]]);
    d.close();
  });

  it('Undo removes the record though the task was last edited on a device whose clock runs ahead', async () => {
    // The record is stamped after that edit, and so after this Undo.
    const d = device({ tasks: [{ ...call, lastModified: '2026-12-10T12:00:00.000Z' }] });
    await d.run((a) => a.log.logMissed(call, 'no time'));
    later();
    await d.run((a) => a.undo.performUndo());
    // MUTATION: left to the overtaken rule alone, the row outlives the Undo.
    expect(Object.values(d.app.missedTasks)[0].deleted).toBe(true);
    d.close();
  });

  it('an Inbox task past its deadline is an all-day miss on that day', async () => {
    const tax = { id: 'i1', title: 'Tax', deadline: DAY, startTime: '10:00', duration: 30 };
    const d = device({ inbox: [tax] });
    await d.run((a) => a.log.logMissed(tax, ''));
    expect(missedRowsReader(d.app)(DAY)[0]).toMatchObject({ title: 'Tax', isAllDay: true, startTime: null, fromInbox: true });
    d.close();
  });

  it('Restore from the bin removes it; undoing that Restore brings it back with its reason', async () => {
    const d = device({ tasks: [call] });
    await d.run((a) => a.log.logMissed(call, 'no time'));
    later();
    await d.run((a) => a.bin.undeleteTask('c1'));
    expect(Object.values(d.app.missedTasks)[0].deleted).toBe(true);
    later();
    await d.run((a) => a.undo.performUndo());
    expect(d.app.recycleBin).toHaveLength(1);
    expect(missedRowsReader(d.app)(DAY)[0]).toMatchObject({ title: call.title, missedReason: 'no time' });
    d.close();
  });

  it('restored, then simply deleted, does not show the old miss again', async () => {
    const d = device({ tasks: [call] });
    await d.run((a) => a.log.logMissed(call, 'no time'));
    later();
    await d.run((a) => a.bin.undeleteTask('c1'));
    later();
    // MUTATION: with the row only hidden, not removed, it is back here.
    await d.run((a) => {
      a.setTasks([]);
      a.setRecycleBin([{ ...call, deletedAt: new Date().toISOString(), lastModified: new Date().toISOString() }]);
    });
    expect(d.day()).toEqual([]);
    d.close();
  });

  it('stays after the bin is emptied', async () => {
    const d = device({ tasks: [call] });
    await d.run((a) => a.log.logMissed(call, 'no time'));
    await d.run((a) => a.bin.confirmEmptyBin());
    expect(d.app.recycleBin).toEqual([]);
    expect(d.day()).toEqual([call.title]);
    d.close();
  });

  it('an instance that may not write on its own hides the overtaken row and removes nothing', async () => {
    const d = device({ tasks: [], tidy: false });
    await d.run((a) => a.recordMiss({ taskId: 'c1', date: DAY, title: 'Call', plan: { startTime: '14:00', duration: 15 }, at: NOW.toISOString() }));
    later();
    await d.run((a) => a.setTasks([{ ...call, lastModified: new Date().toISOString() }]));
    expect(d.day()).toEqual([]);
    expect(Object.values(d.app.missedTasks)[0].deleted).toBeUndefined();
    d.close();
  });
});

describe('the record on another device', () => {
  const data = (missedTasks) => ({
    tasks: [], unscheduledTasks: [], recycleBin: [], recurringTasks: [], completedTaskUids: [], deletedTaskIds: {},
    routineDefinitions: {}, todayRoutines: [], routinesDate: '', minimizedSections: {}, ...(missedTasks ? { missedTasks } : {}),
  });
  const file = (mine, theirs) => mergeSyncData(data(mine), data(theirs)).data.missedTasks;
  const vault = (mine, theirs) => {
    const state = data(mine);
    const rows = shredState(data(theirs)).filter((r) => r.entity._kind === 'singleton' && r.entity._key === 'missedTasks');
    for (const { entity } of rows) applyRemoteEntity(state, entity);
    return state.missedTasks;
  };

  for (const [tier, carry] of [['the file tier', file], ['the vault', vault]]) {
    it(`travels over ${tier}, joins the misses logged there, and so does its removal`, async () => {
      const a = device({ tasks: [call] });
      const other = { ...call, id: 'c2', title: 'Post the parcel' };
      const b = device({ tasks: [other] });
      await a.run((x) => x.log.logMissed(call, 'no time'));
      await b.run((x) => x.log.logMissed(other, ''));
      await b.run((x) => x.applyRemoteMissedTasks(carry(x.missedTasks, a.app.missedTasks)));
      expect(b.day()).toEqual([call.title, other.title]);
      // The tier itself keeps both sides' rows, not only the hook that takes them.
      expect(Object.keys(carry({ [`c9|${DAY}`]: { ...Object.values(a.app.missedTasks)[0], taskId: 'c9' } }, a.app.missedTasks)).sort()).toEqual([`c1|${DAY}`, `c9|${DAY}`]);
      later();
      await a.run((x) => x.undo.performUndo());
      await b.run((x) => x.applyRemoteMissedTasks(carry(x.missedTasks, a.app.missedTasks)));
      expect(b.day()).toEqual([other.title]);
      a.close(); b.close();
    });
  }

  it('is not shown beside a live copy of the task this device has yet to catch up on, nor removed', async () => {
    const a = device({ tasks: [call] });
    const b = device({ tasks: [call] });
    await a.run((x) => x.log.logMissed(call, 'no time'));
    await b.run((x) => x.applyRemoteMissedTasks(a.app.missedTasks));
    expect(b.day()).toEqual([]);
    expect(Object.values(b.app.missedTasks)[0].deleted).toBeUndefined();
    await b.run((x) => x.setTasks([]));
    expect(b.day()).toEqual([call.title]);
    a.close(); b.close();
  });

  it('survives a build that does not know the slice: its file is healed, its silence changes nothing', () => {
    const map = { [`c1|${DAY}`]: { taskId: 'c1', date: DAY, title: 'Call', color: null, projectId: null, plan: { startTime: '14:00', duration: 15, isAllDay: false }, at: NOW.toISOString(), updatedAt: NOW.toISOString() } };
    const merged = mergeSyncData(data(map), data());
    expect(merged.data.missedTasks).toEqual(map);
    expect(merged.remoteChanged).toBe(true);
    const same = mergeSyncData(data(map), data(structuredClone(map)));
    expect([same.localChanged, same.remoteChanged]).toEqual([false, false]);
    expect(vault(map)).toEqual(map);
  });
});
