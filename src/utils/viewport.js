// The viewport's shape, in one place. The hard case is SHORT, not narrow: a
// Clicks Communicator is about 360-393 x 427-465 CSS px, a normal phone's
// width and half its height, and a foldable's cover or half-open pose can be
// shorter still. Tailwind's `short:` variant reads the same figure
// (tailwind.config.js), so CSS and JS cannot disagree about it. The name and
// the value are the same in every GLANCE app.
//
// Below this the phone layout gives up chrome for content. It sits between the
// shortest ordinary phone in portrait (about 550 of page in a small phone's
// browser, 667 full screen) and the devices above.
export const SHORT_MAX_HEIGHT = 500;

export const SHORT_QUERY = `(max-height: ${SHORT_MAX_HEIGHT}px)`;
// Short with no room to the side either: what is stacked has to shrink, since
// it cannot move beside.
export const SHORT_NARROW_QUERY = `${SHORT_QUERY} and (max-width: 639px)`;

// How much wider than tall counts as a phone on its side (the same in
// lifeGLANCE). A near-square screen (a flip phone's cover, 412 x 365) is wider
// than tall held the right way up, and turning it would not help; nor is a short, wide foldable worth refusing.
export const SIDEWAYS_RATIO = 1.6;
export const isSideways = (width, height) => width > height * SIDEWAYS_RATIO;
