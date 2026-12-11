import { describe, it, expect } from 'vitest';
import { formatMissedLogEntry, removeLogEntry, DEFAULT_MISSED_LOG_HEADING } from './missedLog.js';
import { applyBridgeIntent } from './bridgeStream.js';
import { parseTasksFromMarkdown, planStampInsertions } from './taskLines.js';

// The missed log's line (docs/missed-tasks-log.md): never task-shaped, one
// line, the planned window as given, the reason after a dash, the
// completion log's fields and the title's tags. And its Undo: the exact line
// removed, nothing else.

const HEADING = '## Missed tasks';
const append = (text, entry, extra = {}) => applyBridgeIntent(text, {
  type: 'completion_log_append', heading: HEADING, entry, date: '2026-12-08', template: '', ...extra,
});

describe('formatMissedLogEntry', () => {
  it('the drafted shape: window, label, reason, fields, then tags', () => {
    expect(formatMissedLogEntry({
      title: 'Morning run #fitness', startTime: '07:00', duration: 30, reason: 'overslept', recurring: true,
    })).toBe('- ❌ 07:00–07:30 Morning run — overslept [recurring:: true] #fitness');
    expect(formatMissedLogEntry({ title: 'Call the bank', deadline: '2026-12-08' }))
      .toBe('- ❌ Call the bank [due:: 2026-12-08]');
  });

  it('fields in the completion log\'s order, and its omission rules', () => {
    expect(formatMissedLogEntry({
      title: 'Draft #work report', startTime: '9:05', duration: 90, projectName: 'Q4\nreview', priority: 2, deadline: '2026-12-10',
    })).toBe('- ❌ 09:05–10:35 Draft report [project:: Q4 review] [priority:: 2] [due:: 2026-12-10] #work');
    expect(formatMissedLogEntry({ title: 'Plain', priority: 0, deadline: 'soon', projectName: '  ', recurring: false }))
      .toBe('- ❌ Plain');
  });

  it('the window: none for all-day or a bad time, the start alone without a duration, wrapped past midnight', () => {
    expect(formatMissedLogEntry({ title: 'Holiday', startTime: '00:00', duration: 1440, allDay: true })).toBe('- ❌ Holiday');
    expect(formatMissedLogEntry({ title: 'Odd', startTime: '25:00', duration: 30 })).toBe('- ❌ Odd');
    expect(formatMissedLogEntry({ title: 'Odd', startTime: 'later' })).toBe('- ❌ Odd');
    expect(formatMissedLogEntry({ title: 'Call', startTime: '14:00' })).toBe('- ❌ 14:00 Call');
    expect(formatMissedLogEntry({ title: 'Call', startTime: '14:00', duration: 0 })).toBe('- ❌ 14:00 Call');
    expect(formatMissedLogEntry({ title: 'Night shift', startTime: '23:30', duration: 60 })).toBe('- ❌ 23:30–00:30 Night shift');
  });

  it('a reason is flattened to one line, and a blank one is left out', () => {
    expect(formatMissedLogEntry({ title: 'Run', reason: 'rain\r\n\nand wind  ' })).toBe('- ❌ Run — rain and wind');
    expect(formatMissedLogEntry({ title: 'Run', reason: ' \n ' })).toBe('- ❌ Run');
    expect(formatMissedLogEntry({ title: 'Run', reason: null })).toBe('- ❌ Run');
  });

  it('a web address keeps its fragment; a tags-only title keeps its tags as the label', () => {
    const line = formatMissedLogEntry({ title: 'Read https://example.com/guide#setup #docs' });
    expect(line).toBe('- ❌ Read https://example.com/guide#setup #docs');
    expect(formatMissedLogEntry({ title: '#inbox' })).toBe('- ❌ #inbox');
  });

  it('THE SCAN-COLLISION PIN: no title or reason makes a line the parser or the stamper can match', () => {
    const hostile = [
      { title: '[ ] looks like a checkbox' },
      { title: '- [ ] a full task line #obsidian', reason: '- [x] and another' },
      { title: 'multi\n- [ ] smuggled line', reason: 'one\n- [ ] two ^dg-abc' },
      { title: '', reason: '' },
      { title: 'Run', startTime: '07:00', duration: 30, reason: '\n- [ ] Run 07:00' },
    ];
    for (const f of hostile) {
      const line = formatMissedLogEntry(f);
      expect(line.includes('\n')).toBe(false);
      expect(line.startsWith('- ❌')).toBe(true);
      const { scheduledTasks, inboxTasks } = parseTasksFromMarkdown(`${HEADING}\n${line}\n`, '2026-12-08');
      expect(scheduledTasks.length + inboxTasks.length).toBe(0);
      expect(planStampInsertions(`${line}\n`, '2026-12-08')).toEqual([]);
      // and the applier accepts it: it refuses only a multi-line entry
      expect(append('# Tue\n', line).changed).toBe(true);
    }
  });

  it('the English heading', () => {
    expect(DEFAULT_MISSED_LOG_HEADING).toBe('## Missed tasks');
  });
});

