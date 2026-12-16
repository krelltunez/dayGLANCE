import { describe, it, expect } from 'vitest';
import { projectDayProgress, calculateProjectProgress, calculateGoalProgress } from './progress.js';

const DAY = '2026-12-15'; // a Tuesday
const series = (id, extra = {}) => ({
  id, title: id, projectId: 'p1', duration: 30, startTime: '09:00',
  recurrence: { type: 'daily', startDate: '2026-12-01' }, completedDates: [], ...extra,
});

describe('projectDayProgress', () => {
  it('is null when no series of the project occurs that day', () => {
    expect(projectDayProgress('p1', [], DAY)).toBeNull();
    expect(projectDayProgress('p1', [series('a', { projectId: 'p2' })], DAY)).toBeNull();
    expect(projectDayProgress('p1', [series('a', { recurrence: { type: 'daily', startDate: '2026-12-20' } })], DAY)).toBeNull();
  });

  it('weights each occurrence by its duration, like the main bar', () => {
    const tasks = [
      series('duolingo', { duration: 45, completedDates: [DAY] }),
      series('app2', { duration: 20 }),
      series('app3', { duration: 15, completedDates: ['2026-12-14'] }),
    ];
    expect(projectDayProgress('p1', tasks, DAY)).toEqual({
      done: 1, total: 3, doneMinutes: 45, totalMinutes: 80, progress: 45 / 80,
    });
  });

  it('starts again the next day', () => {
    const tasks = [series('a', { completedDates: [DAY] })];
    expect(projectDayProgress('p1', tasks, DAY).done).toBe(1);
    expect(projectDayProgress('p1', tasks, '2026-12-16').done).toBe(0);
  });

  it('counts only series that occur that day: a weekly one on its own day', () => {
    const weekly = series('w', { recurrence: { type: 'weekly', startDate: '2026-12-01', daysOfWeek: [1] } }); // Mondays
    expect(projectDayProgress('p1', [series('a'), weekly], DAY).total).toBe(1);
    expect(projectDayProgress('p1', [series('a'), weekly], '2026-12-14').total).toBe(2);
  });

  it('leaves out a skipped or deleted occurrence and takes an edited one\'s duration', () => {
    const tasks = [
      series('skipped', { exceptions: { [DAY]: { skipped: true } } }),
      series('deleted', { exceptions: { [DAY]: { deleted: true } } }),
      series('longer', { duration: 30, exceptions: { [DAY]: { duration: 90 } } }),
    ];
    expect(projectDayProgress('p1', tasks, DAY)).toMatchObject({ total: 1, totalMinutes: 90 });
  });

  it('gives a series with no duration the default weight', () => {
    expect(projectDayProgress('p1', [series('a', { duration: undefined })], DAY).totalMinutes).toBe(30);
  });

  it('leaves out archived series and those the user cannot see', () => {
    const tasks = [series('a', { archived: true }), series('b', { owner: 'other' }), series('c')];
    const r = projectDayProgress('p1', tasks, DAY, (t) => t.owner !== 'other');
    expect(r.total).toBe(1);
  });

  describe('with the project\'s one-off tasks', () => {
    const oneOff = (id, extra = {}) => ({ id, title: id, projectId: 'p1', date: DAY, duration: 25, completed: false, ...extra });

    it('adds a one-off dated that day, weighted and done like a series', () => {
      const r = projectDayProgress('p1', [series('a', { duration: 45, completedDates: [DAY] })], DAY, undefined, {
        tasks: [oneOff('extra'), oneOff('done', { duration: 10, completed: true })],
      });
      expect(r).toEqual({ done: 2, total: 3, doneMinutes: 55, totalMinutes: 80, progress: 55 / 80 });
    });

    it('is a bar of its own when the day has only one-offs', () => {
      expect(projectDayProgress('p1', [], DAY, undefined, { tasks: [oneOff('x')] }))
        .toMatchObject({ total: 1, totalMinutes: 25 });
    });

    it('leaves out one-offs of another day, another project, archived or hidden, and undated', () => {
      const tasks = [
        oneOff('tomorrow', { date: '2026-12-16' }),
        oneOff('other', { projectId: 'p2' }),
        oneOff('archived', { archived: true }),
        oneOff('hidden', { owner: 'other' }),
        oneOff('undated', { date: undefined }),
      ];
      expect(projectDayProgress('p1', [], DAY, (t) => t.owner !== 'other', { tasks })).toBeNull();
    });

    it('gives a one-off with no duration the default weight', () => {
      expect(projectDayProgress('p1', [], DAY, undefined, { tasks: [oneOff('x', { duration: undefined })] }).totalMinutes).toBe(30);
    });

    it('counts none without the option', () => {
      expect(projectDayProgress('p1', [series('a')], DAY).total).toBe(1);
    });
  });

  it('changes nothing in the main bar or goal progress', () => {
    const tasks = [{ id: 'one', projectId: 'p1', duration: 60, completed: false }];
    expect(calculateProjectProgress('p1', tasks)).toBe(0);
    expect(calculateGoalProgress('g1', [{ id: 'p1', goalId: 'g1' }], tasks)).toBe(0);
  });
});
