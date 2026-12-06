#!/usr/bin/env node
// Runs the built Apple Intelligence helper and holds it to its wire contract
// (electron/native/intelligence-helper/Sources/main.swift): every request line
// is answered by exactly one line with the same id, noise on stdin is ignored,
// and the helper exits when stdin closes.
//
// It does not need the model. On a Mac without Apple Intelligence (every CI
// runner; any Mac older than macOS 26) the status is "unsupported" or another
// "no", and a completion is an error: both are still answers, and getting
// them proves the helper STARTS there, which is the point of weak-linking the
// framework. Where the model is available, a completion is asked for real.
//
//   node scripts/smoke-intelligence-helper.mjs [path-to-helper]
//
// Exits 0 with a note when there is no helper to run (not macOS, or the build
// step was skipped), so it can sit in any pipeline.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const helper = process.argv[2] || 'electron/native/intelligence-helper/build/dayglance-intelligence-helper';
if (process.platform !== 'darwin' || !existsSync(helper)) {
  console.log(`smoke-intelligence-helper: skipping (no helper at ${helper})`);
  process.exit(0);
}

const fail = (message) => { console.error(`smoke-intelligence-helper: FAIL: ${message}`); process.exit(1); };

const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map();
let rest = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  const parts = (rest + chunk).split('\n');
  rest = parts.pop() ?? '';
  for (const line of parts) {
    if (!line.trim()) continue;
    let frame;
    try { frame = JSON.parse(line); } catch { fail(`a line that is not JSON: ${line}`); }
    const resolve = waiting.get(frame.id);
    if (!resolve) fail(`an answer nobody asked for: ${line}`);
    waiting.delete(frame.id);
    let reply;
    try { reply = JSON.parse(frame.reply); } catch { fail(`a reply that is not JSON: ${line}`); }
    resolve(reply);
  }
});
child.on('error', (err) => fail(`could not start the helper: ${err.message}`));

const ask = (frame, seconds = 20) => new Promise((resolve) => {
  const timer = setTimeout(() => fail(`no answer to ${JSON.stringify(frame)} in ${seconds}s`), seconds * 1000);
  waiting.set(frame.id, (reply) => { clearTimeout(timer); resolve(reply); });
  child.stdin.write(JSON.stringify(frame) + '\n');
});

// Noise first: it must not be answered and must not stop what follows.
child.stdin.write('not json\n\n{"op":"status"}\n');

const status = await ask({ id: 's1', op: 'status' });
if (typeof status.availability !== 'string' || !status.availability) fail(`status without an availability: ${JSON.stringify(status)}`);
console.log(`smoke-intelligence-helper: status is ${JSON.stringify(status)}`);

const cancel = await ask({ id: 'c1', op: 'cancel', target: 'nothing' });
if (cancel.ok !== true) fail(`cancel was not acknowledged: ${JSON.stringify(cancel)}`);

const unknown = await ask({ id: 'u1', op: 'shell' });
if (!unknown.error) fail(`an unknown op was not refused: ${JSON.stringify(unknown)}`);

const answer = await ask({ id: 'a1', op: 'complete', instructions: 'Answer with one word.', prompt: 'Say hello.' }, 120);
if (status.availability === 'available') {
  if (typeof answer.text !== 'string' || !answer.text.trim()) fail(`the model is available and gave no text: ${JSON.stringify(answer)}`);
  console.log(`smoke-intelligence-helper: the model answered ${JSON.stringify(answer.text.trim().slice(0, 80))}`);
} else {
  if (typeof answer.error?.case !== 'string') fail(`no model, and the completion was not an error: ${JSON.stringify(answer)}`);
  console.log(`smoke-intelligence-helper: no model here, completion refused as "${answer.error.case}"`);
}

// Closing stdin is how the main process's death reaches the helper.
const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
child.stdin.end();
const code = await Promise.race([exited, new Promise((resolve) => setTimeout(() => resolve('timeout'), 5000))]);
if (code !== 0) fail(`the helper did not exit cleanly when stdin closed (${code})`);
console.log('smoke-intelligence-helper: OK');
