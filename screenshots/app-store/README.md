# App Store Screenshots

Raw, unframed captures of dayGLANCE seeded with realistic demo data, for use as
the basis of App Store / Google Play listing images. Add device frames, captions,
and background styling on top of these.

## Contents

The device type is baked into each filename (`phone-…`, `tablet-…`, `desktop-…`)
so the images can be collated into a single directory without colliding.

| File | View |
|------|------|
| `phone/phone-01-glance-*.png` | Glance panel — live "now" block, GTD frame sections, habit rings, routines |
| `phone/phone-02-timeline-*.png` | Visual time-blocking timeline with the "Now" marker |
| `phone/phone-03-inbox-*.png` | Smart Inbox with priorities, tags, and project labels |
| `phone/phone-04-roadmap-*.png` | Goals Roadmap (Gantt-style timeline) with a goal's child projects |
| `phone/phone-05-daily-summary-*.png` | Daily Summary sheet (completion %, time, habits) |
| `phone/phone-06-focus-active-*.png` | Focus Mode running session (timer + task) |
| `tablet/tablet-01-timeline-*.png` | Tablet Glance sidebar + timeline |
| `tablet/tablet-02-goals-*.png` | Tablet Goals & Projects |
| `tablet/tablet-03-focus-*.png` | Tablet Focus Mode session |
| `desktop/desktop-01-timeline-*.png` | 3-column multi-day desktop overview |
| `desktop/desktop-02-goals-*.png` | Desktop Goals & Projects (Roadmap view) |

Each view is captured in both `-light` and `-dark`.

## Dimensions

- **Phone:** 1290 × 2796 px (iPhone 6.7"; within Google Play's phone bounds).
- **Tablet:** 2048 × 2732 px (iPad 12.9" portrait; 1024 × 1366 @ 2×).
- **Desktop:** 3360 × 2100 px (1680 × 1050 @ 2×).

## Regenerating

Captured with `scripts/gen-appstore-screenshots.mjs`. The clock is frozen at
Thursday 2026-07-02 11:20 AM so the day reads as *in progress* (a task is live,
the rest upcoming) rather than overdue.

```bash
npm run dev                                   # serves on http://localhost:5174
node scripts/gen-appstore-screenshots.mjs both   # light | dark | both
```

Requires Playwright + a Chromium build. On a normal machine:
`npm i -D playwright && npx playwright install chromium`, then drop the
`executablePath` override in the script (or set `CHROMIUM_PATH`).

## The Japanese set (`ja/`)

The framed Japanese store images, ready to upload, and the renders they are
built from:

| Folder | Gallery | Canvas |
|--------|---------|--------|
| `ja/apple/iphone-dynamic-island-medium/` | App Store, iPhone | 1206 × 2622 |
| `ja/apple/ipad-13/` | App Store, iPad | 2064 × 2752 |
| `ja/apple/mac/` | Mac App Store | 2880 × 1800 |
| `ja/play/phone/` | Google Play, phone | 1320 × 2640 |
| `ja/play/tablet/` | Google Play, tablet | 2064 × 2752 |
| `ja/content/` | the unframed renders | content-area sizes |

Phone frames are named by the translator's caption number (01 glance, 02
timeline, 03 month, 05 privacy, 06 inbox, 07 roadmap, 08 focus, 09 summary).
04, the home-screen widget, is a device capture and has no Japanese version.
Tablet frames carry captions 10, 12, 8 and 11; Mac frames are Mac captions 1 to 3.

To regenerate, with the dev server running and the GLANCE screenshot kit (v2.3)
set up as its README says:

```bash
node scripts/store-screenshots-ja.mjs
python3 scripts/frame-store-screenshots-ja.py
```

The capture seeds `scripts/seed-demo-data-ja.js`, runs the pages in Japanese
(`i18nextLng=ja`, `ja-JP`, Asia/Tokyo) and freezes the day at Thursday
2026-07-02 11:20 Tokyo time. The framing script's header lists the two Noto JP
faces it needs and the typographic choices. Kanji need a Japanese fallback font
in the browser: a container whose only CJK font is a Chinese one (WenQuanYi)
draws Chinese glyph forms.
