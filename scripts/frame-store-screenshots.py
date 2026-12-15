#!/usr/bin/env python3
"""Frame dayGLANCE's store screenshots, English and Japanese.

Input: the content renders from scripts/store-screenshots.mjs, in
screenshots/store-renders/<lang>/. Output, by store, then gallery, then
language:

  screenshots/app-store/iphone/<lang>/   1206 x 2622 (the kit's iPhone canvas)
  screenshots/app-store/ipad/<lang>/     2064 x 2752
  screenshots/app-store/mac/<lang>/      2880 x 1800
  screenshots/play/phone/<lang>/         1320 x 2640
  screenshots/play/tablet/<lang>/        2064 x 2752

A phone frame is named by its place in the gallery, the same in both
languages (01 glance, 02 timeline, 03 widget, 04 month, 05 focus, 06 privacy,
07 inbox, 08 summary, 09 roadmap). The Play phone gallery takes eight and
leaves out the summary, so its numbers keep that gap. Tablet and
Mac frames are numbered in their galleries' order.

Needs the GLANCE screenshot kit (v2.3) set up as its README says, at
/home/claude/{scripts,donors,fonts}, plus, for Japanese, the two Japanese
faces in /home/claude/fonts, from google/fonts on GitHub:

    ofl/notoserifjp/NotoSerifJP[wght].ttf   -> NotoSerifJP.ttf
    ofl/notosansjp/NotoSansJP[wght].ttf     -> NotoSansJP-Bold.ttf, a static
                                               wght=700 instance (fontTools'
                                               varLib.instancer), because PIL
                                               opens a variable font at its
                                               default weight

Run:  python3 scripts/frame-store-screenshots.py en|ja [all|iphone|pixel|ipad|atablet|mac|widget [capture.png]]

The widget frame (03) is built from a Home Screen capture, not a
render: the Dial Preview widget on an iPhone Pro Max simulator, saved with
the Simulator's Save Screen at 1320 x 2868 and kept as
store-renders/<lang>/iphone-03-widget.png (the steps are in
screenshots/README.md). The kit's widget framer crops the card at a box
measured on its own capture; iOS 26 puts the widget elsewhere, so the box is
measured on this capture instead (widget_card_box), and the 1320 x 2868
frame is scaled to the 1206 x 2622 canvas. The frame shows the card alone,
with no phone around it, so the same capture makes the Play phone's widget
frame too, at 1320 x 2640 (see widget()). A language with no capture keeps
the widget frames it has.

Nothing in the kit is forked. English is the kit as it is. For Japanese,
the framers' fonts and drawing, which they read as module globals at call
time, are set here, as lastGLANCE's Japanese framing does:

  - Headline lines: Noto Serif JP SemiBold. Japanese has no italic, and a
    slanted kana or kanji reads as a mistake, so the second line is set
    upright and told apart by the brand colour alone.
  - Eyebrow (the translator's "Header"): Noto Sans JP Bold.
  - A line-final 、 or 。 is measured half width, so the line centres on the
    axis, as Japanese typesetting sets it at a line end.
  - The iPad donor's clock reads "10:15 AM"; a Japanese iPad shows 24-hour
    time, so the "AM" is cut off with the bar's own blank pixels.

In both languages the tablet status bars carry no date (show_date=False):
the donor's date is not the day the app shows. The timeline, goals and focus
tablet frames hold a portrait tablet and the month a landscape one (kit
README, "Landscape tablets").
"""
import os, sys, types
from PIL import Image, ImageDraw

sys.path.insert(0, "/home/claude/scripts")

LANG = sys.argv[1] if len(sys.argv) > 1 else ""
if LANG not in ("en", "ja"):
    raise SystemExit("usage: frame-store-screenshots.py en|ja [all|iphone|pixel|ipad|atablet|mac|widget [capture.png]]")

SHOTS = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "screenshots"))
RENDERS = os.path.join(SHOTS, "store-renders", LANG)
ORANGE = (254, 139, 0)  # dayGLANCE #FE8B00

JA_SERIF = "/home/claude/fonts/NotoSerifJP.ttf"
JA_SANS_BOLD = "/home/claude/fonts/NotoSansJP-Bold.ttf"
TRAILING = "、。，．"

