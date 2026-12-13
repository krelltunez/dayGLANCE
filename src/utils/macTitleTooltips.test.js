import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installTitleTooltips, shouldDrawTitleTooltips, titleHostFor, tooltipPosition,
  TOOLTIP_DELAY_MS, WARM_DELAY_MS,
} from './macTitleTooltips.js';

// The repo has no jsdom, so this is a small DOM of its own: elements with
// attributes, children and text, and a document and window that keep their
// listeners. Attribute methods live on the prototype, as in a browser, so the
// module's per-element overrides and their removal are what is exercised.

const HTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';

class El {
  constructor(tag, { ns = HTML, attrs = {}, text = '' } = {}) {
    this.nodeType = 1;
    this.localName = tag;
    this.namespaceURI = ns;
    this.attrs = new Map(Object.entries(attrs));
    this.children = [];
    this.parentNode = null;
    this.ownText = text;
    this.style = {};
  }
  get isConnected() { return !this.detached; }
  get textContent() { return this.ownText + this.children.map((c) => c.textContent).join(''); }
  set textContent(value) { this.ownText = String(value); this.children = []; }
  get offsetWidth() { return 120; }
  get offsetHeight() { return 20; }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  hasAttribute(name) { return this.attrs.has(name); }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  // As the DOM does: a node has one parent, and appending it moves it.
  appendChild(child) { child.remove?.(); child.parentNode = this; this.children.push(child); return child; }
  contains(other) { for (let n = other; n; n = n.parentNode) if (n === this) return true; return false; }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
}

const el = (tag, opts, ...children) => {
  const node = new El(tag, opts);
  children.forEach((c) => node.appendChild(c));
  return node;
};

function makeEnv() {
  const listeners = { doc: new Map(), win: new Map() };
  const on = (map) => (type, fn) => map.set(type, [...(map.get(type) || []), fn]);
  const off = (map) => (type, fn) => map.set(type, (map.get(type) || []).filter((f) => f !== fn));
  const body = el('body');
  const head = el('head');
  const doc = {
    nodeType: 9, head, body, visibilityState: 'visible',
    createElement: (tag) => new El(tag),
    addEventListener: on(listeners.doc), removeEventListener: off(listeners.doc),
    querySelector: (sel) => (sel === '[data-title-tooltip-style]'
      ? head.children.find((c) => c.hasAttribute('data-title-tooltip-style')) ?? null : null),
  };
  const win = {
    innerWidth: 1200, innerHeight: 800,
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id),
    addEventListener: on(listeners.win), removeEventListener: off(listeners.win),
  };
  const fire = (target, type, extra = {}) => {
    const event = { type, target, clientX: 300, clientY: 200, relatedTarget: target, ...extra };
    (listeners.doc.get(type) || []).forEach((fn) => fn(event));
  };
  const fireWin = (type) => (listeners.win.get(type) || []).forEach((fn) => fn({ type }));
  const box = () => body.children.find((c) => c.hasAttribute('data-title-tooltip')) ?? null;
  const visible = () => box()?.style.display === 'block';
  return { doc, win, body, head, fire, fireWin, box, visible, listeners };
}

describe('shouldDrawTitleTooltips', () => {
  it('is on in the macOS desktop app only', () => {
    expect(shouldDrawTitleTooltips({ electronAPI: { isElectron: true, platform: 'darwin' } })).toBe(true);
    expect(shouldDrawTitleTooltips({ electronAPI: { isElectron: true, platform: 'win32' } })).toBe(false);
    expect(shouldDrawTitleTooltips({ electronAPI: { isElectron: true, platform: 'linux' } })).toBe(false);
    expect(shouldDrawTitleTooltips({})).toBe(false);
    expect(shouldDrawTitleTooltips(undefined)).toBe(false);
  });
});

describe('titleHostFor', () => {
  it('finds the nearest titled element, as Blink does', () => {
    const path = el('path', { ns: SVG });
    const button = el('button', { attrs: { title: 'Statistics' } }, el('svg', { ns: SVG }, path));
    const row = el('div', { attrs: { title: 'Row' } }, button);
    expect(titleHostFor(path)).toBe(button);
    expect(titleHostFor(row)).toBe(row);
    expect(titleHostFor(el('div'))).toBe(null);
  });

  it('treats an empty title as the host, so an ancestor\'s does not show through', () => {
    const inner = el('span', { attrs: { title: '' } });
    el('div', { attrs: { title: 'Outer' } }, inner);
    expect(titleHostFor(inner)).toBe(inner);
  });

  it('leaves an SVG <title> tooltip to the browser', () => {
    const wedge = el('path', { ns: SVG });
    const svg = el('svg', { ns: SVG }, el('title', { ns: SVG, text: '9:00' }), wedge);
    el('div', { attrs: { title: 'Dial' } }, svg);
    expect(titleHostFor(wedge)).toBe(null);
  });

  it('still counts the held element, whose attribute is off', () => {
    const icon = el('svg', { ns: SVG });
    const button = el('button', {}, icon);
    expect(titleHostFor(icon, button)).toBe(button);
  });
});

