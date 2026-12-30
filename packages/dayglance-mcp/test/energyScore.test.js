import { describe, expect, it } from 'vitest';
import { buildMcpReadState, handleMcpRequest } from '../src/model.js';

const DAY = '2026-10-04';
const row = (value, owner, extra = {}) => ({ id: owner ? `${DAY}_${owner}` : DAY, date: DAY, owner, value, source: 'manual', setAt: '2026-10-04T07:30:00.000Z', ...extra });
const read = (energyScores, userSyncId = 'ann', method = 'get_day') => {
  const state = buildMcpReadState({ tasks: [], energyScores }, { now: Date.parse('2026-10-04T12:00:00Z'), timeZone: 'UTC', userSyncId });
  return handleMcpRequest(state, { method, params: { date: DAY } }).data;
};

describe('energy_score on the day reads', () => {
  it("is the connected user's, with where it came from and when", () => {
    expect(read([row(70, 'ann'), row(15, 'bob')]).energy_score).toEqual({ value: 70, source: 'manual', set_at: { date: DAY, time: '07:30' } });
  });

  it('is null when only another member, or nobody named, has one', () => {
    const data = read([row(15, 'bob'), row(33, null)]);
    expect(data.energy_score).toBeNull();
    expect(JSON.stringify(data)).not.toMatch(/15|33|bob/);
  });

  it('is 0 for a day set to 0 and null for one cleared or never set', () => {
    expect(read([row(0, 'ann')]).energy_score.value).toBe(0);
    expect(read([row(null, 'ann')]).energy_score).toBeNull();
    expect(read(undefined).energy_score).toBeNull();
  });

  it('reads the unowned value where no user is named', () => {
    expect(read([row(33, null)], null).energy_score.value).toBe(33);
  });

  it('is on each day of the week read', () => {
    const { days } = read([row(70, 'ann')], 'ann', 'get_week');
    expect(days.filter((d) => d.energy_score).map((d) => d.date)).toEqual([DAY]);
  });
});
