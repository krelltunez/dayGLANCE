import { describe, it, expect } from 'vitest';
import { parseTasksFromMarkdown } from '@glance-apps/obsidian-format';
import {
  missedTarget, canLogMissed, missedTargetKey, liveTarget, missedLogWrite, missedLogRoute,
  appendToAppNote, removeFromAppNote, binEntry, unbinEntry,
} from './core.js';

const HEADING = '## Missed tasks';
const run = {
  id: 'run', title: 'Morning run #fitness', startTime: '07:00', duration: 30, isAllDay: false,
  recurrence: { type: 'daily' }, priority: 2, projectId: 'p1', completedDates: [], exceptions: {},
};
const occurrence = (date, extra = {}) => ({ id: `recurring-run-${date}`, recurringTemplateId: 'run', date, title: run.title, startTime: '07:00', duration: 30, ...extra });
const projects = [{ id: 'p1', title: 'Health' }];

describe('missedTarget', () => {
  it('a one-off task is logged on its date; an Inbox task on its deadline; an occurrence on its date', () => {
    expect(missedTarget({ id: 1, date: '2026-12-08' })).toEqual({ kind: 'task', id: 1, date: '2026-12-08', fromInbox: false });
    expect(missedTarget({ id: 2, deadline: '2026-12-07' })).toEqual({ kind: 'task', id: 2, date: '2026-12-07', fromInbox: true });
    expect(missedTarget(occurrence('2026-12-08'))).toEqual({ kind: 'occurrence', templateId: 'run', date: '2026-12-08' });
  });

  it('nothing for a completed, imported, example or native task, or an Inbox task with no deadline', () => {
    for (const task of [
      { id: 1, date: '2026-12-08', completed: true },
      { id: 1, date: '2026-12-08', imported: true },
      { id: 1, date: '2026-12-08', isExample: true },
      { id: 1, date: '2026-12-08', _native: true },
      { id: 1 },
      null,
    ]) expect(missedTarget(task)).toBeNull();
  });

  it('keys are stable per task and per occurrence', () => {
    expect(missedTargetKey(missedTarget({ id: 7, date: '2026-12-08' }))).toBe('task:7');
    expect(missedTargetKey(missedTarget(occurrence('2026-12-08')))).toBe('occurrence:run:2026-12-08');
  });
});

describe('canLogMissed', () => {
  const clock = { todayStr: '2026-12-10', nowMinutes: 9 * 60 };
  it('once the planned end has passed, on any past day, occurrences included', () => {
    expect(canLogMissed({ id: 1, date: '2026-12-10', startTime: '08:00', duration: 30 }, clock)).toBe(true);
    expect(canLogMissed({ id: 1, date: '2026-12-10', startTime: '08:45', duration: 30 }, clock)).toBe(false);
    expect(canLogMissed({ id: 1, date: '2026-12-11', startTime: '07:00', duration: 30 }, clock)).toBe(false);
    expect(canLogMissed(occurrence('2026-12-01'), clock)).toBe(true);
    expect(canLogMissed({ id: 1, date: '2026-12-09', isAllDay: true }, clock)).toBe(true);
    expect(canLogMissed({ id: 1, date: '2026-12-10', isAllDay: true }, clock)).toBe(false);
  });

  it('an Inbox task once its deadline day is over, as Overdue lists it', () => {
    expect(canLogMissed({ id: 1, deadline: '2026-12-09' }, clock)).toBe(true);
    expect(canLogMissed({ id: 1, deadline: '2026-12-10' }, clock)).toBe(false);
  });

  it('never on a completed or imported task', () => {
    expect(canLogMissed({ id: 1, date: '2026-12-09', completed: true }, clock)).toBe(false);
    expect(canLogMissed({ id: 1, date: '2026-12-09', imported: true }, clock)).toBe(false);
  });
});

