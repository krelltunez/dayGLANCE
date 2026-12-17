import React, { useCallback, useState } from 'react';
import { describe, expect, it } from 'vitest';
import { act, create } from 'react-test-renderer';
import useRepeatingProjectUpdate from './useRepeatingProjectUpdate.js';

// A repeating project's cadence change through the wiring App uses: the
// store's updateProject wrapped by the hook, state in React, the change made
// the way the project form makes it.

const TODAY = '2026-12-16';
const weeklyFri = { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-04' };
const toMonday = { type: 'weekly', daysOfWeek: [1], startDate: '2026-12-14' };

function Harness({ initial, onRender }) {
  const [projects, setProjects] = useState(initial.projects);
  const [recurringTasks, setRecurringTasks] = useState(initial.recurringTasks);
  const updateProjectEntity = useCallback((id, u) => setProjects(prev => prev.map(p => (p.id === id ? { ...p, ...u } : p))), []);
  const updateProject = useRepeatingProjectUpdate({ projects, updateProject: updateProjectEntity, setRecurringTasks, today: () => TODAY });
  onRender({ updateProject, projects, recurringTasks });
  return null;
}

const mount = (initial) => {
  let latest;
  act(() => { create(<Harness initial={initial} onRender={(s) => { latest = s; }} />); });
  return () => latest;
};

const fixture = () => ({
  projects: [{ id: 'p1', title: 'Weekly review', recurrence: weeklyFri }],
  recurringTasks: [
    { id: 's1', projectId: 'p1', recurrence: { type: 'weekly', daysOfWeek: [5], startDate: '2026-12-18' } },
    { id: 's2', projectId: 'p1', recurrence: { type: 'daily', startDate: '2026-12-18' } },
  ],
});

describe('useRepeatingProjectUpdate', () => {
  it('moves the series on the old cadence to the new one, with the project', () => {
    const state = mount(fixture());
    const own = state().recurringTasks[1];
    act(() => { state().updateProject('p1', { title: 'Weekly review', recurrence: toMonday }); });
    expect(state().projects[0].recurrence).toEqual(toMonday);
    expect(state().recurringTasks[0].recurrence).toEqual({ type: 'weekly', daysOfWeek: [1], startDate: '2026-12-18' });
    expect(state().recurringTasks[0].lastModified).toBeTruthy();
    // A series with a cadence of its own keeps it.
    expect(state().recurringTasks[1]).toBe(own);
  });

  it('leaves the series alone for an update that does not touch the cadence, or turns it off', () => {
    const state = mount(fixture());
    const before = state().recurringTasks;
    act(() => { state().updateProject('p1', { title: 'Renamed' }); });
    expect(state().recurringTasks).toBe(before);
    act(() => { state().updateProject('p1', { recurrence: undefined }); });
    expect(state().recurringTasks).toBe(before);
    expect(state().projects[0].recurrence).toBeUndefined();
  });
});
