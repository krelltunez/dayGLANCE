import { describe, expect, it } from 'vitest';
import { blockEnergySource, deriveBlockEnergy, ENERGY_EFFORT, ENERGY_RESTORE, RESTORE_KEYWORDS } from './energy.js';

// The energy rule the app's cards and summary strip use, and the MCP read
// surface reports (#2613). The keyword cases live with the app
// (src/utils/energyAxis.test.js, through its shim); these hold the rule's
// shape and where each answer comes from.

describe('deriveBlockEnergy', () => {
  it('takes the override first, then the title, else effort', () => {
    expect(deriveBlockEnergy({ title: 'Lunch', energy: 'effort' })).toBe(ENERGY_EFFORT);
    expect(deriveBlockEnergy({ title: 'Write report', energy: 'restore' })).toBe(ENERGY_RESTORE);
    expect(deriveBlockEnergy({ title: 'Lunch with Sam' })).toBe(ENERGY_RESTORE);
    expect(deriveBlockEnergy({ title: 'Write report' })).toBe(ENERGY_EFFORT);
    expect(deriveBlockEnergy({ title: '中午吃饭' })).toBe(ENERGY_RESTORE);
    expect(deriveBlockEnergy(null)).toBe(ENERGY_EFFORT);
  });

  it('ignores an energy that is not one of the two', () => {
    expect(deriveBlockEnergy({ title: 'Write report', energy: 'high' })).toBe(ENERGY_EFFORT);
    expect(deriveBlockEnergy({ title: 'Nap', energy: null })).toBe(ENERGY_RESTORE);
  });

  it('reads #tags, but not a fragment of a web address', () => {
    expect(deriveBlockEnergy({ title: 'Morning #health' })).toBe(ENERGY_RESTORE);
    expect(deriveBlockEnergy({ title: 'Read https://example.com/guide#sleep' })).toBe(ENERGY_RESTORE); // "sleep" is still a word of the title
    expect(deriveBlockEnergy({ title: 'Plan #work-q3' })).toBe(ENERGY_EFFORT);
    expect(deriveBlockEnergy({ title: 'restaurant booking' })).toBe(ENERGY_EFFORT);
  });

  it('keeps its keywords lowercase', () => {
    for (const w of RESTORE_KEYWORDS) expect(w).toBe(w.toLowerCase());
  });
});

describe('blockEnergySource', () => {
  it('says the override was set, whatever the title says', () => {
    expect(blockEnergySource({ title: 'Lunch', energy: 'effort' })).toEqual({ energy: 'effort', setByUser: true, source: 'set' });
    expect(blockEnergySource({ title: 'Lunch', energy: 'restore' })).toEqual({ energy: 'restore', setByUser: true, source: 'set' });
  });

  it('says a restore with no override came from the title', () => {
    expect(blockEnergySource({ title: 'Morning routine & coffee #health' })).toEqual({ energy: 'restore', setByUser: false, source: 'title' });
  });

  it('says an effort with no override is the default', () => {
    expect(blockEnergySource({ title: 'Write report' })).toEqual({ energy: 'effort', setByUser: false, source: 'default' });
    expect(blockEnergySource({})).toEqual({ energy: 'effort', setByUser: false, source: 'default' });
  });
});
