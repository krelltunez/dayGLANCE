import { describe, expect, it } from 'vitest';
import { placeNotesPanel } from './notesPanelPlacement.js';

describe('placeNotesPanel', () => {
  it('goes below while it fits there', () => {
    expect(placeNotesPanel(300, { above: 700, below: 320 }, 60)).toEqual({ above: false, offset: 60, maxHeight: 320 });
  });
  it('goes above when it does not and there is more room', () => {
    expect(placeNotesPanel(330, { above: 700, below: 230 }, 60)).toEqual({ above: true, offset: 60, maxHeight: 700 });
  });
  it('takes the larger side and scrolls when it fits on neither', () => {
    expect(placeNotesPanel(600, { above: 300, below: 400 }, 60)).toEqual({ above: false, offset: 60, maxHeight: 400 });
    expect(placeNotesPanel(600, { above: 400, below: 300 }, 60)).toEqual({ above: true, offset: 60, maxHeight: 400 });
  });
  it('lies over the foot of a card that fills the column, its title showing', () => {
    expect(placeNotesPanel(330, { above: 50, below: 80 }, 700)).toEqual({ above: false, offset: 450, maxHeight: 330 });
    expect(placeNotesPanel(900, { above: 80, below: -20 }, 700)).toEqual({ above: false, offset: 280, maxHeight: 400 });
  });
  it('never leaves a column shorter than itself', () => {
    expect(placeNotesPanel(330, { above: 120, below: 100 }, 40)).toEqual({ above: false, offset: -120, maxHeight: 260 });
  });
});
