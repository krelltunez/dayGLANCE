import { describe, expect, it } from 'vitest';
import { blocksBesideFabs, fabFoot } from './timelineFabs.js';

const foot = fabFoot({ endMinute: 1440, hourHeight: 160 });
const ids = (blocks, at = foot) => [...blocksBesideFabs(blocks.map(([id, start, end]) => ({ id, start, end })), at)].sort();

describe('blocks beside the Add buttons', () => {
  it('are those whose top is under them', () => {
    expect(ids([['late', 1400, 1440], ['noon', 720, 780], ['long', 900, 1440]].slice(0, 2))).toEqual(['late']);
    expect(ids([['long', 900, 1440]])).toEqual([]);
  });
  it('take the blocks they overlap with them, and no other', () => {
    expect(ids([['a', 1300, 1390], ['b', 1385, 1440], ['c', 1200, 1300]])).toEqual(['a', 'b']);
  });
  it('are none where the buttons are not', () => expect(ids([['late', 1400, 1440]], null)).toEqual([]));
  it('start lower on a taller hour', () => {
    expect(fabFoot({ endMinute: 1440, hourHeight: 320 }).to).toBeGreaterThan(foot.to);
  });
});
