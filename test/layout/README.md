# Layout geometry harness

The app in a real Chromium, measured. The Vitest suite runs in jsdom, which
has no layout: it can say what a component renders, never where it lands or
what covers it. Here, a test opens the app at a given screen size, language
and clock (with the demo data from `scripts/seed-demo-data.js`), puts it in a
state, and reads the positions of what is drawn.

```bash
npm run test:layout
```

The harness starts its own Vite server on port 5199. Vite refuses a second
server for the same project, so with `npm run dev` already running, point the
harness at that one: `LAYOUT_PORT=5173 npm run test:layout`.
`CHROME_PATH` launches a Chromium already on the machine instead of the one
`npx playwright install chromium` fetches. Add `-g "<name>"` to run one test.

## What it holds

- **`roadmapAxis.layout.js`**: the roadmap's month axis, in every language,
  on a 375px and a 440px phone, a portrait tablet and a desktop, for every
  current month and every period. No two labels may come within 2px of each
  other or leave the chart, and the first label, and every label where the
  year changes, names its year (`src/utils/roadmapAxis.js`).
- **`glanceFabs.layout.js`**: the GLANCE list scrolled to its end, against the
  buttons that float over its foot, on the phone and the desktop/tablet panel:
  collapsed, then expanded by the handle, with and without the recycle bin's
  button. The last item must sit above every button showing
  (`glanceFabClearance` in `src/utils/glanceFabs.js`).
- **`goalsFabs.layout.js`**: the Goals space scrolled to its end (a goal's
  page in the List, the Roadmap, the Projects tab), against its floating
  buttons, on the phone and the desktop: "+" alone, and Aspire above it with
  the Experimental switch on. The last row must sit above the stack
  (`goalsFabClearance` and `goalsFabCount` in `GoalDashboard.jsx`).
- **`eventRail.layout.js`**: a task over a calendar event, in MULTI, DAY and
  WEEK on the desktop, on the tablet panel and on the phone's timeline. The
  event must be a rail with its name on it, and the task must start after it
  (`src/utils/conflictPosition.js`, #2554). An event from the device's
  calendar, which can be resized, has no resize handle on its rail (after
  midnight too); the same event drawn as a card keeps them.
- **`skippedEvent.layout.js`**: calendar events marked as skipped, in MULTI,
  DAY and WEEK on the desktop and on the phone's timeline, alone and as a
  rail under a task. The hatch must cover the event's card whole and the
  title be struck through (`src/components/SkippedEventOverlay.jsx`, #2554).
- **`projectCardRows.layout.js`**: a project card holding every kind of task
  row (open, with a deadline, done, dated, repeating today, repeating another
  day with a time), on the phone and the desktop. Its title, status icon,
  notes button and grip slot must each be one column down the list, whatever
  the row carries (`src/components/projects/taskRowSlots.js`). And the
  PLANNER must draw a repeating task as the SCHED card the tasks around it
  are, in their column and at their size.
- **`dialSeriesChip.layout.js`**: the Day Dial on the phone and the desktop
  with three repeating projects. A project not drawn task by task is one All
  Day chip with its count; the count must be whole inside its chip while a
  long title is cut, and the chip's sheet lists the day's tasks and stays
  open as one is ticked (`dialSeriesChips` in `src/utils/dayDial.js`).
- **`shortViewport.layout.js`**: a phone-wide screen half a phone tall (360 x
  427, and a flip phone's cover), and a foldable closed and open. The month
  popup, the pickers and the filter must be whole on screen, the Day Dial take
  two thirds of the height with its buttons clear of the ring, and a
  half-typed task or goal survive the fold (`src/utils/viewport.js`).

The first two were found in a store screenshot pass, by looking at the renders, and
neither is specific to the language that showed them: the axis overlapped in
English at 375px, and the buttons covered the list in English as they did in
Japanese.

## Adding a test

`app.js` opens the app (`openApp`) and names the screens (`VIEWPORTS`) and
languages (`LOCALES`). A new screen shape, such as a foldable's inner and outer
displays or a short phone, is one more `VIEWPORTS` entry, and every test that
loops over screens picks it up. Reach the elements through `data-` attributes
(`data-mobile-tab`, `data-glance-scroll`, `data-glance-fab`, `data-axis-label`),
not through translated text, which changes with the language under test.

Make each test check that it is measuring something (the list scrolls, the
axis has labels), and check that it fails with the fix it guards taken out:
a geometry assertion that passes on an empty page proves nothing.
