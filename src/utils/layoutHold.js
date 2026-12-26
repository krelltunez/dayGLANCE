// Unfolding a phone crosses the width where App swaps MobileLayout for
// DesktopLayout, and everything inside the one is unmounted for the other. The
// app's dialogs live above both and keep their state; a form that lives inside
// a layout (the Goals space's) would lose what was typed. While such a form is
// open it holds the layout: useDeviceType keeps its answer, and takes the new
// one when the form closes.
let holders = 0;
const listeners = new Set();

export const layoutHeld = () => holders > 0;

/** Hold the layout; call what is returned, once, to let it go. */
export const holdLayout = () => {
  holders += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    holders -= 1;
    if (!holders) listeners.forEach((fn) => fn());
  };
};

/** Told when the last hold is let go. */
export const onLayoutReleased = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
