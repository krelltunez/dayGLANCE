import { describe, it, expect } from 'vitest';
import { GONE_KEEP_MS, HELD_NOTES_MAX, goneLines, noteDeletedHere, noteLinesSeen, type HeldLines } from '../src/heldLines';

const T = (n: number) => new Date(Date.UTC(2026, 11, 31) + n).toISOString();
const line = (...tokens: string[]) => tokens.map((t) => `- [ ] x ^dg-${t}`).join('\n');

describe('heldLines', () => {
  it('says nothing of a note never reported, and names only what was here', () => {
    expect(goneLines({}, 'a.md', line('a1'), T(0))).toBeUndefined();
    const held = noteLinesSeen({}, 'a.md', line('a1', 'a2'), T(0));
    expect(goneLines(held, 'a.md', line('a2'), T(1))).toEqual({ a1: T(1) });
    expect(goneLines(held, 'a.md', line('a1', 'a2', 'a3'), T(1))).toEqual({});
  });
  it('repeats a removal with its first time, and forgets it when the line is back', () => {
    let held = noteLinesSeen({}, 'a.md', line('a1', 'a2'), T(0));
    held = noteLinesSeen(held, 'a.md', line('a2'), T(1));
    expect(goneLines(held, 'a.md', line('a2', 'a3'), T(5))).toEqual({ a1: T(1) });
    expect(goneLines(held, 'a.md', line('a1', 'a2'), T(5))).toEqual({});
    expect(goneLines(held, 'a.md', line('a2'), T(2 + GONE_KEEP_MS))).toEqual({});
  });
  it('a note deleted here and back without its lines has lost them', () => {
    const held = noteDeletedHere(noteLinesSeen({}, 'a.md', line('a1'), T(0)), 'a.md', T(1));
    expect(goneLines(held, 'a.md', '', T(9))).toEqual({ a1: T(1) });
    expect(noteDeletedHere({}, 'b.md', T(1))).toEqual({});
  });
  it('changes nothing for a note as it was, and keeps the notes reported last', () => {
    let held: HeldLines = noteLinesSeen({}, 'n0', line('a1'), T(0));
    expect(noteLinesSeen(held, 'n0', line('a1'), T(1))).toBe(held);
    for (let i = 1; i <= HELD_NOTES_MAX; i++) held = noteLinesSeen(held, `n${i}`, '', T(1));
    expect(Object.keys(held)).toHaveLength(HELD_NOTES_MAX);
    expect(held.n0).toBeUndefined();
  });
});
