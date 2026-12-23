import { describe, it, expect } from 'vitest';
import { focusBlockAt, focusModeAvailableAt, isRunningAt, refreshFocusBlock } from './focusBlock.js';

// Characterization: the rule App.jsx's focusModeAvailable and
// computeFocusBlockTasks each carried inline before the move.

const t = (id, startTime, duration, extra = {}) => ({ id, title: id, startTime, duration, ...extra });
const at = (hh, mm = 0) => hh * 60 + mm;
const ids = (block) => (block ? block.tasks.map((x) => x.id) : null);

describe('focusBlockAt', () => {
  it('is null when nothing is in progress', () => {
    expect(focusBlockAt([t('a', '09:00', 60)], at(11))).toBeNull();
    expect(focusBlockAt([], at(11))).toBeNull();
    expect(focusBlockAt(undefined, at(11))).toBeNull();
  });

  it('holds the task in progress, from its start to its end', () => {
    expect(focusBlockAt([t('a', '09:00', 60)], at(9, 30))).toEqual({ tasks: [t('a', '09:00', 60)], start: at(9), end: at(10) });
  });

  it('runs on through back-to-back and overlapping tasks, in start order', () => {
    const day = [t('c', '10:30', 30), t('a', '09:00', 60), t('b', '10:00', 30), t('later', '12:00', 30)];
    const block = focusBlockAt(day, at(9, 15));
    expect(ids(block)).toEqual(['a', 'b', 'c']);
    expect(block.end).toBe(at(11));
  });

  it('leaves out completed, all-day and untimed tasks', () => {
    const day = [
      t('a', '09:00', 60),
      t('done', '10:00', 60, { completed: true }),
      t('allday', '09:00', 60, { isAllDay: true }),
      t('untimed', null, 60),
    ];
    const block = focusBlockAt(day, at(9, 30));
    expect(ids(block)).toEqual(['a']);
    expect(block.end).toBe(at(10));
  });

  it('takes a task that started before the block yet overlaps it', () => {
    const day = [t('long', '08:00', 180), t('short', '09:00', 30)];
    expect(ids(focusBlockAt(day, at(9, 10)))).toEqual(['long', 'short']);
  });
});

describe('focusModeAvailableAt', () => {
  it('is offered while something is in progress, however little is left (#2629)', () => {
    const day = [t('a', '09:00', 60)];
    expect(focusModeAvailableAt(day, at(9, 15))).toBe(true);
    expect(focusModeAvailableAt(day, at(9, 59))).toBe(true);
    expect(focusModeAvailableAt(day, at(10))).toBe(false);
    expect(focusModeAvailableAt([], at(9))).toBe(false);
  });

  it('is offered on the second of two short tasks, the first completed late', () => {
    const day = [t('a', '09:00', 60, { completed: true }), t('b', '10:00', 30)];
    expect(ids(focusBlockAt(day, at(10, 10)))).toEqual(['b']);
  });
});

describe('after Complete (#2629)', () => {
  const done = { completed: true };
  it('goes on to the open work that follows', () => {
    const day = [t('past', '09:00', 15), t('a', '09:00', 60, done), t('b', '10:00', 30)];
    expect(ids(focusBlockAt(day, at(9, 50)))).toEqual(['b']);
  });
  it('offers the completed task again when nothing follows, without marking the task itself', () => {
    const a = t('a', '09:00', 60, done);
    expect(focusBlockAt([a, t('later', '12:00', 30)], at(9, 50)).tasks).toEqual([{ ...a, refocused: true }]);
    expect(a.refocused).toBeUndefined();
  });
});

describe('refreshFocusBlock', () => {
  it('a finished task in progress does not join a session that still has work', () => {
    const a = t('a', '09:00', 60);
    expect(refreshFocusBlock([a], () => a, [t('x', '09:00', 60, { completed: true, refocused: true })])).toEqual([a]);
  });
  it('keeps the mark while the task is still completed, and drops it once it is open', () => {
    const old = t('a', '09:00', 60, { completed: true, refocused: true });
    expect(refreshFocusBlock([old], () => t('a', '09:00', 60, { completed: true }), [])[0].refocused).toBe(true);
    expect(refreshFocusBlock([old], () => t('a', '09:00', 60), [])[0].refocused).toBeUndefined();
  });
});

describe('isRunningAt', () => {
  it('counts the first minute and not the end, and never an all-day task', () => {
    expect([at(8, 59), at(9), at(9, 59), at(10)].map(n => isRunningAt(t('a', '09:00', 60), n))).toEqual([false, true, true, false]);
    expect(isRunningAt(t('a', '09:00', 60, { isAllDay: true }), at(9))).toBe(false);
  });
});
