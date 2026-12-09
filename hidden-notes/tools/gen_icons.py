#!/usr/bin/env python3
"""Генерирует иконки-маскировки (mdpi..xxxhdpi) для hidden-notes."""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "app" / "src" / "main" / "res"

DENSITIES = [
    ("mdpi", 48),
    ("hdpi", 72),
    ("xhdpi", 96),
    ("xxhdpi", 144),
    ("xxxhdpi", 192),
]

SS = 4  # supersampling factor


def canvas(color):
    S = 48 * SS
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(S * 0.04)
    d.rounded_rectangle([pad, pad, S - pad, S - pad], radius=int(S * 0.22), fill=color)
    return img, d, S


def finish(img, size):
    return img.resize((size, size), Image.Resampling.LANCZOS)


# ---------------------------------------------------------------- калькулятор
def icon_calc():
    img, d, S = canvas((32, 36, 44, 255))
    # дисплей
    m = int(S * 0.12)
    d.rounded_rectangle([m, m, S - m, int(S * 0.30)], radius=int(S * 0.05), fill=(232, 135, 30, 255))
    # кнопки 3x4
    x0, x1 = int(S * 0.12), int(S * 0.88)
    y0, y1 = int(S * 0.37), int(S * 0.90)
    gap = int(S * 0.035)
    cw = (x1 - x0 - 2 * gap) // 3
    ch = (y1 - y0 - 3 * gap) // 4
    for r in range(4):
        for c in range(3):
            xa = x0 + c * (cw + gap)
            ya = y0 + r * (ch + gap)
            color = (74, 82, 96, 255) if c < 2 else (232, 135, 30, 255)
            if r == 3 and c == 2:
                color = (232, 135, 30, 255)
            d.rounded_rectangle([xa, ya, xa + cw, ya + ch], radius=int(S * 0.03), fill=color)
    return img