describe('liveTarget', () => {
  const task = { id: 1, date: '2026-12-08', title: 'Call the bank' };
  it('finds the task or the series as it stands now', () => {
    expect(liveTarget(missedTarget(task), { tasks: [task] })).toEqual({ task });
    expect(liveTarget(missedTarget(occurrence('2026-12-08')), { recurringTasks: [run] })).toEqual({ template: run });
  });

  it('null once the task changed: completed, moved, gone, or the date already skipped, moved or completed', () => {
    const target = missedTarget(task);
    expect(liveTarget(target, { tasks: [{ ...task, completed: true }] })).toBeNull();
    expect(liveTarget(target, { tasks: [{ ...task, date: '2026-12-09' }] })).toBeNull();
    expect(liveTarget(target, { tasks: [] })).toBeNull();
    expect(liveTarget(target, { unscheduledTasks: [task] })).toBeNull();
    const occ = missedTarget(occurrence('2026-12-08'));
    expect(liveTarget(occ, { recurringTasks: [] })).toBeNull();
    for (const exception of [{ skipped: true }, { deleted: true }, { completed: true }]) {
      expect(liveTarget(occ, { recurringTasks: [{ ...run, exceptions: { '2026-12-08': exception } }] })).toBeNull();
    }
    expect(liveTarget(occ, { recurringTasks: [{ ...run, completedDates: ['2026-12-08'] }] })).toBeNull();
  });

  it('an Inbox task is held to its deadline', () => {
    const inbox = { id: 2, deadline: '2026-12-07', title: 'Renew' };
    const target = missedTarget(inbox);
    expect(liveTarget(target, { unscheduledTasks: [inbox] })).toEqual({ task: inbox });
    expect(liveTarget(target, { unscheduledTasks: [{ ...inbox, deadline: '2026-12-20' }] })).toBeNull();
  });
});

describe('missedLogWrite', () => {
  const config = { dailyNotesPath: 'Daily/', dailyNotePattern: 'yyyy-MM-dd' };

  it('an occurrence: its own plan over the series\', the series\' project and priority, recurring', () => {
    const series = { ...run, exceptions: { '2026-12-08': { startTime: '06:30', duration: 45 } } };
    const target = missedTarget(occurrence('2026-12-08'));
    const write = missedLogWrite(target, liveTarget(target, { recurringTasks: [series] }), {
      reason: 'overslept', projects, heading: HEADING, obsidianConfig: config, dailyNoteTemplate: '# {{date}}',
    });
    expect(write).toEqual({
      path: 'Daily/2026-12-08.md', date: '2026-12-08', heading: HEADING, template: '# {{date}}',
      entry: '- ❌ 06:30–07:15 Morning run — overslept [project:: Health] [priority:: 2] [recurring:: true] #fitness',
    });
  });

  it('a one-off task: its window and deadline; an Inbox task: no window, logged on the deadline\'s day', () => {
    const task = { id: 1, date: '2026-12-08', title: 'Call the bank', startTime: '14:00', duration: 15, deadline: '2026-12-09' };
    const target = missedTarget(task);
    expect(missedLogWrite(target, liveTarget(target, { tasks: [task] }), { heading: HEADING }).entry)
      .toBe('- ❌ 14:00–14:15 Call the bank [due:: 2026-12-09]');
    const inbox = { id: 2, deadline: '2026-12-07', title: 'Renew passport', startTime: '09:00' };
    const inboxTarget = missedTarget(inbox);
    const write = missedLogWrite(inboxTarget, liveTarget(inboxTarget, { unscheduledTasks: [inbox] }), { heading: HEADING, reason: 'forgot' });
    expect(write.path).toBe('2026-12-07.md');
    expect(write.entry).toBe('- ❌ Renew passport — forgot [due:: 2026-12-07]');
  });

  it('an all-day task has no window', () => {
    const task = { id: 1, date: '2026-12-08', title: 'Holiday prep', isAllDay: true, startTime: '00:00', duration: 1440 };
    const target = missedTarget(task);
    expect(missedLogWrite(target, liveTarget(target, { tasks: [task] }), { heading: HEADING }).entry).toBe('- ❌ Holiday prep');
  });
});

