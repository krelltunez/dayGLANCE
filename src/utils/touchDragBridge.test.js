// The touch drag bridge's rules (utils/touchDragBridge.js), on fake elements:
// a long press on a draggable runs the browser's drag sequence, a tap or a
// scroll does not, a drop goes only where the last dragover was accepted, the
// browser's own drag and long-press menu never take the gesture over, and a
// hold let go without moving opens the card's menu. The real thing is checked
// in Chromium with touch emulation (see the PR).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { installTouchDragBridge, draggableFor } from './touchDragBridge.js';
import { touchDragBridgeEnabled } from '../hooks/useTouchDragBridge.js';

const makeTarget = (name, { accepts = false, draggable = false, editable = false, parent = null } = {}) => {
  const el = {
    name, parent, isConnected: true, events: [],
    dispatchEvent(ev) {
      el.events.push(ev.type);
      log.push(`${ev.type}:${name}`);
      if (ev.type === 'dragover' && el.accepts) return false;
      if (ev.type === 'dragstart' && el.cancelStart) return false;
      return true;
    },
    attrs: draggable ? { draggable: 'true' } : {},
    getAttribute: (k) => (k in el.attrs ? el.attrs[k] : null),
    setAttribute: (k, v) => { el.attrs[k] = String(v); },
    removeAttribute: (k) => { delete el.attrs[k]; },
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 200, height: 40 }),
    closest(sel) {
      for (let n = el; n; n = n.parent) {
        if (sel.includes('draggable') && n.draggable) return n;
        if (sel.includes('input') && n.editable) return n;
      }
      return null;
    },
  };
  Object.assign(el, { accepts, draggable, editable });
  return el;
};

let log;
let listeners;
let timers;
let clock;
let under;
let ghost;

const doc = {
  addEventListener: (type, fn) => { (listeners[type] ||= new Set()).add(fn); },
  removeEventListener: (type, fn) => { listeners[type]?.delete(fn); },
  body: { style: {} },
  name: 'document', isConnected: true,
  dispatchEvent(ev) { log.push(`${ev.type}:document`); return true; },
};
const win = { getSelection: () => ({ removeAllRanges() {} }), navigator: {} };

const fire = (type, init) => {
  const ev = { type, defaultPrevented: false, preventDefault() { ev.defaultPrevented = true; }, stopPropagation() {}, isTrusted: true, ...init };
  for (const fn of [...(listeners[type] || [])]) fn(ev);
  return ev;
};
const touch = (x, y) => ({ identifier: 7, clientX: x, clientY: y });
const start = (target, x = 150, y = 70) => fire('touchstart', { target, touches: [touch(x, y)], changedTouches: [touch(x, y)] });
const move = (x, y) => fire('touchmove', { touches: [touch(x, y)], changedTouches: [touch(x, y)] });
const end = (x, y, type = 'touchend') => fire(type, { touches: [], changedTouches: [touch(x, y)] });
const hold = () => { clock += 500; for (const t of timers.splice(0)) t.fn(); };

let uninstall;
beforeEach(() => {
  log = []; listeners = {}; timers = []; clock = 1000; under = null; ghost = null;
  uninstall = installTouchDragBridge(doc, win, {
    elementFromPoint: () => under,
    makeEvent: (type, init) => ({ type, ...init }),
    makeMenuEvent: (init) => ({ type: 'contextmenu', ...init }),
    makeDataTransfer: () => ({ dt: true }),
    createGhost: () => { ghost = { moves: [], moveTo: (x, y) => ghost.moves.push([x, y]), remove: vi.fn() }; return ghost; },
    setTimeout: (fn) => { timers.push({ fn }); return timers.length; },
    clearTimeout: () => { timers.length = 0; },
    now: () => clock,
  });
});

