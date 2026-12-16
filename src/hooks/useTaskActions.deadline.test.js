import { describe, it, expect, vi } from 'vitest';
import useTaskActions from './useTaskActions.js';

// ─────────────────────────────────────────────────────────────────────────────
// Deadlines belong to INBOX tasks, and scheduling drops them (#2116 review).
//
// The review kept the contract: `deadline` and `priority` stay inbox-only, and
// the inbox/scheduled split is what the rest of the app is built on. What it did
// ask for is that the DROP is not silent — an undo step that starts a schedule
// says the deadline went with it, and the one-tap paths show that as the toast.
//
// useTaskActions is a pure deps-object hook: actions are called directly with
// mocked setters, and the written object is read from the functional updater.
// ─────────────────────────────────────────────────────────────────────────────

const SCHEDULED = { id: 's1', title: 'Ship the report', date: '2026-09-20', startTime: '09:00', duration: 60 };
const INBOX_DEADLINE = { id: 'u1', title: 'Call the plumber', priority: 2, duration: 30, deadline: '2026-09-18' };
const INBOX_PLAIN = { id: 'u2', title: 'Draft the outline', priority: 0, duration: 30 };

function useActionsSetup({ tasks = [], unscheduledTasks = [], newTask = {}, frameScheduleModal = null, computeAvailableSlots = vi.fn(() => []), swipeId = null } = {}) {
  const writes = { tasks: [], unscheduled: [] };
  const undo = [];
  const toasts = [];
  const lists = { tasks, unscheduled: unscheduledTasks };
  const deps = {
    tasks, setTasks: (u) => writes.tasks.push(u),
    unscheduledTasks, setUnscheduledTasks: (u) => writes.unscheduled.push(u),
    recurringTasks: [], setRecurringTasks: vi.fn(),
    recycleBin: [], setRecycleBin: vi.fn(),
    completedTaskUids: new Set(), setCompletedTaskUids: vi.fn(),
    selectedDate: new Date(2026, 8, 18, 9, 0, 0),
    onboardingProgress: { hasAddedDeadline: false }, setOnboardingProgress: vi.fn(),
    pushUndo: vi.fn((label) => { undo.push(label); return `said:${label.key}`; }),
    playUISound: vi.fn(),
    parseRecurringId: () => null,
    getAdjustedTimeForImportedConflicts: (id, requested) =>
      ({ conflicted: false, adjustedStartTime: requested, conflictingEvent: null }),
    newTask, setNewTask: vi.fn(),
    setShowAddTask: vi.fn(), setShowRecurrencePicker: vi.fn(),
    expandedNotesTaskId: null, setExpandedNotesTaskId: vi.fn(),
    setSyncNotification: vi.fn(), setUndoToast: vi.fn((t) => toasts.push(t)),
    setShowColorPicker: vi.fn(), setShowDeadlinePicker: vi.fn(),
    recurringDeleteConfirm: null, setRecurringDeleteConfirm: vi.fn(),
    hoverPreviewTime: null, hoverPreviewDate: null,
    setHoverPreviewTime: vi.fn(), setHoverPreviewDate: vi.fn(),
    swipeSchedulingInboxTaskId: { current: swipeId },
    syncTaskCompletionToCalDAV: vi.fn(), computeAvailableSlots,
    activeFrameNudgeKey: null, setFrameNudgeDismissedKey: vi.fn(),
    frameScheduleModal, setFrameScheduleModal: vi.fn(),
    focusBlockTasks: [], setFocusBlockTasks: vi.fn(),
    focusCompletedTasks: new Set(), setFocusCompletedTasks: vi.fn(),
    exitFocusModeRef: { current: null }, playFocusSound: vi.fn(),
    getObsidianTaskMeta: undefined, onWriteObsidianTask: undefined,
  };
  // The updaters are functional (prev => ...), so they apply to the list they
  // were written against, as React would.
  const apply = (updaters, which) => updaters.reduce((acc, u) => (typeof u === 'function' ? u(acc) : u), lists[which]);
  return { actions: useTaskActions(deps), writes, apply, undo, toasts };
}

