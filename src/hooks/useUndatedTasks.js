import { useCallback, useEffect, useRef, useState } from 'react';
import { writeItem } from '../utils/storageWrites.js';

const ENABLED_KEY = 'day-planner-undated-tasks-enabled';
const CACHE_KEY = 'day-planner-undated-tasks';

/** The stored list, `{ url, tasks }`, or null when there is none to read. */
export function readUndatedTasks(storage = localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(CACHE_KEY) || 'null');
    return typeof saved?.url === 'string' && Array.isArray(saved.tasks) ? saved : null;
  } catch {
    return null;
  }
}

/**
 * The task calendar's open tasks with no date (#2661), shown in the Inbox when
 * the user asks for them. A list of its own, never rows of `unscheduledTasks`:
 * the server owns these tasks, so nothing may schedule, edit, count or sync
 * them, and what never holds them cannot. Each device reads its own from the
 * feed; the copy kept here is for the time before the first sync, or offline.
 *
 * The list carries the URL it came from and shows only while that is the
 * device's URL, so one calendar's tasks never stand under another's.
 */
export default function useUndatedTasks({ taskCalendarUrl }) {
  const [undatedEnabled, setUndatedEnabled] = useState(() => localStorage.getItem(ENABLED_KEY) === 'true');
  const [list, setList] = useState(readUndatedTasks);
  const [undatedExpanded, setUndatedExpanded] = useState(false);
  // Uids whose tick is on its way to the server: a feed read meanwhile may
  // still have the old state, and must not put it back.
  const undatedPendingRef = useRef(new Set());

  useEffect(() => { writeItem(ENABLED_KEY, String(undatedEnabled)); }, [undatedEnabled]);
  useEffect(() => {
    if (undatedEnabled && list) writeItem(CACHE_KEY, JSON.stringify(list));
    else localStorage.removeItem(CACHE_KEY);
  }, [undatedEnabled, list]);

  /** Takes the feed's open undated tasks as the list; one being written keeps its row. */
  const receiveUndatedTasks = useCallback((url, tasks) => setList((prev) => {
    const held = new Map((prev?.url === url ? prev.tasks : [])
      .filter((t) => undatedPendingRef.current.has(t.uid)).map((t) => [t.uid, t]));
    const kept = tasks.map((t) => held.get(t.uid) || t);
    const seen = new Set(tasks.map((t) => t.uid));
    return { url, tasks: [...kept, ...[...held.values()].filter((t) => !seen.has(t.uid))] };
  }), []);

  const markUndatedTask = useCallback((uid, completed) => setList((prev) => prev && {
    ...prev, tasks: prev.tasks.map((t) => (t.uid === uid ? { ...t, completed } : t)),
  }), []);

  const clearUndatedTasks = useCallback(() => setList(null), []);

  return {
    undatedEnabled, setUndatedEnabled, undatedExpanded, setUndatedExpanded,
    undatedTasks: undatedEnabled && taskCalendarUrl && list?.url === taskCalendarUrl ? list.tasks : [],
    undatedPendingRef, receiveUndatedTasks, markUndatedTask, clearUndatedTasks,
  };
}
