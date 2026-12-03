# -*- coding: utf-8 -*-
"""票灵阁 · 其他票（非取餐码）灰色卡片素材

用户要求：除取餐码外，其他票种统一用 #2C323F 背景。
沿用项目约束：渐变/圆角全部烘焙进 PNG（Vela 无 CSS 渐变、image 圆角不可靠），
尺寸与取餐码卡片完全一致（330x132 / 242x132），左滑动画坐标不用改。

输出到 assets/img/：
  card_gray.png    330x132  静止卡片（纯色 #2C323F，圆角 20）
  cardsm_gray.png  242x132  左滑卡片
  icon_gray.png    80x93    通用票券图标（白色线稿，其他票没有品牌图标时用）
  big_gray.png     197x230  详情页大图标（备用，二级页面暂未开放其他票）
  bg_gray.png      336x480  详情页背景（备用，深灰渐变）
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "img")

GRAY = (44, 50, 63)          # #2C323F
CARD_R = 20
WHITE = (255, 255, 255, 255)
SS = 4


def solid(w, h, color, radius=0):
    img = Image.new("RGBA", (w, h), color + (255,))
    if radius:
        mask = Image.new("L", (w, h), 0)
        d = ImageDraw.Draw(mask)
        d.rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
        img.putalpha(mask)
    return img


def ticket_icon(box_w, box_h):
    """白色线稿票券：圆角矩形 + 中线撕口 + 两侧半圆凹口。4x 超采样防锯齿。"""
    s_w, s_h = box_w * SS, box_h * SS
    img = Image.new("RGBA", (s_w, s_h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lw = int(4.5 * SS)
    x0, y0 = s_w * 0.10, s_h * 0.24
    x1, y1 = s_w * 0.90, s_h * 0.76
    r = int(s_w * 0.09)
    d.rounded_rectangle([x0, y0, x1, y1], radius=r, outline=WHITE, width=lw)
    # 竖向撕口虚线（票券左 1/3 处）
    dx = x0 + (x1 - x0) * 0.34
    y = y0 + (y1 - y0) * 0.16
    seg = (y1 - y0) * 0.11
    while y < y1 - seg * 0.8:
        d.line([(dx, y), (dx, y + seg * 0.55)], fill=WHITE, width=int(lw * 0.6))
        y += seg
    # 上下边缘的半圆凹口（票券打孔）
    notch = int((x1 - x0) * 0.055)
    for cx in (dx,):
        d.ellipse([cx - notch, y0 - notch, cx + notch, y0 + notch], fill=(0, 0, 0, 0))
        d.ellipse([cx - notch, y1 - notch, cx + notch, y1 + notch], fill=(0, 0, 0, 0))
    return img.resize((box_w, box_h), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [
        ("card_gray.png", solid(330, 132, GRAY, radius=CARD_R)),
        ("cardsm_gray.png", solid(242, 132, GRAY, radius=CARD_R)),
        ("icon_gray.png", ticket_icon(80, 93)),
        ("big_gray.png", ticket_icon(197, 230)),
        ("bg_gray.png", solid(336, 480, (26, 29, 36))),
    ]
    for name, img in jobs:
        p = os.path.join(OUT, name)
        img.save(p, optimize=True)
        print(f"{name:16s} {img.width}x{img.height}  {os.path.getsize(p)/1024:.1f} KB")


if __name__ == "__main__":
    main()