describe('deadline writes stay on the inbox list', () => {
  it('sets one on an inbox task', () => {
    const { actions, writes, apply } = useActionsSetup({ unscheduledTasks: [{ ...INBOX_DEADLINE }] });
    actions.setDeadline('u1', '2026-10-01');
    expect(writes.tasks).toHaveLength(0);
    expect(apply(writes.unscheduled, 'unscheduled')[0]).toMatchObject({ id: 'u1', deadline: '2026-10-01' });
  });

  it('clears one on an inbox task', () => {
    const { actions, writes, apply } = useActionsSetup({ unscheduledTasks: [{ ...INBOX_DEADLINE }] });
    actions.clearDeadline('u1');
    expect(apply(writes.unscheduled, 'unscheduled')[0].deadline).toBeNull();
  });

  it('postpones one a day', () => {
    const { actions, writes, apply } = useActionsSetup({ unscheduledTasks: [{ ...INBOX_DEADLINE }] });
    actions.postponeDeadlineTask('u1');
    expect(apply(writes.unscheduled, 'unscheduled')[0].deadline).toBe('2026-09-19');
  });

  it('a SCHEDULED id is a no-op: the field is not one a scheduled task has', () => {
    const { actions, writes, apply } = useActionsSetup({ tasks: [{ ...SCHEDULED, deadline: '2026-09-18' }] });
    actions.setDeadline('s1', '2026-10-01');
    actions.clearDeadline('s1');
    actions.postponeDeadlineTask('s1');
    // The deadline writes map the inbox list only, so the scheduled copy is
    // never touched…
    expect(writes.tasks).toHaveLength(0);
    // …and the inbox list it maps comes back with exactly what it had.
    expect(apply(writes.unscheduled, 'unscheduled')).toEqual([]);
  });
});

describe('creating an unscheduled project task carries its deadline', () => {
  // The editor's deadline field is live for a project task kept unscheduled
  // (#2116 review), so the CREATE path has to carry the value too — the inbox
  // flavor always did, the project-inbox one did not.
  const draft = (over = {}) => ({
    title: 'Renew the domain', duration: 30, color: '', startTime: '09:00',
    date: '2026-09-18', isAllDay: false, recurrence: null, priority: 0,
    projectId: 'p1', keepUnscheduled: true, deadline: '2026-09-30', ...over,
  });

  it('keeps the deadline', () => {
    const { actions, writes, apply } = useActionsSetup({ newTask: draft() });
    actions.addTask(false);
    expect(apply(writes.unscheduled, 'unscheduled')[0]).toMatchObject({
      projectId: 'p1', deadline: '2026-09-30',
    });
  });

  it('keeps the duration set in the form', () => {
    const { actions, writes, apply } = useActionsSetup({ newTask: draft({ duration: 75 }) });
    actions.addTask(false);
    expect(apply(writes.unscheduled, 'unscheduled')[0]).toMatchObject({ projectId: 'p1', duration: 75 });
  });

  it('writes no deadline key when there is none', () => {
    const { actions, writes, apply } = useActionsSetup({ newTask: draft({ deadline: null }) });
    actions.addTask(false);
    expect('deadline' in apply(writes.unscheduled, 'unscheduled')[0]).toBe(false);
  });
});

