// Text width in a given CSS font, measured on a canvas that is never attached
// to the page. One canvas for the app; widths are cached per font and text,
// and the cache is dropped when a web font finishes loading, since a width
// measured in the fallback font is not the width on screen.

let context;
const cache = new Map();

const canvasContext = () => {
  if (context !== undefined) return context;
  try {
    context = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  } catch {
    context = null;
  }
  return context;
};

// Without a canvas (a test environment), a rough model: a full-width
// character is an em, anything else about 0.6 of one.
const estimate = (text, sizePx) => {
  let w = 0;
  for (const ch of text) w += /[ᄀ-ᇿ⺀-꓏가-힯豈-﫿＀-￯]/.test(ch) ? sizePx : sizePx * 0.6;
  return w;
};

/**
 * @param font   a CSS font shorthand, e.g. `400 10px Inter, sans-serif`
 * @param sizePx the font's size, for the fallback model
 * @returns (text) => width in px
 */
export const textMeasurer = (font, sizePx) => (text) => {
  const key = `${font}\u0000${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const ctx = canvasContext();
  let w;
  if (ctx) {
    ctx.font = font;
    w = ctx.measureText(text).width;
  } else {
    w = estimate(text, sizePx);
  }
  cache.set(key, w);
  return w;
};

/**
 * Call `onChange` whenever web fonts finish loading (and once when the fonts
 * the page has asked for are ready), after the width cache is dropped.
 * Returns the unsubscribe function.
 */
export const onFontsChange = (onChange) => {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
  if (!fonts) return () => {};
  let live = true;
  const changed = () => { if (!live) return; cache.clear(); onChange(); };
  fonts.ready?.then(changed).catch(() => {});
  fonts.addEventListener?.('loadingdone', changed);
  return () => { live = false; fonts.removeEventListener?.('loadingdone', changed); };
};
