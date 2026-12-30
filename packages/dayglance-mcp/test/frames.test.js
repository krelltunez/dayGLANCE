// @vitest-environment node
// Frames on the read surface: frame objects, their free slots, the consent
// tier, owner scoping, and their place in the get_day envelope. Which frames
// apply to a date is agenda-core's (packages/agenda-core/src/frameInstances.test.js).
import { describe, it, expect } from 'vitest';
import { frameInstancesForDate, isOwnedBy, isTaskVisibleForUser } from '@glance-apps/agenda-core';
import { FRAME_ID_PREFIX, frameWireId, toFrameObject, buildFrames } from '../src/frames.js';
import { buildDayBlocks } from '../src/readModel.js';
import { buildMcpReadState } from '../src/readState.js';
import { handleMcpRequest } from '../src/model.js';

// 2026-09-19 is a Saturday (day 6); 2026-09-21 a Monday (day 1).
const SAT = '2026-09-19';
const MON = '2026-09-21';

const F = (over = {}) => ({
  id: 'f1', label: 'Deep work', enabled: true, days: [1, 2, 3, 4, 5],
  start: '09:00', end: '12:00', color: 'blue',
  tagAffinity: ['#writing'], energyLevel: 'high', bufferMinutes: 5, ...over,
});

const T = (over = {}) => ({
  id: 't1', title: 'Task', date: MON, startTime: '10:00', duration: 60, isAllDay: false, ...over,
});

const R = (over = {}) => ({
  id: 'r1', name: 'Morning pages', startTime: '09:30', duration: 30, isAllDay: false, ...over,
});

const state = (over = {}) => ({
  frames: [F()], tasks: [], recurringTasks: [],
  routines: [], routinesDate: MON, routineCompletions: {}, routinesEnabled: true,
  todayDate: MON, nowMinutes: 0, ...over,
});

describe('frame objects', () => {
  it('namespaces the id by frame AND date', () => {
    // A frame recurs, so the id has to say which instance this is.
    expect(frameWireId('f1', MON)).toBe('frame-f1-2026-09-21');
    expect(frameWireId('f1', MON).startsWith(FRAME_ID_PREFIX)).toBe(true);
  });

  it('carries affinity, energy, buffer and the free slots', () => {
    const [inst] = frameInstancesForDate([F()], MON);
    expect(toFrameObject(inst, [{ start: '09:00', end: '12:00', minutes: 180 }])).toEqual({
      id: 'frame-f1-2026-09-21',
      type: 'frame',
      label: 'Deep work',
      date: MON,
      start: '09:00',
      end: '12:00',
      energy_level: 'high',
      buffer_minutes: 5,
      busy: false,
      tag_affinity: ['#writing'],
      available_minutes: 180,
      available_slots: [{ start: '09:00', end: '12:00', minutes: 180 }],
      read_only: true,
    });
  });

  it('sums available_minutes across split slots', () => {
    const [inst] = frameInstancesForDate([F()], MON);
    const obj = toFrameObject(inst, [
      { start: '09:00', end: '10:00', minutes: 60 },
      { start: '11:00', end: '12:00', minutes: 60 },
    ]);
    expect(obj.available_minutes).toBe(120);
  });
});

