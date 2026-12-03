# -*- coding: utf-8 -*-
"""按 src/pages/index/index.ux 关于页的坐标，把包内素材合成 336 宽的预览。

输出两张：
  about_flow.png      整条滚动内容（看总高与节奏）
  about_screen.png    首屏 336x480（含底部返回药丸），看实机第一眼

字体是微软雅黑近似代替（设备为系统字体），仅用于核对版式与留白。
用法：python tools/preview_about.py
"""
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUTDIR = os.path.join(ROOT, "tools", "preview")


def img_dir():
    """资源目录带构建号（imgv<N>），自动取最新的，别写死。"""
    common = os.path.join(ROOT, "src", "common")
    dirs = [d for d in os.listdir(common) if d.startswith("imgv")]
    if not dirs:
        raise SystemExit("还没有构建产物：先跑 node tools/sync_assets.mjs")
    return os.path.join(common, sorted(dirs, key=lambda s: int(s[4:]))[-1])


def manifest_version():
    """版本从 src/manifest.json 读，别写死（预览要和包内一致）。"""
    import json
    with open(os.path.join(ROOT, "src", "manifest.json"), encoding="utf-8") as f:
        return json.load(f)["versionName"]


IMG = img_dir()
VER = manifest_version()
W = 336
SCREEN_H = 480
BACKBAR_H = 55
PAD_X = 4          # .screen-about 左右内边距 → 卡片可用宽 328


def font(sz, bold=False):
    for p in (
        r"C:\Windows\Fonts\msyhbd.ttc" if bold else r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
    ):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, sz)
            except Exception:
                continue
    return ImageFont.load_default()


