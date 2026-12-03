# -*- coding: utf-8 -*-
"""把卡片素材统一到新尺寸：
    card_<key>.png    330 x 132   （静止态，用户给的尺寸）
    cardsm_<key>.png  242 x 132   （左滑态，高度与静止态一致）
    del_chip.png       80 x 132   （删除按钮，高度与卡片一致）

只做等比/非等比缩放，不改内容——用户自己做的卡片图不会被覆盖重绘。
已经是目标尺寸的文件跳过。
"""
import glob
import os

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMG = os.path.join(ROOT, "assets", "img")

CARD = (330, 132)
CARD_SM = (242, 132)
CHIP = (80, 132)


def fit_to(path, size):
    im = Image.open(path).convert("RGBA")
    if im.size == size:
        return False, im.size
    out = im.resize(size, Image.LANCZOS)
    out.save(path, optimize=True)
    return True, im.size


def main():
    changed = 0
    skipped = 0

    for p in sorted(glob.glob(os.path.join(IMG, "card_*.png"))):
        ok, old = fit_to(p, CARD)
        if ok:
            changed += 1
            print(f"{os.path.basename(p):24s} {old[0]}x{old[1]} -> {CARD[0]}x{CARD[1]}")
        else:
            skipped += 1

    for p in sorted(glob.glob(os.path.join(IMG, "cardsm_*.png"))):
        ok, old = fit_to(p, CARD_SM)
        if ok:
            changed += 1
            print(f"{os.path.basename(p):24s} {old[0]}x{old[1]} -> {CARD_SM[0]}x{CARD_SM[1]}")
        else:
            skipped += 1

    chip = os.path.join(IMG, "del_chip.png")
    if os.path.exists(chip):
        ok, old = fit_to(chip, CHIP)
        if ok:
            changed += 1
            print(f"del_chip.png             {old[0]}x{old[1]} -> {CHIP[0]}x{CHIP[1]}")
        else:
            skipped += 1

    print(f"\n调整 {changed} 个，已是目标尺寸 {skipped} 个")


if __name__ == "__main__":
    main()
