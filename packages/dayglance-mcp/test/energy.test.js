// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleMcpRequest, inboxItem, wireEnergy } from '../src/readModel.js';

// #2613: every block says the energy it counts as in the app's summary strip,
// and where that came from: 'set' (stored on the task or its series), 'title'
// (a restore word in the title) or 'default' (effort). The same rule as the
// app's card marker (agenda-core energy.js), so the two never disagree.

const DATE = '2026-12-21';
const day = (state) => {
  const r = handleMcpRequest(state, { method: 'get_day', params: { date: DATE } });
  expect(r.ok).toBe(true);
  return Object.fromEntries(r.data.blocks.map((b) => [b.id, b]));
};

describe('wireEnergy', () => {
  it('is the value in effect and where it came from', () => {
    expect(wireEnergy({ title: 'Lunch' })).toEqual({ energy: 'restore', energy_source: 'title' });
    expect(wireEnergy({ title: 'Lunch', energy: 'effort' })).toEqual({ energy: 'effort', energy_source: 'set' });
    expect(wireEnergy({ title: 'Report' })).toEqual({ energy: 'effort', energy_source: 'default' });
  });
});

describe('get_day blocks carry their energy', () => {
  const state = {
    tasks: [
      { id: 'set', title: 'Write report', date: DATE, startTime: '09:00', duration: 60, energy: 'restore' },
      { id: 'title', title: 'Morning routine & coffee #health', date: DATE, startTime: '07:00', duration: 30, completed: true },
      { id: 'default', title: 'Write report', date: DATE, startTime: '10:00', duration: 60 },
      { id: 'event', title: 'Lunch with Sam', imported: true, date: DATE, startTime: '12:00', duration: 60 },
    ],
    recurringTasks: [
      { id: 'walk', title: 'Standup', startTime: '08:00', duration: 15, energy: 'restore', recurrence: { type: 'daily', startDate: '2026-12-01' } },
    ],
  };

  it('a task\'s own value, a title\'s, and the default', () => {
    const b = day(state);
    expect(b.set).toMatchObject({ energy: 'restore', energy_source: 'set' });
    expect(b.title).toMatchObject({ energy: 'restore', energy_source: 'title', completed: true });
    expect(b.default).toMatchObject({ energy: 'effort', energy_source: 'default' });
  });

  it('an occurrence takes its series\' value, as the app stores it there', () => {
    expect(day(state)[`recurring-walk-${DATE}`]).toMatchObject({ energy: 'restore', energy_source: 'set' });
  });

  it('a calendar event\'s comes from its title: it counts, but cannot be set', () => {
    expect(day(state).event).toMatchObject({ type: 'calendar_event', read_only: true, energy: 'restore', energy_source: 'title' });
  });

  it('a task running past midnight keeps its energy on the next date', () => {
    const r = handleMcpRequest({
      tasks: [{ id: 'night', title: 'Sleep', date: '2026-12-20', startTime: '23:00', duration: 480 }],
    }, { method: 'get_day', params: { date: DATE } });
    expect(r.data.blocks.find((b) => b.id === 'night')).toMatchObject({ continues_from: '2026-12-20', energy: 'restore', energy_source: 'title' });
  });
});

describe('inbox items carry the energy they will count as', () => {
  it('including a project default stored on the task', () => {
    expect(inboxItem({ id: 'u1', title: 'Email', energy: 'restore' })).toMatchObject({ energy: 'restore', energy_source: 'set' });
    expect(inboxItem({ id: 'u2', title: 'Email' })).toMatchObject({ energy: 'effort', energy_source: 'default' });
  });

  it('but a Bucket List idea does not', () => {
    const r = handleMcpRequest({ unscheduledTasks: [{ id: 'k1', title: 'Learn to nap', bucketId: 'b1' }] }, { method: 'list_bucket_list' });
    const item = r.data.lists[0].items[0];
    expect(item).not.toHaveProperty('energy');
    expect(item).not.toHaveProperty('energy_source');
  });
});
