// Hover text for `title` attributes, drawn by the page, in the macOS desktop
// app only (docs/macos-title-tooltips.md).
//
// Electron 38 and later on macOS lose native `title` tooltips
// (electron/electron#49843, open upstream). When the pointer moves onto
// another node under the same titled element (a button's icon, a tile's label
// and value, a cell's text and padding), Blink clears the tooltip and sets the
// same text again (ChromeClient::UpdateTooltipUnderCursor), and macOS then
// rarely shows it. One shown tooltip keeps the next few coming (AppKit's
// "warm" mode) until a clear-and-set knocks that out too. Which elements
// "work" is luck of how many nodes they hold and where the pointer comes to
// rest, which is why the same header row had one that showed and one that
// never did.
//
// So on the Mac build the page draws them. While the pointer is over a titled
// element, its `title` is held here and the attribute is taken off, so the
// native one cannot appear as well; it goes back the moment the pointer leaves.
// React's writes to `title` during that time are caught on the element itself
// (setAttribute and removeAttribute are what react-dom calls), so the text
// stays current and a title React removed is not put back. Nothing here
// changes hit-testing, the drag region or any element's layout.

export const TOOLTIP_DELAY_MS = 800;
// After a tooltip has been on screen, the next one comes almost at once, as
// AppKit's do.
export const WARM_DELAY_MS = 80;
export const WARM_WINDOW_MS = 1000;
// Chromium's own clamp (kMaxTooltipLength).
export const MAX_TOOLTIP_LENGTH = 1024;
const CURSOR_GAP = 20;
const EDGE = 4;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Only the macOS desktop app. Windows, Linux and the browsers show native tooltips correctly. */
export function shouldDrawTitleTooltips(win) {
  const api = win?.electronAPI;
  return !!(api?.isElectron && api.platform === 'darwin');
}

const isElement = (node) => node?.nodeType === 1;
const isTitleChild = (node) => isElement(node) && node.namespaceURI === SVG_NS && node.localName === 'title';

/**
 * The element whose `title` the pointer is over, as Blink picks it: the
 * nearest one carrying the attribute (an empty one included, which means no
 * tooltip). An SVG element with a <title> child is the browser's own SVG
 * tooltip: null, and the native path is left alone. `held` is the element
 * whose title is held here, attribute off, which still counts as titled.
 */
export function titleHostFor(node, held = null) {
  for (let el = node; el; el = el.parentNode) {
    if (!isElement(el)) continue;
    if (el === held) return el;
    if (el.namespaceURI === SVG_NS && Array.prototype.some.call(el.children || [], isTitleChild)) return null;
    if (el.hasAttribute('title')) return el;
  }
  return null;
}

/** Where the box goes: under the pointer like AppKit's, kept inside the window, above the pointer when there is no room below. */
export function tooltipPosition({ x, y, width, height, viewportWidth, viewportHeight }) {
  const left = Math.max(EDGE, Math.min(x, viewportWidth - width - EDGE));
  let top = y + CURSOR_GAP;
  if (top + height > viewportHeight - EDGE) top = y - height - EDGE * 2;
  return { left, top: Math.max(EDGE, top) };
}

const STYLE = `
[data-title-tooltip]{position:fixed;z-index:2147483647;pointer-events:none;user-select:none;
max-width:320px;padding:3px 7px;border-radius:5px;white-space:pre-line;overflow-wrap:anywhere;
font:12px/1.35 -apple-system,BlinkMacSystemFont,sans-serif;
background:rgba(246,246,246,.98);color:#1d1d1f;border:0.5px solid rgba(0,0,0,.18);
box-shadow:0 2px 8px rgba(0,0,0,.18)}
@media (prefers-color-scheme:dark){[data-title-tooltip]{background:rgba(44,44,46,.98);color:#f5f5f7;
border-color:rgba(255,255,255,.16);box-shadow:0 2px 8px rgba(0,0,0,.5)}}
`;

/**
 * Start drawing title tooltips in `doc`. Returns a function that stops and
 * puts back any title it holds.
 */
