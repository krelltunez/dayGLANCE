import { describe, expect, it } from 'vitest';
import { findLiveTask } from './liveTask.js';

// #2614: an open card looks its task up again on every draw.

describe('findLiveTask', () => {
  const tasks = [{ id: 'a', energy: 'restore' }, { id: 7, title: 'Numbered' }];

  it('finds the task by its id, as it is now', () => {
    expect(findLiveTask(tasks, 'a')).toBe(tasks[0]);
    expect(findLiveTask([{ id: 'a', energy: 'effort' }], 'a')).toEqual({ id: 'a', energy: 'effort' });
  });

  it('matches a numeric id with its string form, either way', () => {
    expect(findLiveTask(tasks, '7')).toBe(tasks[1]);
    expect(findLiveTask([{ id: '7' }], 7)).toEqual({ id: '7' });
  });

  it('is null when the task is gone, or nothing was asked', () => {
    expect(findLiveTask(tasks, 'gone')).toBeNull();
    expect(findLiveTask(tasks, null)).toBeNull();
    expect(findLiveTask(tasks, undefined)).toBeNull();
    expect(findLiveTask(null, 'a')).toBeNull();
    expect(findLiveTask([null, undefined, { id: 'a' }], 'a')).toEqual({ id: 'a' });
  });
});
