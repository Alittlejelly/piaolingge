# -*- coding: utf-8 -*-
"""Per-icon colour report: dominant (largest saturated bucket) + accent
(most saturated pixels) so the brand table can be curated by hand."""
import json
import os

from PIL import Image

# 路径按脚本自身位置推导（本文件在 <工程>/tools/ 下），与 gen_assets.py 的取法一致
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "小爱-取码上岛-图标", "小爱-取码上岛-图标")
OUT = os.path.join(ROOT, "tools", "color_report.json")


def pixels(path):
    im = Image.open(path).convert("RGBA")
    im.thumbnail((240, 240))
    out = []
    for r, g, b, a in list(im.getdata()):
        if a < 200:
            continue
        out.append((r, g, b))
    return out


def dominant(px):
    from collections import Counter

    sel = [c for c in px if max(c) - min(c) >= 18 and not (max(c) > 235 and min(c) > 235)]
    if not sel:
        sel = px
    def bucket(c):
        return (c[0] >> 4, c[1] >> 4, c[2] >> 4)

    cnt = Counter(bucket(c) for c in sel)
    best, _ = cnt.most_common(1)[0]
    grp = [c for c in sel if bucket(c) == best]
    n = len(grp)
    return tuple(round(sum(c[i] for c in grp) / n) for i in range(3))


def accent(px, frac=0.06):
    def sat(c):
        mx, mn = max(c), min(c)
        if mx < 40 or mx > 245 and mn > 200:
            return -1
        return (mx - mn) * mx
    ranked = sorted(px, key=sat, reverse=True)
    k = max(1, int(len(ranked) * frac))
    grp = [c for c in ranked[:k] if sat(c) > 0]
    if not grp:
        return None
    n = len(grp)
    return tuple(round(sum(c[i] for c in grp) / n) for i in range(3))


def hexs(c):
    return "#%02X%02X%02X" % c if c else None


def main():
    rep = {}
    for fn in sorted(os.listdir(SRC)):
        if not fn.lower().endswith(".png"):
            continue
        name = os.path.splitext(fn)[0]
        px = pixels(os.path.join(SRC, fn))
        if not px:
            continue
        d = dominant(px)
        a = accent(px)
        rep[name] = {"dominant": hexs(d), "accent": hexs(a), "n": len(px)}
        print(f"{name}\tdom={hexs(d)}\tacc={hexs(a)}")
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(rep, f, ensure_ascii=False, indent=2)
    print("->", OUT)


if __name__ == "__main__":
    main()
