import { describe, it, expect } from 'vitest';
import {
  calculateConflictPosition, isCalendarEvent, EVENT_RAIL_REM, laneCapacity, laneOverflows, MIN_LANE_PX, MIN_CHIP_LANE_PX, overflowAsRow,
} from './conflictPosition.js';

// Where a card sits across its timeline column. Tasks split among tasks,
// imported calendar events among events (#2522), and the two layers never
// split against each other: where a task overlaps an event, the event is a
// rail at the left edge and the task starts after it (#2554).

const task = (id, startTime, duration, over = {}) => ({ id, title: id, startTime, duration, ...over });
const event = (id, startTime, duration, over = {}) => task(id, startTime, duration, { imported: true, ...over });
const FULL = { left: 2, right: 2, width: null, totalColumns: 1 };
const column = (lane, of) => ({
  left: `calc(${(100 / of) * lane}% + 0.125rem)`,
  right: 'auto',
  width: `calc(${100 / of}% - 0.25rem)`,
  totalColumns: of,
});
const rail = (lane, of) => ({
  left: `calc(${lane * EVENT_RAIL_REM}rem + 0.125rem)`,
  right: 'auto',
  width: `calc(${EVENT_RAIL_REM}rem - 0.25rem)`,
  totalColumns: of,
  rail: true,
});
// A task after `rails` rail lanes: full width of what is left, or one lane of it.
const afterRails = (rails, lane = 0, of = 1) => (of === 1
  ? { left: `calc(${rails * EVENT_RAIL_REM}rem + 2px)`, right: 2, width: null, totalColumns: 1 }
  : {
    left: `calc(${rails * EVENT_RAIL_REM}rem + (100% - ${rails * EVENT_RAIL_REM}rem) / ${of} * ${lane} + 0.125rem)`,
    right: 'auto',
    width: `calc((100% - ${rails * EVENT_RAIL_REM}rem) / ${of} - 0.25rem)`,
    totalColumns: of,
  });
const place = (rows) => Object.fromEntries(rows.map((r) => [r.id, calculateConflictPosition(r, rows)]));

describe('isCalendarEvent', () => {
  it('is an imported row that is not a task-calendar item', () => {
    expect(isCalendarEvent(event('e', '10:00', 60))).toBe(true);
    expect(isCalendarEvent(event('t', '10:00', 60, { isTaskCalendar: true }))).toBe(false);
    expect(isCalendarEvent(task('t', '10:00', 60))).toBe(false);
  });
});

describe('calculateConflictPosition', () => {
  it('splits two overlapping tasks', () => {
    expect(place([task('a', '10:00', 60), task('b', '10:30', 60)])).toEqual({ a: column(0, 2), b: column(1, 2) });
  });

  it('splits overlapping events from two calendars (#2522)', () => {
    // The report: VR 14:30-16:00 and AI 16:30-18:00 in one calendar,
    // Zukunftschancen 16:00-17:00 and a second event under AI in the other.
    const rows = [
      event('vr', '14:30', 90, { calendarId: 'blue' }),
      event('zukunft', '16:00', 60, { calendarId: 'yellow' }),
      event('ai', '16:30', 90, { calendarId: 'blue' }),
      event('hidden', '17:00', 90, { calendarId: 'yellow' }),
    ];
    expect(place(rows)).toEqual({
      vr: FULL, // touches Zukunftschancen at 16:00, does not overlap it
      zukunft: column(0, 2),
      ai: column(1, 2),
      hidden: column(0, 2), // takes the column Zukunftschancen freed at 17:00
    });
  });

  // #2554: a task kept over an event covered it whole, title included.
  it('draws an event a task overlaps as a rail, and the task after it', () => {
    expect(place([event('polnisch', '08:30', 90), task('write', '08:30', 60)]))
      .toEqual({ polnisch: rail(0, 1), write: afterRails(1) });
  });

  it('starts every task of the cluster after the rail, so none covers another', () => {
    const rows = [event('meeting', '10:00', 60), task('a', '10:00', 60), task('b', '10:30', 60)];
    expect(place(rows)).toEqual({ meeting: rail(0, 1), a: afterRails(1, 0, 2), b: afterRails(1, 1, 2) });
  });

  it('gives overlapping events a rail each, and the task starts after both', () => {
    const rows = [task('a', '10:00', 60), event('meeting', '10:00', 60), event('call', '10:15', 30)];
    expect(place(rows)).toEqual({ a: afterRails(2), meeting: rail(0, 2), call: rail(1, 2) });
  });

  it('a task that only touches an event leaves it whole', () => {
    // Half-open spans: 09:00-10:00 and 10:00-11:00 meet, they do not overlap.
    const rows = [event('meeting', '09:00', 60), task('a', '10:00', 60)];
    expect(place(rows)).toEqual({ meeting: FULL, a: FULL });
  });

  it('only the events and tasks that meet change: a later cluster keeps the whole column', () => {
    const rows = [
      event('morning', '09:00', 60), task('a', '09:00', 30),
      event('afternoon', '14:00', 60), event('call', '14:30', 60),
      task('b', '17:00', 60),
    ];
    expect(place(rows)).toEqual({
      morning: rail(0, 1), a: afterRails(1),
      afternoon: column(0, 2), call: column(1, 2),
      b: FULL,
    });
  });

  it('an event cluster is railed whole when one of its events meets a task', () => {
    // The call overlaps the task; the meeting overlaps only the call, and
    // takes its rail lane so the two never cover each other.
    const rows = [event('meeting', '10:00', 120), event('call', '11:00', 60), task('a', '11:30', 60)];
    expect(place(rows)).toEqual({ meeting: rail(0, 2), call: rail(1, 2), a: afterRails(2) });
  });

  it('packs task-calendar items with the tasks, not with the events', () => {
    const rows = [task('a', '10:00', 60), event('todo', '10:00', 60, { isTaskCalendar: true }), event('meeting', '10:00', 60)];
    expect(place(rows)).toEqual({ a: afterRails(1, 0, 2), todo: afterRails(1, 1, 2), meeting: rail(0, 1) });
  });

  it('an event with no length is a moment, never a rail', () => {
    const rows = [event('reminder', '10:00', 0), task('a', '09:30', 60)];
    expect(place(rows)).toEqual({ reminder: FULL, a: FULL });
  });

  it('places an event continued from the night before beside this date\'s events', () => {
    // A continuation arrives as a layout row from 00:00 (continuationLayoutRow).
    const rows = [event('overnight', '00:00', 120), event('early', '01:00', 60)];
    expect(place(rows)).toEqual({ overnight: column(0, 2), early: column(1, 2) });
  });

  it('is full width for a card not among the rows', () => {
    expect(calculateConflictPosition(event('x', '10:00', 60), [event('y', '10:00', 60)])).toEqual(FULL);
  });
});