# Chrome tones sampled from the renders (the kit's "App bg tones").
CHROME = (31, 41, 55)   # header and tab bar
DIMMED = (21, 28, 38)   # the page behind the Daily Summary sheet
FOCUS = (3, 7, 18)      # Focus Mode's near-black


class _JaDraw(ImageDraw.ImageDraw):
    def textlength(self, text, *a, **kw):
        w = super().textlength(text, *a, **kw)
        if len(text) > 1 and text[-1] in TRAILING:
            w -= super().textlength(text[-1], *a, **kw) / 2
        return w


_draw_shim = types.SimpleNamespace(Draw=lambda im, mode=None: _JaDraw(im, mode))


def framer(name):
    m = __import__(name)
    m.ORANGE = ORANGE
    if LANG == "ja":
        m.FONT_SERIF = JA_SERIF
        m.FONT_SERIF_IT = JA_SERIF
        m.FONT_SANS_BOLD = JA_SANS_BOLD
        m.ImageDraw = _draw_shim
    return m


def ipad_donor_without_am():
    src = "/home/claude/donors/donor_ipad.png"
    out = "/home/claude/donors/donor_ipad_24h.png"
    im = Image.open(src).convert("RGB")
    blank = im.crop((153, 0, 165, 54))  # past the "M", before the crop's edge
    for x in range(107, 165, blank.width):
        im.paste(blank.crop((0, 0, min(blank.width, 165 - x), 54)), (x, 0))
    im.save(out)
    return out


def out(store, gallery, name):
    p = os.path.join(SHOTS, store, gallery, LANG, name)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def c(name):
    return os.path.join(RENDERS, name)


# ── Captions ─────────────────────────────────────────────────────────────────
# Japanese: the translator's text (header, line 1, line 2). English: the
# English store set's captions.

# Phones: render and frame name, (top tone, bottom tone).
PHONE = [
    ("01-glance", (CHROME, CHROME)),
    ("02-timeline", (CHROME, CHROME)),
    ("04-month", (CHROME, CHROME)),
    ("05-focus", (FOCUS, FOCUS)),
    ("06-privacy", (CHROME, CHROME)),
    ("07-inbox", (CHROME, CHROME)),
    ("08-summary", (DIMMED, CHROME)),
    ("09-roadmap", (CHROME, CHROME)),
]
# Google Play takes eight phone screenshots: its gallery leaves out the Daily
# Summary, so its numbers keep the iPhone's gap at 08.
NOT_ON_PLAY = {"08-summary"}
# Tablets: render, frame, tone, landscape. The Japanese carry the
# translator's captions 10, 12, 8 and 11.
TABLET = [
    ("tablet-01-timeline", "01-timeline", CHROME, False),
    ("tablet-02-goals", "02-goals", CHROME, False),
    ("tablet-03-focus", "03-focus", FOCUS, False),
    ("tablet-04-month", "04-month", CHROME, True),
]
# Mac: render, frame. The Mac framer sets the two halves on one line; the
# English halves carry the space between them, as the kit's example does.
MAC = [
    ("mac-01-timeline", "01-timeline"),
    ("mac-02-month", "02-month"),
    ("mac-03-roadmap", "03-roadmap"),
]

