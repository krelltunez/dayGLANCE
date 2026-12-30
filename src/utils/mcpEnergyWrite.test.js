import { describe, expect, it, vi } from 'vitest';
import { buildMcpReadState } from '@glance-apps/dayglance-mcp/model';
import { setEnergyScore } from '@glance-apps/dayglance-vault';
import { handleMcpWrite, isWriteMethod } from './mcpWriteModel.js';

// dayglance_set_energy in the renderer, over a store that keeps what is
// written: the write, the read after it, and the undo.
const DAY = '2026-10-04';
const NOW = Date.parse('2026-10-04T12:00:00.000Z');

function app({ rows = [], me = 'ann' } = {}) {
  let energyScores = rows;
  const setEnergy = vi.fn((date, value, source) => {
    energyScores = setEnergyScore(energyScores, { date, owner: me, value, source });
  });
  const setters = { setEnergy, setTasks: vi.fn(), setUnscheduledTasks: vi.fn(), setRecurringTasks: vi.fn(), setRecycleBin: vi.fn() };
  const state = () => buildMcpReadState({ tasks: [], unscheduledTasks: [], energyScores }, { now: NOW, timeZone: 'UTC', userSyncId: me });
  return {
    setEnergy,
    get rows() { return energyScores; },
    write: (value, date = DAY) => handleMcpWrite(state(), setters, { method: 'set_energy', params: { date, value } }),
    undo: (...ops) => handleMcpWrite(state(), setters, { method: 'undo_mcp_writes', params: { ops } }),
    typed: (value) => { setEnergy(DAY, value, 'manual'); },
    value: (date = DAY) => energyScores.find((r) => r.date === date && r.owner === me)?.value ?? null,
  };
}

describe('set_energy', () => {
  it('sets the day for the connected user and answers with it and what was there', () => {
    const a = app();
    expect(isWriteMethod('set_energy')).toBe(true);
    a.typed(40);
    const r = a.write(74);
    expect(r).toMatchObject({ ok: true, data: { date: DAY, energy_score: { value: 74, source: 'mcp' }, previous: { value: 40, source: 'manual' }, changed: true } });
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0]).toMatchObject({ value: 74, source: 'mcp', owner: 'ann' });
  });

  it('the same value again writes nothing and journals nothing', () => {
    const a = app();
    a.write(74);
    const r = a.write(74);
    expect(r).toMatchObject({ ok: true, data: { changed: false, energy_score: { value: 74 } } });
    expect(r).not.toHaveProperty('undo');
    expect(a.setEnergy).toHaveBeenCalledTimes(1);
  });

  it("never reads or changes another member's day", () => {
    const bob = { id: `${DAY}_bob`, date: DAY, owner: 'bob', value: 90, source: 'manual', setAt: '2026-10-04T07:00:00.000Z' };
    const a = app({ rows: [bob] });
    const r = a.write(20);
    expect(r.data.previous).toBeNull();
    expect(JSON.stringify(r)).not.toContain('90');
    expect(a.rows.find((x) => x.owner === 'bob')).toEqual(bob);
  });

  it('undo puts back the value and its source, or an empty day', () => {
    const a = app();
    const first = a.write(74);
    expect(a.undo(first.undo.op).data).toEqual({ undone: 1, skipped: 0 });
    expect(a.value()).toBeNull();
    a.typed(40);
    const second = a.write(74);
    a.undo(second.undo.op);
    expect(a.rows[0]).toMatchObject({ value: 40, source: 'manual' });
  });

  it('undo leaves a value the user has typed since', () => {
    const a = app();
    const r = a.write(74);
    a.typed(50);
    expect(a.undo(r.undo.op).data).toEqual({ undone: 0, skipped: 1 });
    expect(a.value()).toBe(50);
  });

  it('two writes to one day unwind newest first', () => {
    const a = app();
    const one = a.write(10);
    const two = a.write(20);
    expect(a.undo(two.undo.op, one.undo.op).data).toEqual({ undone: 2, skipped: 0 });
    expect(a.value()).toBeNull();
  });
});