// A column holds only so many lanes (#2598): past them, the rest are one "+N".
describe('laneCapacity', () => {
  it('is the lanes of MIN_LANE_PX the width holds, at least two', () => {
    expect(laneCapacity(MIN_LANE_PX * 4)).toBe(4);
    expect(laneCapacity(MIN_LANE_PX * 4 - 1)).toBe(3);
    expect(laneCapacity(MIN_LANE_PX)).toBe(2);
    expect(laneCapacity(40)).toBe(2);
  });
  it('takes a view\'s own narrowest lane: WEEK\'s chips are a title only', () => {
    expect(laneCapacity(MIN_CHIP_LANE_PX * 3, MIN_CHIP_LANE_PX)).toBe(3);
    expect(laneCapacity(MIN_CHIP_LANE_PX * 3)).toBe(2);
  });
  it('sets no limit while the width is not known', () => {
    expect(laneCapacity(0)).toBe(Infinity);
    expect(laneCapacity(undefined)).toBe(Infinity);
    expect(laneCapacity(NaN)).toBe(Infinity);
  });
});

describe('lane overflow', () => {
  const placeIn = (rows, maxLanes) => Object.fromEntries(rows.map((r) => [r.id, calculateConflictPosition(r, rows, { maxLanes })]));
  const HIDDEN = { ...FULL, hidden: true };
  // Five tasks at once, as in #2598's screenshot.
  const five = ['a', 'b', 'c', 'd', 'e'].map((id) => task(id, '10:00', 60));

  it('changes nothing while the lanes fit, or with no limit', () => {
    expect(placeIn(five, 5)).toEqual(place(five));
    expect(placeIn(five, undefined)).toEqual(place(five));
    expect(laneOverflows(five, { maxLanes: 5 })).toEqual([]);
    expect(laneOverflows(five, {})).toEqual([]);
  });

  it('keeps the first lanes as cards and gives the last slot to the rest', () => {
    const got = placeIn(five, 3);
    expect(got.a).toEqual(column(0, 3));
    expect(got.b).toEqual(column(1, 3));
    expect(got.c).toEqual(HIDDEN);
    expect(got.d).toEqual(HIDDEN);
    expect(got.e).toEqual(HIDDEN);
    expect(laneOverflows(five, { maxLanes: 3 })).toEqual([
      { key: 'tasks-0-600', startMin: 600, endMin: 660, rows: [five[2], five[3], five[4]], position: column(2, 3) },
    ]);
  });

  it('is decided per cluster: a lone task later in the day stays full width', () => {
    const rows = [...five, task('late', '15:00', 30)];
    expect(placeIn(rows, 3).late).toEqual(FULL);
    expect(laneOverflows(rows, { maxLanes: 3 }).map((o) => o.rows.length)).toEqual([3]);
  });

  it('a cluster with the lanes it needs is untouched beside one that overflows', () => {
    const rows = [...five, task('x', '14:00', 60), task('y', '14:00', 60)];
    const got = placeIn(rows, 3);
    expect(got.x).toEqual(column(0, 2));
    expect(got.y).toEqual(column(1, 2));
  });

  it('one "+N" per run of hidden cards that overlap, at that run\'s time', () => {
    // A long task holds lane 0 all morning; two pile-ups beside it.
    const rows = [
      task('long', '08:00', 240),
      task('p1', '08:00', 60), task('p2', '08:00', 60), task('p3', '08:30', 60),
      task('q1', '11:00', 30), task('q2', '11:00', 30), task('q3', '11:00', 30),
    ];
    const got = laneOverflows(rows, { maxLanes: 3 });
    expect(got.map((o) => [o.startMin, o.endMin, o.rows.map((r) => r.id)])).toEqual([
      [480, 570, ['p2', 'p3']],
      [660, 690, ['q2', 'q3']],
    ]);
    const placed = placeIn(rows, 3);
    expect(placed.long).toEqual(column(0, 3));
    expect(placed.p1).toEqual(column(1, 3));
    expect(placed.q1).toEqual(column(1, 3));
    for (const id of ['p2', 'p3', 'q2', 'q3']) expect(placed[id]).toEqual(HIDDEN);
  });

  it('every row is either drawn or listed, never both and never neither', () => {
    const rows = [
      task('long', '08:00', 240),
      task('p1', '08:00', 60), task('p2', '08:00', 60), task('p3', '08:30', 60), task('p4', '09:15', 90),
      event('e1', '13:00', 60), event('e2', '13:00', 60), event('e3', '13:00', 60),
    ];
    for (const maxLanes of [2, 3, 4]) {
      const placed = placeIn(rows, maxLanes);
      const listed = laneOverflows(rows, { maxLanes }).flatMap((o) => o.rows.map((r) => r.id));
      expect(new Set(listed).size).toBe(listed.length);
      for (const r of rows) expect(listed.includes(r.id)).toBe(!!placed[r.id].hidden);
    }
  });

  it('events overflow among events, and the overflow slot comes after a task\'s rails', () => {
    const events = ['e1', 'e2', 'e3'].map((id) => event(id, '13:00', 60));
    expect(placeIn(events, 2).e1).toEqual(column(0, 2));
    expect(placeIn(events, 2).e2).toEqual(HIDDEN);
    expect(laneOverflows(events, { maxLanes: 2 })[0]).toMatchObject({ key: 'events-0-780', position: column(1, 2) });

    // Railed events are a fixed width: they never overflow. The tasks beside
    // them do, after the rail.
    const rows = [event('m', '10:00', 60), ...five];
    const got = placeIn(rows, 3);
    expect(got.m.rail).toBe(true);
    expect(got.a).toEqual(afterRails(1, 0, 3));
    expect(got.c).toEqual(HIDDEN);
    expect(laneOverflows(rows, { maxLanes: 3 })[0].position).toEqual(afterRails(1, 2, 3));
  });

  it('gives an overflow\'s span as a row a view can place', () => {
    expect(overflowAsRow({ startMin: 545, endMin: 600 })).toEqual({ startTime: '09:05', duration: 55 });
  });

  it('reads a limit under two as none', () => {
    expect(placeIn(five, 1)).toEqual(place(five));
    expect(laneOverflows(five, { maxLanes: 1 })).toEqual([]);
  });
});

