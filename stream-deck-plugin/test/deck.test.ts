import { beforeEach, describe, expect, it, vi } from 'vitest';

// deck.ts keeps what each key was sent and whether the app is live in module
// state, so each test loads a fresh copy.
type Deck = typeof import('../src/deck');
let deck: Deck;
let render: typeof import('../src/render');

function fakeKey(id = 'k1') {
  const calls: string[] = [];
  return {
    id,
    calls,
    fail: false,
    async setImage(image?: string) { if (this.fail) throw new Error('gone'); calls.push(`image:${image}`); },
    async setTitle(title?: string) { calls.push(`title:${title}`); },
    async setFeedback(f: { canvas: string }) { calls.push(`strip:${f.canvas}`); },
  };
}

const OFFLINE = { value: 'dayGLANCE', sub: 'not running', dim: true };

beforeEach(async () => {
  vi.resetModules();
  deck = await import('../src/deck');
  render = await import('../src/render');
});

describe('deck', () => {
  it('sends a key only what changed', async () => {
    deck.setLive(true);
    const key = fakeKey();
    await deck.setImage(key, 'A');
    await deck.setTitle(key, '');
    await deck.setImage(key, 'A');
    await deck.setTitle(key, '');
    await deck.setImage(key, 'B');
    expect(key.calls).toEqual(['image:A', 'title:', 'image:B']);
  });

  it('keeps each key, and a key image apart from its strip', async () => {
    deck.setLive(true);
    const a = fakeKey('a');
    const b = fakeKey('b');
    await deck.setImage(a, 'X');
    await deck.setImage(b, 'X');
    await deck.setStrip(a, 'X');
    await deck.setStrip(a, 'X');
    expect(a.calls).toEqual(['image:X', 'strip:X']);
    expect(b.calls).toEqual(['image:X']);
  });

  it('shows that the app is not running, whatever the action draws, until it is live', async () => {
    const key = fakeKey();
    const dial = fakeKey('d');
    await deck.drawOffline(key, false);
    await deck.drawOffline(dial, true);
    // A timer still drawing from the last state it had changes nothing.
    await deck.setImage(key, 'stale');
    await deck.setTitle(key, 'stale');
    await deck.setStrip(dial, 'stale');
    expect(key.calls).toEqual([`image:${render.renderKey(OFFLINE)}`, 'title:']);
    expect(dial.calls).toEqual([`image:${render.renderKey(OFFLINE)}`, `strip:${render.renderStrip(OFFLINE)}`]);

    expect(deck.setLive(true)).toBe(true);
    expect(deck.setLive(true)).toBe(false);
    await deck.setImage(key, 'fresh');
    expect(key.calls.at(-1)).toBe('image:fresh');
    await deck.drawOffline(key, false);
    expect(key.calls.at(-1)).toBe('image:fresh');

    deck.setLive(false);
    await deck.setImage(key, 'fresh');
    expect(key.calls.at(-1)).toBe(`image:${render.renderKey(OFFLINE)}`);
  });

  it('sends again to a key that appeared, after a device came or went, and after a failed send', async () => {
    deck.setLive(true);
    const key = fakeKey();
    await deck.setImage(key, 'A');
    deck.forget(key.id);
    await deck.setImage(key, 'A');
    deck.forgetAll();
    await deck.setImage(key, 'A');
    expect(key.calls).toEqual(['image:A', 'image:A', 'image:A']);

    key.fail = true;
    await expect(deck.setImage(key, 'B')).rejects.toThrow('gone');
    key.fail = false;
    await deck.setImage(key, 'B');
    expect(key.calls.at(-1)).toBe('image:B');
  });
});
