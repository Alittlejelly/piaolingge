# -*- coding: utf-8 -*-
"""票灵阁 · 小米手环Pro 资源生成

小米手环 8/9 Pro 不支持 background-image，Vela CSS 也没有 linear-gradient，
所以设计稿里所有渐变必须烘焙成 PNG。颜色全部取自「小爱-取码上岛-图标」：
主色 = 图标面积最大的饱和色块（与 Figma 里瑞幸 #414D97 -> #151931 的 0.32 比例一致）。

输出到 src/common/img/ ：
  bg_<key>.png      336x480  详情页背景（黑 -> 品牌色）
  card_<key>.png    284x93   首页卡片（未滑动，圆角，顶部暗底部品牌色）
  cardsm_<key>.png  231x93   首页卡片（左滑后）
  icon_<key>.png    品牌图标（等比缩到设计尺寸）
  del_chip.png      56x93    删除按钮底（红渐变，取自 Rectangle 2）
  trash.png         32x34    删除图标（白色，自绘）
  appicon.png       192x192  应用图标
"""
import json
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_ICON = os.path.join(ROOT, "小爱-取码上岛-图标", "小爱-取码上岛-图标")
OUT = os.path.join(ROOT, "src", "common", "img")
COLORS = os.path.join(ROOT, "tools", "brand_colors.json")

# 中文图标文件名 -> rpk 内使用的 ascii key
KEYS = {
    "瑞幸": "luckin",
    "星巴克": "starbucks",
    "蜜雪冰城": "mixue",
    "霸王茶姬": "chagee",
    "幸运咖": "lucky",
    "茶百道": "chabaidao",
    "沪上阿姨": "hushang",
    "麦当劳": "mcd",
    "肯德基": "kfc",
    "汉堡王": "bk",
    "普通饮品": "drink",
    "普通取餐": "pickup",
    "普通快递": "express",
    "顺丰": "sf",
    "圆通": "yto",
    "中通": "zto",
    "申通": "sto",
    "韵达": "yunda",
    "极兔": "jt",
    "邮政": "ems",
    "寄存柜": "locker",
}

DARK_END = 0.32          # 与 Figma 渐变端点比例保持一致
CARD_R = 20              # 卡片圆角
CHIP_RED = (229, 73, 73)
CHIP_RED_DARK = (127, 40, 40)

# 这三个图标主体是牛皮纸袋，主色取出来全是同一个棕色；改用图标里品牌 logo 自身的颜色。
# 快递类图标主体都是纸箱，棕色即图标本身的颜色，保持不变（品牌靠图标区分）。
OVERRIDE = {
    "肯德基": "#E9464C",
    "麦当劳": "#EE4801",
    "汉堡王": "#F25E19",
}


def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def rgb2hex(c):
    return "#%02X%02X%02X" % c


def scale(c, k):
    return tuple(max(0, min(255, round(v * k))) for v in c)


def is_washed(c):
    """主色过淡（近白/近灰）时改用强调色。"""
    mx, mn = max(c), min(c)
    return mx >= 200 and (mx - mn) < 40


def vgrad(w, h, top, bottom, radius=0):
    """竖向渐变；radius>0 时烘焙圆角（带 alpha）。"""
    img = Image.new("RGBA", (w, h))
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        r = round(top[0] + (bottom[0] - top[0]) * t)
        g = round(top[1] + (bottom[1] - top[1]) * t)
        b = round(top[2] + (bottom[2] - top[2]) * t)
        for x in range(w):
            px[x, y] = (r, g, b, 255)
    if radius:
        mask = Image.new("L", (w, h), 0)
        d = ImageDraw.Draw(mask)
        d.rounded_rectangle([0, 0, w - 1, h - 1], radius=radius, fill=255)
        img.putalpha(mask)
    return img


