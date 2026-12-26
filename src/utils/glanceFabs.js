// Collapsible GLANCE action buttons — the shared rules behind the phone's FAB
// stack and the desktop/tablet panel's labelled pills. The two look nothing
// alike (56px circles over the viewport vs 36px pills inside a side panel), but
// they collapse identically: everything folds into one persistent handle at the
// bottom of the column. Timing and hidden-state styling live here so the two
// layouts cannot drift apart.

// Device-scoped by construction: a `day-planner-` key is excluded from cloud
// sync and captured by the local folder backup (see utils/deviceSettings.js),
// which is the lifetime a per-screen view preference wants — collapsing the
// buttons on a phone must not empty the corner of the user's desktop.
export const GLANCE_FABS_KEY = 'day-planner-glance-fabs-collapsed';

// The stored choice, or null when none was made; useGlanceFabs then opens them
// (collapses them on a short viewport). Default EXPANDED. These buttons are the only route to the daily note, the
// weekly review and the recycle bin, so a first run must not hide them behind a
// handle nobody has been taught to look for.
export const readGlanceFabsCollapsed = () => {
  try {
    const stored = localStorage.getItem(GLANCE_FABS_KEY);
    return stored === null ? null : stored === '1';
  } catch {
    // Private mode / storage disabled: no choice on record.
    return null;
  }
};

export const writeGlanceFabsCollapsed = (collapsed) => {
  try {
    localStorage.setItem(GLANCE_FABS_KEY, collapsed ? '1' : '0');
  } catch { /* nothing to do — the session still honours the in-memory choice */ }
};

// Hidden state: faded, nudged DOWN toward the handle, and slightly shrunk, so
// the buttons read as folding INTO it rather than blinking out. pointer-events
// is load-bearing, not decoration — an opacity-0 button still swallows taps,
// which over the phone timeline would be an invisible dead zone.
export const glanceFabVisibilityClass = (collapsed) =>
  collapsed
    ? 'opacity-0 translate-y-4 scale-90 pointer-events-none'
    : 'opacity-100 translate-y-0 scale-100 pointer-events-auto';

const STAGGER_STEP_MS = 50;

/**
 * Per-button animation delay, so the stack unfolds away from the handle and
 * folds back toward it instead of moving as one block.
 *
 * @param collapsed The state being animated INTO.
 * @param index     Position in the column, 0 = nearest the handle.
 * @param count     How many buttons the column has right now — it varies: the
 *                  recycle-bin button exists only when the bin is non-empty.
 * @returns delay in ms
 */
export const glanceFabStagger = (collapsed, index, count) => {
  const last = Math.max(0, count - 1);
  const i = Math.min(Math.max(index, 0), last);
  // Expanding, the button beside the handle leads; collapsing, the far end
  // leaves first. Either way the one next to the handle is closest in time to
  // it, which is what makes the handle read as the thing they fold into.
  return (collapsed ? last - i : i) * STAGGER_STEP_MS;
};

// ── What the columns hold, and how much room they take ─────────────────────
//
// The buttons float over the foot of a scroll container, so the container has
// to leave room under its last item or that item can never be scrolled out
// from under them. The room used to be a constant written beside each
// container (16px on the phone, `pb-44` on desktop and tablet), and both were
// wrong: the phone reserved nothing for its column, and `pb-44` was worked
// out for 44px buttons when they are 56px. The columns and the room under
// them now come from here, so a button added to a column moves the clearance
// with it.

// Pixel sizes of the classes the columns are drawn with.
export const GLANCE_FAB_PX = 56;    // a round button, w-14 h-14
export const GLANCE_PILL_PX = 36;   // a desktop/tablet pill, h-9
export const GLANCE_HANDLE_PX = 44; // the collapse handle, w-11 h-11
export const GLANCE_FAB_GAP_PX = 8; // gap-2 between buttons

// Where each layout stands its columns. The phone's are `fixed` over the
// viewport, 4.5rem above its bottom edge, and the GLANCE scroll container ends
// at the top of the 56px tab bar: so they stand 16px into the container. The
// desktop and tablet panel's are absolute at `bottom-6` inside the panel the
// scroll container fills.
export const MOBILE_GLANCE_FAB_BOTTOM_PX = 72;
const MOBILE_TAB_BAR_PX = 56;
export const GLANCE_FAB_LAYOUTS = {
  mobile: { item: GLANCE_FAB_PX, offset: MOBILE_GLANCE_FAB_BOTTOM_PX - MOBILE_TAB_BAR_PX },
  panel: { item: GLANCE_PILL_PX, offset: 24 },
};

/**
 * The buttons in each column, top-down, as both layouts render them. The
 * right-hand column stands on the handle, which is not listed: it is always
 * there. The recycle bin appears only while it holds something.
 */
export const glanceFabColumns = ({ binCount = 0, brainDump = false } = {}) => ({
  left: [...(brainDump ? ['brainDump'] : []), 'dailyNote'],
  right: [...(binCount > 0 ? ['recycleBin'] : []), 'dailySummary', 'weeklyReview'],
});

const stackPx = (count, item) => (count > 0 ? count * item + (count - 1) * GLANCE_FAB_GAP_PX : 0);

/**
 * How far the taller column rises above its own bottom edge, px. Collapsed,
 * only the handle shows: the rest are invisible and take no taps.
 */
export const glanceFabStackHeight = (columns, { collapsed, item }) => {
  if (collapsed) return GLANCE_HANDLE_PX;
  const right = stackPx(columns.right.length, GLANCE_FAB_PX) + GLANCE_FAB_GAP_PX + GLANCE_HANDLE_PX;
  return Math.max(stackPx(columns.left.length, item), right);
};

/**
 * Bottom padding, px, that a scroll container under the columns needs for its
 * last item to scroll clear of them, with a gap's breathing room. A render-time
 * value: it follows the collapse handle and the recycle bin as they change.
 *
 * @param columns from glanceFabColumns
 * @param layout  'mobile' or 'panel' (desktop and tablet)
 */
export const glanceFabClearance = (columns, { collapsed, layout }) => {
  const { item, offset } = GLANCE_FAB_LAYOUTS[layout];
  return offset + glanceFabStackHeight(columns, { collapsed, item }) + GLANCE_FAB_GAP_PX;
};