describe('scheduling keeps the deadline, hidden (#2553)', () => {
  it('the SCHED deadline card schedules it with its deadline and toasts the step', () => {
    const { actions, writes, apply, undo, toasts } = useActionsSetup({ unscheduledTasks: [{ ...INBOX_DEADLINE }] });
    actions.scheduleDeadlineTaskAt('u1', '2026-09-21', '10:00');

    const scheduled = apply(writes.tasks, 'tasks')[0];
    expect(scheduled).toMatchObject({ id: 'u1', date: '2026-09-21', startTime: '10:00', deadline: '2026-09-18' });
    expect('priority' in scheduled).toBe(false);
    expect(apply(writes.unscheduled, 'unscheduled')).toEqual([]);
    expect(undo.map((u) => u.key)).toEqual(['scheduled']);
    expect(toasts).toEqual([{ message: 'said:scheduled', actionable: true }]);
  });

  it('schedule for today (the overdue card) keeps the deadline and drops the priority', () => {
    const { actions, writes, apply, undo, toasts } = useActionsSetup({ unscheduledTasks: [{ ...INBOX_DEADLINE }] });
    actions.scheduleTaskAtNextSlot('u1', true);
    const scheduled = apply(writes.tasks, 'tasks')[0];
    expect(scheduled.deadline).toBe('2026-09-18');
    expect('priority' in scheduled).toBe(false);
    expect(undo.map((u) => u.key)).toEqual(['scheduled']);
    expect(toasts).toEqual([]);
  });

  it('…and a task with no deadline gains none', () => {
    const { actions, writes, apply } = useActionsSetup({ unscheduledTasks: [{ ...INBOX_PLAIN }] });
    actions.scheduleTaskAtNextSlot('u2', true);
    expect('deadline' in apply(writes.tasks, 'tasks')[0]).toBe(false);
  });

  it('placing it in a Frame keeps it too', () => {
    const frameScheduleModal = {
      frameId: 'f1', dateStr: '2026-09-21',
      frame: { id: 'f1', label: 'Deep work', start: '09:00', end: '12:00' },
    };
    const { actions, writes, apply, undo } = useActionsSetup({
      unscheduledTasks: [{ ...INBOX_DEADLINE }],
      frameScheduleModal,
      computeAvailableSlots: () => [{ start: '09:00', minutes: 120 }],
    });
    actions.manuallyScheduleTask('u1');
    expect(apply(writes.tasks, 'tasks')[0]).toMatchObject({ id: 'u1', date: '2026-09-21', deadline: '2026-09-18' });
    expect(undo.map((u) => u.key)).toEqual(['scheduled']);
  });

  it('scheduling by swipe keeps it', () => {
    const { actions, writes, apply, undo } = useActionsSetup({
      unscheduledTasks: [{ ...INBOX_DEADLINE }],
      newTask: { title: 'Call the plumber', duration: 30, startTime: '11:00', date: '2026-09-19', isAllDay: false, recurrence: null },
      swipeId: 'u1',
    });
    actions.addTask(false);
    const scheduled = apply(writes.tasks, 'tasks')[0];
    expect(scheduled).toMatchObject({ id: 'u1', date: '2026-09-19', startTime: '11:00', deadline: '2026-09-18' });
    expect('priority' in scheduled).toBe(false);
    expect(undo.map((u) => u.key)).toEqual(['scheduled']);
  });

  it('back in the Inbox, the deadline is there again', () => {
    const scheduledFirst = useActionsSetup({ unscheduledTasks: [{ ...INBOX_DEADLINE }] });
    scheduledFirst.actions.scheduleDeadlineTaskAt('u1', '2026-09-21', '10:00');
    const scheduled = scheduledFirst.apply(scheduledFirst.writes.tasks, 'tasks')[0];

    const back = useActionsSetup({ tasks: [scheduled] });
    back.actions.moveToInbox('u1');
    const inbox = back.apply(back.writes.unscheduled, 'unscheduled');
    expect(inbox).toHaveLength(1);
    expect(inbox[0]).toMatchObject({ id: 'u1', date: null, startTime: null, deadline: '2026-09-18' });
    expect(back.apply(back.writes.tasks, 'tasks')).toEqual([]);
  });
});

describe('a new task put on the timeline (#2553)', () => {
  const draft = (over = {}) => ({
    title: 'Chase the quote', duration: 30, color: '', startTime: '14:00', date: '2026-09-19',
    isAllDay: false, recurrence: null, openInInbox: false, ...over,
  });

  it('a follow-up keeps the deadline of the task it follows, hidden while scheduled', () => {
    const { actions, writes, apply } = useActionsSetup({
      newTask: draft({ followUp: true, deadline: '2026-09-30', keepsDeadline: true, priority: 0 }),
    });
    actions.addTask(false);
    const saved = apply(writes.tasks, 'tasks')[0];
    expect(saved).toMatchObject({ title: 'Chase the quote', date: '2026-09-19', deadline: '2026-09-30' });
    expect('keepsDeadline' in saved).toBe(false);
    expect('followUp' in saved).toBe(false);
  });

  it('any other draft gets none, whatever deadline it carries', () => {
    const { actions, writes, apply } = useActionsSetup({ newTask: draft({ deadline: '2026-09-30' }) });
    actions.addTask(false);
    expect('deadline' in apply(writes.tasks, 'tasks')[0]).toBe(false);
  });
});
