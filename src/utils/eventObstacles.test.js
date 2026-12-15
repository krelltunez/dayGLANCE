import { describe, it, expect } from 'vitest';
import { adjustPastConflicts } from './dayOccupancy.js';
import { eventObstacles } from './eventObstacles.js';

const ev = (id, date, startTime, duration, extra = {}) => ({ id, title: id, date, startTime, duration, imported: true, isAllDay: false, ...extra });
const skippedIds = (ids) => (t) => ids.includes(t.id);

const TASKS = [
  ev('meeting', '2026-12-15', '09:00', 60),
  ev('late-show', '2026-12-14', '23:00', 120),
  ev('holiday', '2026-12-15', '00:00', 1440, { isAllDay: true }),
  { id: 'mine', title: 'mine', date: '2026-12-15', startTime: '09:00', duration: 30 },
];

describe('eventObstacles', () => {
  it('is the day\'s timed imported rows and the night before\'s', () => {
    const { tasks, prevDayTasks } = eventObstacles(TASKS, '2026-12-15');
    expect(tasks.map((t) => t.id)).toEqual(['meeting']);
    expect(prevDayTasks.map((t) => t.id)).toEqual(['late-show']);
  });

  it('leaves out an event marked as skipped, on the day and the night before', () => {
    const { tasks, prevDayTasks } = eventObstacles(TASKS, '2026-12-15', skippedIds(['meeting', 'late-show']));
    expect(tasks).toEqual([]);
    expect(prevDayTasks).toEqual([]);
  });

  it('a task dropped over a skipped event stays where it was put', () => {
    const place = (isSkipped) => adjustPastConflicts([], '2026-12-15', {
      startTime: '09:15', duration: 30, excludeId: 'new', ...eventObstacles(TASKS, '2026-12-15', isSkipped),
    });
    expect(place(undefined)).toMatchObject({ conflicted: true, adjustedStartTime: '10:00' });
    expect(place(skippedIds(['meeting']))).toMatchObject({ conflicted: false });
  });
});