describe('tooltipPosition', () => {
  const base = { width: 120, height: 20, viewportWidth: 1200, viewportHeight: 800 };
  it('goes under the pointer', () => {
    expect(tooltipPosition({ ...base, x: 300, y: 200 })).toEqual({ left: 300, top: 220 });
  });
  it('stays inside the right edge', () => {
    expect(tooltipPosition({ ...base, x: 1150, y: 200 }).left).toBe(1200 - 120 - 4);
  });
  it('goes above the pointer when there is no room below', () => {
    expect(tooltipPosition({ ...base, x: 300, y: 790 }).top).toBe(790 - 20 - 8);
  });
});

describe('installTitleTooltips', () => {
  let env;
  let uninstall;
  let t;

  beforeEach(() => {
    vi.useFakeTimers();
    t = 0;
    env = makeEnv();
    uninstall = installTitleTooltips({ doc: env.doc, win: env.win, now: () => t });
  });
  afterEach(() => {
    uninstall();
    vi.useRealTimers();
  });

  const advance = (ms) => { t += ms; vi.advanceTimersByTime(ms); };

  // The JOBO Statistics button: a titled button whose icon is several nodes.
  const statsButton = () => {
    const line1 = el('path', { ns: SVG });
    const line2 = el('path', { ns: SVG });
    const svg = el('svg', { ns: SVG }, line1, line2);
    const button = el('button', { attrs: { title: 'Statistics' } }, svg);
    env.body.appendChild(button);
    return { button, svg, line1, line2 };
  };

  it('shows the title after the pointer rests, and keeps it across the element\'s own nodes', () => {
    const { button, svg, line1, line2 } = statsButton();
    env.fire(line1, 'mouseover');
    expect(button.hasAttribute('title')).toBe(false); // the native one cannot show as well
    advance(TOOLTIP_DELAY_MS - 1);
    expect(env.visible()).toBe(false);
    advance(1);
    expect(env.visible()).toBe(true);
    expect(env.box().textContent).toBe('Statistics');
    expect(env.box().getAttribute('aria-hidden')).toBe('true');

    // Moving across the icon's strokes and the button's padding is where the
    // native tooltip is lost (electron#49843): here it simply stays.
    for (const node of [svg, line2, button, line1]) env.fire(node, 'mouseover');
    expect(env.visible()).toBe(true);
    expect(env.box().style).toMatchObject({ left: '300px', top: '220px' });
  });

  it('puts the title back the moment the pointer leaves', () => {
    const { button, line1 } = statsButton();
    const outside = el('div');
    env.body.appendChild(outside);
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    env.fire(outside, 'mouseover');
    expect(env.visible()).toBe(false);
    expect(button.getAttribute('title')).toBe('Statistics');
    expect(Object.keys(button)).not.toContain('setAttribute'); // its own methods are back
  });

  it('waits for the pointer to come to rest', () => {
    const { button, line1 } = statsButton();
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS - 100);
    env.fire(button, 'mousemove');
    advance(TOOLTIP_DELAY_MS - 100);
    expect(env.visible()).toBe(false);
    advance(100);
    expect(env.visible()).toBe(true);
  });

  it('shows the next one almost at once after one was up, as AppKit does', () => {
    const { line1 } = statsButton();
    const tile = el('div', { attrs: { title: 'Planned tasks done' } }, el('dd', { text: '3 / 4' }));
    env.body.appendChild(tile);
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    env.fire(tile.children[0], 'mouseover');
    expect(env.visible()).toBe(false);
    advance(WARM_DELAY_MS);
    expect(env.visible()).toBe(true);
    expect(env.box().textContent).toBe('Planned tasks done');
  });

  it('keeps a multi-line title whole', () => {
    const tile = el('div', { attrs: { title: 'Started late\n2 early · 1 on time' } });
    env.body.appendChild(tile);
    env.fire(tile, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    expect(env.box().textContent).toBe('Started late\n2 early · 1 on time');
  });

  it('follows React\'s writes to the title while it is held', () => {
    const { button, line1 } = statsButton();
    const outside = el('div');
    env.body.appendChild(outside);
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);

    button.setAttribute('title', 'Statistics (3)'); // react-dom's update
    expect(env.box().textContent).toBe('Statistics (3)');
    expect(button.getAttribute('title')).toBe('Statistics (3)');
    expect(button.title).toBe('Statistics (3)');
    expect(button.hasAttribute('title')).toBe(false);

    button.removeAttribute('title'); // react-dom's removal of the prop
    expect(env.visible()).toBe(false);
    env.fire(outside, 'mouseover');
    expect(button.hasAttribute('title')).toBe(false); // not put back
  });

  it('passes other attribute writes through', () => {
    const { button, line1 } = statsButton();
    env.fire(line1, 'mouseover');
    button.setAttribute('aria-expanded', 'true');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    button.removeAttribute('aria-expanded');
    expect(button.hasAttribute('aria-expanded')).toBe(false);
  });

  it('hides on a click and stays hidden until the pointer leaves the element', () => {
    const { button, line1 } = statsButton();
    const outside = el('div');
    env.body.appendChild(outside);
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    env.fire(line1, 'mousedown');
    expect(env.visible()).toBe(false);
    env.fire(button, 'mousemove');
    advance(TOOLTIP_DELAY_MS * 2);
    expect(env.visible()).toBe(false);

    env.fire(outside, 'mouseover');
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    expect(env.visible()).toBe(true);
  });

  it('hides on a key press', () => {
    const { line1 } = statsButton();
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    env.fire(line1, 'keydown');
    expect(env.visible()).toBe(false);
  });

  it('lets go when the pointer leaves the window or the window loses focus', () => {
    const { button, line1 } = statsButton();
    env.fire(line1, 'mouseover');
    env.fire(line1, 'mouseout', { relatedTarget: null });
    expect(button.getAttribute('title')).toBe('Statistics');

    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    env.fireWin('blur');
    expect(env.visible()).toBe(false);
    expect(button.getAttribute('title')).toBe('Statistics');
  });

  it('a scroll hides it only when the scrolled area holds the element', () => {
    const { button, line1 } = statsButton();
    const pane = el('div');
    env.body.appendChild(pane);
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    env.fire(pane, 'scroll');
    expect(env.visible()).toBe(true);
    env.fire(env.body, 'scroll');
    expect(env.visible()).toBe(false);
    // The next pointer event over it starts a new one.
    env.fire(button, 'mousemove');
    advance(TOOLTIP_DELAY_MS);
    expect(env.visible()).toBe(true);
  });

  it('keeps an icon-only element named while its title is away', () => {
    const { button, line1 } = statsButton();
    const outside = el('div');
    env.body.appendChild(outside);
    env.fire(line1, 'mouseover');
    expect(button.getAttribute('aria-label')).toBe('Statistics');
    env.fire(outside, 'mouseover');
    expect(button.hasAttribute('aria-label')).toBe(false);
  });

  it('keeps it as the description where something else names the element', () => {
    const labelled = el('button', { attrs: { title: 'Sync now', 'aria-label': 'Cloud sync' } });
    const texted = el('button', { attrs: { title: 'New inbox task' }, text: 'New task' });
    const outside = el('div');
    env.body.appendChild(labelled);
    env.body.appendChild(texted);
    env.body.appendChild(outside);

    env.fire(labelled, 'mouseover');
    expect(labelled.getAttribute('aria-label')).toBe('Cloud sync');
    expect(labelled.getAttribute('aria-description')).toBe('Sync now');
    env.fire(texted, 'mouseover');
    expect(labelled.hasAttribute('aria-description')).toBe(false);
    expect(texted.hasAttribute('aria-label')).toBe(false);
    expect(texted.getAttribute('aria-description')).toBe('New inbox task');
    env.fire(outside, 'mouseover');
    expect(texted.hasAttribute('aria-description')).toBe(false);
  });

  it('goes into the fullscreen element while the page is in fullscreen, and back to the body after', () => {
    // The Day Dial in fullscreen: the browser draws that element and its
    // children only, so a box on the body would not be on screen.
    const dial = el('div');
    const close = el('button', { attrs: { title: 'Exit fullscreen' } });
    dial.appendChild(close);
    env.body.appendChild(dial);
    const inDial = () => dial.children.find((c) => c.hasAttribute('data-title-tooltip')) ?? null;

    env.doc.fullscreenElement = dial;
    env.fire(close, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    expect(inDial()?.style.display).toBe('block');
    expect(inDial().textContent).toBe('Exit fullscreen');
    expect(env.box()).toBeNull(); // not on the body as well

    env.fire(env.body, 'mouseover', { relatedTarget: env.body });
    env.doc.fullscreenElement = null;
    const { line1 } = statsButton();
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    expect(env.visible()).toBe(true);
    expect(inDial()).toBeNull();
  });

  it('never shows for an empty title, and an ancestor\'s does not show through', () => {
    const inner = el('span', { attrs: { title: '' } });
    env.body.appendChild(el('div', { attrs: { title: 'Outer' } }, inner));
    env.fire(inner, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    expect(env.visible()).toBe(false);
  });

  it('shows nothing for an element taken out of the page before the delay ends', () => {
    const { button, line1 } = statsButton();
    env.fire(line1, 'mouseover');
    button.detached = true;
    advance(TOOLTIP_DELAY_MS);
    expect(env.visible()).toBe(false);
  });

  it('uninstall puts everything back', () => {
    const { button, line1 } = statsButton();
    env.fire(line1, 'mouseover');
    advance(TOOLTIP_DELAY_MS);
    uninstall();
    uninstall = () => {};
    expect(button.getAttribute('title')).toBe('Statistics');
    expect(env.box()).toBe(null);
    expect(env.head.children).toHaveLength(0);
    for (const fns of env.listeners.doc.values()) expect(fns).toHaveLength(0);
    for (const fns of env.listeners.win.values()) expect(fns).toHaveLength(0);
  });
});