describe('the end of the last column, under the Add buttons (#2668)', () => {
  const foot = { from: 22 * 60 + 30, to: 23 * 60, rightPx: 84, maxLanes: 2 };
  const row = (id, startTime, duration) => ({ id, startTime, duration });
  const place = (id, rows, options = { maxLanes: 3, foot }) => calculateConflictPosition(rows.find((r) => r.id === id), rows, options);

  it('a card with its title there ends before them', () => {
    expect(place('a', [row('a', '23:00', 30)])).toEqual({ left: 'calc(0rem + 2px)', right: 84, width: null, totalColumns: 1 });
  });
  it('one that only reaches down there, or ends above them, keeps its width', () => {
    for (const r of [row('a', '16:00', 480), row('a', '22:30', 30), row('a', '12:00', 60)]) {
      expect(place('a', [r])).toEqual({ left: 2, right: 2, width: null, totalColumns: 1 });
    }
  });
  it('overlapping cards share what is left, and "+N" takes the rest', () => {
    const two = [row('a', '23:00', 30), row('b', '23:15', 30)];
    expect(place('b', two).width).toBe('calc((100% - 0rem - 84px) / 2 - 0.25rem)');
    const three = [...two, row('c', '23:20', 20)];
    expect(place('c', three).hidden).toBe(true);
    const [more] = laneOverflows(three, { maxLanes: 3, foot });
    expect(more.rows.map((r) => r.id)).toEqual(['b', 'c']);
    expect(more.position.width).toBe('calc((100% - 0rem - 84px) / 2 - 0.25rem)');
    expect(laneOverflows(three, { maxLanes: 3 })).toEqual([]);
  });
});