describe('buildFrames availability', () => {
  it('reports the whole frame free on an empty day', () => {
    const [f] = buildFrames(state(), MON);
    expect(f.available_minutes).toBe(180);
  });

  it('subtracts a task, with the frame buffer applied', () => {
    // 10:00-11:00 task, 5-minute buffer: free is 09:00-09:55 and 11:05-12:00.
    const [f] = buildFrames(state({ tasks: [T()] }), MON);
    expect(f.available_slots).toEqual([
      { start: '09:00', end: '09:55', minutes: 55 },
      { start: '11:05', end: '12:00', minutes: 55 },
    ]);
  });

  it('subtracts a ROUTINE, which is the whole point of the occupancy work', () => {
    const [f] = buildFrames(state({ routines: [R()] }), MON);
    expect(f.available_minutes).toBeLessThan(180);
    expect(f.available_slots.some((s) => s.start === '09:00' && s.end === '09:25')).toBe(true);
  });

  it('clips today to the current minute', () => {
    const [f] = buildFrames(state({ nowMinutes: 10 * 60 + 30 }), MON);
    expect(f.available_slots).toEqual([{ start: '10:30', end: '12:00', minutes: 90 }]);
  });

  it('reports a past date as fully spent', () => {
    const [f] = buildFrames(state({ todayDate: '2026-09-22' }), MON);
    expect(f.available_minutes).toBe(0);
  });

  it('does not clip a future date', () => {
    const [f] = buildFrames(state({ todayDate: '2026-09-20', nowMinutes: 23 * 60 }), MON);
    expect(f.available_minutes).toBe(180);
  });

  it('says a busy frame is busy and offers nothing in it, nor in what it overlaps', () => {
    const job = F({ id: 'job', label: 'Office', start: '11:00', end: '17:00', busy: true });
    const [open, busy] = buildFrames(state({ frames: [F(), job] }), MON);
    expect(busy).toMatchObject({ label: 'Office', busy: true, available_minutes: 0, available_slots: [] });
    expect(open.busy).toBe(false);
    expect(open.available_slots).toEqual([{ start: '09:00', end: '10:55', minutes: 115 }]);
  });

  it('ignores tasks on other dates', () => {
    const [f] = buildFrames(state({ tasks: [T({ date: '2026-09-22' })] }), MON);
    expect(f.available_minutes).toBe(180);
  });

  it('returns [] for a date with no frames and for a missing date', () => {
    expect(buildFrames(state(), SAT)).toEqual([]);
    expect(buildFrames(state(), undefined)).toEqual([]);
    expect(buildFrames(undefined, MON)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Availability must not leak calendar data the user declined to share.
// ---------------------------------------------------------------------------
describe('device calendar events follow the consent tier', () => {
  const nativeDay = state({ tasks: [T({ id: 'n1', _native: true, startTime: '10:00', duration: 60 })] });

  it('ignores _native events without the calendar tier', () => {
    // Counting them would shrink available_minutes around meetings the caller
    // cannot see, letting it infer both their existence and their span by
    // comparing free time against the blocks it IS allowed to read.
    const [f] = buildFrames(nativeDay, MON, { includeNative: false });
    expect(f.available_minutes).toBe(180);
  });

  it('counts _native events under the calendar tier', () => {
    const [f] = buildFrames(nativeDay, MON, { includeNative: true });
    expect(f.available_minutes).toBeLessThan(180);
  });

  it('matches what get_day reports for the same tier', () => {
    // The invariant: availability describes exactly the data the tier
    // permits, so free time and visible blocks never tell different stories.
    const withoutTier = buildDayBlocks(nativeDay, { date: MON });
    expect(withoutTier.blocks.some((b) => b.type === 'device_calendar_event')).toBe(false);
    expect(withoutTier.frames[0].available_minutes).toBe(180);

    const withTier = buildDayBlocks(nativeDay, { date: MON, include_native: true });
    expect(withTier.blocks.some((b) => b.type === 'device_calendar_event')).toBe(true);
    expect(withTier.frames[0].available_minutes).toBeLessThan(180);
  });
});

// ---------------------------------------------------------------------------
// Same leak as routines, same shape of defence.
// ---------------------------------------------------------------------------
describe('frame ownership is scoped BEFORE the read model', () => {
  // buildMcpReadState does the scoping (readState.test.js pins it); these
  // pin why it has to.
  const mine = F({ id: 'mine', label: 'My frame', ownerSyncId: 'user-me' });
  const theirs = F({ id: 'theirs', label: 'Their frame', ownerSyncId: 'user-other' });

  // The real predicates, in multi-user mode as user-me.
  const ownedBy = (item, syncId) => isOwnedBy(item, true, 'user-me', syncId);
  const isVisibleForUser = (t) => isTaskVisibleForUser(t, true, 'user-me');

  it('does not surface a frame owned by another user', () => {
    const scoped = [mine, theirs].filter((f) => ownedBy(f, 'user-me'));
    expect(buildFrames(state({ frames: scoped }), MON).map((f) => f.label)).toEqual(['My frame']);
  });

  it('proves isVisibleForUser cannot do this job for frames either', () => {
    // Frames carry ownerSyncId, not assignedUserSyncIds, so the predicate
    // every other slice uses admits BOTH.
    expect([mine, theirs].filter(isVisibleForUser)).toHaveLength(2);
    expect([mine, theirs].filter((f) => ownedBy(f, 'user-me'))).toHaveLength(1);
  });
});

// Frame sets (#2305): a frame in a set is reported only on the dates its set
// is active, so the read surface matches the timeline. History is kept: a set
// switched off from a date still reports its frames before it.
describe('frame sets on the read surface', () => {
  const work = { id: 'work', name: 'Work', periods: [{ from: null, until: '2026-09-20' }] };
  const frames = [F({ id: 'desk', setId: 'work' }), F({ id: 'free', start: '13:00', end: '14:00' })];

  it('reports a set\'s frames only on the dates the set is active', () => {
    expect(buildFrames(state({ frames, frameSets: [work] }), MON).map((f) => f.id)).toEqual(['frame-free-2026-09-21']);
    expect(buildFrames(state({ frames, frameSets: [work] }), '2026-09-14').map((f) => f.id))
      .toEqual(['frame-desk-2026-09-14', 'frame-free-2026-09-14']);
  });

  it('reports a frame whose set it does not know, as the app shows it', () => {
    expect(buildFrames(state({ frames }), MON).map((f) => f.id)).toEqual(['frame-desk-2026-09-21', 'frame-free-2026-09-21']);
  });

  it('reaches get_day through buildMcpReadState from the payload slice', () => {
    const s = buildMcpReadState({ gtdFrames: frames, frameSets: [work], tasks: [], recurringTasks: [], unscheduledTasks: [] }, { now: new Date(2026, 8, 21, 8, 0) });
    expect(s.frameSets).toEqual([work]);
    const r = handleMcpRequest(s, { method: 'get_day', params: { date: MON } });
    expect(r.data.frames.map((f) => f.id)).toEqual(['frame-free-2026-09-21']);
  });
});

describe('frames in the get_day envelope', () => {
  it('rides alongside blocks rather than inside them', () => {
    const day = buildDayBlocks(state({ tasks: [T()] }), { date: MON });
    // A frame is a window, not work. Existing callers iterating `blocks` must
    // not start seeing them.
    expect(day.blocks.every((b) => b.type !== 'frame')).toBe(true);
    expect(day.frames.map((f) => f.type)).toEqual(['frame']);
  });

  it('is present and empty on a day with no frames', () => {
    // An absent key and an empty array read differently to a model: absent
    // invites "frames are unsupported", empty says "none today".
    expect(buildDayBlocks(state(), { date: SAT }).frames).toEqual([]);
  });
});

// #2554: a calendar event the user marked as skipped stays on the day and
// holds no time.
describe('an event the user skipped', () => {
  const at = '2026-09-20T08:00:00.000Z';
  const SUN = '2026-09-20';
  const E = (over = {}) => T({ id: 'e1', title: 'Standup', imported: true, ...over });
  const mark = (key, skipped = true) => ({ [key]: { skipped, at } });
  const read = (over, params = {}) => {
    const day = buildDayBlocks(state({ frames: [F({ bufferMinutes: 0 })], ...over }), { date: MON, ...params });
    return { skipped: day.blocks.filter((b) => b.skipped).map((b) => b.id), minutes: day.frames[0].available_minutes, blocks: day.blocks };
  };

  it('is marked on its block, and leaves its time free in a frame', () => {
    const tasks = [E(), T({ id: 't1', title: 'Standup', startTime: '11:00', duration: 30 })];
    expect(read({ tasks })).toMatchObject({ skipped: [], minutes: 90 });
    const r = read({ tasks, skippedEvents: mark(`${MON}|10:00|Standup`) });
    expect(r).toMatchObject({ skipped: ['e1'], minutes: 150 });
    // Omitted, not false, on every other block.
    expect(r.blocks.find((b) => b.id === 't1')).not.toHaveProperty('skipped');
  });

  it('is only ever a calendar event, and not one since un-skipped', () => {
    const skippedEvents = mark(`${MON}|10:00|Standup`);
    expect(read({ tasks: [E({ imported: false })], skippedEvents })).toMatchObject({ skipped: [], minutes: 120 });
    expect(read({ tasks: [E({ isTaskCalendar: true })], skippedEvents })).toMatchObject({ skipped: [], minutes: 120 });
    expect(read({ tasks: [E()], skippedEvents: mark(`${MON}|10:00|Standup`, false) })).toMatchObject({ skipped: [], minutes: 120 });
  });

  it('is this member\'s mark under multi-user, never another\'s', () => {
    const base = { tasks: [E()], multiUserEnabled: true, userSyncId: 'u-me' };
    expect(read({ ...base, skippedEvents: mark(`${MON}|10:00|Standup|@u-me`) })).toMatchObject({ skipped: ['e1'], minutes: 180 });
    expect(read({ ...base, skippedEvents: mark(`${MON}|10:00|Standup|@u-other`) })).toMatchObject({ skipped: [], minutes: 120 });
  });

  it('is free after midnight too, and its continuation says it is skipped', () => {
    const tasks = [E({ id: 'gig', title: 'Gig', date: SUN, startTime: '23:00', duration: 120 })];
    const frames = [F({ bufferMinutes: 0, start: '00:00', end: '03:00' })];
    expect(read({ tasks, frames })).toMatchObject({ skipped: [], minutes: 120 });
    const r = read({ tasks, frames, skippedEvents: mark(`${SUN}|23:00|Gig`) });
    expect(r).toMatchObject({ skipped: ['gig'], minutes: 180 });
    expect(r.blocks[0].continues_from).toBe(SUN);
  });

  it('a skipped device event shows nothing without the calendar tier', () => {
    const over = { tasks: [E({ _native: true })], skippedEvents: mark(`${MON}|10:00|Standup`) };
    expect(read(over).blocks).toEqual([]);
    expect(read(over, { include_native: true })).toMatchObject({ skipped: ['e1'], minutes: 180 });
  });
});