CAPTIONS = {
    "ja": {
        "01-glance": ("毎日の拠点", "1日の全体を、", "ひと目で。"),
        "02-timeline": ("タイムブロッキング", "1日を色で", "ブロック分け。"),
        "04-month": ("先まで見通す", "1か月分の仕事を、", "ポケットに。"),
        "03-widget": ("ホーム画面に", "アプリを開かずに、", "1日のすべてを。"),
        "06-privacy": ("プライバシー重視", "同期先は自由に。", "同期しない選択も。"),
        "07-inbox": ("インボックス", "今すぐメモして、", "予定はあとで。"),
        "09-roadmap": ("ロードマップ", "この先を、", "数か月単位で見渡す。"),
        "05-focus": ("集中モード", "ほかは消して、", "目の前に集中。"),
        "08-summary": ("1日のまとめ", "今日の振り返りを、", "ワンタップで。"),
        "tablet-01-timeline": ("ひとつの画面で", "計画と実行を、", "横に並べて。"),
        "tablet-02-goals": ("目標とプロジェクト", "大きな目標を、", "具体的な作業に。"),
        "tablet-03-focus": ("集中モード", "ほかは消して、", "目の前に集中。"),
        "tablet-04-month": ("先まで見通す", "1か月分の仕事を、", "スクロールなしで。"),
        "mac-01-timeline": ("全体をひと目で", "この先の数日を、", "まとめて見渡す。"),
        "mac-02-month": ("先まで見通す", "1か月分の仕事を、", "ひとつのウィンドウに。"),
        "mac-03-roadmap": ("ロードマップ", "この先を、", "数か月単位で見渡す。"),
    },
    "en": {
        "01-glance": ("YOUR HOME BASE", "See your whole day", "at a glance."),
        "02-timeline": ("TIME-BLOCKING", "Block your day", "in color."),
        "04-month": ("THE LONG VIEW", "A month of work,", "in your pocket."),
        "03-widget": ("ON YOUR HOME SCREEN", "Your whole day,", "without opening a thing."),
        "06-privacy": ("PRIVATE BY DESIGN", "Sync wherever you choose", "or nowhere at all."),
        "07-inbox": ("THE INBOX", "Capture it now", "schedule it later."),
        "09-roadmap": ("THE ROADMAP", "See what's ahead", "months at a time."),
        "05-focus": ("FOCUS MODE", "Tune it all out", "and lock in."),
        "08-summary": ("DAILY SUMMARY", "See how your day went", "in one tap."),
        "tablet-01-timeline": ("ONE SCREEN", "Plan and execute", "side by side."),
        "tablet-02-goals": ("GOALS & PROJECTS", "Break big goals", "into real work."),
        "tablet-03-focus": ("FOCUS MODE", "Tune it all out", "and lock in."),
        "tablet-04-month": ("THE LONG VIEW", "A month of work,", "without scrolling."),
        "mac-01-timeline": ("THE BIG PICTURE", "See days ahead, ", " all at once."),
        "mac-02-month": ("THE LONG VIEW", "A month of work, ", " in a single window."),
        "mac-03-roadmap": ("THE ROADMAP", "See what's ahead, ", " months at a time."),
    },
}[LANG]

# The five lines under the widget card. The Japanese are drafts matching the
# English frame's bullets (the translator's file has caption 4's header and
# lines only); the English are the kit's.
WIDGET_BULLETS = {
    "ja": [
        "1日を24時間のダイヤルで",
        "いまのタスクと残り時間",
        "次の空き時間もあわせて表示",
        "日の出・日の入りと月の満ち欠け",
        "1時間ごとの日差しの強さ",
    ],
    "en": None,  # build_frame_widget_v4.BULLETS
}[LANG]


def iphone():
    F = framer("build_frame_iphone")
    for name, (top, bottom) in PHONE:
        path = c(f"iphone-{name}.png")
        h = Image.open(path).height
        eb, l1, l2 = CAPTIONS[name]
        F.render(path, h, eb, l1, l2, out("app-store", "iphone", f"{name}.png"),
                 chrome_bg=CHROME, bar_bg=top, safe_bg=bottom, canvas="di_medium_large")


def pixel():
    F = framer("build_frame_pixel")
    for name, (top, bottom) in PHONE:
        if name in NOT_ON_PLAY:
            continue
        path = c(f"pixel-{name}.png")
        h = Image.open(path).height
        eb, l1, l2 = CAPTIONS[name]
        F.render(path, h, eb, l1, l2, out("play", "phone", f"{name}.png"),
                 chrome_bg=CHROME, bar_bg=top, gest_bg=bottom)


def tablet_size(landscape):
    # Landscape: the portrait device's height, rotated (kit README). Portrait:
    # the shipped frames' request, which the height limit scales down.
    return 1832 if landscape else 1760


def ipad():
    F = framer("build_frame_ipad_v2")
    if LANG == "ja":
        F.DONOR = ipad_donor_without_am()
    for src, dst, tone, landscape in TABLET:
        eb, l1, l2 = CAPTIONS[src]
        F.render(c(f"{src}.png"), eb, l1, l2, tone, out("app-store", "ipad", f"{dst}.png"),
                 body_w=tablet_size(landscape), device_top=880, show_date=False)


