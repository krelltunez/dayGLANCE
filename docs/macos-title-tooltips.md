# `title` hover text in the macOS desktop app

In the Mac desktop app, the page draws the hover text for `title` attributes
itself (`src/utils/macTitleTooltips.js`, installed from `src/main.jsx`). Windows,
Linux and the browsers keep their native tooltips.

## Why

Native `title` tooltips on macOS have been unreliable since Electron 38
([electron/electron#49843](https://github.com/electron/electron/issues/49843),
open and confirmed by a maintainer, still present in the Electron 43 we ship).
They usually show on the first hover and rarely after that. Electron 37 and
Chrome itself are not affected.

Two pieces of Chromium's code are involved:

1. Blink (`ChromeClient::UpdateTooltipUnderCursor`) clears the tooltip and sets
   the same text again whenever the pointer moves onto a **different node with
   the same tooltip text**. Inside one titled element that happens all the
   time: a button's icon strokes and its padding, a stats tile's label, icon
   and value, a header cell's text and the space around it.
2. On macOS each set goes through `-[ToolTipBaseView setToolTipAtMousePoint:]`
   (`ui/base/cocoa/tool_tip_base_view.mm`). It removes every tooltip rect,
   adds a new one and sends AppKit a fake mouse-entered event. After a few of
   these clear-and-set pairs, AppKit stops showing the tooltip. Whatever changed
   between Electron 37 and 38 sits in this sequence. The reporter suspects one
   Chromium commit in the 139→140 range, but nobody has confirmed it.

That explains the pattern reported on the JOBO header:

- **Whether an element "works" is luck.** It depends on how many nodes it
  holds and where the pointer stops. The date cell and the stats tiles sit in
  the same row and have the same `title` attribute, but the tiles hold more
  nodes (icon, label, value, padding), so they failed every time.
- **"Showed once, then never again"** (the view cycler) is the first-hover
  case.
- **Once one tooltip is up, its neighbours show too, until they stop.** After
  a tooltip has shown, AppKit shows the next one almost at once ("warm"
  mode). The clear-and-set pairs eventually knock it out of that mode.

Things ruled out:

- Nothing covers the elements.
- Nothing in the app removes `title` attributes.
- The title bar drag strip only covers the top 28px.
- The window is not transparent and has no vibrancy.

A downstream app hit the same bug and also ruled out the inset title bar, drag
regions, redraws and keyboard focus by hand on a Mac.

## The workaround

While the pointer is over a titled element, the module holds its text and takes
the attribute off, so the native tooltip cannot also appear. After the pointer
rests (800 ms, or 80 ms right after another tooltip was up, as AppKit does), it
shows a small box under the pointer. The box follows the system appearance and
keeps line breaks. When the pointer leaves, the attribute goes back.

- **React stays in charge of the attribute.** While the module holds a title,
  the element's own `setAttribute`, `removeAttribute`, `getAttribute` and
  `title` are replaced. When react-dom updates the title, the box text changes.
  When react-dom removes it, the title is not put back.
- **Accessibility is unchanged.** While the attribute is off, its text is lent
  to the element as `aria-label` (an element with no other name) or as
  `aria-description`. Whatever was lent is taken back when the pointer leaves.
- **It changes no layout, hit-testing or drag region.** The box has
  `pointer-events: none` and no `-webkit-app-region`, so dragging the window by
  the title bar works as before.
- **It hides when a native tooltip would.** That means on a click or a key
  press (until the pointer leaves the element), on a scroll of the area that
  holds the element, when the pointer leaves the window, and when the window
  loses focus.
- **SVG `<title>` children are left to the browser** (the Day Dial's wedges).
- **It follows the page into fullscreen.** A page in fullscreen draws the
  fullscreen element and its children only, so the box is moved into that
  element while there is one (the Day Dial's fullscreen view) and back to the
  body afterwards. Left on the body, it was laid out and never drawn.

Other workarounds were rejected because they would change hit-testing for all
of the app's ~450 `title` sites:

- Giving the children of titled elements `pointer-events: none` would break
  interactive children, such as the date cell's note buttons.
- Covering every titled element with an `::after` overlay would break the same
  children and change positioning.

## When to remove it

When electron/electron#49843 is fixed in the Electron version we ship:

1. Delete the module and its call in `src/main.jsx`.
2. Check on a Mac that the JOBO stats tiles and the Statistics button show
   their native tooltips repeatedly.
