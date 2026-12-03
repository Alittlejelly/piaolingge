# -*- coding: utf-8 -*-
"""关于页 / 导航素材更新（2026-10-31）

1) dev1.png / dev2.png  64x64 开发人员头像（关于页人员卡，与显示 1:1）
     photo1.png -> 一個小果冻（手环/手表端开发）
     photo2.png -> 九磅九万便士（手机端开发·原作者）
   源图 100x100 且边角有不透明像素：居中裁方 + 4x 超采样圆形遮罩，
   出图自带圆形透明边（模板不再用 border-radius 二次硬裁）。

2) navi_straight / left / right / slight_left / slight_right / uturn
   240x240 导航指示标：改用 amap/RPK素材_开源可商用（Material Symbols，
   Apache-2.0，可商用）渲染，替换此前仿高德的自绘箭头。
   文件名保持不变 -> 导航页代码零改动；imgv<N> 构建号换路径 -> 实机不吃旧缓存。
   映射（高德动作码 -> 开源库文件，语义一一对应）：
     直行(0)->action0  左转(1)->action1  右转(2)->action2
     向左前方(3)->action3  向右前方(4)->action4  左掉头(7)->action7
   优先 resvg 矢量直出 240；不可用时回退 png512 LANCZOS 缩到 240。

用法：python tools/gen_about_assets.py   （之后跑 npm run assets 同步进 imgv<N>）
"""
import os
import sys

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "img")
MS = os.path.join(ROOT, "amap", "RPK素材_开源可商用")
MS_PNG = os.path.join(MS, "png512_透明底")


def avatar(src_name, dst_name, out=64):
    im = Image.open(os.path.join(ROOT, src_name)).convert("RGBA")
    w, h = im.size
    side = min(w, h)
    im = im.crop(((w - side) // 2, (h - side) // 2,
                  (w + side) // 2, (h + side) // 2))
    S = out * 4  # 4x 超采样，缩回后边缘平滑
    im = im.resize((S, S), Image.LANCZOS)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, S - 1, S - 1], fill=255)
    im.putalpha(mask)
    im = im.resize((out, out), Image.LANCZOS)
    dst = os.path.join(OUT, dst_name)
    im.save(dst, optimize=True)
    print(dst_name, im.size, os.path.getsize(dst) // 1024 + 1, "KB")


NAVI_MAP = {
    "navi_straight.png": "action0_直行",
    "navi_left.png": "action1_左转",
    "navi_right.png": "action2_右转",
    "navi_slight_left.png": "action3_向左前方",
    "navi_slight_right.png": "action4_向右前方",
    "navi_uturn.png": "action7_左掉头",
}


def navi_icons():
    try:
        sys.path.insert(0, os.path.join(ROOT, "amap", "_pylibs"))
        import resvg_py
        for out_name, stem in NAVI_MAP.items():
            svg = os.path.join(MS, stem + ".svg")
            data = resvg_py.svg_to_bytes(svg_path=svg, width=240, height=240)
            with open(os.path.join(OUT, out_name), "wb") as f:
                f.write(data)
            print(out_name, "resvg 240 直出", len(data) // 1024 + 1, "KB")
    except ImportError as e:
        print("resvg 不可用，回退 png512 缩放:", e)
        for out_name, stem in NAVI_MAP.items():
            im = Image.open(os.path.join(MS_PNG, stem + ".png")).convert("RGBA")
            im = im.resize((240, 240), Image.LANCZOS)
            im.save(os.path.join(OUT, out_name), optimize=True)
            print(out_name, "512->240 LANCZOS")


def main():
    avatar("photo1.png", "dev1.png")
    avatar("photo2.png", "dev2.png")
    navi_icons()


if __name__ == "__main__":
    main()
