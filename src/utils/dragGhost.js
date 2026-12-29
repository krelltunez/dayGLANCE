// The card that follows the pointer while a task is dragged.
//
// The browser can draw it (setDragImage), but its picture cannot be changed
// during the drag and is not where the page thinks it is: the red outline over
// the Trash, drawn by us behind it, was seen a little off the card, as a second
// thing (#2668). So the browser is given an empty picture and the card is ours,
// a copy of the one dragged, and the outline is part of it.

let ghost = null;
let stop = null;

// Loaded before the first drag: a picture still loading is drawn as a globe.
let empty = null;
if (typeof Image !== 'undefined') {
  empty = new Image();
  empty.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
}

/** True when the card can be drawn here; the browser draws it otherwise. */
export const canDrawGhost = (el) => typeof document !== 'undefined' && !!empty && typeof el?.cloneNode === 'function';

/** Draw `el` under the pointer, held at (x, y) in it, until the drag ends. */
export function startDragGhost(e, el, { x, y, width, height }) {
  endDragGhost();
  e.dataTransfer.setDragImage(empty, 0, 0);

  const copy = el.cloneNode(true);
  // Nothing may find the copy in the card's place.
  for (const node of [copy, ...copy.querySelectorAll('*')]) {
    for (const { name } of [...node.attributes]) if (name === 'id' || name === 'draggable' || name.startsWith('data-')) node.removeAttribute(name);
    // Each one, not only the box: a card's own parts turn it back on, and then
    // lie between the pointer and what it is over.
    node.style.pointerEvents = 'none';
  }
  Object.assign(copy.style, { position: 'absolute', left: '0', top: '0', right: 'auto', bottom: 'auto', width: '100%', height: '100%', margin: '0', transform: 'none' });

  const box = document.createElement('div');
  box.setAttribute('data-drag-ghost', '');
  box.setAttribute('aria-hidden', 'true');
  box.className = 'fixed left-0 top-0 pointer-events-none opacity-80';
  Object.assign(box.style, { width: `${width}px`, height: `${height}px`, zIndex: '9999', color: getComputedStyle(el).color });
  box.append(copy);
  const place = (p) => { box.style.transform = `translate(${p.clientX - x}px, ${p.clientY - y}px)`; };
  place(e);
  ghost = box;

  // On the document and captured: a drop zone may stop the event.
  const onOver = (p) => { place(p); box.style.visibility = ''; };
  // Left the window, or cancelled: macOS says the drag ended only half a second
  // after Escape, and the card would hang there.
  const onLeave = (p) => { if (!p.relatedTarget) box.style.visibility = 'hidden'; };
  const events = [['dragover', onOver], ['dragleave', onLeave], ['drop', endDragGhost], ['dragend', endDragGhost]];
  for (const [name, fn] of events) document.addEventListener(name, fn, true);
  // Added once the drag is under way: a change to the page inside dragstart can
  // make Chromium give the drag up.
  const timer = setTimeout(() => document.body.append(box));
  stop = () => {
    clearTimeout(timer);
    for (const [name, fn] of events) document.removeEventListener(name, fn, true);
    box.remove();
  };
}

/** Outline the dragged card in red, or not: a drop now would delete it. */
export function setGhostDeleting(on) {
  if (!ghost) return;
  const outline = ghost.querySelector('[data-drag-delete-outline]');
  if (!on) { outline?.remove(); return; }
  if (outline) return;
  const el = document.createElement('div');
  el.setAttribute('data-drag-delete-outline', '');
  el.className = 'absolute -inset-1 rounded-xl border-4 border-red-500 bg-red-500/30';
  ghost.append(el);
}

export function endDragGhost() {
  stop?.();
  stop = null;
  ghost = null;
}
