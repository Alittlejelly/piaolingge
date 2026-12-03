# -*- coding: utf-8 -*-
"""Extract dominant color from each brand icon in 小爱-取码上岛-图标.

Dominant color = mean of the most saturated cluster of opaque pixels
(white / near-white / near-black background pixels excluded).
Card gradient start = dominant, end = dominant * 0.32 (matches Figma:
瑞幸 #414D97 -> #151931).
"""
import json
import os
import sys
from collections import Counter

from PIL import Image

# 路径按脚本自身位置推导（本文件在 <工程>/tools/ 下），与 gen_assets.py 的取法一致
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "小爱-取码上岛-图标", "小爱-取码上岛-图标")
OUT = os.path.join(ROOT, "tools", "brand_colors.json")


def dominant_color(path):
    im = Image.open(path).convert("RGBA")
    im.thumbnail((200, 200))
    px = list(im.getdata())
    picked = []
    for r, g, b, a in px:
        if a < 200:
            continue
        mx, mn = max(r, g, b), min(r, g, b)
        if mx > 235 and mn > 235:  # white-ish
            continue
        if mx - mn < 18:  # gray-ish
            continue
        picked.append((r, g, b))
    if not picked:
        # fall back: brightest saturated pixel region
        for r, g, b, a in px:
            if a >= 200 and max(r, g, b) - min(r, g, b) >= 8:
                picked.append((r, g, b))
    if not picked:
        return None, 0
    # quantize to 16-level buckets, take biggest bucket, then average it
    def bucket(c):
        return (c[0] >> 4, c[1] >> 4, c[2] >> 4)

    cnt = Counter(bucket(c) for c in picked)
    best, _ = cnt.most_common(1)[0]
    sel = [c for c in picked if bucket(c) == best]
    n = len(sel)
    return (round(sum(c[0] for c in sel) / n), round(sum(c[1] for c in sel) / n), round(sum(c[2] for c in sel) / n)), n


def shade(c, k):
    return tuple(max(0, min(255, round(v * k))) for v in c)


def hexs(c):
    return "#%02X%02X%02X" % c


def main():
    result = {}
    for fn in sorted(os.listdir(SRC)):
        if not fn.lower().endswith(".png"):
            continue
        name = os.path.splitext(fn)[0]
        p = os.path.join(SRC, fn)
        im = Image.open(p)
        has_alpha = im.mode in ("RGBA", "LA", "P")
        col, n = dominant_color(p)
        if col is None:
            print(f"{name}: no saturated color found (mode={im.mode}, size={im.size})")
            continue
        start = col
        end = shade(col, 0.32)
        result[name] = {
            "mode": im.mode,
            "size": list(im.size),
            "alpha": has_alpha,
            "samples": n,
            "start": hexs(start),
            "end": hexs(end),
            "start_rgb": list(start),
        }
        print(f"{name}: {hexs(start)} -> {hexs(end)}  (mode={im.mode}, alpha={has_alpha})")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print("written:", OUT)


if __name__ == "__main__":
    sys.exit(main())
