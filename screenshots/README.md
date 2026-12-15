# Store screenshots

The framed App Store and Google Play images, in English and Japanese, ready to
upload, and the renders they are built from. (The other images in this folder
are the ones `README.md` shows; `scripts/gen-readme-screenshots.mjs` makes
them.)

| Folder | Gallery | Canvas |
|--------|---------|--------|
| `app-store/iphone/<lang>/` | App Store, iPhone | 1206 × 2622 |
| `app-store/ipad/<lang>/` | App Store, iPad | 2064 × 2752 |
| `app-store/mac/<lang>/` | Mac App Store | 2880 × 1800 |
| `play/phone/<lang>/` | Google Play, phone | 1320 × 2640 |
| `play/tablet/<lang>/` | Google Play, tablet | 2064 × 2752 |
| `store-renders/<lang>/` | the unframed renders | content-area sizes |

`<lang>` is `en` or `ja`. A frame has the same name in both languages, so a
gallery uploads in the same order in each:

- **Phones**, in gallery order: 01 glance (the dashboard), 02 timeline, 03
  widget (the Day Dial), 04 month, 05 focus, 06 privacy, 07 inbox, 08
  summary, 09 roadmap. Google Play takes eight phone screenshots: its gallery
  leaves out the summary, so its numbers keep that gap.
- **Tablets** (iPad and Android): 01 timeline, 02 goals, 03 focus, 04 month.
  The month holds a landscape tablet, the others a portrait one.
- **Mac**: 01 timeline, 02 month, 03 roadmap.

Every frame is rendered from the app except the widget (03), which is a Home
Screen capture (below). The frame shows the widget's card alone, so one
iPhone capture makes both the iPhone frame and the Play phone one (1320 ×
2640). The English widget frames come from the English set's earlier iPhone
frame (1320 × 2868, its dial on Tuesday, September 22), not from a capture
kept here: the iPhone one is that frame scaled to 1206 × 2622, and the Play
one is its card, cut out at (85, 620, 1234, 1815), framed the way
`widget()` frames a capture for Play. Framed again for the iPhone that way,
the card gives the original frame back pixel for pixel. A new English capture
replaces both through the steps below.

## Regenerating

With the dev server running (`npm run dev`, on http://localhost:5174) and the
GLANCE screenshot kit (v2.3) set up as its README says:

```bash
STORE_LANG=en node scripts/store-screenshots.mjs
python3 scripts/frame-store-screenshots.py en
STORE_LANG=ja node scripts/store-screenshots.mjs
python3 scripts/frame-store-screenshots.py ja
```

`ONLY=iphone,pixel,tablet,mac` limits the capture to some sizes, and the
framer takes `iphone`, `pixel`, `ipad`, `atablet`, `mac` or `widget` after the
language.

The capture seeds the demo data, runs the pages in the language (`en-US` in
America/Denver with `scripts/seed-demo-data.js`, or `ja-JP` in Asia/Tokyo with
`scripts/seed-demo-data-ja.js`) and freezes the day at Thursday 2026-07-02
11:55, inside the 11:00 to 12:30 block so it reads as in progress. The time
is chosen for where the timeline's now line falls: below that block's
subtasks, not through them, and still in the 11 o'clock hour the timeline
opens scrolled to. The capture measures the line against the text around it
on every timeline shot and stops if it is closer than 8 px (`FIXED` and
`nowLineClearance` in the script). Both languages get the same polish:

- The GLANCE shot folds the GLANCE buttons into their handle and leaves the
  afternoon's Discord task out, so the Routines row clears the handle on the
  shorter iPhone page. The other shots keep the task.
- The month shots show a month of work around the day: the Japanese seed
  carries one, and English adds the README generator's month fill.

The framing script's header lists the two Noto JP faces Japanese needs and
its typographic choices. Kanji need a Japanese fallback font in the browser: a
container whose only CJK font is a Chinese one (WenQuanYi) draws Chinese glyph
forms.

## The widget frame (03)

A Home Screen capture, not a render:

1. `DG_WIDGET_FLAGS="DIAL_PREVIEW" npm run ios`, then run the DayGlance scheme
   on an iPhone Pro Max simulator (the framer expects 1320 x 2868).
2. In the simulator's Settings, set the language and region (日本語 and Japan
   for Japanese).
3. Add the Dial Preview widget (large) at the top of the first Home Screen
   page; Edit Widget, Scenario: "Screenshot day (shoot 10:00–12:30)" for
   English, which runs on today's clock, so shoot it in that window; or
   "Screenshot day · ja (fixed 11:55)" for Japanese, frozen at 11:55, so any
   hour will do.
4. Save Screen (⌘S) and frame it:
   `python3 scripts/frame-store-screenshots.py <lang> widget <capture.png>`,
   which keeps it as `store-renders/<lang>/iphone-03-widget.png`.

The Japanese widget's five bullet lines are not in the translator's file; the
ones in `WIDGET_BULLETS` are drafts for the translator to check. The English
ones are the kit's.
