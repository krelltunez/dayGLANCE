import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Priority is inbox-only (#2116): every path that puts an inbox task on the
// clock drops it. The deadline is not: a scheduled task keeps it, hidden, and
// it is back when the task returns to the Inbox (#2553). The editor has a
// path of each kind of its own: "Unscheduled" switched off on a project task
// moves it to the scheduled list, and switched on moves it back. Read at the
// source level like the other App.jsx tests (the save needs most of App's
// state to run).
const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8');
const save = app.slice(app.indexOf('const saveMobileEditTaskFrom = '), app.indexOf('// --- Routines handlers ---'));
const open = app.slice(app.indexOf('const openMobileEditTask = '), app.indexOf('setShowAddTask(true);', app.indexOf('const openMobileEditTask = ')));

describe('the editor scheduling an unscheduled task', () => {
  it('leaves the priority behind and takes the deadline with it', () => {
    const branch = save.slice(save.indexOf('Task was unscheduled (e.g. a project task)'));
    expect(branch).toContain('const { priority: _priority, ...scheduledFields } = existing || {};');
    expect(branch).not.toContain('_deadline');
    expect(branch).toMatch(/setTasks\(prev => \[\.\.\.prev, \{\s*\.\.\.scheduledFields,/);
    expect(branch).not.toContain('...(existing || {})');
  });

  it('labels the step as an edit: nothing is lost', () => {
    expect(save).toContain("pushUndo({ key: 'edited', taskId, title: cleanTitle(newTask.title) });");
    expect(save).not.toContain('scheduledDroppedDeadline');
  });
});

describe('the editor unscheduling a scheduled task', () => {
  it('opens a scheduled task with its hidden deadline on the draft', () => {
    const scheduledBranch = open.slice(open.indexOf('} else {'));
    expect(scheduledBranch).toContain('deadline: task.deadline || null,');
  });

  it('gives it back that deadline when "Unscheduled" is switched on', () => {
    const branch = save.slice(save.indexOf('Move from scheduled → unscheduled project task'));
    expect(branch.slice(0, branch.indexOf('} else {'))).toContain('deadline: newTask.deadline || null,');
  });
});
