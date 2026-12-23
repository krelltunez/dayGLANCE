import { describe, expect, it } from 'vitest';
import { headerContentItem } from './headerContent.js';

const daily = { dadJoke: 'J', funFact: 'F', quote: { text: 'Q', author: 'A' }, history: { year: 1900, text: 'H' } };
const mottos = [{ id: 'm1', text: 'Done beats perfect' }, { id: 'm2', text: 'Place the next stone well' }];
const keys = (args, n) => Array.from({ length: n }, (_, rotation) => headerContentItem({ ...args, rotation })?.key);

describe('headerContentItem', () => {
  it('rotates the four daily items as before when there is no motto', () => {
    expect(keys({ dailyContent: daily }, 5)).toEqual(['dadJoke', 'funFact', 'quote', 'history', 'dadJoke']);
    expect(headerContentItem({ dailyContent: daily, rotation: 2 }).content).toBe('"Q" — A');
    expect(headerContentItem({ dailyContent: daily, rotation: 3 }).content).toBe('1900: H');
  });

  it('leads the cycle with a motto, and each pass shows the next one', () => {
    expect(keys({ dailyContent: daily, mottos }, 6)).toEqual(['motto', 'dadJoke', 'funFact', 'quote', 'history', 'motto']);
    const at = (rotation) => headerContentItem({ dailyContent: daily, mottos, rotation });
    expect(at(0)).toMatchObject({ key: 'motto', id: 'm1', content: 'Done beats perfect', labelKey: 'aspire.yourMotto' });
    expect(at(5).content).toBe('Place the next stone well');
    expect(at(10).content).toBe('Done beats perfect');
  });

  it('shows mottos alone where nothing was fetched, every one in turn', () => {
    expect([0, 1, 2].map((rotation) => headerContentItem({ dailyContent: {}, mottos, rotation }).id)).toEqual(['m1', 'm2', 'm1']);
    expect(headerContentItem({ mottos, rotation: 0 }).content).toBe('Done beats perfect');
  });

  it('skips a daily item that did not load and a motto with no text', () => {
    expect(keys({ dailyContent: { funFact: 'F' }, mottos: [{ id: 'x', text: '  ' }] }, 2)).toEqual(['funFact', 'funFact']);
  });

  it('is nothing with nothing to show', () => {
    expect(headerContentItem({ dailyContent: {}, mottos: [] })).toBeNull();
    expect(headerContentItem({})).toBeNull();
  });
});
