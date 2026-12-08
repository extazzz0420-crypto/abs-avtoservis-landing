#!/usr/bin/env python3
"""Convert studio PNG renders to the site's WebP set (<=220 KB each)."""
import os, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "blender")
DST = os.path.join(ROOT, "assets", "img", "car")
os.makedirs(DST, exist_ok=True)

JOBS = [
    ("render-hero-1920.png", "hero-1920.webp", (1920, 1200)),
    ("render-hero-1920.png", "hero-960.webp", (960, 600)),
    ("render-hero-1920.png", "hero-640.webp", (640, 400)),
    ("render-mobile-900.png", "hero-mobile-900.webp", (900, 1200)),
    ("render-detail-wheel.png", "detail-wheel-1200.webp", (1200, 900)),
    ("render-detail-body.png", "detail-body-1200.webp", (1200, 900)),
]

LIMIT = 220 * 1024
rows = []
for src, out, size in JOBS:
    path = os.path.join(SRC, src)
    if not os.path.exists(path):
        print("SKIP missing", path)
        continue
    im = Image.open(path).convert("RGB")
    if im.size != size:
        im = im.resize(size, Image.LANCZOS)
    best = None
    for q in (82, 79, 76, 72, 68, 64):
        dst = os.path.join(DST, out)
        im.save(dst, "WEBP", quality=q, method=6)
        n = os.path.getsize(dst)
        if n <= LIMIT:
            best = (q, n)
            break
        best = (q, n)
    rows.append((out, im.size, best[0], best[1]))
    print("%-26s %s q=%d %6.1f KB" % (out, im.size, best[0], best[1] / 1024))

for r in rows:
    if r[3] > LIMIT:
        print("OVER LIMIT:", r[0], r[3] / 1024)
print("done")
