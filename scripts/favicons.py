#!/usr/bin/env python3
"""Render the site's favicons from the app icon (a square 1024 px PNG).

Every icon gets iOS-style continuous rounded corners (a superellipse) with a
transparent outside, apple-touch-icon.png included, because Safari on the Mac
shows the touch icon as it is (tabs, Favorites). iOS masks a touch icon itself
and fills transparent pixels with black, so the touch icon's shape is drawn
slightly larger than iOS's mask: its anti-aliased edge then falls outside the
mask and no dark fringe shows on the home screen.

Usage: python3 scripts/favicons.py [path/to/icon-light.png]
Default source: ../sunnyputt/Resources/Assets.xcassets/AppIcon.appiconset/icon-light.png
"""
import sys
from pathlib import Path

from math import copysign, cos, pi, sin

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = ROOT.parent / "sunnyputt/Resources/Assets.xcassets/AppIcon.appiconset/icon-light.png"

# Exponent of |x|^n + |y|^n = 1. 5 is the usual match for Apple's app icon shape.
SUPERELLIPSE_N = 5.0
MASK_SIZE = 2048


# How far the touch icon's shape reaches past iOS's own mask (fraction of size).
TOUCH_ICON_OVERSIZE = 1.04


def squircle_mask(size: int, scale: float = 1.0) -> Image.Image:
    """Anti-aliased superellipse mask, drawn large and scaled down."""
    big = Image.new("L", (MASK_SIZE, MASK_SIZE), 0)
    half = MASK_SIZE / 2
    radius = half * scale
    steps = 4096
    points = []
    for i in range(steps):
        t = 2 * pi * i / steps
        c, s = cos(t), sin(t)
        x = copysign(abs(c) ** (2 / SUPERELLIPSE_N), c)
        y = copysign(abs(s) ** (2 / SUPERELLIPSE_N), s)
        points.append((half + x * radius, half + y * radius))
    ImageDraw.Draw(big).polygon(points, fill=255)
    return big.resize((size, size), Image.LANCZOS)


def rounded(source: Image.Image, size: int, scale: float = 1.0) -> Image.Image:
    icon = source.resize((size, size), Image.LANCZOS).convert("RGBA")
    icon.putalpha(squircle_mask(size, scale))
    return icon


def main() -> None:
    source_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SOURCE
    source = Image.open(source_path).convert("RGB")

    rounded(source, 32).save(ROOT / "favicon-32.png", optimize=True)
    rounded(source, 96).save(ROOT / "favicon.png", optimize=True)
    rounded(source, 192).save(ROOT / "favicon-192.png", optimize=True)
    rounded(source, 256).save(
        ROOT / "favicon.ico", sizes=[(16, 16), (32, 32), (48, 48)],
    )
    rounded(source, 180, TOUCH_ICON_OVERSIZE).save(ROOT / "apple-touch-icon.png", optimize=True)


if __name__ == "__main__":
    main()
