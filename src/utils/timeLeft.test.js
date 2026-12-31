import { describe, expect, it, vi } from 'vitest';
import { timeLeft } from './timeLeft.js';

const DAY = '2026-07-02';
const task = (id, startTime, duration, extra) => ({ id, title: id, date: DAY, startTime, duration, completed: false, isAllDay: false, ...extra });
const at = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const read = (row, now, rows = [row], extra) => timeLeft(row, { todayStr: DAY, nowMinutes: at(now), todayRows: () => rows, ...extra });

describe('timeLeft (#2696)', () => {
  const report = task('report', '09:30', 90);
  const review = task('review', '11:30', 60);
  const travel = task('travel', '16:00', 60);
  const rows = [report, review, travel];

  it('the running task says what it has left, the next one when it starts, the others nothing', () => {
    expect(read(report, '10:18', rows)).toEqual({ running: true, minutes: 42 });
    expect(read(review, '10:18', rows)).toEqual({ running: false, minutes: 72 });
    expect(read(travel, '10:18', rows)).toBeNull();
  });

  it('the ends are exact: running from its first minute, over at its last', () => {
    expect(read(report, '09:30', rows)).toEqual({ running: true, minutes: 90 });
    expect(read(report, '10:59', rows)).toEqual({ running: true, minutes: 1 });
    expect(read(report, '11:00', rows)).toBeNull();
  });

  it('two that start together are both next, and two that overlap both run', () => {
    const other = task('other', '11:30', 30);
    expect(read(review, '11:00', [...rows, other])).toEqual({ running: false, minutes: 30 });
    expect(read(other, '11:00', [...rows, other])).toEqual({ running: false, minutes: 30 });
    expect(read(other, '11:45', [...rows, other])).toEqual({ running: true, minutes: 15 });
    expect(read(review, '11:45', [...rows, other])).toEqual({ running: true, minutes: 45 });
  });

  it('completed, all-day, missed, undated and unscheduled rows say nothing and are passed over', () => {
    for (const extra of [{ completed: true }, { isAllDay: true }, { missed: true }]) {
      expect(read({ ...report, ...extra }, '10:18')).toBeNull();
      expect(read(travel, '10:18', [{ ...review, ...extra }, travel])).toEqual({ running: false, minutes: 342 });
    }
    expect(read({ ...report, date: null }, '10:18')).toBeNull();
    expect(read({ ...report, startTime: null }, '10:18')).toBeNull();
  });

  it('a skipped event neither runs nor comes next', () => {
    const isEventSkipped = (row) => row.id === 'review';
    expect(read(review, '11:45', rows, { isEventSkipped })).toBeNull();
    expect(read(review, '11:00', rows, { isEventSkipped })).toBeNull();
    expect(read(travel, '11:00', rows, { isEventSkipped })).toEqual({ running: false, minutes: 300 });
  });

  it('counts across midnight to the real end, on either day', () => {
    const night = task('night', '23:00', 120);
    expect(read(night, '23:30')).toEqual({ running: true, minutes: 90 });
    expect(read({ ...night, date: '2026-07-01' }, '00:08')).toEqual({ running: true, minutes: 52 });
    expect(read({ ...night, date: '2026-07-01' }, '01:00')).toBeNull();
  });

  it('another day says nothing', () => {
    expect(read({ ...review, date: '2026-07-03' }, '10:18')).toBeNull();
    expect(read({ ...review, date: '2026-07-01' }, '10:18')).toBeNull();
  });

  it('without a length: half an hour for a task, a moment for an event, as SCHED has it', () => {
    expect(read(task('t', '10:00', undefined), '10:10')).toEqual({ running: true, minutes: 20 });
    expect(read(task('e', '10:00', undefined, { imported: true }), '10:10')).toBeNull();
  });

  it('asks for the day’s rows only for a task still to come', () => {
    const todayRows = vi.fn(() => rows);
    timeLeft(report, { todayStr: DAY, nowMinutes: at('10:18'), todayRows });
    timeLeft({ ...review, date: '2026-07-03' }, { todayStr: DAY, nowMinutes: at('10:18'), todayRows });
    expect(todayRows).not.toHaveBeenCalled();
  });
});