def atablet():
    F = framer("build_frame_atablet_v2")
    for src, dst, tone, landscape in TABLET:
        eb, l1, l2 = CAPTIONS[src]
        F.render(c(f"{src}.png"), eb, l1, l2, tone, tone, out("play", "tablet", f"{dst}.png"),
                 body_w=tablet_size(landscape), device_top=880, show_date=False)


def mac():
    F = framer("build_frame_mac")
    for src, dst in MAC:
        eb, white, orange = CAPTIONS[src]
        F.render(c(f"{src}.png"), eb, white, orange, out("app-store", "mac", f"{dst}.png"))


def widget_card_box(shot, inset=3):
    """The widget card's box on a Home Screen capture: the rows and columns
    that are mostly the card's near-black material (the wallpaper is not),
    then `inset` pixels in, so no wallpaper bleeds inside the rounded mask
    (kit README, "The widget frame")."""
    g = shot.convert("L")
    w, h = g.size
    px = g.load()
    dark = lambda v: v < 30
    def runs(flags):
        best, start = (0, 0), None
        for i, f in enumerate(flags + [False]):
            if f and start is None:
                start = i
            elif not f and start is not None:
                if i - start > best[1] - best[0]:
                    best = (start, i)
                start = None
        return best
    row_dark = [sum(dark(px[x, y]) for x in range(0, w, 2)) * 2 > 0.45 * w for y in range(int(h * 0.6))]
    top, bottom = runs(row_dark)
    span = bottom - top
    col_dark = [sum(dark(px[x, y]) for y in range(top, bottom, 2)) * 2 > 0.45 * span for x in range(w)]
    left, right = runs(col_dark)
    return (left + inset, top + inset, right - inset, bottom - inset)


def widget(capture=None):
    src = c("iphone-03-widget.png")
    if capture:
        Image.open(capture).convert("RGB").save(src)
    if not os.path.exists(src):
        print("no widget capture for", LANG, "- the widget frame is left as it is")
        return
    F = framer("build_frame_widget_v4")
    shot = Image.open(src)
    if shot.size != (1320, 2868):
        raise SystemExit(f"widget capture is {shot.size}, expected 1320 x 2868 (a Pro Max Save Screen)")
    F.CARD_BOX = widget_card_box(shot)
    print("card box", F.CARD_BOX)
    eb, l1, l2 = CAPTIONS["03-widget"]
    bullets = WIDGET_BULLETS or F.BULLETS

    dest = out("app-store", "iphone", "03-widget.png")
    full = dest.replace(".png", "-1320.png")
    F.render(src, eb, l1, l2, bullets, full)
    Image.open(full).resize((1206, 2622), Image.LANCZOS).save(dest)
    os.remove(full)
    print("saved", dest)

    # Google Play: 1320 x 2640, the tallest phone image it takes (no more than
    # twice as tall as wide). The framer draws at 1320 x 2868 only, and its
    # bullets centre between the card and the canvas's bottom edge. So the
    # whole frame is drawn PLAY_CUT lower, with the background's glow moved
    # down to match, and that much is cut off the top: the caption and the
    # card sit where they do on the iPhone, and the bullets centre in the
    # shorter space below the card.
    H = 2868
    PLAY_CUT = H - 2640
    build_bg = F.build_bg
    F.build_bg = lambda W, Hh, glow_y=0.16: build_bg(W, Hh, glow_y=(PLAY_CUT + glow_y * 2640) / H)
    try:
        dest = out("play", "phone", "03-widget.png")
        full = dest.replace(".png", "-2868.png")
        F.render(src, eb, l1, l2, bullets, full, card_top=620 + PLAY_CUT, cap_top=150 + PLAY_CUT)
        Image.open(full).crop((0, PLAY_CUT, 1320, H)).save(dest)
        os.remove(full)
        print("saved", dest)
    finally:
        F.build_bg = build_bg


if __name__ == "__main__":
    which = sys.argv[2] if len(sys.argv) > 2 else "all"
    for name, fn in [("iphone", iphone), ("pixel", pixel), ("ipad", ipad), ("atablet", atablet), ("mac", mac)]:
        if which in ("all", name):
            fn()
    if which in ("all", "widget"):
        widget(sys.argv[3] if which == "widget" and len(sys.argv) > 3 else None)