export function installTitleTooltips({ doc, win, now = () => Date.now() }) {
  let host = null;        // the titled element under the pointer
  let text = null;        // its title, while it is held here
  let release = null;     // puts the host back as it was
  let timer = null;
  let shown = false;
  let suppressed = false; // a click or key press hides it until the pointer leaves the host
  let warmUntil = 0;
  let box = null;
  let pointer = { x: 0, y: 0 };

  const clearTimer = () => { if (timer != null) { win.clearTimeout(timer); timer = null; } };

  const hide = () => {
    clearTimer();
    if (shown) warmUntil = now() + WARM_WINDOW_MS;
    shown = false;
    if (box) box.style.display = 'none';
  };

  const ensureBox = () => {
    if (box) return box;
    const style = doc.createElement('style');
    style.setAttribute('data-title-tooltip-style', '');
    style.textContent = STYLE;
    (doc.head || doc.body).appendChild(style);
    box = doc.createElement('div');
    box.setAttribute('data-title-tooltip', '');
    box.setAttribute('aria-hidden', 'true');
    box.style.display = 'none';
    doc.body.appendChild(box);
    return box;
  };

  const show = () => {
    timer = null;
    if (!host || !text || suppressed || host.isConnected === false) return;
    const el = ensureBox();
    // A page in fullscreen draws the fullscreen element and what is inside
    // it, nothing else: a box left on the body is not on screen at all (the
    // Day Dial's fullscreen view). So the box goes where the page is drawn,
    // and back to the body afterwards.
    const home = doc.fullscreenElement || doc.body;
    if (el.parentNode !== home) home.appendChild(el);
    el.textContent = text.slice(0, MAX_TOOLTIP_LENGTH);
    el.style.left = '0px';
    el.style.top = '0px';
    el.style.display = 'block';
    const { left, top } = tooltipPosition({
      x: pointer.x, y: pointer.y,
      width: el.offsetWidth || 0, height: el.offsetHeight || 0,
      viewportWidth: win.innerWidth, viewportHeight: win.innerHeight,
    });
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    shown = true;
  };

  const schedule = () => {
    clearTimer();
    if (!text || suppressed) return;
    timer = win.setTimeout(show, now() < warmUntil ? WARM_DELAY_MS : TOOLTIP_DELAY_MS);
  };

  // Hold `el`'s title: take the attribute off, keep the text, and catch what
  // React writes to it until the pointer leaves.
  const adopt = (el) => {
    const set = el.setAttribute, remove = el.removeAttribute, get = el.getAttribute;
    text = get.call(el, 'title');
    remove.call(el, 'title');

    // The title was the accessible name or description; keep it on the
    // element while the attribute is away. Only where nothing else names it,
    // and taken off again only if it is still ours.
    const added = [];
    const lend = (attr, value) => {
      if (value && get.call(el, attr) == null) { set.call(el, attr, value); added.push([attr, value]); }
    };
    const unnamed = get.call(el, 'aria-label') == null && get.call(el, 'aria-labelledby') == null;
    if (unnamed && !(el.textContent || '').trim()) lend('aria-label', text);
    else lend('aria-description', text);

    const isTitle = (name) => String(name).toLowerCase() === 'title';
    const own = {
      setAttribute(name, value) {
        if (!isTitle(name)) return set.call(this, name, value);
        const next = String(value);
        if (next === text) return undefined;
        text = next;
        if (!text) hide();
        else if (shown) show();
        else if (!suppressed) schedule();
        return undefined;
      },
      removeAttribute(name) {
        if (!isTitle(name)) return remove.call(this, name);
        text = null;
        hide();
        return undefined;
      },
      getAttribute(name) {
        return isTitle(name) ? text : get.call(this, name);
      },
    };
    for (const [name, fn] of Object.entries(own)) {
      Object.defineProperty(el, name, { value: fn, configurable: true, writable: true });
    }
    Object.defineProperty(el, 'title', {
      configurable: true,
      get: () => text ?? '',
      set: (value) => own.setAttribute.call(el, 'title', value),
    });

    release = () => {
      for (const name of [...Object.keys(own), 'title']) delete el[name];
      for (const [attr, value] of added) {
        if (get.call(el, attr) === value) remove.call(el, attr);
      }
      if (text != null) set.call(el, 'title', text);
    };
  };

  const letGo = () => {
    hide();
    if (release) release();
    release = null;
    host = null;
    text = null;
    suppressed = false;
  };

  const onPointer = (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    const next = titleHostFor(event.target, host);
    if (next !== host) {
      letGo();
      if (!next) return;
      host = next;
      adopt(next);
      schedule();
      return;
    }
    // Still over the same element: until the box is up, the pointer has to
    // come to rest, as for a native tooltip; once up, it stays where it is.
    if (host && !shown && !suppressed) schedule();
  };

  const onLeaveWindow = (event) => { if (!event.relatedTarget) letGo(); };
  const onDismiss = () => { hide(); if (host) suppressed = true; };
  // A scroll moves what is under the pointer; only one that carries the host
  // hides its box. The next pointer event over it starts a new one.
  const onScroll = (event) => {
    const target = event.target;
    if (host && (target === doc || target?.nodeType === 9 || target?.contains?.(host))) hide();
  };
  const onHidden = () => { if (doc.visibilityState === 'hidden') letGo(); };

  const docEvents = [
    ['mouseover', onPointer], ['mousemove', onPointer], ['mouseout', onLeaveWindow],
    ['mousedown', onDismiss], ['keydown', onDismiss], ['wheel', onDismiss],
    ['scroll', onScroll], ['dragstart', onDismiss], ['visibilitychange', onHidden],
  ];
  const opts = { capture: true, passive: true };
  for (const [type, fn] of docEvents) doc.addEventListener(type, fn, opts);
  win.addEventListener('blur', letGo);

  return function uninstall() {
    for (const [type, fn] of docEvents) doc.removeEventListener(type, fn, opts);
    win.removeEventListener('blur', letGo);
    letGo();
    if (box) box.remove();
    doc.querySelector?.('[data-title-tooltip-style]')?.remove();
    box = null;
  };
}
