# -*- coding: utf-8 -*-
"""票灵阁 · 导航素材

1) navi_arrow.png  44x44  首页「进入导航」条形入口右侧图标（占位，用户可自换）
2) navi_*.png      240x240 高德式转向指示箭头（导航页中央"指向标"）：
     straight / left / right / slight_left / slight_right / uturn
   白色圆角笔画 + 尖头，透明底；4x 超采样缩回保证平滑。
   手机端转发的高德帧 title（"左转"/"直行"…）在手环端按关键词映射到这些图。
尺寸与显示 1:1（项目约束：素材不做运行时缩放）。
"""
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "img")
SS = 4
W = (255, 255, 255, 255)
STROKE = 30          # 240 画布上的笔画宽
HEAD_L = 46          # 箭头长度
HEAD_W = 34          # 箭头半宽


def _canvas(n):
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    return img, ImageDraw.Draw(img)


def _poly(d, pts, w):
    d.line(pts, fill=W, width=w, joint="curve")
    r = w // 2
    for (x, y) in (pts[0], pts[-1]):
        d.ellipse([x - r, y - r, x + r, y + r], fill=W)


def _head(d, a, b, size):
    """在 b 点沿 a→b 方向画箭头尖（覆盖线头）"""
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy) or 1
    ux, uy = dx / L, dy / L
    vx, vy = -uy, ux
    tip = (b[0] + ux * size * 0.9, b[1] + uy * size * 0.9)
    base = (b[0] - ux * size * 0.25, b[1] - uy * size * 0.25)
    half = size * 0.78
    d.polygon([tip,
               (base[0] + vx * half, base[1] + vy * half),
               (base[0] - vx * half, base[1] - vy * half)], fill=W)


def _arrow(pts, name):
    """pts: 设计坐标(240 基准)折线，末段方向即箭头指向"""
    n = 240 * SS
    img, d = _canvas(n)
    s = SS
    w = STROKE * s
    scaled = [(x * s, y * s) for (x, y) in pts]
    _poly(d, scaled[:-1] + [scaled[-1]], w)
    _head(d, scaled[-2], scaled[-1], HEAD_L * s)
    img.resize((240, 240), Image.LANCZOS).save(os.path.join(OUT, name), optimize=True)
    print(name, os.path.getsize(os.path.join(OUT, name)) // 1024, "KB")


def navi_arrow_icon():
    n = 44 * SS
    img, d = _canvas(n)
    c = n / 2.0
    r = n * 0.455
    stroke = n * 0.105
    d.ellipse([c - r, c - r, c + r, c + r], outline=W, width=int(round(stroke)))
    tip_y = c - r * 0.54
    wing_y = c + r * 0.50
    waist_y = c + r * 0.20
    half = r * 0.46
    d.polygon([(c, tip_y), (c + half, wing_y), (c, waist_y), (c - half, wing_y)], fill=W)
    img.resize((44, 44), Image.LANCZOS).save(os.path.join(OUT, "navi_arrow.png"), optimize=True)
    print("navi_arrow.png")


def main():
    os.makedirs(OUT, exist_ok=True)
    navi_arrow_icon()

    # 直行
    _arrow([(120, 200), (120, 70)], "navi_straight.png")
    # 左转（直角肘部，joint=curve 自动圆角）
    _arrow([(165, 200), (165, 115), (75, 115)], "navi_left.png")
    # 右转
    _arrow([(75, 200), (75, 115), (165, 115)], "navi_right.png")
    # 左前方（斜 45°）
    _arrow([(150, 200), (150, 150), (85, 85)], "navi_slight_left.png")
    # 右前方
    _arrow([(90, 200), (90, 150), (155, 85)], "navi_slight_right.png")
    # 掉头：上行 → 顶部半圆 → 下行
    pts = [(160, 205), (160, 120)]
    cx, cy, rr = 115, 120, 45
    for k in range(1, 13):
        ang = math.radians(180 * k / 12)  # 0..180：从右(160,120)经顶到左(70,120)
        pts.append((cx + rr * math.cos(-ang + math.pi), cy + rr * math.sin(-ang + math.pi)))
    pts = [(160, 205), (160, 120)]
    for k in range(1, 13):
        t = math.pi * k / 12
        pts.append((cx + rr * math.cos(t), cy - rr * math.sin(t)))
    pts.append((70, 175))
    _arrow(pts, "navi_uturn.png")


if __name__ == "__main__":
    main()
