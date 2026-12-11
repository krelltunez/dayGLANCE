import { describe, it, expect } from 'vitest';
import { findLogHeadingIndex, logHeadingAsWritten } from './logHeading.js';
import { removeLogEntry } from './missedLog.js';
import { applyBridgeIntent } from './bridgeStream.js';

// A log's heading is found in any letter case or spacing, at its own level.
// A user's template with `## Missed Tasks` once got a second section,
// `## Missed tasks`, at the end of the note.

const line = '- ❌ 08:00–08:15 Daily planning — Didn\'t feel like it [recurring:: true] #dayglance';
// The note as the template laid it out: the section is there, empty.
const note = [
  '# 2026-12-11', '', '## Quick Notes', '', '## Thoughts', '', '## Tasks', '',
  '## Missed Tasks', '', '## Completed', '- ✅ 08:52 Fix the thing', '', '## Open loops', '```dataview', 'TASK', '```', '',
].join('\n');
const append = (text, heading, entry = line) => applyBridgeIntent(text, {
  type: 'completion_log_append', heading, entry, date: '2026-12-11', template: '',
});

describe('the log heading', () => {
  it('the line joins the template\'s `## Missed Tasks`, and no second section is started', () => {
    const { text, changed } = append(note, '## Missed tasks');
    expect(changed).toBe(true);
    expect(text.match(/^## missed tasks$/gim)).toEqual(['## Missed Tasks']);
    expect(text).toContain(`## Missed Tasks\n${line}\n\n## Completed`);
    // Undo finds it under the same heading.
    expect(removeLogEntry(text, { heading: '## Missed tasks', entry: line })).toEqual({ text: note, changed: true });
  });

  it('any case and spacing of the same level is the same heading; another level is not', () => {
    const lines = ['# Missed tasks', '###  missed   TASKS ', '## MISSED  tasks\t'];
    expect(findLogHeadingIndex(lines, '## Missed tasks')).toBe(2);
    expect(findLogHeadingIndex(lines, '### Missed tasks')).toBe(1);
    expect(findLogHeadingIndex(['## Missed tasks today', '## Missed'], '## Missed tasks')).toBe(-1);
    expect(findLogHeadingIndex(['## Missed tasks'], '')).toBe(-1);
  });

  it('a heading another level deep starts its own section, as before', () => {
    const { text } = append('# Day\n\n### Missed tasks\n', '## Missed tasks');
    expect(text).toBe(`# Day\n\n### Missed tasks\n\n## Missed tasks\n${line}\n`);
  });

  it('a setting that is not a heading line is matched exactly, as before', () => {
    expect(findLogHeadingIndex(['missed', 'Missed:'], 'Missed:')).toBe(1);
    expect(findLogHeadingIndex(['missed:'], 'Missed:')).toBe(-1);
  });

  it('the completion log finds its heading the same way', () => {
    const { text } = append(note, '## completed', '- ✅ 09:10 Another');
    expect(text).toContain('## Completed\n- ✅ 08:52 Fix the thing\n- ✅ 09:10 Another\n\n## Open loops');
  });

  it('gives the heading as the note writes it, or null', () => {
    expect(logHeadingAsWritten(note, '## Missed tasks')).toBe('## Missed Tasks');
    expect(logHeadingAsWritten(note.replace(/\n/g, '\r\n'), '## missed tasks')).toBe('## Missed Tasks');
    expect(logHeadingAsWritten('# Day\n', '## Missed tasks')).toBeNull();
    expect(logHeadingAsWritten(null, '## Missed tasks')).toBeNull();
    expect(logHeadingAsWritten('', '## Missed tasks')).toBeNull();
  });
});
