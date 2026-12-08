import { describe, it, expect } from 'vitest';
import { calculateConflictPosition, isCalendarEvent } from './conflictPosition.js';

// Where a card sits across its timeline column. Tasks split among tasks,
// imported calendar events among events (#2522), and the two layers never
// split against each other.

const task = (id, startTime, duration, over = {}) => ({ id, title: id, startTime, duration, ...over });
const event = (id, startTime, duration, over = {}) => task(id, startTime, duration, { imported: true, ...over });
const FULL = { left: 2, right: 2, width: null, totalColumns: 1 };
const column = (lane, of) => ({
  left: `calc(${(100 / of) * lane}% + 0.125rem)`,
  right: 'auto',
  width: `calc(${100 / of}% - 0.25rem)`,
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

  it('keeps an event that overlaps nothing but tasks full width', () => {
    const rows = [event('meeting', '10:00', 60), task('a', '10:00', 60), task('b', '10:30', 60)];
    expect(place(rows)).toEqual({ meeting: FULL, a: column(0, 2), b: column(1, 2) });
  });

  it('never narrows a task for an event beside it', () => {
    const rows = [task('a', '10:00', 60), event('meeting', '10:00', 60), event('call', '10:15', 30)];
    expect(place(rows)).toEqual({ a: FULL, meeting: column(0, 2), call: column(1, 2) });
  });

  it('packs task-calendar items with the tasks, not with the events', () => {
    const rows = [task('a', '10:00', 60), event('todo', '10:00', 60, { isTaskCalendar: true }), event('meeting', '10:00', 60)];
    expect(place(rows)).toEqual({ a: column(0, 2), todo: column(1, 2), meeting: FULL });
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
