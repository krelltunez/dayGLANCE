// Tasks logged as missed in dayGLANCE (#2261), as the sidebar's day shows them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgendaStore } from '../src/agenda';
import { withMissed } from '../src/missedTasks';

const DAY = '2026-12-15';
const AT = `${DAY}T10:00:00.000Z`;
const task = (id: string, startTime: string | null, over = {}) => ({ id, title: id, date: DAY, startTime, duration: 30, isAllDay: !startTime, completed: false, ...over });
const miss = (taskId: string, startTime: string | null, over = {}) => ({
  taskId, date: DAY, title: taskId, color: 'bg-red-500', projectId: null, plan: { startTime, duration: 30, isAllDay: !startTime }, at: AT, updatedAt: AT, ...over,
});
const byKey = (...rows: any[]) => Object.fromEntries(rows.map((r) => [`${r.taskId}|${r.date}`, r]));
const run = {
  id: 'run', title: 'run', startTime: '18:00', duration: 45, recurrence: { type: 'daily', interval: 1, startDate: '2026-12-01' },
  exceptions: { [DAY]: { skipped: true, skip: { at: AT, plan: { startTime: '18:00', duration: 45, isAllDay: false } } } },
};

/** The day as the sidebar lists it, from a store holding these synced rows. */
function day({ missedTasks, tasks = [], recurring = [], viewer = null }: { missedTasks?: unknown; tasks?: any[]; recurring?: any[]; viewer?: string | null }) {
  const store = new AgendaStore({ app: { loadLocalStorage: () => null, saveLocalStorage: () => {} } as any, getPairing: () => undefined, getViewer: () => viewer });
  const s = store as any;
  if (missedTasks) s.singletons.set('missedTasks', missedTasks);
  tasks.forEach((t) => s.tasks.set(`tasks:${t.id}`, t));
  recurring.forEach((t) => s.recurring.set(`recurringTasks:${t.id}`, t));
  const agenda = store.agenda('2026-12-01', '2026-12-31');
  const missed = store.missed('2026-12-01', '2026-12-31');
  return { agenda: (agenda[DAY] ?? []).map((i) => i.id), missed, rows: withMissed(agenda[DAY] ?? [], missed[DAY] ?? []).map((r) => `${r.missed ? 'missed' : 'item'}:${r.item.title}`) };
}

beforeEach(() => { vi.useFakeTimers({ now: new Date(`${DAY}T12:00:00Z`) }); });
afterEach(() => { vi.useRealTimers(); });

describe('the sidebar shows what was missed on a day', () => {
  it('at its planned place among the tasks, and never as one of them', () => {
    const r = day({ missedTasks: byKey(miss('plants', '09:00'), miss('errand', null)), tasks: [task('holiday', null), task('report', '09:30')], recurring: [run] });
    expect(r.rows).toEqual(['item:holiday', 'missed:errand', 'missed:plants', 'item:report', 'missed:run']);
    expect(r.agenda).toEqual(['holiday', 'report']);
    expect(Object.keys(r.missed)).toEqual([DAY]);
  });

  it('not once it is restored, removed, or completed after all', () => {
    expect(day({ missedTasks: byKey(miss('plants', '09:00')), tasks: [task('plants', '15:00')] }).rows).toEqual(['item:plants']);
    expect(day({ missedTasks: byKey({ taskId: 'plants', date: DAY, at: AT, updatedAt: AT, deleted: true }) }).rows).toEqual([]);
    expect(day({ recurring: [{ ...run, completedDates: [DAY] }] }).missed).toEqual({});
  });

  it("the viewer's own", () => {
    const missedTasks = byKey(miss('mine', '09:00', { assignedUserSyncIds: ['ann'] }), miss('theirs', '09:00', { assignedUserSyncIds: ['ben'] }));
    expect(day({ missedTasks, viewer: 'ann' }).rows).toEqual(['missed:mine']);
  });

  it('is read from the mirror like any synced row', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/agenda.ts', import.meta.url), 'utf8'));
    expect(src).toMatch(/AGENDA_SINGLETONS = new Set\([^)]*'missedTasks'/);
  });
});
