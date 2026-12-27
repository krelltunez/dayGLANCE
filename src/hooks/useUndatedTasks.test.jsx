import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TestRenderer, { act } from 'react-test-renderer';
import useUndatedTasks from './useUndatedTasks.js';
import { collectDeviceSettings } from '../utils/deviceSettings.js';

const URL_A = 'https://a.example/tasks';
const CACHE = 'day-planner-undated-tasks';
let store, api, root;
function Probe({ url }) { api = useUndatedTasks({ taskCalendarUrl: url }); return null; }
const mount = (url = URL_A) => act(() => { root = TestRenderer.create(<Probe url={url} />); });

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  store = {};
  vi.stubGlobal('localStorage', {
    getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; },
    key: (i) => Object.keys(store)[i] ?? null, get length() { return Object.keys(store).length; },
  });
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

describe('useUndatedTasks', () => {
  it('is off until asked for, then shows what the last sync read, and forgets the copy when turned off', () => {
    mount();
    act(() => api.receiveUndatedTasks(URL_A, [{ uid: 'a', title: 'A' }]));
    expect(api.undatedTasks).toEqual([]);
    expect(store[CACHE]).toBeUndefined();
    act(() => api.setUndatedEnabled(true));
    expect(api.undatedTasks.map((t) => t.uid)).toEqual(['a']);
    expect(JSON.parse(store[CACHE]).url).toBe(URL_A);
    act(() => api.setUndatedEnabled(false));
    expect(api.undatedTasks).toEqual([]);
    expect(store[CACHE]).toBeUndefined();
  });

  it('is there at the next start, before any sync, and only under the URL it came from', () => {
    store['day-planner-undated-tasks-enabled'] = 'true';
    store[CACHE] = JSON.stringify({ url: URL_A, tasks: [{ uid: 'a', title: 'A' }] });
    mount();
    expect(api.undatedTasks).toHaveLength(1);
    act(() => root.update(<Probe url="https://b.example/tasks" />));
    expect(api.undatedTasks).toEqual([]);
    act(() => root.update(<Probe url="" />));
    expect(api.undatedTasks).toEqual([]);
  });

  it('a feed read while a tick is being written does not undo it; the next one decides', () => {
    store['day-planner-undated-tasks-enabled'] = 'true';
    mount();
    const feed = [{ uid: 'a', title: 'A' }, { uid: 'b', title: 'B' }];
    act(() => api.receiveUndatedTasks(URL_A, feed));
    api.undatedPendingRef.current.add('a');
    act(() => api.markUndatedTask('a', true));
    act(() => api.receiveUndatedTasks(URL_A, feed));
    expect(api.undatedTasks.map((t) => !!t.completed)).toEqual([true, false]);
    api.undatedPendingRef.current.delete('a');
    act(() => api.receiveUndatedTasks(URL_A, [feed[1]]));
    expect(api.undatedTasks.map((t) => t.uid)).toEqual(['b']);
  });

  it('an unreadable copy is no list, and a backup carries the choice but not the copy', () => {
    store['day-planner-undated-tasks-enabled'] = 'true';
    store[CACHE] = '{broken';
    mount();
    expect(api.undatedTasks).toEqual([]);
    act(() => api.receiveUndatedTasks(URL_A, [{ uid: 'a', title: 'A' }]));
    expect(Object.keys(collectDeviceSettings())).toEqual(['day-planner-undated-tasks-enabled']);
  });
});