def fit_icon(src_path, box_w, box_h):
    """按设计稿的等比观感把图标塞进 box（保持宽高比，居中）。"""
    im = Image.open(src_path).convert("RGBA")
    im.thumbnail((box_w, box_h), Image.LANCZOS)
    canvas = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    canvas.paste(im, ((box_w - im.width) // 2, (box_h - im.height) // 2), im)
    return canvas


def trash_icon():
    """自绘白色垃圾桶（Figma 导出的切图是 webp，Vela 只认 png/jpg）。"""
    w, h = 32, 34
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    white = (255, 255, 255, 255)
    lw = 3
    d.line([(4, 7), (28, 7)], fill=white, width=lw)          # 桶口横杆
    d.rounded_rectangle([11, 1, 21, 7], radius=3, outline=white, width=lw)  # 提手
    d.polygon([(6, 10), (26, 10), (24, 32), (8, 32)], outline=white)        # 桶身
    d.line([(6, 10), (26, 10)], fill=white, width=lw)
    d.line([(26, 10), (24, 32)], fill=white, width=lw)
    d.line([(24, 32), (8, 32)], fill=white, width=lw)
    d.line([(8, 32), (6, 10)], fill=white, width=lw)
    d.line([(13, 15), (13, 27)], fill=white, width=2)         # 竖纹
    d.line([(19, 15), (19, 27)], fill=white, width=2)
    return img


def app_icon(brand):
    """应用图标：品牌渐变圆角方 + 票券轮廓（票灵阁 = 取票/取码）。"""
    w = 192
    img = vgrad(w, w, scale(brand, 0.18), brand, radius=40)
    d = ImageDraw.Draw(img)
    white = (255, 255, 255, 255)
    d.rounded_rectangle([34, 56, 158, 136], radius=18, outline=white, width=9)
    d.line([(96, 60), (96, 132)], fill=white, width=7)
    d.ellipse([24, 86, 44, 106], fill=(0, 0, 0, 0))
    return img


def main():
    os.makedirs(OUT, exist_ok=True)
    with open(COLORS, encoding="utf-8") as f:
        colors = json.load(f)

    with open(os.path.join(ROOT, "tools", "color_report.json"), encoding="utf-8") as f:
        report = json.load(f)

    table = {}
    for zh, key in KEYS.items():
        info = colors.get(zh)
        rep = report.get(zh)
        if not info or not rep:
            print(f"!! 缺少颜色数据: {zh}")
            continue
        brand = hex2rgb(info["start"])
        if is_washed(brand):
            brand = hex2rgb(rep["accent"])
        if zh in OVERRIDE:
            brand = hex2rgb(OVERRIDE[zh])
        dark = scale(brand, DARK_END)
        table[zh] = {"key": key, "brand": rgb2hex(brand), "dark": rgb2hex(dark)}

        # 详情页背景：顶部黑 -> 底部品牌色
        vgrad(336, 480, (0, 0, 0), brand).save(os.path.join(OUT, f"bg_{key}.png"), optimize=True)
        # 首页卡片：顶部暗 -> 底部品牌色，圆角烘焙进 alpha
        vgrad(284, 93, dark, brand, radius=CARD_R).save(os.path.join(OUT, f"card_{key}.png"), optimize=True)
        vgrad(231, 93, dark, brand, radius=CARD_R).save(os.path.join(OUT, f"cardsm_{key}.png"), optimize=True)
        # 品牌图标
        fit_icon(os.path.join(SRC_ICON, f"{zh}.png"), 66, 77).save(os.path.join(OUT, f"icon_{key}.png"), optimize=True)
        fit_icon(os.path.join(SRC_ICON, f"{zh}.png"), 197, 230).save(os.path.join(OUT, f"big_{key}.png"), optimize=True)
        print(f"{zh:6s} -> {key:10s} {rgb2hex(brand)} / {rgb2hex(dark)}")

    vgrad(56, 93, CHIP_RED_DARK, CHIP_RED, radius=CARD_R).save(os.path.join(OUT, "del_chip.png"), optimize=True)
    trash_icon().save(os.path.join(OUT, "trash.png"), optimize=True)
    # appicon.png 是用户提供的应用图标，不由脚本生成，重跑时保留
    appicon = os.path.join(OUT, "appicon.png")
    if os.path.exists(appicon):
        print("appicon.png 已存在，保留（如需重新生成请先删除）")
    else:
        app_icon(hex2rgb(table["瑞幸"]["brand"])).save(appicon, optimize=True)

    with open(os.path.join(ROOT, "tools", "brand_table.json"), "w", encoding="utf-8") as f:
        json.dump(table, f, ensure_ascii=False, indent=2)
    print("brand table ->", os.path.join(ROOT, "tools", "brand_table.json"))
    total = sum(os.path.getsize(os.path.join(OUT, n)) for n in os.listdir(OUT))
    print(f"{len(os.listdir(OUT))} files, {total/1024:.0f} KB total")


if __name__ == "__main__":
    main()
