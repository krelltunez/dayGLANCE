import { describe, it, expect, vi } from 'vitest';
import { appendMissedLine, removeMissedLine, setVaultLineCancelled } from './routes.js';

// The three routes (docs/missed-tasks-log.md): the line alone through the
// Bridge, read-add-write on a vault here, the app's own copy otherwise. And
// Undo's removal on each.

const HEADING = '## Missed tasks';
const write = {
  path: 'Daily/2026-12-08.md', date: '2026-12-08', heading: HEADING, template: '# {{date}}\n',
  entry: '- ❌ 07:00–07:30 Morning run — overslept [recurring:: true]',
};
const config = { dailyNotesPath: 'Daily', dailyNotePattern: 'yyyy-MM-dd' };

// A vault of one folder, on either shell.
function vault(files = {}) {
  const store = { ...files };
  return {
    store,
    io: {
      emit: vi.fn(() => true),
      readFresh: vi.fn(async (_h, _p, date) => (date in store ? { text: store[date] } : null)),
      writeFile: vi.fn(async (_h, _p, date, text) => { store[date] = text; }),
      readNative: vi.fn((date) => ({ text: store[date] ?? '' })),
      writeNative: vi.fn((date, text) => { store[date] = text; return true; }),
    },
  };
}

// The app's notes as a state cell.
function appNotes(initial = {}) {
  const cell = { notes: initial };
  return { cell, setDailyNotes: (up) => { cell.notes = typeof up === 'function' ? up(cell.notes) : up; } };
}

describe('the Bridge route', () => {
  it('sends the line alone, as completion_log_append, and nothing else', async () => {
    const { io } = vault();
    const { cell, setDailyNotes } = appNotes({ '2026-12-08': { text: 'mine' } });
    expect(await appendMissedLine('bridge', write, { io, setDailyNotes, dailyNotes: cell.notes })).toEqual({ ok: true });
    expect(io.emit).toHaveBeenCalledTimes(1);
    expect(io.emit).toHaveBeenCalledWith('completion_log_append', write);
    expect(io.readFresh).not.toHaveBeenCalled();
    expect(cell.notes).toEqual({ '2026-12-08': { text: 'mine' } });
  });

  it('a refused queue is not ok, so the task stays', async () => {
    const { io } = vault();
    io.emit.mockReturnValue(false);
    expect(await appendMissedLine('bridge', write, { io })).toEqual({ ok: false, reason: 'queue' });
  });

  it('Undo cannot remove the line through the plugin yet: it says so and sends nothing (decision 6)', async () => {
    const { io } = vault();
    expect(await removeMissedLine('bridge', write, { io })).toEqual({ removed: false, reason: 'manual' });
    expect(io.emit).not.toHaveBeenCalled();
  });
});

