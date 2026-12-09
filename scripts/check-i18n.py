#!/usr/bin/env python3
"""Checks every _data/i18n/<code>.yml has exactly the keys of en.yml, the same
list lengths, and keeps each {placeholder} that the English text uses."""
import re, sys, yaml
from pathlib import Path
root = Path(__file__).resolve().parent.parent / "_data" / "i18n"
en = yaml.safe_load((root / "en.yml").read_text())
problems = []
def walk(a, b, path):
    if isinstance(a, dict):
        if not isinstance(b, dict): problems.append(f"{path}: not a map"); return
        for k in a:
            if k not in b: problems.append(f"{path}.{k}: missing")
            else: walk(a[k], b[k], f"{path}.{k}")
        for k in b:
            if k not in a: problems.append(f"{path}.{k}: extra")
    elif isinstance(a, list):
        if not isinstance(b, list) or len(a) != len(b): problems.append(f"{path}: list length"); return
        for i, (x, y) in enumerate(zip(a, b)): walk(x, y, f"{path}[{i}]")
    elif isinstance(a, str):
        if not isinstance(b, str) or not b.strip(): problems.append(f"{path}: empty"); return
        for ph in set(re.findall(r"\{[a-z_]+\}", a)):
            if ph not in b: problems.append(f"{path}: lost {ph}")
for f in sorted(root.glob("*.yml")):
    if f.name == "en.yml": continue
    before = len(problems)
    try: walk(en, yaml.safe_load(f.read_text()), f.stem)
    except yaml.YAMLError as e: problems.append(f"{f.stem}: {e}")
    print(f.stem, "ok" if len(problems) == before else "PROBLEMS")
print("\n".join(problems))
sys.exit(1 if problems else 0)
