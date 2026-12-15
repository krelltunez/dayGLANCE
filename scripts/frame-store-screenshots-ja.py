#!/usr/bin/env python3
"""Frame dayGLANCE's Japanese store screenshots (screenshots/app-store/ja/).

Input: the content renders from scripts/store-screenshots-ja.mjs, in
screenshots/app-store/ja/content/. Output: the English set's galleries, in its
canvases, under screenshots/app-store/ja/{apple,play}/. A phone frame is named
by the caption number it carries in the translator's file, so the gap at 04 is
the home-screen widget frame, which has no Japanese capture; tablet and Mac
frames are numbered in the English galleries' order.

Needs the GLANCE screenshot kit (v2.3) set up as its README says, at
/home/claude/{scripts,donors,fonts}, plus the two Japanese faces in
/home/claude/fonts, from google/fonts on GitHub:

    ofl/notoserifjp/NotoSerifJP[wght].ttf   -> NotoSerifJP.ttf
    ofl/notosansjp/NotoSansJP[wght].ttf     -> NotoSansJP-Bold.ttf, a static
                                               wght=700 instance (fontTools'
                                               varLib.instancer), because PIL
                                               opens a variable font at its
                                               default weight

Run:  python3 scripts/frame-store-screenshots-ja.py [all|iphone|pixel|ipad|atablet|mac|widget]

The widget frame (caption 4) is built from a Home Screen capture, not a
render: the Dial Preview widget's "Screenshot day · ja (fixed 11:55)" on an
iPhone Pro Max simulator in Japanese, saved with the Simulator's Save Screen
at 1320 x 2868, kept as content/iphone-04-widget.png (the steps are in
screenshots/app-store/README.md). The kit's widget framer crops the card at
a box measured on the English capture; iOS 26 puts the widget elsewhere, so
the box is measured on this capture instead (widget_card_box), and the
1320 x 2868 frame is scaled to the live 1206 x 2622 slot.

Nothing in the kit is forked; the framers read their fonts, brand colour and
donor path as module globals at call time, and this script sets them, as
lastGLANCE's Japanese framing does (its scripts/frame-store-screenshots-ja.py):

  - Headline lines: Noto Serif JP SemiBold. Japanese has no italic, and a
    slanted kana or kanji reads as a mistake, so the second line is set
    upright and told apart by the brand colour alone.
  - Eyebrow (the translator's "Header"): Noto Sans JP Bold.
  - A line-final 、 or 。 is measured half width, so the line centres on the
    axis, as Japanese typesetting sets it at a line end.
  - The iPad donor's clock reads "10:15 AM"; a Japanese iPad shows 24-hour
    time, so the "AM" is cut off with the bar's own blank pixels, the way the
    kit cuts the date (show_date=False).
  - Tablets: the timeline, goals and focus frames hold a portrait tablet and
    the month a landscape one, as in the English set (kit README, "Landscape
    tablets").
"""
import os, sys, types
from PIL import Image, ImageDraw

sys.path.insert(0, "/home/claude/scripts")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "screenshots", "app-store", "ja"))
CONTENT = os.path.join(ROOT, "content")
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
    m.FONT_SERIF = JA_SERIF
    m.FONT_SERIF_IT = JA_SERIF
    m.FONT_SANS_BOLD = JA_SANS_BOLD
    m.ORANGE = ORANGE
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


def out(*parts):
    p = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def c(name):
    return os.path.join(CONTENT, name)


# ── Captions (the translator's text: header, line 1, line 2) ────────────────
# Phones: render, frame (caption number), caption, (top tone, bottom tone).
PHONE = [
    ("01-glance", "01-glance", "毎日の拠点", "1日の全体を、", "ひと目で。", (CHROME, CHROME)),
    ("02-timeline", "02-timeline", "タイムブロッキング", "1日を色で", "ブロック分け。", (CHROME, CHROME)),
    ("03-month", "03-month", "先まで見通す", "1か月分の仕事を、", "ポケットに。", (CHROME, CHROME)),
    ("05-privacy", "05-privacy", "プライバシー重視", "同期先は自由に。", "同期しない選択も。", (CHROME, CHROME)),
    ("06-inbox", "06-inbox", "インボックス", "今すぐメモして、", "予定はあとで。", (CHROME, CHROME)),
    ("07-roadmap", "07-roadmap", "ロードマップ", "この先を、", "数か月単位で見渡す。", (CHROME, CHROME)),
    ("08-focus", "08-focus", "集中モード", "ほかは消して、", "目の前に集中。", (FOCUS, FOCUS)),
    ("09-summary", "09-summary", "1日のまとめ", "今日の振り返りを、", "ワンタップで。", (DIMMED, CHROME)),
]
# Tablets: render, frame, caption, tone, landscape. The English tablet order;
# these carry captions 10, 12, 8 and 11.
TABLET = [
    ("tablet-01-timeline", "01-timeline", "ひとつの画面で", "計画と実行を、", "横に並べて。", CHROME, False),
    ("tablet-02-goals", "02-goals", "目標とプロジェクト", "大きな目標を、", "具体的な作業に。", CHROME, False),
    ("tablet-03-focus", "03-focus", "集中モード", "ほかは消して、", "目の前に集中。", FOCUS, False),
    ("tablet-04-month", "04-month", "先まで見通す", "1か月分の仕事を、", "スクロールなしで。", CHROME, True),
]
MAC = [
    ("mac-01-timeline", "01-timeline", "全体をひと目で", "この先の数日を、", "まとめて見渡す。"),
    ("mac-02-month", "02-month", "先まで見通す", "1か月分の仕事を、", "ひとつのウィンドウに。"),
    ("mac-03-roadmap", "03-roadmap", "ロードマップ", "この先を、", "数か月単位で見渡す。"),
]


