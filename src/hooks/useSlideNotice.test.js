import { describe, it, expect, vi } from 'vitest';
import useSlideNotice from './useSlideNotice.js';
import { taskPlacement } from '../utils/slidPlacement.js';

// #2554: the slide notice and the Keep step, as the app wires them.
const DAY = '2026-12-15';
const t = (key, vars = {}) => `${key}${vars.time ? `@${vars.time}` : ''}`;
const row = { id: 'a', title: 'Write', date: DAY, startTime: '10:00', duration: 60 };

function setup(tasks = [row]) {
  const deps = {
    t, formatTime: (s) => s, setUndoToast: vi.fn(), pushUndo: vi.fn(), playUISound: vi.fn(),
    tasks, recurringTasks: [], setTasks: vi.fn(), setRecurringTasks: vi.fn(),
  };
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return { deps, ...useSlideNotice(deps) };
}
const slid = { obstacle: { label: 'Polnisch' }, requestedTime: '08:30', placedTime: '10:00', placement: taskPlacement('a', DAY) };

describe('useSlideNotice', () => {
  it('notifySlid shows the toast with Undo and Keep', () => {
    const { deps, notifySlid } = setup();
    notifySlid(slid);
    expect(deps.setUndoToast.mock.calls[0][0]).toMatchObject({ message: 'timeline.slidPast@10:00', actionable: true, keep: { taskId: 'a', startTime: '08:30' } });
  });

  it('keepSlid moves the task back as an undo step of its own', () => {
    const { deps, notifySlid, keepSlid } = setup();
    notifySlid(slid);
    keepSlid(deps.setUndoToast.mock.calls[0][0].keep);
    expect(deps.pushUndo).toHaveBeenCalledWith({ key: 'moved', taskId: 'a' });
    expect(deps.setTasks.mock.calls[0][0]([row])[0].startTime).toBe('08:30');
    expect(deps.setUndoToast.mock.calls[1][0]).toEqual({ message: 'timeline.kept@08:30', actionable: true });
  });

  it('keepSlid leaves a task moved since as it is, and says so', () => {
    const { deps, notifySlid } = setup();
    notifySlid(slid);
    const { keep } = deps.setUndoToast.mock.calls[0][0];
    const later = setup([{ ...row, startTime: '14:00' }]);
    later.keepSlid(keep);
    expect(later.deps.pushUndo).not.toHaveBeenCalled();
    expect(later.deps.setTasks).not.toHaveBeenCalled();
    expect(later.deps.setUndoToast).toHaveBeenCalledWith({ message: 'timeline.keepGone' });
  });
});
