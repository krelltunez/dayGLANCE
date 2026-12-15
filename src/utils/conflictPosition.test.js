import { describe, it, expect } from 'vitest';
import { calculateConflictPosition, isCalendarEvent, EVENT_RAIL_REM } from './conflictPosition.js';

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