def paste(im, name, x, y, w=None, h=None):
    """w/h 给了就按显示尺寸等比缩放（模拟设备上 <image> 的行为）。"""
    a = Image.open(os.path.join(IMG, name)).convert("RGBA")
    if w and h and (a.width, a.height) != (w, h):
        a.thumbnail((w, h), Image.LANCZOS)
        canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        canvas.paste(a, ((w - a.width) // 2, (h - a.height) // 2), a)
        a = canvas
    im.paste(a, (int(x), int(y)), a)
    return a


def rounded(d, box, r, fill):
    d.rounded_rectangle(box, radius=r, fill=fill)


def center_text(d, y, text, f, fill, extra_h=0):
    """分组标：水平居中，垂直落在行高里。"""
    w = d.textlength(text, font=f)
    d.text(((W - w) / 2, y), text, font=f, fill=fill)


def build(connected=True):
    """返回 (image, 内容总高)。坐标严格照 .ux 里的样式值。"""
    # 先算总高，再开画布（flow 图要看清整条内容）
    head_h, app_h, card_h = 62, 102, 138
    sec_h = 44
    info_rows = [
        "手机端开「同步到手环」",
        "首次需允许访问手环",
        "保存票券后自动推送",
        "手机删除，手环同步消失",
    ]
    people = [
        ("dev1.png", "一個小果冻", "手环/手表端开发"),
        ("dev2.png", "九磅九万便士", "手机端开发（原作者）"),
    ]
    lic_text = ("导航图标来自 Google Material Symbols（fonts.google.com/icons），"
                "Apache License 2.0 授权。")
    info_card = 10 + len(info_rows) * 30 - 8 + 18
    # 人员卡：首行 margin-top 8（v37 实机确认合适）
    people_card = 14 + 8 + len(people) * (64 + 8) + 14 - 8
    # lic-line 20px/28px 行高，卡内宽 296：按字数估算行数
    lic_lines = max(1, -(-len(lic_text) // 15))
    lic_card = 14 + lic_lines * 28 - 4 + 14
    total = (6 + head_h + app_h + card_h
             + sec_h + info_card + sec_h + people_card + sec_h + lic_card
             + 18 + 20 + 95)

    im = Image.new("RGBA", (W, total), (0, 0, 0, 255))
    d = ImageDraw.Draw(im)

    # ---------- .ab-head ----------
    y = 6
    paste(im, "caret_left.png", PAD_X + 10, y + (head_h - 32) / 2, 32, 32)
    d.text((PAD_X + 10 + 32 + 7, y + 14), "关于", font=font(28, True), fill=(255, 255, 255, 255))
    f28b = font(28, True)
    cw = d.textlength("14:20", font=f28b)
    d.text((W - PAD_X - 10 - cw, y + 14), "14:20", font=f28b, fill=(255, 255, 255, 255))

    # ---------- .ab-app：图标显示 72（appicon 源图 192 等比） ----------
    y += head_h
    paste(im, "appicon.png", PAD_X + 10, y + 10, 72, 72)
    tx = PAD_X + 10 + 72 + 12
    d.text((tx, y + 15), "票灵阁", font=font(28, True), fill=(255, 255, 255, 255))
    d.text((tx, y + 15 + 28 + 4), f"v{VER} · 取餐码", font=font(22), fill=(255, 255, 255, 178))

    # ---------- .status-card 328x138 ----------
    y += app_h
    paste(im, "st_bg_on.png" if connected else "st_bg_off.png", PAD_X, y, 328, 138)
    d.text((PAD_X + 14, y + 20), "手机已连接" if connected else "手机未连接",
           font=font(32, True), fill=(255, 255, 255, 255))
    paste(im, "ab_check.png" if connected else "ab_alert.png", W - PAD_X - 15 - 64, y + 17, 64, 64)
    d.text((PAD_X + 14, y + 62), "14:18:02" if connected else "--:--", font=font(28, True),
           fill=(255, 255, 255, 255) if connected else (255, 193, 96, 255))
    d.text((PAD_X + 14, y + 99),
           "最后一次同步（3 条）" if connected else "等待手机端推送取餐码",
           font=font(22), fill=(255, 255, 255, 191))

    # ---------- 同步说明 ----------
    y += card_h
    f22b = font(22, True)
    center_text(d, y + (sec_h - 22) / 2 - 2, "同步说明", f22b, (255, 255, 255, 255))
    y += sec_h
    rounded(d, [PAD_X, y, PAD_X + 328, y + info_card], 22, (34, 34, 34, 255))
    ty = y + 10  # .sync-card 上内边距 10：内容上移 4px（下 18 保持卡高）
    for ln in info_rows:
        d.text((PAD_X + 16, ty), ln, font=font(22), fill=(255, 255, 255, 217))
        ty += 30

    # ---------- 开发人员名单 ----------
    y += info_card
    center_text(d, y + (sec_h - 22) / 2 - 2, "开发人员名单", f22b, (255, 255, 255, 255))
    y += sec_h
    rounded(d, [PAD_X, y, PAD_X + 328, y + people_card], 22, (34, 34, 34, 255))
    py = y + 14 + 8  # .person--top margin-top 8：内容整体下移
    # 整行 justify-content:center：行宽 = 64 头像 + 10 + 文字块实测宽
    for av, name, role in people:
        tw = max(d.textlength(name, font=font(24, True)), d.textlength(role, font=font(20)))
        px = PAD_X + 16 + (296 - (64 + 10 + tw)) / 2
        paste(im, av, px, py, 64, 64)
        d.text((px + 64 + 10, py + 6), name, font=font(24, True), fill=(255, 255, 255, 255))
        d.text((px + 64 + 10, py + 6 + 24 + 2), role, font=font(20), fill=(255, 255, 255, 191))
        py += 64 + 8

    # ---------- 开源协议 ----------
    y += people_card
    center_text(d, y + (sec_h - 22) / 2 - 2, "开源协议", f22b, (255, 255, 255, 255))
    y += sec_h
    rounded(d, [PAD_X, y, PAD_X + 328, y + lic_card], 22, (34, 34, 34, 255))
    ty = y + 14
    # 简易按字宽断行（模拟 text 自动折行，行高 30）
    line = ""
    for ch in lic_text:
        if d.textlength(line + ch, font=font(20)) > 296:
            d.text((PAD_X + 16, ty), line, font=font(20), fill=(255, 255, 255, 191))
            ty += 28
            line = ch
        else:
            line += ch
    if line:
        d.text((PAD_X + 16, ty), line, font=font(20), fill=(255, 255, 255, 191))

    # ---------- 页脚已删（"同包名同签名"提示不再展示），直接到返回药丸 ----------
    y += lic_card + 18

    # ---------- 末尾返回药丸（.actions-end：20 + 52 + 20，流内，不是固定底栏） ----------
    y += 20 + 18
    rounded(d, [W / 2 - 53, y, W / 2 + 53, y + 52], 26, (34, 34, 34, 255))
    f = font(24, True)
    tw = d.textlength("返回", font=f)
    d.text(((W - tw) / 2, y + (52 - 24) / 2 - 2), "返回", font=f, fill=(255, 255, 255, 255))
    return im, y + 52


def with_backbar(canvas, screen_h=SCREEN_H):
    """截首屏并叠上固定底栏（.backbar 绝对定位贴屏幕底，不随内容滚动）。"""
    im = canvas.crop((0, 0, W, min(screen_h, canvas.height))).copy()
    d = ImageDraw.Draw(im)
    d.rectangle([0, im.height - BACKBAR_H, W, im.height], fill=(0, 0, 0, 255))
    rounded(d, [W / 2 - 53, im.height - BACKBAR_H + 1, W / 2 + 53, im.height - BACKBAR_H + 53],
            26, (34, 34, 34, 255))
    f = font(24, True)
    tw = d.textlength("返回", font=f)
    d.text(((W - tw) / 2, im.height - BACKBAR_H + (52 - 24) / 2 - 2), "返回",
           font=f, fill=(255, 255, 255, 255))
    return im


def main():
    os.makedirs(OUTDIR, exist_ok=True)
    for connected, tag in [(True, "connected"), (False, "offline")]:
        im, content_h = build(connected)
        p = os.path.join(OUTDIR, f"about_flow_{tag}.png")
        im.convert("RGB").save(p)
        s = with_backbar(im)
        sp = os.path.join(OUTDIR, f"about_screen_{tag}.png")
        s.convert("RGB").save(sp)
        print(f"{tag}: 内容 {W}x{content_h}（屏 {SCREEN_H}，约 {content_h/SCREEN_H:.1f} 屏）")
        print("  ->", p)
        print("  ->", sp)


if __name__ == "__main__":
    main()
