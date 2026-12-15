#!/usr/bin/env python3
"""Frame dayGLANCE's English GLANCE and Roadmap phone frames (screenshots/app-store/en/).

The rest of the English store set was framed outside the repository from an
older app. These two were taken again from the current one (the roadmap
axis's labels, the GLANCE buttons folded into their handle), and are kept
here so they can be again.

Input: screenshots/app-store/en/content/{iphone,pixel}-{01-glance,07-roadmap}.png,
from `STORE_LANG=en node scripts/store-screenshots-ja.mjs` (which writes every
phone shot; only these two are kept). Output, named by the English set's
caption numbers (01 glance, 04 roadmap):

  en/apple/iphone-6-9/                     1320 x 2868, the English set's size
  en/apple/iphone-dynamic-island-medium/   1206 x 2622, the kit's current one
  en/play/phone/                           1320 x 2640

Needs the GLANCE screenshot kit (v2.3) at /home/claude/{scripts,donors,fonts};
the kit's framers draw the English captions in their own faces as they are.

Run:  python3 scripts/frame-store-screenshots-en.py
"""
import os, sys
from PIL import Image

sys.path.insert(0, "/home/claude/scripts")
import build_frame_iphone as FI
import build_frame_pixel as FP

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "screenshots", "app-store", "en"))
CONTENT = os.path.join(ROOT, "content")
CHROME = (31, 41, 55)  # header and tab bar (the kit's "App bg tones")

# render, frame, eyebrow, line 1, line 2: the English set's captions.
SHOTS = [
    ("01-glance", "01-glance", "YOUR HOME BASE", "See your whole day", "at a glance."),
    ("07-roadmap", "04-roadmap", "THE ROADMAP", "See what's ahead", "months at a time."),
]


def out(*parts):
    p = os.path.join(ROOT, *parts)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


for src, dst, eb, l1, l2 in SHOTS:
    path = os.path.join(CONTENT, f"iphone-{src}.png")
    h = Image.open(path).height
    for folder, canvas in (("iphone-6-9", "six_nine"), ("iphone-dynamic-island-medium", "di_medium_large")):
        FI.render(path, h, eb, l1, l2, out("apple", folder, f"{dst}.png"),
                  chrome_bg=CHROME, bar_bg=CHROME, safe_bg=CHROME, canvas=canvas)
    path = os.path.join(CONTENT, f"pixel-{src}.png")
    h = Image.open(path).height
    FP.render(path, h, eb, l1, l2, out("play", "phone", f"{dst}.png"),
              chrome_bg=CHROME, bar_bg=CHROME, gest_bg=CHROME)
