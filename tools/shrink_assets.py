# -*- coding: utf-8 -*-
"""把 assets/img 下的大图（big_/icon_）量化到 256 色，压掉 rpk 体积。

直接处理源素材目录（assets/img），sync_assets.mjs 复制时即已瘦身。
可重复运行：已量化的文件再跑一次尺寸基本不变。
"""
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "img")


def main():
    before = after = 0
    for fn in sorted(os.listdir(OUT)):
        if not (fn.startswith("big_") or fn.startswith("icon_")):
            continue
        p = os.path.join(OUT, fn)
        b0 = os.path.getsize(p)
        im = Image.open(p).convert("RGBA")
        q = im.quantize(colors=200, method=Image.FASTOCTREE, dither=Image.FLOYDSTEINBERG)
        q.save(p, optimize=True)
        b1 = os.path.getsize(p)
        before += b0
        after += b1
    print(f"big_/icon_: {before/1024:.0f} KB -> {after/1024:.0f} KB")
    total = sum(os.path.getsize(os.path.join(OUT, n)) for n in os.listdir(OUT))
    print(f"assets/img total: {total/1024:.0f} KB")


if __name__ == "__main__":
    main()
