#!/usr/bin/env python3
"""Writes _data/badges.yml: each store badge's width at the 56 px height it is shown at,
so the page can reserve its space before the image loads. Run after adding a badge."""
import re
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
out = ["# Written by scripts/badge-sizes.py: each badge's width at 56 px high."]
for f in sorted((root / "assets/img/badges").iterdir()):
    if f.suffix == ".svg":
        w, h = re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', f.read_text()).groups()
    else:
        w, h = Image.open(f).size
    out.append(f"/assets/img/badges/{f.name}: {round(56 * float(w) / float(h))}")
(root / "_data/badges.yml").write_text("\n".join(out) + "\n")