def iphone():
    F = framer("build_frame_iphone")
    for src, dst, eb, l1, l2, (top, bottom) in PHONE:
        path = c(f"iphone-{src}.png")
        h = Image.open(path).height
        F.render(path, h, eb, l1, l2, out("apple", "iphone-dynamic-island-medium", f"{dst}.png"),
                 chrome_bg=CHROME, bar_bg=top, safe_bg=bottom, canvas="di_medium_large")


def pixel():
    F = framer("build_frame_pixel")
    for src, dst, eb, l1, l2, (top, bottom) in PHONE:
        path = c(f"pixel-{src}.png")
        h = Image.open(path).height
        F.render(path, h, eb, l1, l2, out("play", "phone", f"{dst}.png"),
                 chrome_bg=CHROME, bar_bg=top, gest_bg=bottom)


def tablet_size(landscape):
    # Landscape: the portrait device's height, rotated (kit README). Portrait:
    # the shipped frames' request, which the height limit scales down.
    return 1832 if landscape else 1760


def ipad():
    F = framer("build_frame_ipad_v2")
    F.DONOR = ipad_donor_without_am()
    for src, dst, eb, l1, l2, tone, landscape in TABLET:
        F.render(c(f"{src}.png"), eb, l1, l2, tone, out("apple", "ipad-13", f"{dst}.png"),
                 body_w=tablet_size(landscape), device_top=880, show_date=False)


def atablet():
    F = framer("build_frame_atablet_v2")
    for src, dst, eb, l1, l2, tone, landscape in TABLET:
        F.render(c(f"{src}.png"), eb, l1, l2, tone, tone, out("play", "tablet", f"{dst}.png"),
                 body_w=tablet_size(landscape), device_top=880, show_date=False)


# The five lines under the widget card, drafted to match the English frame's
# bullets; the translator's file has caption 4's header and lines only.
WIDGET_BULLETS = [
    "1日を24時間のダイヤルで",
    "いまのタスクと残り時間",
    "次の空き時間もあわせて表示",
    "日の出・日の入りと月の満ち欠け",
    "1時間ごとの日差しの強さ",
]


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
    F = framer("build_frame_widget_v4")
    src = c("iphone-04-widget.png")
    if capture:
        Image.open(capture).convert("RGB").save(src)
    shot = Image.open(src)
    if shot.size != (1320, 2868):
        raise SystemExit(f"widget capture is {shot.size}, expected 1320 x 2868 (a Pro Max Save Screen)")
    F.CARD_BOX = widget_card_box(shot)
    print("card box", F.CARD_BOX)
    full = out("apple", "iphone-dynamic-island-medium", "04-widget-1320.png")
    F.render(src, "ホーム画面に", "アプリを開かずに、", "1日のすべてを。", WIDGET_BULLETS, full)
    dest = out("apple", "iphone-dynamic-island-medium", "04-widget.png")
    Image.open(full).resize((1206, 2622), Image.LANCZOS).save(dest)
    os.remove(full)
    print("saved", dest)


def mac():
    F = framer("build_frame_mac")
    for src, dst, eb, white, orange in MAC:
        F.render(c(f"{src}.png"), eb, white, orange, out("apple", "mac", f"{dst}.png"))


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    for name, fn in [("iphone", iphone), ("pixel", pixel), ("ipad", ipad), ("atablet", atablet), ("mac", mac)]:
        if which in ("all", name):
            fn()
    if which == "widget" or (which == "all" and os.path.exists(c("iphone-04-widget.png"))):
        widget(sys.argv[2] if which == "widget" and len(sys.argv) > 2 else None)
