import { describe, expect, it } from 'vitest';
import { cardRowScrollDelta } from './scrollCardRow.js';

// Where the Projects board scrolls to when the deadline strip asks for a
// task's row. The list is 600px tall, at the top of the viewport.
const scroller = { top: 100, bottom: 700 };

describe('cardRowScrollDelta', () => {
  it('leaves a card that is wholly on screen where it is', () => {
    expect(cardRowScrollDelta({ scroller, card: { top: 150, bottom: 450 }, row: { top: 300, bottom: 330 } })).toBe(0);
  });

  it('brings a card below the fold up to the top of the list, with a margin', () => {
    expect(cardRowScrollDelta({ scroller, card: { top: 900, bottom: 1300 }, row: { top: 1000, bottom: 1030 } })).toBe(900 - 100 - 16);
  });

  it('scrolls back up to a card above the list', () => {
    expect(cardRowScrollDelta({ scroller, card: { top: -400, bottom: 0 }, row: { top: -300, bottom: -270 } })).toBe(-400 - 100 - 16);
  });

  // MUTATION: always scroll the card's top to the top, and a row far down a
  // tall card is left below the fold.
  it('centres the row when the card is too tall to show it from the card\'s top', () => {
    const delta = cardRowScrollDelta({ scroller, card: { top: 800, bottom: 2000 }, row: { top: 1700, bottom: 1730 } });
    expect(delta).toBe(1715 - 400);
  });

  it('takes a card that is cut off at the bottom to the top when its row then shows', () => {
    expect(cardRowScrollDelta({ scroller, card: { top: 500, bottom: 900 }, row: { top: 820, bottom: 850 } })).toBe(500 - 100 - 16);
  });
});