describe('touch drag bridge', () => {
  it('a long press then a move runs the drag: start, enter, over, drop on the accepting target, end on the source', () => {
    const card = makeTarget('card', { draggable: true });
    const slot = makeTarget('slot', { accepts: true });
    start(card);
    expect(log).toEqual([]); // nothing until the hold completes
    under = card;
    hold();
    expect(log).toEqual(['dragstart:card', 'dragenter:card', 'dragover:card']);
    under = slot;
    move(400, 300);
    end(400, 300);
    expect(log.slice(3)).toEqual(['dragleave:card', 'dragenter:slot', 'dragover:slot', 'drop:slot', 'dragend:card']);
  });

  it('the dragged copy is held where the finger took the card', () => {
    const card = makeTarget('card', { draggable: true });
    start(card, 150, 70);
    under = card;
    hold();
    move(250, 170);
    // The card's corner is (100, 50): the finger held it 50 across, 20 down.
    expect(ghost.moves.at(-1)).toEqual([200, 150]);
    end(250, 170);
    expect(ghost.remove).toHaveBeenCalled();
  });

  it('no drop where the last dragover was not accepted: the drag just ends', () => {
    const card = makeTarget('card', { draggable: true });
    const header = makeTarget('header');
    start(card); under = card; hold();
    under = header; move(400, 10); end(400, 10);
    expect(log).not.toContain('drop:header');
    expect(log.slice(-2)).toEqual(['dragleave:header', 'dragend:card']);
  });

  it('a tap is a tap: no drag events, and its click goes through', () => {
    const card = makeTarget('card', { draggable: true });
    start(card); end(150, 70);
    expect(log).toEqual([]);
    expect(fire('click', {}).defaultPrevented).toBe(false);
  });

  it('a finger that moves before the hold completes is scrolling', () => {
    const card = makeTarget('card', { draggable: true });
    start(card, 150, 70);
    move(150, 90); // 20px: past the slop
    hold();
    expect(log).toEqual([]);
  });

  it('nothing starts on a field, or outside anything draggable', () => {
    const card = makeTarget('card', { draggable: true });
    start(makeTarget('field', { editable: true, parent: card })); hold();
    start(makeTarget('blank')); hold();
    expect(log).toEqual([]);
    expect(draggableFor(makeTarget('label', { parent: card }))).toBe(card);
  });

  it('a cancelled dragstart starts no drag', () => {
    const card = makeTarget('card', { draggable: true });
    card.cancelStart = true;
    start(card); under = card; hold(); move(300, 300); end(300, 300);
    expect(log).toEqual(['dragstart:card']);
  });

  it('while dragging: no scroll, no long-press menu, and the click after the lift is swallowed', () => {
    const card = makeTarget('card', { draggable: true });
    start(card); under = card; hold();
    expect(move(200, 200).defaultPrevented).toBe(true);
    expect(fire('contextmenu', {}).defaultPrevented).toBe(true);
    expect(doc.body.style.userSelect).toBe('none');
    end(200, 200);
    expect(doc.body.style.userSelect).not.toBe('none');
    expect(fire('click', {}).defaultPrevented).toBe(true);
    clock += 1000;
    expect(fire('click', {}).defaultPrevented).toBe(false);
    expect(fire('contextmenu', {}).defaultPrevented).toBe(false);
  });

  it('touchcancel ends the drag with no drop', () => {
    const card = makeTarget('card', { draggable: true });
    const slot = makeTarget('slot', { accepts: true });
    start(card); under = card; hold();
    under = slot; move(300, 300); end(300, 300, 'touchcancel');
    expect(log).not.toContain('drop:slot');
    expect(log.at(-1)).toBe('dragend:card');
  });

  it('dragend goes to the document when the drop removed the source', () => {
    const card = makeTarget('card', { draggable: true });
    const slot = makeTarget('slot', { accepts: true });
    slot.dispatchEvent = (ev) => { log.push(`${ev.type}:slot`); if (ev.type === 'drop') card.isConnected = false; return ev.type !== 'dragover'; };
    start(card); under = card; hold();
    under = slot; move(300, 300); end(300, 300);
    expect(log.slice(-2)).toEqual(['drop:slot', 'dragend:document']);
  });

  it('a drag the browser starts itself during the hold is cancelled, and the bridge\'s starts at once', () => {
    // Android's WebView lifts a long-pressed draggable and never delivers it.
    const card = makeTarget('card', { draggable: true });
    const slot = makeTarget('slot', { accepts: true });
    start(card); under = card;
    const native = fire('dragstart', { isTrusted: true });
    expect(native.defaultPrevented).toBe(true);
    expect(log).toEqual(['dragstart:card', 'dragenter:card', 'dragover:card']);
    expect(timers).toEqual([]); // the hold timer is spent
    under = slot; move(400, 300); end(400, 300);
    expect(log.slice(-2)).toEqual(['drop:slot', 'dragend:card']);
  });

  it('the long-press menu during the hold is held back, and is the hold completing', () => {
    const card = makeTarget('card', { draggable: true });
    start(card); under = card;
    const menu = fire('contextmenu', {});
    expect(menu.defaultPrevented).toBe(true);
    expect(log[0]).toBe('dragstart:card');
  });

  it('a mouse or trackpad drag, and a right click, with no touch down, are left alone', () => {
    expect(fire('dragstart', { isTrusted: true }).defaultPrevented).toBe(false);
    expect(fire('contextmenu', {}).defaultPrevented).toBe(false);
    expect(fire('selectstart', {}).defaultPrevented).toBe(false);
  });

  it('the card\'s own drag is off while the finger is down, and back after a tap, a scroll or a drag', () => {
    const card = makeTarget('card', { draggable: true });
    start(card);
    expect(card.attrs.draggable).toBe('false');
    end(150, 70);
    expect(card.attrs.draggable).toBe('true');
    start(card); move(150, 120);
    expect(card.attrs.draggable).toBe('true');
    start(card); under = card; hold(); move(300, 300);
    expect(card.attrs.draggable).toBe('false');
    end(300, 300);
    expect(card.attrs.draggable).toBe('true');
    // Our own dragstart is not mistaken for the browser's.
    expect(log.filter(l => l === 'dragstart:card')).toHaveLength(1);
  });

  it('held and let go without moving: no drop, and the card\'s menu opens', () => {
    const card = makeTarget('card', { draggable: true, accepts: true });
    start(card); under = card; hold();
    end(152, 72); // within the slop
    expect(log).not.toContain('drop:card');
    expect(log.slice(-2)).toEqual(['dragend:card', 'contextmenu:card']);
  });

  it('a drag that moved opens no menu', () => {
    const card = makeTarget('card', { draggable: true });
    const slot = makeTarget('slot', { accepts: true });
    start(card); under = card; hold();
    under = slot; move(400, 300); end(400, 300);
    expect(log).not.toContain('contextmenu:card');
  });

  it('uninstalling removes every listener and gives a held card its drag back', () => {
    const card = makeTarget('card', { draggable: true });
    start(card);
    uninstall();
    expect(card.attrs.draggable).toBe('true');
    expect(Object.values(listeners).every(set => set.size === 0)).toBe(true);
  });
});

describe('touchDragBridgeEnabled', () => {
  it('only a touch screen laid out as a desktop', () => {
    expect(touchDragBridgeEnabled({ touchPrimary: true, isMobile: false, isTablet: false })).toBe(true);
    // The tablet layout and the phone have their own long-press drag.
    expect(touchDragBridgeEnabled({ touchPrimary: true, isMobile: false, isTablet: true })).toBe(false);
    expect(touchDragBridgeEnabled({ touchPrimary: true, isMobile: true, isTablet: false })).toBe(false);
    // A mouse or trackpad drags natively.
    expect(touchDragBridgeEnabled({ touchPrimary: false, isMobile: false, isTablet: false })).toBe(false);
  });
});