describe('missedLogRoute', () => {
  it('the Bridge needs no notes loaded; it is the stream posture with Obsidian on', () => {
    expect(missedLogRoute({ obsidianEnabled: true, streamPosture: true, notesState: 'loading' })).toBe('bridge');
    expect(missedLogRoute({ obsidianEnabled: true, streamPosture: true, notesState: 'failed' })).toBe('bridge');
    expect(missedLogRoute({ obsidianEnabled: false, streamPosture: true, notesState: 'ready' })).toBe('app');
  });

  it('every other route waits for the notes, and refuses when they failed to load', () => {
    for (const obsidianEnabled of [true, false]) {
      expect(missedLogRoute({ obsidianEnabled, vaultHandle: {}, notesState: 'loading' })).toBe('wait');
      expect(missedLogRoute({ obsidianEnabled, vaultHandle: {}, notesState: 'failed' })).toBe('refuse');
    }
  });

  it('direct with a vault here; waits while the vault reconnects; the app\'s copy without Obsidian', () => {
    expect(missedLogRoute({ obsidianEnabled: true, vaultHandle: 'native', notesState: 'ready' })).toBe('direct');
    expect(missedLogRoute({ obsidianEnabled: true, vaultHandle: null, notesState: 'ready' })).toBe('wait');
    expect(missedLogRoute({ obsidianEnabled: false, vaultHandle: null, notesState: 'ready' })).toBe('app');
  });
});

describe('the app\'s own note', () => {
  const write = { date: '2026-12-08', heading: HEADING, template: '', entry: '- ❌ 07:00–07:30 Morning run — overslept' };

  it('adds the line at the section\'s end, once; a day with no note (or a tombstone) starts from the template', () => {
    const text = appendToAppNote({ text: `Slept badly.\n\n${HEADING}\n- ❌ Earlier\n` }, write);
    expect(text).toBe(`Slept badly.\n\n${HEADING}\n- ❌ Earlier\n${write.entry}\n`);
    expect(appendToAppNote({ text }, write)).toBeNull();
    expect(appendToAppNote(undefined, write)).toBe(`${HEADING}\n${write.entry}\n`);
    expect(appendToAppNote({ text: '', deleted: true }, write)).toBe(`${HEADING}\n${write.entry}\n`);
    const seeded = appendToAppNote(undefined, { ...write, template: '# {{date}}\n\n## Notes\n' });
    expect(seeded).toBe(`# 2026-12-08\n\n## Notes\n\n${HEADING}\n${write.entry}\n`);
    expect(seeded).not.toMatch(/^---/); // no vault frontmatter in the app's copy
  });

  it('the line never reads as a task in the note the app parses', () => {
    const text = appendToAppNote(undefined, { ...write, entry: '- ❌ - [ ] smuggled' });
    const { scheduledTasks, inboxTasks } = parseTasksFromMarkdown(text, '2026-12-08');
    expect(scheduledTasks.length + inboxTasks.length).toBe(0);
  });

  it('removes the exact line only', () => {
    const text = appendToAppNote({ text: `${HEADING}\n- ❌ Earlier\n` }, write);
    expect(removeFromAppNote({ text }, write)).toBe(`${HEADING}\n- ❌ Earlier\n`);
    expect(removeFromAppNote({ text: text.replace('overslept', 'overslept badly') }, write)).toBeNull();
    expect(removeFromAppNote(undefined, write)).toBeNull();
  });
});

describe('the Recycle Bin entry', () => {
  it('stamps strictly newer than the task, and back again newer than the bin entry', () => {
    const task = { id: 1, title: 'Call', lastModified: '2026-12-10T10:00:00.000Z' };
    const entry = binEntry(task, { fromInbox: false, nowMs: Date.parse('2026-12-10T09:00:00.000Z') });
    expect(entry).toMatchObject({ _deletedFrom: 'calendar', deletedAt: '2026-12-10T10:00:01.000Z', lastModified: '2026-12-10T10:00:01.000Z' });
    expect(binEntry(task, { fromInbox: true, nowMs: Date.parse('2026-12-11T00:00:00.000Z') }))
      .toMatchObject({ _deletedFrom: 'inbox', deletedAt: '2026-12-11T00:00:00.000Z' });
    const back = unbinEntry(entry, { nowMs: Date.parse('2026-12-10T10:05:00.000Z') });
    expect(back).toEqual({ id: 1, title: 'Call', lastModified: '2026-12-10T10:05:00.000Z' });
  });
});
