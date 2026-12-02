// Touch drag for the wide layout on a touch screen.
//
// A tablet at 1200px or wider in landscape is laid out as a desktop
// (useDeviceType: `isTablet` stops at 1200), so it gets DAY, WEEK and
// three-column MULTI. Every drag there is the browser's own drag and drop
// (`draggable` plus onDragStart / onDragOver / onDrop), and a touch screen
// does not start one: Android's WebView and Chrome never do. The tablet's own
// touch drag (useDragDrop's long press on a grip) is drawn only by the tablet
// layout and reads MULTI's one 24-hour column per date, not DAY's 8-hour
// columns or WEEK's grid.
//
// So on that screen a long press on anything marked draggable runs the same
// drag the mouse runs: the bridge dispatches dragstart on the element, then
// dragenter / dragover / dragleave on whatever is under the finger, and drop
// and dragend when it lifts. Every view's own drop handling (DAY's columns,
// WEEK, MONTH, the all-day row and its popover, the Inbox, the Recycle Bin)
// applies unchanged.
//
// Rules, as the browser's own drag has them:
// - A drop is sent only if the last dragover was cancelled (the target said
//   it accepts the drop); otherwise the drag ends with no drop.
// - A dragstart that is cancelled starts no drag.
// - dragend goes to the source element (to the document if the drop removed
//   it: the app's document listener clears a drag whose source left).
// And the touch rules:
// - A tap stays a tap, and a finger that moves before the hold completes is
//   scrolling, not dragging.
// - While dragging, the page does not scroll, select text or open the
//   long-press menu, and the click that can follow the lift is swallowed.
// - The bridge owns the gesture. While a finger is down on a draggable, the
//   browser's own drag of it is turned off (its `draggable` attribute), and a
//   dragstart or long-press menu the browser fires anyway is cancelled and
//   starts the bridge's drag at once. A browser can start a touch drag and
//   then never deliver it to the page (Android's WebView does): leaving the
//   gesture to it left nothing draggable.
// - A hold released without moving opens the card's menu (the app's
//   right-click menu), so the menu stays reachable by touch; a hold that moves
//   is a drag and opens no menu.

export const TOUCH_DRAG_HOLD_MS = 500;   // as the tablet's long-press drag
export const TOUCH_DRAG_SLOP_PX = 10;    // as the tablet's long-press drag
const CLICK_SUPPRESS_MS = 400;

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** The element a touch on `target` would drag, or null. */
export const draggableFor = (target) => {
  if (!target || typeof target.closest !== 'function') return null;
  if (target.closest(EDITABLE)) return null;
  return target.closest('[draggable="true"]');
};

/** Whether this browser can build the drag events the bridge sends. */
export const canBridgeTouchDrag = (win) => {
  try {
    const dt = new win.DataTransfer();
    const ev = new win.DragEvent('dragover', { dataTransfer: dt });
    return ev.dataTransfer === dt;
  } catch {
    return false;
  }
};

const defaultGhost = (doc) => (source, rect) => {
  const ghost = source.cloneNode(true);
  // The copy must not be found as the task it shows.
  for (const el of [ghost, ...ghost.querySelectorAll('[id], [data-task-id], [data-testid]')]) {
    el.removeAttribute('id');
    el.removeAttribute('data-task-id');
    el.removeAttribute('data-testid');
  }
  ghost.removeAttribute('draggable');
  ghost.setAttribute('aria-hidden', 'true');
  Object.assign(ghost.style, {
    position: 'fixed', left: '0px', top: '0px', right: 'auto', bottom: 'auto', margin: '0px',
    width: `${rect.width}px`, height: `${rect.height}px`,
    pointerEvents: 'none', opacity: '0.85', zIndex: '2147483647',
    boxShadow: '0 8px 24px rgba(0,0,0,0.25)', transition: 'none',
  });
  doc.body.appendChild(ghost);
  return {
    moveTo: (x, y) => { ghost.style.transform = `translate(${x}px, ${y}px)`; },
    remove: () => ghost.remove(),
  };
};

/**
 * Install the bridge on `doc`. Returns a function that removes it.
 *
 * `deps` replaces the DOM pieces in tests: `elementFromPoint(x, y)`,
 * `makeEvent(type, init)`, `makeMenuEvent(init)`, `makeDataTransfer()`, `createGhost(source, rect)`,
 * `setTimeout` / `clearTimeout`, `now()`.
 */