describe('the direct route', () => {
  for (const vaultHandle of [{}, 'native']) {
    const shell = vaultHandle === 'native' ? 'native' : 'folder';
    it(`${shell}: reads fresh, adds the line, writes back; never as an intent`, async () => {
      const { io, store } = vault({ '2026-12-08': `# Tue\n\n${HEADING}\n- ❌ Earlier\n\n## Notes\nok\n` });
      const deps = { io, vaultHandle, obsidianConfig: config, dailyNotes: { '2026-12-08': { text: 'old copy' } } };
      expect(await appendMissedLine('direct', write, deps)).toEqual({ ok: true });
      expect(store['2026-12-08']).toBe(`# Tue\n\n${HEADING}\n- ❌ Earlier\n${write.entry}\n\n## Notes\nok\n`);
      expect(io.emit).not.toHaveBeenCalled();
      // A second press writes nothing, and says the line was there already:
      // it is then not that press's to take back.
      const writes = io.writeFile.mock.calls.length + io.writeNative.mock.calls.length;
      expect(await appendMissedLine('direct', write, deps)).toEqual({ ok: true, existed: true });
      expect(io.writeFile.mock.calls.length + io.writeNative.mock.calls.length).toBe(writes);
      // Undo takes the line and nothing else.
      expect(await removeMissedLine('direct', write, deps)).toEqual({ removed: true });
      expect(store['2026-12-08']).toBe(`# Tue\n\n${HEADING}\n- ❌ Earlier\n\n## Notes\nok\n`);
      // and an edited line is left alone.
      store['2026-12-08'] += `${HEADING}\n${write.entry} (edited)\n`;
      const edited = store['2026-12-08'];
      expect(await removeMissedLine('direct', write, deps)).toEqual({ removed: false, reason: 'changed' });
      expect(store['2026-12-08']).toBe(edited);
    });

    it(`${shell}: an empty read of a day the app has content for is refused, not written over`, async () => {
      const { io, store } = vault({ '2026-12-08': '' });
      const deps = { io, vaultHandle, obsidianConfig: config, dailyNotes: { '2026-12-08': { text: 'Real notes' } } };
      expect(await appendMissedLine('direct', write, deps)).toEqual({ ok: false, reason: 'empty' });
      expect(store['2026-12-08']).toBe('');
    });
  }

  it('a missing note is created from the template', async () => {
    const { io, store } = vault();
    expect(await appendMissedLine('direct', write, { io, vaultHandle: {}, obsidianConfig: config, dailyNotes: {} })).toEqual({ ok: true });
    expect(store['2026-12-08']).toContain('# 2026-12-08');
    expect(store['2026-12-08']).toContain(`${HEADING}\n${write.entry}\n`);
  });

  it('a note MISSING from this vault while the app holds text for that day is refused: no second note from the template', async () => {
    const { io, store } = vault();
    const deps = { io, vaultHandle: {}, obsidianConfig: config, dailyNotes: { '2026-12-08': { text: 'Written on the phone' } } };
    expect(await appendMissedLine('direct', write, deps)).toEqual({ ok: false, reason: 'missing' });
    expect(store).toEqual({});
    expect(io.writeFile).not.toHaveBeenCalled();
    // A note the app deleted (a tombstone) is as good as none.
    expect(await appendMissedLine('direct', write, { ...deps, dailyNotes: { '2026-12-08': { text: '', deleted: true } } })).toEqual({ ok: true });
  });

  it('a failed read or write is not ok', async () => {
    const failingRead = vault();
    failingRead.io.readFresh.mockRejectedValue(new Error('gone'));
    failingRead.io.readNative.mockReturnValue(null);
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(await appendMissedLine('direct', write, { io: failingRead.io, vaultHandle: {}, obsidianConfig: config })).toEqual({ ok: false, reason: 'read' });
      expect(await appendMissedLine('direct', write, { io: failingRead.io, vaultHandle: 'native', obsidianConfig: config })).toEqual({ ok: false, reason: 'read' });
      const failingWrite = vault({ '2026-12-08': '# Tue\n' });
      failingWrite.io.writeFile.mockRejectedValue(new Error('denied'));
      failingWrite.io.writeNative.mockReturnValue(false);
      expect(await appendMissedLine('direct', write, { io: failingWrite.io, vaultHandle: {}, obsidianConfig: config })).toEqual({ ok: false, reason: 'write' });
      expect(await appendMissedLine('direct', write, { io: failingWrite.io, vaultHandle: 'native', obsidianConfig: config })).toEqual({ ok: false, reason: 'write' });
    } finally { quiet.mockRestore(); }
  });
});

describe('the app route', () => {
  it('adds the line to the app\'s own copy, once, stamped; Undo removes exactly it', async () => {
    const { cell, setDailyNotes } = appNotes({ '2026-12-08': { text: 'Slept badly.\n', lastModified: '2026-12-08T08:00:00.000Z' } });
    const { io } = vault();
    expect(await appendMissedLine('app', write, { io, setDailyNotes, dailyNotes: cell.notes })).toEqual({ ok: true });
    expect(cell.notes['2026-12-08'].text).toBe(`Slept badly.\n\n${HEADING}\n${write.entry}\n`);
    expect(cell.notes['2026-12-08'].lastModified > '2026-12-08T08:00:00.000Z').toBe(true);
    const after = cell.notes;
    await appendMissedLine('app', write, { io, setDailyNotes, dailyNotes: cell.notes });
    expect(cell.notes).toBe(after); // nothing changed, not even the stamp
    expect(io.emit).not.toHaveBeenCalled();
    expect(io.readFresh).not.toHaveBeenCalled();

    expect(await removeMissedLine('app', write, { setDailyNotes, dailyNotes: cell.notes })).toEqual({ removed: true });
    expect(cell.notes['2026-12-08'].text).toBe(`Slept badly.\n\n${HEADING}\n`);
    expect(await removeMissedLine('app', write, { setDailyNotes, dailyNotes: cell.notes })).toEqual({ removed: false, reason: 'changed' });
  });

  it('a line the app\'s copy already holds is reported as there already', async () => {
    const { cell, setDailyNotes } = appNotes({});
    expect(await appendMissedLine('app', write, { setDailyNotes, dailyNotes: cell.notes })).toEqual({ ok: true });
    expect(await appendMissedLine('app', write, { setDailyNotes, dailyNotes: cell.notes })).toEqual({ ok: true, existed: true });
  });

  it('a note that only held the line is a deletion once it goes, as an emptied note is', async () => {
    const { cell, setDailyNotes } = appNotes({ '2026-12-08': { text: `${write.entry}\n` } });
    // a line the user moved out of the section is theirs: not found
    expect(await removeMissedLine('app', write, { setDailyNotes, dailyNotes: cell.notes })).toEqual({ removed: false, reason: 'changed' });
    cell.notes = { '2026-12-08': { text: `${HEADING}\n${write.entry}` } };
    // the heading stays, so the note is not blank
    await removeMissedLine('app', write, { setDailyNotes, dailyNotes: cell.notes });
    expect(cell.notes['2026-12-08']).toMatchObject({ text: HEADING });
  });
});

