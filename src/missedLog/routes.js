// Log as missed: the three routes the line takes (docs/missed-tasks-log.md,
// "Where the line is written"), and the way back for Undo. One place in
// each setup, and never the whole note: updateDailyNote sends the whole note
// and is not used.
//
// The first two are the completion log's routes (hooks/useCompletionLog.js),
// with one difference: on the direct route the line is NOT also sent as an
// intent. The completion log sends both because its line is permanent and
// two writers converge on it by the exact-line dedupe. A missed line can be
// taken back, and an intent still queued after an Undo would put it back.
//
// Every writer answers { ok, reason? }. ok means the note holds the line
// now (or, through the Bridge, that the line is queued for the plugin): the
// action removes the task only then.
import { applyBridgeIntent, removeLogEntry } from '@glance-apps/obsidian-format';
import { emitBridgeIntent } from '../utils/obsidianBridgeStream.js';
import {
  readDailyNoteFresh, writeDailyNoteFile, readDailyNoteNative, writeDailyNoteNative,
} from '../obsidian.js';
import { emptyReadIsAbsent } from '../hooks/useCompletionLog.js';
import { appendToAppNote, removeFromAppNote } from './core.js';

const defaultIo = {
  emit: emitBridgeIntent,
  readFresh: readDailyNoteFresh,
  writeFile: writeDailyNoteFile,
  readNative: readDailyNoteNative,
  writeNative: writeDailyNoteNative,
};

// The vault's note, read fresh: { text } (null text: no such note) or
// { failed: true }. Native reports an absent note as "", which reads as
// absent here only when the app holds nothing for that day: the
// emptyReadIsAbsent rule, for the 2026-09-07 blank note Obsidian created
// before Sync had pulled the real one.
async function readVaultNote({ io, vaultHandle, obsidianConfig, date, knownText }) {
  if (vaultHandle === 'native') {
    const note = io.readNative(date);
    if (note === null) return { failed: 'read' };
    if (note.text === '') return emptyReadIsAbsent(knownText) ? { text: null } : { failed: 'empty' };
    return { text: note.text };
  }
  try {
    const note = await io.readFresh(vaultHandle, obsidianConfig?.dailyNotesPath || '', date, obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd');
    if (note?.text === '' && !emptyReadIsAbsent(knownText)) return { failed: 'empty' };
    return { text: note?.text ?? null };
  } catch (error) {
    console.error('[missed log] daily note read failed:', date, error);
    return { failed: 'read' };
  }
}

async function writeVaultNote({ io, vaultHandle, obsidianConfig, date, text }) {
  if (vaultHandle === 'native') return io.writeNative(date, text) === true;
  try {
    await io.writeFile(vaultHandle, obsidianConfig?.dailyNotesPath || '', date, text, obsidianConfig?.dailyNotePattern || 'yyyy-MM-dd');
    return true;
  } catch (error) {
    console.error('[missed log] daily note write failed:', date, error);
    return false;
  }
}

/**
 * Add the line by `route` ('bridge' | 'direct' | 'app').
 *
 * @param {string} route
 * @param {{ path, date, heading, template, entry }} write  missedLogWrite(...)
 * @param {object} deps
 * @param {*} [deps.vaultHandle]     the direct route's vault: 'native' or a folder handle
 * @param {object} [deps.obsidianConfig]
 * @param {object} [deps.dailyNotes] the app's notes, for the read guard and the app route
 * @param {Function} [deps.setDailyNotes] the app route's writer
 * @param {object} [deps.io]         the I/O, for tests
 * @returns {Promise<{ ok: boolean, reason?: string }>}
 */
export async function appendMissedLine(route, write, { vaultHandle, obsidianConfig, dailyNotes, setDailyNotes, io = defaultIo } = {}) {
  if (route === 'bridge') {
    return io.emit('completion_log_append', write) ? { ok: true } : { ok: false, reason: 'queue' };
  }
  if (route === 'direct') {
    const knownText = dailyNotes?.[write.date]?.text;
    const note = await readVaultNote({ io, vaultHandle, obsidianConfig, date: write.date, knownText });
    if (note.failed) return { ok: false, reason: note.failed };
    // A missing note is created from the template, with the vault's
    // creation frontmatter, as the completion log creates one.
    const applied = applyBridgeIntent(note.text, { type: 'completion_log_append', ...write });
    if (!applied.changed) return applied.text === null ? { ok: false, reason: 'write' } : { ok: true };
    return (await writeVaultNote({ io, vaultHandle, obsidianConfig, date: write.date, text: applied.text }))
      ? { ok: true } : { ok: false, reason: 'write' };
  }
  if (route === 'app') {
    if (typeof setDailyNotes !== 'function') return { ok: false, reason: 'write' };
    // Applied inside the updater, against the notes as they are then: the
    // applier dedupes, so a second application changes nothing.
    setDailyNotes((prev) => {
      const text = appendToAppNote(prev?.[write.date], write);
      return text === null ? prev : { ...prev, [write.date]: { text, lastModified: new Date().toISOString() } };
    });
    return { ok: true };
  }
  return { ok: false, reason: 'route' };
}

/**
 * Undo's half for the line: remove it while the note still holds it exactly.
 *
 * @returns {Promise<{ removed: boolean, reason?: 'changed' | 'manual' | 'read' | 'write' }>}
 *   'changed': the line was edited or the note is gone, so it was left;
 *   'manual': through the Bridge, which cannot remove a line yet (decision 6):
 *   the user removes it in Obsidian.
 */
export async function removeMissedLine(route, write, { vaultHandle, obsidianConfig, dailyNotes, setDailyNotes, io = defaultIo } = {}) {
  if (route === 'bridge') return { removed: false, reason: 'manual' };
  if (route === 'direct') {
    const note = await readVaultNote({ io, vaultHandle, obsidianConfig, date: write.date, knownText: dailyNotes?.[write.date]?.text });
    if (note.failed) return { removed: false, reason: 'read' };
    const removed = removeLogEntry(note.text, write);
    if (!removed.changed) return { removed: false, reason: 'changed' };
    return (await writeVaultNote({ io, vaultHandle, obsidianConfig, date: write.date, text: removed.text }))
      ? { removed: true } : { removed: false, reason: 'write' };
  }
  if (route === 'app') {
    if (removeFromAppNote(dailyNotes?.[write.date], write) === null) return { removed: false, reason: 'changed' };
    setDailyNotes((prev) => {
      const text = removeFromAppNote(prev?.[write.date], write);
      if (text === null) return prev;
      // A note left blank is a deletion, as updateDailyNote records one.
      const lastModified = new Date().toISOString();
      return { ...prev, [write.date]: text.trim() ? { text, lastModified } : { text: '', lastModified, deleted: true } };
    });
    return { removed: true };
  }
  return { removed: false, reason: 'changed' };
}
