import { describe, expect, it } from 'vitest';
import { parseAiJSON, withMatchedBrackets } from './ai.js';

const unreadable = (text) => {
  try { parseAiJSON(text); } catch (err) { return err.code; }
  return 'read';
};

describe('reading the JSON in an answer', () => {
  it('reads plain and fenced JSON as it is', () => {
    expect(parseAiJSON('{"a":[1,2]}')).toEqual({ a: [1, 2] });
    expect(parseAiJSON('Here:\n```json\n{"a":[1,2]}\n```\nDone.')).toEqual({ a: [1, 2] });
    expect(parseAiJSON('[{"a":1}]')).toEqual([{ a: 1 }]);
  });

  it('says so when there is none', () => {
    expect(unreadable('I cannot help with that.')).toBe('AI_JSON');
    expect(unreadable('')).toBe('AI_JSON');
  });

  // The on-device model's answer to "Make pancakes", as it came (#2497).
  it('reads a list the model closed with the wrong bracket', () => {
    expect(parseAiJSON('{ "subtasks": [ { "title": "Measure flour and milk", "duration": 20 } } }'))
      .toEqual({ subtasks: [{ title: 'Measure flour and milk', duration: 20 }] });
  });

  it('reads an object closed as a list, a surplus closer, and both with a stray comma', () => {
    expect(parseAiJSON('{"a":{"b":1]}')).toEqual({ a: { b: 1 } });
    expect(parseAiJSON('{"a":[1,2]}}')).toEqual({ a: [1, 2] });
    expect(parseAiJSON('{"a":[{"b":1},}}')).toEqual({ a: [{ b: 1 }] });
  });

  // aiJSON refuses a cut-off answer before reading it; the reader must not
  // undo that by closing what the model never closed.
  it('does not finish an answer that was cut off', () => {
    expect(unreadable('{"subtasks":[{"title":"a"},{"title":"b"')).toBe('AI_JSON');
    expect(unreadable('{"subtasks":[{"title":"a"},{"title":"b"}')).toBe('AI_JSON');
    expect(unreadable('{"subtasks":[{"title":"a"},{"title":"b')).toBe('AI_JSON');
  });
});

describe('matching brackets', () => {
  it('leaves balanced text alone', () => {
    for (const text of ['{"a":[1,{"b":[]}]}', '[]', '{}', 'no brackets', '']) {
      expect(withMatchedBrackets(text)).toBe(text);
    }
  });

  it('does not read brackets inside a string, nor an escaped quote as its end', () => {
    const text = '{"a":"x]}\\"y[","b":[1,2}}';
    expect(withMatchedBrackets(text)).toBe('{"a":"x]}\\"y[","b":[1,2]}');
    expect(JSON.parse(withMatchedBrackets(text))).toEqual({ a: 'x]}"y[', b: [1, 2] });
  });

  it('returns the text as it came when something is left open', () => {
    for (const text of ['{"a":[1,2', '{"a":"unfinished', '[[1]']) {
      expect(withMatchedBrackets(text)).toBe(text);
    }
  });
});
