// Calendar events skipped in dayGLANCE (#2554), as the sidebar's agenda shows them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgendaStore } from '../src/agenda';

const DAY = '2026-12-15';
const event = (id: string, startTime: string | null, over = {}) => ({ id, title: id, date: DAY, startTime, duration: 30, isAllDay: !startTime, completed: false, ...over });
const projection = (events: unknown[], over = {}) => ({
  v: 1, kind: 'projection', type: 'calendar', deviceId: 'mac', from: DAY, to: DAY, publishedAt: `${DAY}T06:00:00Z`, events, ...over,
});
const skip = (key: string, skipped = true) => ({ [key]: { skipped, at: `${DAY}T07:00:00Z` } });

/** The day's skipped ids, from a store holding these rows. */
function skippedIds({ marks, projections = [], tasks = [], viewer = null }: { marks?: unknown; projections?: unknown[]; tasks?: any[]; viewer?: string | null }) {
  const store = new AgendaStore({ app: { loadLocalStorage: () => null, saveLocalStorage: () => {} } as any, getPairing: () => undefined, getViewer: () => viewer });
  const s = store as any;
  if (marks) s.singletons.set('skippedEvents', marks);
  projections.forEach((p, i) => s.projections.set(`proj:calendar:${i}`, p));
  tasks.forEach((t) => s.tasks.set(`tasks:${t.id}`, t));
  const items = store.agenda(DAY, DAY)[DAY] ?? [];
  return { all: items.map((i) => i.id), skipped: items.filter((i) => i.skipped).map((i) => i.id) };
}

beforeEach(() => { vi.useFakeTimers({ now: new Date(`${DAY}T12:00:00Z`) }); });
afterEach(() => { vi.useRealTimers(); });

describe('the agenda marks a skipped calendar event', () => {
  const projections = [projection([event('standup', '09:30'), event('review', '11:00'), event('holiday', null)])];

  it('from the synced marks, whichever device published it, and keeps it listed', () => {
    const r = skippedIds({ marks: skip(`${DAY}|09:30|standup`), projections });
    expect(r.skipped).toEqual(['standup']);
    expect(r.all).toEqual(['holiday', 'standup', 'review']);
  });

  it('not once un-skipped, nor with no marks at all', () => {
    expect(skippedIds({ marks: skip(`${DAY}|09:30|standup`, false), projections }).skipped).toEqual([]);
    expect(skippedIds({ projections }).skipped).toEqual([]);
  });

  it('as the member whose calendar it is', () => {
    const mine = [projection([event('standup', '09:30')], { userSyncId: 'ann' })];
    expect(skippedIds({ marks: skip(`${DAY}|09:30|standup|@ann`), projections: mine, viewer: 'ann' }).skipped).toEqual(['standup']);
    expect(skippedIds({ marks: skip(`${DAY}|09:30|standup|@ben`), projections: mine, viewer: 'ann' }).skipped).toEqual([]);
  });

  it('an event from an imported file too, but never a task or a task-calendar to-do', () => {
    const at = { startTime: '09:30', title: 'x' };
    const tasks = [event('file', '09:30', { ...at, imported: true }), event('todo', '09:30', { ...at, imported: true, isTaskCalendar: true }), event('task', '09:30', at)];
    expect(skippedIds({ marks: skip(`${DAY}|09:30|x`), tasks }).skipped).toEqual(['file']);
  });
});
