import { describe, it, expect } from 'vitest';
import {
  callFrameId,
  failureReply,
  helperCandidates,
  helperFrame,
  isIntelligenceSupported,
  parseReplyLine,
  splitLines,
  HELPER_NAME,
  MAX_REQUEST_CHARS,
} from './intelligenceProtocol.js';

// The helper is a separate Swift process the tests cannot run. What they CAN
// pin is the contract on each side of the pipe: every message the renderer
// sends becomes a line the helper reads (or is refused before it gets there),
// every line the helper writes releases exactly the caller it answers, and
// nothing unexpected on stdout takes the other calls down.

const ids = () => { let n = 0; return () => `m${++n}`; };
const sent = (frame: ReturnType<typeof helperFrame>) => {
  if (frame.kind === 'refused') throw new Error(`refused: ${frame.reason}`);
  return JSON.parse(frame.line);
};

describe('helperFrame', () => {
  it('frames a status question with an id of its own', () => {
    const frame = helperFrame({ op: 'status' }, 3, ids());
    expect(frame).toMatchObject({ kind: 'status', frameId: 'm1' });
    expect(sent(frame)).toEqual({ id: 'm1', op: 'status' });
  });

  it('frames a completion under the id its cancel can name', () => {
    const frame = helperFrame({ op: 'complete', id: 'ai-1', instructions: 'Be brief.', prompt: 'Hi' }, 3, ids());
    expect(frame).toMatchObject({ kind: 'complete', frameId: callFrameId(3, 'ai-1') });
    expect(sent(frame)).toEqual({ id: callFrameId(3, 'ai-1'), op: 'complete', instructions: 'Be brief.', prompt: 'Hi' });
  });

  it('frames a cancel that targets the completion, with an id of its own', () => {
    const frame = helperFrame({ op: 'cancel', id: 'ai-1' }, 3, ids());
    expect(sent(frame)).toEqual({ id: 'm1', op: 'cancel', target: callFrameId(3, 'ai-1') });
  });

  // MUTATION: key the call on its id alone, and the tray popup's first call
  // and the main window's first call are the same call to the helper: one
  // gets the other's answer.
  it('keeps two windows apart when their calls share an id', () => {
    expect(callFrameId(1, 'ai-1')).not.toBe(callFrameId(2, 'ai-1'));
  });

  it('is one line, whatever the text holds', () => {
    const frame = helperFrame({ op: 'complete', id: 'a', instructions: 'line one\nline two', prompt: 'a\r\nb c' }, 1, ids());
    if (frame.kind === 'refused') throw new Error('refused');
    expect(frame.line.endsWith('\n')).toBe(true);
    expect(frame.line.slice(0, -1)).not.toContain('\n');
    expect(sent(frame).prompt).toBe('a\r\nb c');
  });

  it('takes missing instructions as none', () => {
    expect(sent(helperFrame({ op: 'complete', id: 'a', prompt: 'p' }, 1, ids())).instructions).toBe('');
  });

  it('passes the answer\'s shape on as it came, and nothing else as one', () => {
    const schema = JSON.stringify({ kind: 'object', properties: [{ name: 'a', value: { kind: 'string' } }] });
    expect(sent(helperFrame({ op: 'complete', id: 'a', prompt: 'p', schema }, 1, ids())).schema).toBe(schema);
    for (const not of [undefined, '', { kind: 'object' }, 7, null]) {
      const line = sent(helperFrame({ op: 'complete', id: 'a', prompt: 'p', schema: not }, 1, ids()));
      expect('schema' in line, JSON.stringify(not)).toBe(false);
    }
  });

  it('counts the shape in the size of a call', () => {
    const big = 'x'.repeat(MAX_REQUEST_CHARS);
    expect(helperFrame({ op: 'complete', id: 'a', prompt: 'p', schema: big }, 1, ids()).kind).toBe('refused');
  });

  it.each([
    ['nothing', null],
    ['a string', 'status'],
    ['an unknown op', { op: 'shell' }],
    ['a completion without an id', { op: 'complete', prompt: 'p' }],
    ['a completion without a prompt', { op: 'complete', id: 'a' }],
    ['a prompt that is not text', { op: 'complete', id: 'a', prompt: { toString: () => 'x' } }],
    ['a cancel without an id', { op: 'cancel' }],
  ])('refuses %s before it reaches the helper', (_label, message) => {
    expect(helperFrame(message, 1, ids()).kind).toBe('refused');
  });

  it('refuses a call far past anything the model could read', () => {
    const big = 'x'.repeat(MAX_REQUEST_CHARS);
    expect(helperFrame({ op: 'complete', id: 'a', instructions: 'i', prompt: big }, 1, ids()).kind).toBe('refused');
    expect(helperFrame({ op: 'complete', id: 'a', instructions: '', prompt: big }, 1, ids()).kind).toBe('complete');
  });
});

