# -*- coding: utf-8 -*-
"""票灵阁 · 关于页素材生成

沿用首页/详情页同一套约束与做法：
  - 手环Pro 不支持 background-image，Vela 也没有 CSS linear-gradient
    → 卡片渐变全部烘焙成不透明 PNG
  - 显示尺寸与原图 1:1（运行时零缩放），尺寸即模板里写的宽高
  - Vela 只认 png，图标一律自绘；用 4x 超采样再 LANCZOS 缩小，边缘才不发锯齿

输出到 assets/img/（构建时由 sync_assets.mjs 复制进 src/common/imgv<N>/）：
  caret_left.png   32x32   关于页头部返回箭头
  ab_check.png     64x64   状态卡「已连接」图标
  ab_alert.png     64x64   状态卡「未连接」图标
  st_bg_on.png    328x138  状态卡底（已连接：绿）
  st_bg_off.png   328x138  状态卡底（未连接：琥珀）

本脚本只生成上面 5 张：应用图标是用户自己放进工程的 assets/img/appicon.png，
不读取、不缩放、不覆盖，关于页直接引用原图。
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "img")

SS = 4                       # 超采样倍数
CARD_R = 22                  # 状态卡圆角（与模板 border-radius 保持一致）
WHITE = (255, 255, 255, 255)

ON_COLOR = (47, 163, 107)    # 已连接 绿
OFF_COLOR = (217, 144, 59)   # 未连接 琥珀（同首页取码色调）
DARK_END = 0.32              # 与卡片渐变末端比例一致


def scale(c, k):
    return tuple(max(0, min(255, round(v * k))) for v in c)


def down(img, w, h):
    return img.resize((w, h), Image.LANCZOS)


def vgrad(w, h, top, bottom, radius=0):
    """竖向渐变（顶暗底亮）；radius>0 时把圆角烘进 alpha。"""
    img = Image.new("RGBA", (w, h))
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        col = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
        for x in range(w):
            px[x, y] = col + (255,)
    if radius:
        mask = Image.new("L", (w, h), 0)
        d = ImageDraw.Draw(mask)
        d.rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
        img.putalpha(mask)
    return img


def status_bg(color):
    w, h = 328, 138
    return vgrad(w, h, scale(color, DARK_END), color, radius=CARD_R)


def caret_left():
    """返回箭头 ‹：画布 32x32，箭头居中，笔宽 4（超采样后 16）。"""
    s = 32 * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lw = 4 * SS
    cx, cy = s * 0.56, s * 0.5
    r = s * 0.26
    d.line([(cx + r * 0.55, cy - r), (cx - r * 0.45, cy), (cx + r * 0.55, cy + r)],
           fill=WHITE, width=lw, joint="curve")
    return down(img, 32, 32)


def ring(d, s, lw, pad=0.10):
    """白色圆环（图标外框）。"""
    x0, y0 = s * pad, s * pad
    x1, y1 = s - s * pad, s - s * pad
    d.ellipse([x0, y0, x1, y1], outline=WHITE, width=lw)
    return (x0, y0, x1, y1)


def ab_check():
    """已连接：圆环 + 对勾。"""
    s = 64 * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lw = 5 * SS
    ring(d, s, lw)
    d.line([(s * 0.30, s * 0.52), (s * 0.45, s * 0.67), (s * 0.72, s * 0.35)],
           fill=WHITE, width=lw, joint="curve")
    return down(img, 64, 64)


def ab_alert():
    """未连接：圆环 + 感叹号。"""
    s = 64 * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    lw = 5 * SS
    ring(d, s, lw)
    cx = s * 0.5
    d.line([(cx, s * 0.28), (cx, s * 0.58)], fill=WHITE, width=lw)
    dot = s * 0.045
    d.ellipse([cx - dot, s * 0.70 - dot, cx + dot, s * 0.70 + dot], fill=WHITE)
    return down(img, 64, 64)


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = [
        ("caret_left.png", caret_left()),
        ("ab_check.png", ab_check()),
        ("ab_alert.png", ab_alert()),
        ("st_bg_on.png", status_bg(ON_COLOR)),
        ("st_bg_off.png", status_bg(OFF_COLOR)),
    ]
    # 注意：about_icon 不在这里生成。应用图标是用户自己放进工程的 assets/img/appicon.png，
    # 脚本不得读取、缩放或覆盖它（关于页直接引用原图）。
    for name, img in jobs:
        p = os.path.join(OUT, name)
        img.save(p, optimize=True)
        print(f"{name:16s} {img.width}x{img.height}  {os.path.getsize(p)/1024:.1f} KB")


if __name__ == "__main__":
    main()
