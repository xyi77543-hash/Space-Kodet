#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把 tools/sample_src 下的示例应用源码 + 现场生成的图标/海报，打包成 .kod 放进 APK 的 assets/www/samples 里。"""
import os
import shutil
import zipfile

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "tools", "sample_src")
OUT = os.path.join(ROOT, "app", "src", "main", "assets", "www", "samples")

FONT_PATHS = [
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Black.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def pick_font():
    for p in FONT_PATHS:
        if os.path.exists(p):
            return p
    return None


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, c1, c2):
    w, h = size
    im = Image.new("RGB", (w, h))
    px = im.load()
    for y in range(h):
        t = y / max(1, h - 1)
        for x in range(w):
            px[x, y] = lerp(c1, c2, min(1.0, max(0.0, t * 0.8 + (x / max(1, w - 1)) * 0.2)))
    return im


def draw_glyph(d, box, ch, fill, font_path):
    if not font_path:
        return
    w = box[2] - box[0]
    h = box[3] - box[1]
    f = ImageFont.truetype(font_path, int(min(w, h) * 0.62), index=0)
    bbox = d.textbbox((0, 0), ch, font=f)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    d.text((box[0] + (w - tw) / 2 - bbox[0], box[1] + (h - th) / 2 - bbox[1]), ch, font=f, fill=fill)


def rounded_icon(path, ch, c1, c2, font_path):
    s = 512
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=116, fill=255)
    icon = gradient((s, s), c1, c2).convert("RGBA")
    d = ImageDraw.Draw(icon, "RGBA")
    d.ellipse([110, 110, 402, 402], fill=(255, 255, 255, 30))
    draw_glyph(d, (0, 0, s, s), ch, (255, 255, 255, 245), font_path)
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(icon, (0, 0), mask)
    out.save(path)


def poster(path, c1, c2, ch, font_path, size=(480, 640)):
    im = gradient(size, c1, c2)
    d = ImageDraw.Draw(im, "RGBA")
    w, h = size
    d.ellipse([w * 0.45, -h * 0.12, w * 1.25, h * 0.42], fill=(255, 255, 255, 26))
    d.ellipse([-w * 0.2, h * 0.62, w * 0.55, h * 1.15], fill=(255, 255, 255, 18))
    draw_glyph(d, (0, 0, w, h), ch, (255, 255, 255, 225), font_path)
    im.save(path, quality=92)


def wide(path, c1, c2, ch, font_path, size=(960, 540)):
    im = gradient(size, c1, c2)
    d = ImageDraw.Draw(im, "RGBA")
    w, h = size
    d.ellipse([w * 0.56, -h * 0.35, w * 1.25, h * 0.85], fill=(255, 255, 255, 28))
    d.ellipse([w * 0.70, h * 0.5, w * 1.12, h * 1.3], fill=(255, 255, 255, 18))
    draw_glyph(d, (0, 0, w, h), ch, (255, 255, 255, 232), font_path)
    im.save(path, quality=92)


def make_images(font_path):
    starsea = os.path.join(SRC, "starsea", "res")
    os.makedirs(starsea, exist_ok=True)
    rounded_icon(os.path.join(starsea, "icon.png"), "书", (24, 36, 92), (60, 28, 96), font_path)

    cinema = os.path.join(SRC, "cinema", "res")
    os.makedirs(cinema, exist_ok=True)
    rounded_icon(os.path.join(cinema, "icon.png"), "星", (16, 20, 44), (64, 28, 100), font_path)
    poster(os.path.join(cinema, "cover-1.jpg"), (18, 32, 84), (84, 38, 140), "星", font_path)
    poster(os.path.join(cinema, "cover-2.jpg"), (10, 74, 92), (16, 38, 88), "海", font_path)
    poster(os.path.join(cinema, "cover-3.jpg"), (120, 36, 42), (52, 18, 60), "夜", font_path)
    poster(os.path.join(cinema, "cover-4.jpg"), (15, 72, 60), (8, 34, 48), "夏", font_path)
    poster(os.path.join(cinema, "cover-5.jpg"), (96, 58, 16), (48, 24, 38), "山", font_path)
    poster(os.path.join(cinema, "cover-6.jpg"), (40, 40, 58), (14, 14, 24), "雨", font_path)
    wide(os.path.join(cinema, "banner-1.jpg"), (14, 22, 62), (70, 30, 120), "星际", font_path)
    wide(os.path.join(cinema, "banner-2.jpg"), (8, 66, 86), (12, 28, 70), "海岸", font_path)


def pack(src_dir, out_path):
    if os.path.exists(out_path):
        os.remove(out_path)
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as z:
        for root, _, files in os.walk(src_dir):
            for name in sorted(files):
                if name.endswith(".kod"):
                    continue
                full = os.path.join(root, name)
                rel = os.path.relpath(full, src_dir).replace(os.sep, "/")
                z.write(full, rel)
    print("built", out_path, os.path.getsize(out_path), "bytes")


def main():
    os.makedirs(OUT, exist_ok=True)
    font_path = pick_font()
    print("font:", font_path)
    make_images(font_path)
    pack(os.path.join(SRC, "starsea"), os.path.join(OUT, "星海书屋.kod"))
    pack(os.path.join(SRC, "cinema"), os.path.join(OUT, "星海影院.kod"))
    # 可选：把本地 www 里自带的其它样本也复制进去（若存在）
    local_samples = os.path.join(ROOT, "www", "samples")
    if os.path.isdir(local_samples):
        for name in os.listdir(local_samples):
            if name.endswith(".kod"):
                dst = os.path.join(OUT, name)
                if not os.path.exists(dst):
                    shutil.copy2(os.path.join(local_samples, name), dst)
                    print("copied", dst)


if __name__ == "__main__":
    main()