export function installTouchDragBridge(doc, win, deps = {}) {
  const {
    holdMs = TOUCH_DRAG_HOLD_MS,
    slopPx = TOUCH_DRAG_SLOP_PX,
    elementFromPoint = (x, y) => doc.elementFromPoint(x, y),
    makeEvent = (type, init) => new win.DragEvent(type, { bubbles: true, cancelable: true, composed: true, ...init }),
    makeMenuEvent = (init) => new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, button: 2, ...init }),
    makeDataTransfer = () => new win.DataTransfer(),
    createGhost = defaultGhost(doc),
    setTimeout = (fn, ms) => win.setTimeout(fn, ms),
    clearTimeout = (id) => win.clearTimeout(id),
    now = () => Date.now(),
  } = deps;

  let pending = null;   // { source, touchId, x, y, timer }
  let active = null;    // { source, dataTransfer, target, accepted, ghost, offsetX, offsetY, x, y, startX, startY, moved }
  let suppressClickUntil = 0;
  let savedUserSelect = null;
  let held = null;      // the source whose own drag is off for this touch, and its attribute

  // The browser's own drag of the touched card is off for the whole touch.
  const holdSource = (source) => {
    releaseSource();
    held = { source, draggable: source.getAttribute?.('draggable') ?? null };
    source.setAttribute?.('draggable', 'false');
  };
  const releaseSource = () => {
    if (!held) return;
    const { source, draggable } = held;
    held = null;
    if (draggable === null) source.removeAttribute?.('draggable');
    else source.setAttribute?.('draggable', draggable);
  };

  const send = (el, type, x, y, extra = {}) => {
    if (!el) return true;
    const ev = makeEvent(type, { clientX: x, clientY: y, dataTransfer: active?.dataTransfer, ...extra });
    // dispatchEvent is false when a handler cancelled the event.
    return el.dispatchEvent(ev);
  };

  const touchById = (list, id) => {
    for (let i = 0; i < (list?.length || 0); i++) if (list[i].identifier === id) return list[i];
    return null;
  };

  // The long-press menu and text selection, while a hold is pending or a drag
  // runs. A menu during the hold means the browser saw a long press first:
  // that is the hold completing.
  const onContextMenu = (e) => {
    if (!pending && !active) return;
    e.preventDefault();
    e.stopPropagation?.();
    if (pending) begin();
  };
  const onSelectStart = (e) => { if (pending || active) e.preventDefault(); };
  const onTouchMoveActive = (e) => {
    if (!active) return;
    e.preventDefault();
    const t = touchById(e.changedTouches, active.touchId) || touchById(e.touches, active.touchId);
    if (t) moveTo(t.clientX, t.clientY);
  };

  const noSelect = () => {
    if (!doc.body?.style || savedUserSelect) return;
    savedUserSelect = [doc.body.style.userSelect, doc.body.style.webkitUserSelect];
    doc.body.style.userSelect = 'none';
    doc.body.style.webkitUserSelect = 'none';
  };
  const restoreSelect = () => {
    if (doc.body?.style && savedUserSelect) {
      [doc.body.style.userSelect, doc.body.style.webkitUserSelect] = savedUserSelect;
    }
    savedUserSelect = null;
  };

  const lockPage = () => {
    doc.addEventListener('touchmove', onTouchMoveActive, { passive: false, capture: true });
    noSelect();
    win.getSelection?.()?.removeAllRanges?.();
  };

  const unlockPage = () => {
    doc.removeEventListener('touchmove', onTouchMoveActive, { passive: false, capture: true });
    restoreSelect();
  };

  const moveTo = (x, y) => {
    active.x = x;
    active.y = y;
    if (Math.hypot(x - active.startX, y - active.startY) > slopPx) active.moved = true;
    active.ghost?.moveTo(x - active.offsetX, y - active.offsetY);
    const el = elementFromPoint(x, y);
    if (el !== active.target) {
      const prev = active.target;
      if (prev) send(prev, 'dragleave', x, y, { relatedTarget: el || null });
      active.target = el || null;
      if (el) send(el, 'dragenter', x, y, { relatedTarget: prev || null });
    }
    active.accepted = active.target ? !send(active.target, 'dragover', x, y) : false;
  };

  const begin = () => {
    const { source, touchId, x, y, timer } = pending;
    clearTimeout(timer);
    pending = null;
    if (!source.isConnected) { endTouch(); return; }
    active = { source, touchId, dataTransfer: makeDataTransfer(), target: null, accepted: false, ghost: null, offsetX: 0, offsetY: 0, x, y, startX: x, startY: y, moved: false };
    if (!send(source, 'dragstart', x, y)) { active = null; endTouch(); return; }
    const rect = source.getBoundingClientRect();
    active.offsetX = x - rect.left;
    active.offsetY = y - rect.top;
    try { active.ghost = createGhost(source, rect); } catch { active.ghost = null; }
    lockPage();
    win.navigator?.vibrate?.(10);
    moveTo(x, y);
  };

  // A touch on a draggable is over: its own drag back on, selection back.
  const endTouch = () => {
    releaseSource();
    restoreSelect();
  };

  const finish = (drop) => {
    const a = active;
    active = null;
    unlockPage();
    a.ghost?.remove();
    suppressClickUntil = now() + CLICK_SUPPRESS_MS;
    const dropped = drop && a.moved && a.target && a.accepted;
    if (dropped) {
      send(a.target, 'drop', a.x, a.y, { dataTransfer: a.dataTransfer });
    } else if (a.target) {
      send(a.target, 'dragleave', a.x, a.y, { dataTransfer: a.dataTransfer, relatedTarget: null });
    }
    send(a.source.isConnected ? a.source : doc, 'dragend', a.x, a.y, { dataTransfer: a.dataTransfer });
    endTouch();
    // Held and let go without moving: the card's menu, as a right click.
    if (drop && !a.moved && a.source.isConnected) {
      a.source.dispatchEvent(makeMenuEvent({ clientX: a.x, clientY: a.y }));
    }
  };

  const cancelPending = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending = null;
    endTouch();
  };

  const onTouchStart = (e) => {
    if (active) return;
    cancelPending();
    if (e.touches.length !== 1) return;
    const source = draggableFor(e.target);
    if (!source) return;
    const t = e.touches[0];
    holdSource(source);
    noSelect();
    pending = { source, touchId: t.identifier, x: t.clientX, y: t.clientY, timer: setTimeout(() => { if (pending) begin(); }, holdMs) };
  };

  const onTouchMove = (e) => {
    if (!pending) return;
    const t = touchById(e.touches, pending.touchId);
    if (!t || e.touches.length !== 1) { cancelPending(); return; }
    if (Math.hypot(t.clientX - pending.x, t.clientY - pending.y) > slopPx) cancelPending();
  };

  const onTouchEnd = (e) => {
    if (pending) { cancelPending(); return; }
    if (!active) return;
    if (!touchById(e.changedTouches, active.touchId)) return;
    e.preventDefault?.();
    finish(e.type === 'touchend');
  };

  // A drag the browser starts itself during the touch (its attribute was off,
  // but a browser may lift an ancestor or the card anyway): cancelled, and the
  // bridge's drag starts in its place. A mouse or trackpad drag, with no touch
  // down, is left alone.
  const onNativeDragStart = (e) => {
    if (!e.isTrusted || (!pending && !active)) return;
    e.preventDefault();
    if (pending) begin();
  };

  const onClick = (e) => {
    if (now() < suppressClickUntil) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickUntil = 0;
    }
  };

  doc.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  doc.addEventListener('touchmove', onTouchMove, { passive: true, capture: true });
  doc.addEventListener('touchend', onTouchEnd, { passive: false, capture: true });
  doc.addEventListener('touchcancel', onTouchEnd, { passive: false, capture: true });
  doc.addEventListener('dragstart', onNativeDragStart, true);
  doc.addEventListener('contextmenu', onContextMenu, true);
  doc.addEventListener('selectstart', onSelectStart, true);
  doc.addEventListener('click', onClick, true);

  return () => {
    cancelPending();
    if (active) finish(false);
    doc.removeEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    doc.removeEventListener('touchmove', onTouchMove, { passive: true, capture: true });
    doc.removeEventListener('touchend', onTouchEnd, { passive: false, capture: true });
    doc.removeEventListener('touchcancel', onTouchEnd, { passive: false, capture: true });
    doc.removeEventListener('dragstart', onNativeDragStart, true);
    doc.removeEventListener('contextmenu', onContextMenu, true);
    doc.removeEventListener('selectstart', onSelectStart, true);
    doc.removeEventListener('click', onClick, true);
    endTouch();
  };
}
