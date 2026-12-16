import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// A task scheduled out of the Inbox keeps its deadline, hidden while it is
// scheduled, and has it again when it goes back (#2553). Every path that
// schedules one used to strip it as `const { priority, deadline, ...rest }`.
// The paths with tests of their own are walked there (useTaskActions.deadline,
// useDragDrop.keepsDeadline, editorSchedulesInboxTask, taskMutations,
// mcpWriteModel, launcherWrites); this holds the modules that schedule from
// the Inbox, Smart Schedule's apply and the voice move among them, to the
// rule at the source: none strips the deadline any more. Only the read model
// leaves it off a scheduled block, which is how it stays hidden there.
const SCHEDULING_MODULES = [
  '../App.jsx',
  '../hooks/useTaskActions.js',
  '../hooks/useDragDrop.js',
  '../hooks/useVoiceInput.js',
  './taskMutations.js',
];
// `delete next.deadline` is update_task's clear_fields (taskMutations.js),
// the user's own clear, not a strip.
const STRIP = /\{[^}]*\bdeadline(?:\s*:\s*_\w*)?\s*,\s*\.\.\.\w+\s*\}\s*=|delete\s+(?!next\.)[\w.]+\.deadline\b/;

describe('scheduling from the Inbox keeps the deadline', () => {
  it.each(SCHEDULING_MODULES)('%s strips no deadline', (path) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    expect(source).not.toMatch(STRIP);
  });

  it('the pattern catches the strips it replaced', () => {
    for (const line of [
      'const { priority, deadline, ...preserved } = task;',
      'const { priority: _p, deadline: _d, ...preserved } = task;',
      'const { priority: _priority, deadline: _deadline, ...scheduledFields } = existing || {};',
      'delete movedTask.priority; delete movedTask.deadline;',
    ]) expect(line).toMatch(STRIP);
    expect('const { priority, ...preserved } = task;').not.toMatch(STRIP);
    expect("else if (field === 'deadline') { delete next.deadline; touch('deadline'); }").not.toMatch(STRIP);
  });
});
