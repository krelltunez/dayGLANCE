import { ipcMain, app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  helperCandidates,
  helperFrame,
  isIntelligenceSupported,
  parseReplyLine,
  splitLines,
  failureReply,
} from './intelligenceProtocol.js';

// ── Apple Intelligence (macOS) ────────────────────────────────────────────────
//
// Apple's on-device language model as an AI provider, for the desktop build
// (docs/apple-intelligence.md). Electron cannot call the Foundation Models
// framework, so a signed Swift helper (electron/native/intelligence-helper)
// does, driven over stdin/stdout; this module is the plumbing between it and
// the renderer, which speaks the same three messages the iPhone shell answers
// (src/appleIntelligence.js).
//
// Lifecycle: one helper process per app session, spawned on the first message
// and reused; killed on quit. The helper exits on stdin EOF, so a crashed main
// process cannot orphan it. Everything no-ops on non-macOS platforms and when
// the helper binary is missing (Windows/Linux, a dev build that skipped
// `npm run build:helpers`): the preload reports no support and the renderer
// never offers the provider.
//
// Every request is answered exactly once: by the helper's line, or, if the
// helper dies or cannot be started, by a failure made here. A caller is never
// left waiting on a process that is gone.

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function helperPath(): string | null {
  const candidates = helperCandidates({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    devRoot: path.join(__dirname, '..'),
    join: path.join,
  });
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function supported(): boolean {
  return isIntelligenceSupported(process.platform, helperPath() !== null);
}

type Reply = Record<string, unknown> | null;

let child: ChildProcessWithoutNullStreams | null = null;
let stdoutRest = '';
let counter = 0;
const waiting = new Map<string, (reply: Reply) => void>();

function failAll(message: string): void {
  const callers = [...waiting.values()];
  waiting.clear();
  for (const resolve of callers) resolve(failureReply('helperExited', message));
}

function ensureHelper(): ChildProcessWithoutNullStreams | null {
  if (child && child.exitCode === null && !child.killed) return child;
  const bin = helperPath();
  if (!bin) return null;

  const proc = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  child = proc;
  stdoutRest = '';
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (chunk: string) => {
    const { lines, rest } = splitLines(stdoutRest + chunk);
    stdoutRest = rest;
    for (const line of lines) {
      const answer = parseReplyLine(line);
      if (!answer) continue;
      const resolve = waiting.get(answer.frameId);
      if (!resolve) continue;
      waiting.delete(answer.frameId);
      resolve(answer.reply);
    }
  });
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', () => { /* framework chatter; never the renderer's concern */ });
  // A write after the helper has died surfaces as EPIPE on stdin. Without a
  // listener that is an unhandled stream error in the MAIN process; with one,
  // the exit handler below answers everyone who was waiting.
  proc.stdin.on('error', () => { /* handled via exit */ });
  proc.on('error', () => {
    if (child === proc) child = null;
    failAll('the Apple Intelligence helper could not be started');
  });
  proc.on('exit', () => {
    if (child === proc) child = null;
    failAll('the Apple Intelligence helper exited');
  });
  return proc;
}

function ask(message: unknown, senderId: number): Promise<Reply> {
  const frame = helperFrame(message, senderId, () => `m${++counter}`);
  if (frame.kind === 'refused') return Promise.resolve(failureReply('badRequest', frame.reason));
  const proc = ensureHelper();
  if (!proc) return Promise.resolve(failureReply('unavailable', ''));
  return new Promise<Reply>((resolve) => {
    waiting.set(frame.frameId, resolve);
    try {
      proc.stdin.write(frame.line);
    } catch {
      waiting.delete(frame.frameId);
      resolve(failureReply('helperExited', 'the Apple Intelligence helper is not running'));
    }
  });
}

export function registerIntelligenceHandlers(): void {
  // Synchronous on purpose: the preload reads it once at startup and exposes a
  // constant. It says only that the helper is there; whether this Mac can run
  // the model is the helper's `status` answer.
  ipcMain.on('intelligence:supports', (event) => {
    event.returnValue = supported();
  });

  ipcMain.handle('intelligence:send', (event, message: unknown) => {
    if (!supported()) return failureReply('unavailable', '');
    return ask(message, event.sender.id);
  });

  app.on('will-quit', () => {
    const proc = child;
    if (!proc) return;
    try { proc.stdin.end(); } catch { /* already gone */ }
    try { proc.kill(); } catch { /* already gone */ }
    child = null;
  });
}
