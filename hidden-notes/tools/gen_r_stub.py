#!/usr/bin/env python3
"""Генерирует упрощённый R.java из ресурсов (для локальной проверки компиляции
без Android SDK; в настоящей сборке R создаёт aapt2)."""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "app" / "src" / "main" / "res"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "gen" / "com" / "mobile" / "tools" / "R.java"

VALUE_DIRS = {"values"}
CLASS_FOR_DIR = {
    "layout": "layout",
    "menu": "menu",
    "drawable": "drawable",
    "mipmap": "mipmap",
    "anim": "anim",
    "animator": "animator",
    "color": "color",
    "xml": "xml",
    "raw": "raw",
    "font": "font",
}


def main():
    fields = {}  # class -> {name: id}
    counter = [0x7F010001]

    def add(cls, name):
        if name not in fields.setdefault(cls, {}):
            fields[cls][name] = counter[0]
            counter[0] += 1

    id_re = re.compile(r"@\+?id/(\w+)")
    str_re = re.compile(r'<(?:string|string-array|plurals|color|dimen|bool|array)\s+[^>]*name="(\w+)"')
    style_re = re.compile(r'<style\s+[^>]*name="([\w.]+)"')

    for path in sorted(RES.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(RES)
        top = rel.parts[0]
        if top in VALUE_DIRS:
            text = path.read_text(encoding="utf-8")
            if path.name.startswith("colors"):
                vcls = "color"
            elif path.name.startswith("dimens"):
                vcls = "dimen"
            elif path.name.startswith("bools"):
                vcls = "bool"
            else:
                vcls = "string"
            for m in str_re.finditer(text):
                add(vcls, m.group(1))
            for m in style_re.finditer(text):
                add("style", m.group(1).replace(".", "_"))
            for m in id_re.finditer(text):
                add("id", m.group(1))
            continue

        cls = CLASS_FOR_DIR.get(top)
        if cls is None:
            continue
        add(cls, path.stem)
        if path.suffix == ".xml":
            text = path.read_text(encoding="utf-8")
            for m in id_re.finditer(text):
                add("id", m.group(1))

    order = ["id", "layout", "menu", "drawable", "mipmap", "string", "color", "dimen", "bool", "style",
             "anim", "animator", "xml", "raw", "font"]
    lines = ["package com.mobile.tools;", "", "public final class R {"]
    for cls in order:
        if cls not in fields:
            continue
        lines.append(f"    public static final class {cls} {{")
        for name, val in sorted(fields[cls].items(), key=lambda kv: kv[1]):
            lines.append(f"        public static final int {name} = 0x{val:08X};")
        lines.append("    }")
        lines.append("")
    lines.append("}")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    total = sum(len(v) for v in fields.values())
    print(f"R.java: {total} fields -> {OUT}")


if __name__ == "__main__":
    main()