describe('parseReplyLine', () => {
  const line = (id: string, reply: unknown) => JSON.stringify({ id, reply: JSON.stringify(reply) });

  it('opens the answer the Swift core wrote, for the frame it names', () => {
    expect(parseReplyLine(line('m1', { availability: 'available', contextSize: 4096 })))
      .toEqual({ frameId: 'm1', reply: { availability: 'available', contextSize: 4096 } });
    expect(parseReplyLine(line('call:1:a', { text: 'line one\nline two' })))
      .toEqual({ frameId: 'call:1:a', reply: { text: 'line one\nline two' } });
    expect(parseReplyLine(line('m2', { error: { case: 'exceededContextWindowSize', type: 'T', message: 'm' } }))?.reply)
      .toEqual({ error: { case: 'exceededContextWindowSize', type: 'T', message: 'm' } });
  });

  // MUTATION: drop a line whose reply cannot be opened, and its caller waits
  // on an answer that already came.
  it('releases the caller even when the answer cannot be opened', () => {
    expect(parseReplyLine('{"id":"m1","reply":"not json"}')).toEqual({ frameId: 'm1', reply: null });
    expect(parseReplyLine('{"id":"m1"}')).toEqual({ frameId: 'm1', reply: null });
    expect(parseReplyLine('{"id":"m1","reply":"[1,2]"}')).toEqual({ frameId: 'm1', reply: null });
  });

  it('ignores anything that is not an answer', () => {
    for (const noise of ['', '   ', 'objc[123]: Class X is implemented in both', '{"reply":"{}"}', '[1]', '"x"', '{"id":7}']) {
      expect(parseReplyLine(noise)).toBeNull();
    }
  });
});

describe('splitLines', () => {
  it('keeps the unfinished tail for the next chunk', () => {
    expect(splitLines('{"a":1}\n{"b":2}\n{"c"')).toEqual({ lines: ['{"a":1}', '{"b":2}'], rest: '{"c"' });
    expect(splitLines('half')).toEqual({ lines: [], rest: 'half' });
    expect(splitLines('whole\n')).toEqual({ lines: ['whole'], rest: '' });
  });

  it('puts an answer back together from the pieces a pipe delivers', () => {
    const whole = JSON.stringify({ id: 'm1', reply: JSON.stringify({ text: 'x'.repeat(5000) }) }) + '\n';
    let rest = '';
    const lines: string[] = [];
    for (let i = 0; i < whole.length; i += 700) {
      const out = splitLines(rest + whole.slice(i, i + 700));
      rest = out.rest;
      lines.push(...out.lines);
    }
    expect(lines).toHaveLength(1);
    expect(parseReplyLine(lines[0])?.reply).toEqual({ text: 'x'.repeat(5000) });
  });
});

describe('where the helper is, and whether there is one', () => {
  const join = (...parts: string[]) => parts.join('/');

  it('is under Resources in a packaged app and in the build output in dev', () => {
    expect(helperCandidates({ isPackaged: true, resourcesPath: '/App/Contents/Resources', devRoot: '/repo', join }))
      .toEqual([`/App/Contents/Resources/intelligence-helper/${HELPER_NAME}`]);
    expect(helperCandidates({ isPackaged: false, resourcesPath: '/x', devRoot: '/repo', join }))
      .toEqual([`/repo/electron/native/intelligence-helper/build/${HELPER_NAME}`]);
  });

  it('is macOS only, and only when the helper shipped', () => {
    expect(isIntelligenceSupported('darwin', true)).toBe(true);
    expect(isIntelligenceSupported('darwin', false)).toBe(false);
    expect(isIntelligenceSupported('win32', true)).toBe(false);
    expect(isIntelligenceSupported('linux', true)).toBe(false);
  });

  it('answers a caller it could not ask in the shape the web layer reads', () => {
    expect(failureReply('helperExited', 'gone')).toEqual({ error: { case: 'helperExited', type: '', message: 'gone' } });
  });
});