describe('removeLogEntry', () => {
  const line = formatMissedLogEntry({ title: 'Morning run #fitness', startTime: '07:00', duration: 30, reason: 'overslept', recurring: true });

  it('undoes an append into an existing section exactly, line endings included', () => {
    for (const eol of ['\n', '\r\n']) {
      const before = ['# Tue', '', HEADING, '- ❌ Earlier miss', '', '## Notes', 'text', ''].join(eol);
      const added = append(before, line).text;
      expect(added).toContain(line);
      const undone = removeLogEntry(added, { heading: HEADING, entry: line });
      expect(undone).toEqual({ text: before, changed: true });
    }
  });

  it('keeps the heading the append created: it may have been the user\'s by then', () => {
    const added = append('# Tue\n', line).text;
    const { text, changed } = removeLogEntry(added, { heading: HEADING, entry: line });
    expect(changed).toBe(true);
    expect(text).toBe(`# Tue\n\n${HEADING}\n`);
  });

  it('leaves the note alone when the line was edited, moved, or its heading renamed', () => {
    const added = append('# Tue\n\n## Notes\n', line).text;
    const edited = added.replace('overslept', 'overslept again');
    expect(removeLogEntry(edited, { heading: HEADING, entry: line })).toEqual({ text: edited, changed: false });

    const moved = `# Tue\n${HEADING}\n\n## Notes\n${line}\n`;
    expect(removeLogEntry(moved, { heading: HEADING, entry: line })).toEqual({ text: moved, changed: false });

    const renamed = added.replace(HEADING, '## Misses');
    expect(removeLogEntry(renamed, { heading: HEADING, entry: line })).toEqual({ text: renamed, changed: false });
  });

  it('tolerates trailing blanks as the applier\'s dedupe does, and takes only one copy, the last', () => {
    const text = `${HEADING}\n${line}\n- ❌ Other\n${line}   \n`;
    expect(removeLogEntry(text, { heading: HEADING, entry: line }).text).toBe(`${HEADING}\n${line}\n- ❌ Other\n`);
  });

  it('a missing note, an empty or multi-line entry, or no heading changes nothing', () => {
    expect(removeLogEntry(null, { heading: HEADING, entry: line })).toEqual({ text: null, changed: false });
    const text = `${HEADING}\n${line}\n`;
    for (const target of [{ heading: HEADING, entry: '' }, { heading: HEADING, entry: `${line}\nx` }, { heading: '', entry: line }, {}]) {
      expect(removeLogEntry(text, target)).toEqual({ text, changed: false });
    }
    expect(removeLogEntry(text)).toEqual({ text, changed: false });
  });

  it('an append replayed after an undo writes the line once again: undo and retry compose', () => {
    const before = `# Tue\n${HEADING}\n- ❌ Earlier miss\n`;
    const once = append(before, line).text;
    expect(append(once, line).changed).toBe(false); // the dedupe
    const undone = removeLogEntry(once, { heading: HEADING, entry: line }).text;
    expect(undone).toBe(before);
    expect(append(undone, line).text).toBe(once);
  });
});