# --------------------------------------------------------------------- часы
def icon_clock():
    img, d, S = canvas((30, 136, 229, 255))
    c = S // 2
    r = int(S * 0.36)
    d.ellipse([c - r, c - r, c + r, c + r], fill=(250, 250, 250, 255))
    d.ellipse([c - r, c - r, c + r, c + r], outline=(32, 36, 44, 255), width=max(2, S // 32))
    # риски
    for i in range(12):
        import math
        a = math.radians(i * 30 - 90)
        r1 = r * (0.78 if i % 3 == 0 else 0.86)
        r2 = r * 0.93
        w = max(2, S // 36) if i % 3 == 0 else max(1, S // 60)
        d.line([
            c + r1 * math.cos(a), c + r1 * math.sin(a),
            c + r2 * math.cos(a), c + r2 * math.sin(a),
        ], fill=(60, 60, 60, 255), width=w)
    # стрелки 10:10
    import math
    for deg, ln, w in ((300, 0.46, 0.075), (60, 0.66, 0.055)):
        a = math.radians(deg - 90)
        d.line([c, c, c + r * ln * math.cos(a), c + r * ln * math.sin(a)],
               fill=(32, 36, 44, 255), width=max(2, int(S * w)))
    rr = int(S * 0.045)
    d.ellipse([c - rr, c - rr, c + rr, c + rr], fill=(232, 135, 30, 255))
    return img


# ---------------------------------------------------------------- календарь
def icon_calendar():
    img, d, S = canvas((255, 255, 255, 255))
    # красная шапка (верхние углы скруглены)
    d.rounded_rectangle([0, 0, S, int(S * 0.30)], radius=int(S * 0.22),
                        fill=(229, 57, 53, 255), corners=(True, True, False, False))
    # «вешалки»
    w = max(2, S // 24)
    for x in (int(S * 0.32), int(S * 0.68)):
        d.line([x, int(S * 0.02), x, int(S * 0.16)], fill=(180, 40, 40, 255), width=w)
    # сетка точек
    x0, y0 = int(S * 0.20), int(S * 0.44)
    step = int(S * 0.20)
    rad = max(2, int(S * 0.05))
    for r in range(3):
        for c in range(3):
            cx = x0 + c * step
            cy = y0 + r * step
            color = (232, 135, 30, 255) if (r == 1 and c == 1) else (176, 176, 176, 255)
            d.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=color)
    # рамка
    d.rounded_rectangle([1, 1, S - 2, S - 2], radius=int(S * 0.22),
                        outline=(224, 224, 224, 255), width=max(1, S // 48))
    return img


# ------------------------------------------------------------------- компас
def icon_compass():
    img, d, S = canvas((55, 71, 79, 255))
    c = S // 2
    r = int(S * 0.36)
    d.ellipse([c - r, c - r, c + r, c + r], fill=(236, 239, 241, 255))
    import math
    for i in range(8):
        a = math.radians(i * 45 - 90)
        r1, r2 = r * 0.82, r * 0.93
        w = max(2, S // 30) if i % 2 == 0 else max(1, S // 50)
        col = (55, 71, 79, 255) if i % 2 == 0 else (144, 160, 170, 255)
        d.line([c + r1 * math.cos(a), c + r1 * math.sin(a),
                c + r2 * math.cos(a), c + r2 * math.sin(a)], fill=col, width=w)
    # стрелка: север (красный) / юг (серый)
    n = [(c, c - r * 0.66), (c - r * 0.14, c), (c + r * 0.14, c)]
    s = [(c, c + r * 0.66), (c - r * 0.14, c), (c + r * 0.14, c)]
    d.polygon(n, fill=(229, 57, 53, 255))
    d.polygon(s, fill=(144, 160, 170, 255))
    rr = int(S * 0.05)
    d.ellipse([c - rr, c - rr, c + rr, c + rr], fill=(38, 50, 56, 255))
    d.ellipse([1, 1, S - 2, S - 2], outline=(90, 100, 110, 255), width=max(1, S // 40))
    return img


# ------------------------------------------------------------------ фонарик
def icon_flashlight():
    img, d, S = canvas((38, 50, 56, 255))
    cx = S // 2
    # конус света
    beam = [(cx - int(S * 0.14), int(S * 0.44)),
            (cx + int(S * 0.14), int(S * 0.44)),
            (cx + int(S * 0.42), int(S * 0.08)),
            (cx - int(S * 0.14 - S * 0.28), int(S * 0.08))]
    beam = [(cx - int(S * 0.14), int(S * 0.44)),
            (cx + int(S * 0.14), int(S * 0.44)),
            (cx + int(S * 0.40), int(S * 0.10)),
            (cx - int(S * 0.40), int(S * 0.10))]
    d.polygon(beam, fill=(255, 213, 79, 90))
    d.polygon(beam, outline=(255, 213, 79, 160), width=max(1, S // 60))
    # корпус
    bw = int(S * 0.34)
    top, bot = int(S * 0.44), int(S * 0.90)
    d.rounded_rectangle([cx - bw // 2, top, cx + bw // 2, bot],
                        radius=int(S * 0.06), fill=(69, 90, 100, 255))
    # голова (шире)
    hw = int(S * 0.46)
    d.rounded_rectangle([cx - hw // 2, int(S * 0.36), cx + hw // 2, int(S * 0.50)],
                        radius=int(S * 0.05), fill=(96, 125, 139, 255))
    # кнопка
    d.rounded_rectangle([cx + int(S * 0.06), int(S * 0.58), cx + int(S * 0.16), int(S * 0.72)],
                        radius=int(S * 0.02), fill=(255, 213, 79, 255))
    return img


# -------------------------------------------------------------------- погода
def icon_weather():
    img, d, S = canvas((66, 165, 245, 255))
    import math
    # солнце
    scx, scy, sr = int(S * 0.36), int(S * 0.36), int(S * 0.17)
    for i in range(8):
        a = math.radians(i * 45)
        r1, r2 = sr * 1.35, sr * 1.75
        d.line([scx + r1 * math.cos(a), scy + r1 * math.sin(a),
                scx + r2 * math.cos(a), scy + r2 * math.sin(a)],
               fill=(255, 202, 40, 255), width=max(2, S // 30))
    d.ellipse([scx - sr, scy - sr, scx + sr, scy + sr], fill=(255, 202, 40, 255))
    # облако
    bx, by = int(S * 0.34), int(S * 0.68)
    d.rounded_rectangle([bx, by, int(S * 0.88), int(S * 0.84)],
                        radius=int(S * 0.08), fill=(255, 255, 255, 255))
    for cx2, cy2, r2 in ((int(S * 0.46), int(S * 0.62), int(S * 0.13)),
                         (int(S * 0.66), int(S * 0.58), int(S * 0.16))):
        d.ellipse([cx2 - r2, cy2 - r2, cx2 + r2, cy2 + r2], fill=(255, 255, 255, 255))
    return img


ICONS = {
    "ic_calc": icon_calc,
    "ic_clock": icon_clock,
    "ic_calendar": icon_calendar,
    "ic_compass": icon_compass,
    "ic_flashlight": icon_flashlight,
    "ic_weather": icon_weather,
}


def main():
    count = 0
    for bucket, px in DENSITIES:
        folder = RES / f"mipmap-{bucket}"
        folder.mkdir(parents=True, exist_ok=True)
        for name, fn in ICONS.items():
            big = fn()
            img = finish(big, px)
            img.save(folder / f"{name}.png", format="PNG", optimize=True)
            count += 1
    print(f"Generated {count} icons ({len(ICONS)} x {len(DENSITIES)} densities)")


if __name__ == "__main__":
    main()