// A task that is a line in the vault: the line is marked cancelled before
// the task is binned, or the vault would put the task back.
describe('the task\'s own line', () => {
  const NOTE = '## Tasks\n- [ ] 09:00-09:30 Water the plants ^dg-k3x9\n  - a nested note\n- [ ] Feed the cat\n- [x] Done already ^dg-d0ne\n';
  const line = { path: 'Daily/2026-12-08.md', date: '2026-12-08', isNoteTask: false, blockId: 'k3x9', obsidianRawTitle: 'Water the plants' };

  it('through the Bridge: one task_cancel message naming the line, and nothing read here', async () => {
    const { io } = vault();
    expect(await setVaultLineCancelled('bridge', line, true, { io })).toEqual({ ok: true });
    expect(io.emit).toHaveBeenCalledWith('task_cancel', { path: line.path, blockId: 'k3x9', obsidianRawTitle: 'Water the plants', cancelled: true });
    expect(await setVaultLineCancelled('bridge', line, false, { io })).toEqual({ ok: true });
    expect(io.emit).toHaveBeenLastCalledWith('task_cancel', expect.objectContaining({ cancelled: false }));
    expect(io.readFresh).not.toHaveBeenCalled();
    io.emit.mockReturnValue(false);
    expect(await setVaultLineCancelled('bridge', line, true, { io })).toEqual({ ok: false, reason: 'queue' });
  });

  for (const vaultHandle of [{}, 'native']) {
    const shell = vaultHandle === 'native' ? 'native' : 'folder';
    it(`${shell}: only the checkbox of that line changes, and opening it again gives the note back byte for byte`, async () => {
      const { io, store } = vault({ '2026-12-08': NOTE });
      const deps = { io, vaultHandle, obsidianConfig: config, dailyNotes: { '2026-12-08': { text: NOTE } } };
      expect(await setVaultLineCancelled('direct', line, true, deps)).toEqual({ ok: true });
      expect(store['2026-12-08']).toBe(NOTE.replace('- [ ] 09:00', '- [-] 09:00'));
      // Asked twice: nothing more is written.
      const writes = io.writeFile.mock.calls.length + io.writeNative.mock.calls.length;
      expect(await setVaultLineCancelled('direct', line, true, deps)).toEqual({ ok: true });
      expect(io.writeFile.mock.calls.length + io.writeNative.mock.calls.length).toBe(writes);
      expect(await setVaultLineCancelled('direct', line, false, deps)).toEqual({ ok: true });
      expect(store['2026-12-08']).toBe(NOTE);
      expect(io.emit).not.toHaveBeenCalled();
    });
  }

  it('a line with no block id is found by its title; a completed line is never cancelled', async () => {
    const { io, store } = vault({ '2026-12-08': NOTE });
    const deps = { io, vaultHandle: {}, obsidianConfig: config, dailyNotes: {} };
    await setVaultLineCancelled('direct', { ...line, blockId: null, obsidianRawTitle: 'Feed the cat' }, true, deps);
    expect(store['2026-12-08']).toBe(NOTE.replace('- [ ] Feed the cat', '- [-] Feed the cat'));
    store['2026-12-08'] = NOTE;
    expect(await setVaultLineCancelled('direct', { ...line, blockId: 'd0ne', obsidianRawTitle: 'Done already' }, true, deps)).toEqual({ ok: true });
    expect(store['2026-12-08']).toBe(NOTE);
  });

  it('a line this device cannot reach is not ok: a project\'s note on the direct route, or no vault at all', async () => {
    const { io } = vault({ '2026-12-08': NOTE });
    const deps = { io, vaultHandle: {}, obsidianConfig: config, dailyNotes: {} };
    expect(await setVaultLineCancelled('direct', { ...line, path: 'Projects/House.md', date: null, isNoteTask: true }, true, deps)).toEqual({ ok: false, reason: 'vault' });
    expect(await setVaultLineCancelled('app', line, true, deps)).toEqual({ ok: false, reason: 'vault' });
    expect(io.readFresh).not.toHaveBeenCalled();
    expect(io.emit).not.toHaveBeenCalled();
  });

  it('a failed read or write is not ok, and nothing is half written', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const failingRead = vault({ '2026-12-08': NOTE });
      failingRead.io.readFresh.mockRejectedValue(new Error('gone'));
      expect(await setVaultLineCancelled('direct', line, true, { io: failingRead.io, vaultHandle: {}, obsidianConfig: config })).toEqual({ ok: false, reason: 'read' });
      const failingWrite = vault({ '2026-12-08': NOTE });
      failingWrite.io.writeFile.mockRejectedValue(new Error('denied'));
      expect(await setVaultLineCancelled('direct', line, true, { io: failingWrite.io, vaultHandle: {}, obsidianConfig: config })).toEqual({ ok: false, reason: 'write' });
      expect(failingWrite.store['2026-12-08']).toBe(NOTE);
    } finally { quiet.mockRestore(); }
  });
});
