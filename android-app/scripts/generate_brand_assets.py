"""生成食有灵 Android 启动图标与 splash。

只使用本地字体和纯色，不依赖网络；产物直接写入 android/app/src/main/res。
运行：python scripts/generate_brand_assets.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
RES = ROOT / "android" / "app" / "src" / "main" / "res"
RED = "#B94132"
CREAM = "#FFFEFA"
INK = "#2C241C"
FONT_CN = "C:/Windows/Fonts/msyhbd.ttc"
FONT_EN = "C:/Windows/Fonts/georgiab.ttf"


def font(path, size):
    try:
        return ImageFont.truetype(path, size)
    except OSError:
        return ImageFont.load_default()


def text_center(draw, box, text, fnt, fill):
    left, top, right, bottom = draw.textbbox((0, 0), text, font=fnt)
    x = box[0] + (box[2] - box[0] - (right - left)) / 2 - left
    y = box[1] + (box[3] - box[1] - (bottom - top)) / 2 - top
    draw.text((x, y), text, font=fnt, fill=fill)


def legacy_icon(size, round_icon=False):
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    if round_icon:
        draw.ellipse((0, 0, size - 1, size - 1), fill=RED)
    else:
        draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=size * 0.22, fill=RED)
    text_center(draw, (0, 0, size, size), "食", font(FONT_CN, int(size * 0.5)), CREAM)
    return image


def adaptive_foreground(size):
    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    # 108dp 画布，内容控制在中央 66dp 安全区内。
    inset = size * 0.19
    draw.ellipse((inset, inset, size - inset, size - inset), outline=CREAM, width=max(2, int(size * 0.018)))
    text_center(draw, (0, 0, size, size), "食", font(FONT_CN, int(size * 0.34)), CREAM)
    return image


def splash(width, height):
    image = Image.new("RGB", (width, height), CREAM)
    draw = ImageDraw.Draw(image)
    unit = min(width, height)
    seal = int(unit * 0.22)
    cx, cy = width / 2, height * 0.44
    draw.rounded_rectangle(
        (cx - seal / 2, cy - seal / 2, cx + seal / 2, cy + seal / 2),
        radius=seal * 0.22,
        fill=RED,
    )
    text_center(draw, (cx - seal / 2, cy - seal / 2, cx + seal / 2, cy + seal / 2), "食", font(FONT_CN, int(seal * 0.5)), CREAM)

    title_size = max(18, int(unit * 0.075))
    text_center(draw, (0, cy + seal * 0.72, width, cy + seal * 0.72 + title_size * 1.4), "食有灵", font(FONT_CN, title_size), INK)

    sub_size = max(9, int(unit * 0.028))
    sub_y = cy + seal * 0.72 + title_size * 1.5
    sub = "F O O D   S O U L"
    text_center(draw, (0, sub_y, width, sub_y + sub_size * 2), sub, font(FONT_EN, sub_size), RED)
    return image


def main():
    for density, legacy in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        target = RES / f"mipmap-{density}"
        target.mkdir(parents=True, exist_ok=True)
        legacy_icon(legacy).save(target / "ic_launcher.png")
        legacy_icon(legacy, round_icon=True).save(target / "ic_launcher_round.png")
        adaptive_foreground(int(legacy * 2.25)).save(target / "ic_launcher_foreground.png")

    splash_sizes = {
        "drawable/splash.png": (480, 320),
        "drawable-land-mdpi/splash.png": (480, 320),
        "drawable-land-hdpi/splash.png": (800, 480),
        "drawable-land-xhdpi/splash.png": (1280, 720),
        "drawable-land-xxhdpi/splash.png": (1600, 960),
        "drawable-land-xxxhdpi/splash.png": (1920, 1280),
        "drawable-port-mdpi/splash.png": (320, 480),
        "drawable-port-hdpi/splash.png": (480, 800),
        "drawable-port-xhdpi/splash.png": (720, 1280),
        "drawable-port-xxhdpi/splash.png": (960, 1600),
        "drawable-port-xxxhdpi/splash.png": (1280, 1920),
    }
    for rel, size in splash_sizes.items():
        path = RES / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        splash(*size).save(path)


if __name__ == "__main__":
    main()