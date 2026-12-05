#!/usr/bin/env python3
"""
Pure-Python AOSP-spec Android APK Builder & v1+v2 Signer for Iskra Local AI.

Builds a ready-to-install, 4-byte aligned, dual-signed (JAR v1 + APK Signature
Scheme v2) Android APK (`iskra-ai.apk`) with zero external Android SDK required:
  1. Generates razor-sharp supersampled launcher icons (mdpi..xxxhdpi) into android/app/src/main/res/
  2. Compiles AndroidManifest.xml to AOSP Binary XML (AXML)
  3. Compiles resources.arsc (ResTable: app_name="Искра ИИ", mipmap/ic_launcher x5 densities)
  4. Compiles com.iskra.localai.MainActivity to valid Dalvik Executable (classes.dex, DEX 035)
  5. Bundles android/app/src/main/assets/ (index.html, styles.css, js/*, model/model_bundle.js)
  6. 4-byte aligns all uncompressed entries (resources.arsc, classes.dex, PNGs — required by Android 11+)
  7. Signs with RSA-2048 using BOTH:
       - APK Signature Scheme v1 (META-INF/MANIFEST.MF, CERT.SF with X-Android-APK-Signed: 2, CERT.RSA PKCS#7)
       - APK Signature Scheme v2 (APK Signing Block 0x7109871a, 1 MB chunked SHA-256, RSA-PKCS1-v1_5-SHA256)
"""

import base64
import datetime
import hashlib
import json
import math
import os
import re
import struct
import zlib
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.serialization import pkcs7
from cryptography.x509.oid import NameOID
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent
ANDROID_RES = ROOT / "android" / "app" / "src" / "main" / "res"
ANDROID_ADMIN_RES = ROOT / "android" / "app" / "src" / "admin" / "res"
ANDROID_ASSETS = ROOT / "android" / "app" / "src" / "main" / "assets"
ANDROID_ADMIN_ASSETS = ROOT / "android" / "app" / "src" / "admin" / "assets"
CACHE_DIR = ROOT / ".cache"

VERSION_CODE = 10
VERSION_NAME = "2.7.0"
MIN_REQUIRED_VERSION_CODE = 10
MIN_NATIVE_VERSION_CODE = 9
RELEASE_REPO = "tndndnp-sudo/arenaaiai"
RELEASE_BRANCH = "arena/18f50696-arenaaiai"
RELEASE_CHANGELOG = (
    "v2.7.0 (In-App OTA!): 📦 Настоящая локальная open-weight LLM прямо на телефоне (llama.cpp WASM через @wllama/wllama 4.0.0 — 8 проверенных GGUF-моделей с Hugging Face без ключа: Qwen 2.5 0.5B/1.5B, Qwen 3 0.6B/1.7B, Gemma 3 1B, Llama 3.2 1B, SmolLM2 360M, LFM 2.5 350M + любая своя ссылка или .gguf файл с памяти телефона, кэш OPFS, 100% офлайн!), "
    "🧹 чистый режим БЕЗ системного промпта по умолчанию (убрана принудительная подстановка DEFAULT_SYSTEM_PROMPT в API и локальной LLM; role:system вообще не отправляется, пока сами не включите), "
    "⚡ прямой LLM-режим без тихого отката на поиск по ключевым словам (вместо глупых карточек при сбое API — автопереход на скачанную GGUF или точная причина ошибки по каждому провайдеру + резервный GET для Pollinations Classic)."
)
MIN_SDK = 24       # Android 7.0+
TARGET_SDK = 34    # Android 14 (avoids forced API 35 edge-to-edge overlap)
COMPILE_SDK = 34
COMPILE_SDK_CODENAME = "14"

EDITIONS = [
    {
        "key": "user",
        "out_apk": ROOT / "illsuion-gpt.apk",
        "pkg_name": "com.illsuion.gpt",
        "app_name": "illsuion gpt",
        "version_name": VERSION_NAME,
        "res_dir": ANDROID_RES,
        "overlay_assets": None,
        "is_admin": False,
    },
    {
        "key": "admin",
        "out_apk": ROOT / "illsuion-gpt-admin.apk",
        "pkg_name": "com.illsuion.gpt.admin",
        "app_name": "illsuion gpt Admin",
        "version_name": f"{VERSION_NAME}-admin",
        "res_dir": ANDROID_ADMIN_RES,
        "overlay_assets": ANDROID_ADMIN_ASSETS,
        "is_admin": True,
    },
]

# Legacy defaults (used if helper functions are called without explicit args)
PKG_NAME = "com.illsuion.gpt"
APP_NAME = "illsuion gpt"
OUT_APK = ROOT / "illsuion-gpt.apk"

DENSITIES = [
    ("mdpi", 160, 48),
    ("hdpi", 240, 72),
    ("xhdpi", 320, 96),
    ("xxhdpi", 480, 144),
    ("xxxhdpi", 640, 192),
]


# ==============================================================================
# 1. Multi-Density Anti-Aliased Launcher Icon Generator
# ==============================================================================

def render_launcher_icon(size: int, is_admin: bool = False) -> Image.Image:
    ss = 4
    S = size * ss
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(round(S * 0.06))
    radius = int(round(S * 0.24))

    if is_admin:
        # Distinct obsidian-charcoal squircle with copper-ember border for Admin APK
        draw.rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, fill=(28, 25, 23, 255))
        ring_w = max(2, int(round(S * 0.028)))
        draw.rounded_rectangle(
            [pad + ring_w, pad + ring_w, S - pad - ring_w, S - pad - ring_w],
            radius=max(4, radius - ring_w),
            outline=(226, 108, 56, 235),
            width=ring_w,
        )
        glow_col = (226, 108, 56)
        star_col = (244, 134, 82, 255)
    else:
        # Warm ember base squircle (#D45526) for regular User APK
        draw.rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, fill=(212, 85, 38, 255))
        glow_col = (255, 196, 150)
        star_col = (255, 252, 247, 255)

    # Subtle inner top warm glow for tactile depth
    overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    cx, cy = S * 0.5, S * 0.34
    for r_frac, alpha in [(0.52, 18), (0.38, 22), (0.24, 20)]:
        rr = S * r_frac
        od.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(glow_col[0], glow_col[1], glow_col[2], alpha))

    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([pad, pad, S - pad, S - pad], radius=radius, fill=255)
    img = Image.composite(Image.alpha_composite(img, overlay), img, mask)

    # Crisp 4-point spark star (matches SVG mark in UI)
    draw = ImageDraw.Draw(img)
    mid = S * 0.5
    outer = S * 0.30
    inner = S * 0.088
    pts = [
        (mid, mid - outer),
        (mid + inner, mid - inner),
        (mid + outer, mid),
        (mid + inner, mid + inner),
        (mid, mid + outer),
        (mid - inner, mid + inner),
        (mid - outer, mid),
        (mid - inner, mid - inner),
    ]
    draw.polygon(pts, fill=star_col)

    if is_admin:
        # Crisp bright bottom-right key/shield indicator dot so Admin stands out instantly
        br_r = S * 0.115
        bx = S - pad - S * 0.165
        by = S - pad - S * 0.165
        draw.ellipse([bx - br_r, by - br_r, bx + br_r, by + br_r], fill=(212, 85, 38, 255))
        in_r = br_r * 0.44
        draw.ellipse([bx - in_r, by - in_r, bx + in_r, by + in_r], fill=(255, 250, 245, 255))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def generate_icons(res_dir: Path = ANDROID_RES, is_admin: bool = False) -> dict[str, bytes]:
    icon_files = {}
    for bucket, _dpi, px in DENSITIES:
        folder = res_dir / f"mipmap-{bucket}"
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / "ic_launcher.png"
        im = render_launcher_icon(px, is_admin=is_admin)
        im.save(path, format="PNG", optimize=True)
        icon_files[f"res/mipmap-{bucket}/ic_launcher.png"] = path.read_bytes()
    return icon_files


# ==============================================================================
# 2. AOSP String Pool Builder (UTF-16LE, 4-byte aligned)
# ==============================================================================

def _encode_utf16_pool_str(s: str) -> bytes:
    raw = s.encode("utf-16-le")
    n_units = len(raw) // 2
    if n_units >= 0x8000:
        hdr = struct.pack("<HH", 0x8000 | (n_units >> 16), n_units & 0xFFFF)
    else:
        hdr = struct.pack("<H", n_units)
    return hdr + raw + b"\x00\x00"


def build_string_pool_utf16(strings: list[str]) -> bytes:
    encoded = [_encode_utf16_pool_str(s) for s in strings]
    offsets = []
    cur = 0
    for eb in encoded:
        offsets.append(cur)
        cur += len(eb)
    str_blob = b"".join(encoded)
    while len(str_blob) % 4 != 0:
        str_blob += b"\x00"

    header_size = 28
    string_count = len(strings)
    style_count = 0
    flags = 0  # UTF-16LE, unsorted
    strings_start = header_size + string_count * 4
    styles_start = 0
    total_size = strings_start + len(str_blob)

    header = struct.pack(
        "<HHIIIIII",
        0x0001,        # RES_STRING_POOL_TYPE
        header_size,
        total_size,
        string_count,
        style_count,
        flags,
        strings_start,
        styles_start,
    )
    off_blob = struct.pack(f"<{string_count}I", *offsets) if string_count else b""
    return header + off_blob + str_blob


# ==============================================================================
# 3. Binary AndroidManifest.xml (AXML) Compiler
# ==============================================================================

# Official AOSP public-final.xml android.R.attr.* resource IDs (sorted ascending)
ANDROID_ATTR_IDS = [
    ("theme", 0x01010000),
    ("label", 0x01010001),
    ("icon", 0x01010002),
    ("name", 0x01010003),
    ("exported", 0x01010010),
    ("configChanges", 0x0101001F),
    ("minSdkVersion", 0x0101020C),
    ("versionCode", 0x0101021B),
    ("versionName", 0x0101021C),
    ("windowSoftInputMode", 0x0101022B),
    ("targetSdkVersion", 0x01010270),
    ("allowBackup", 0x01010280),
    ("hardwareAccelerated", 0x010102D3),
    ("supportsRtl", 0x010103AF),
    ("usesCleartextTraffic", 0x010104EC),
    ("compileSdkVersion", 0x01010572),
    ("compileSdkVersionCodename", 0x01010573),
]

TYPE_REFERENCE = 0x01
TYPE_STRING = 0x03
TYPE_INT_DEC = 0x10
TYPE_INT_HEX = 0x11
TYPE_INT_BOOLEAN = 0x12

RES_ID_MIPMAP_ICON = 0x7F010000
RES_ID_STRING_APP_NAME = 0x7F020000
STYLE_MATERIAL_LIGHT_NO_ACTION_BAR = 0x01030241  # Verified vs AOSP public-final.xml

NO_STR = 0xFFFFFFFF
ANDROID_NS = "http://schemas.android.com/apk/res/android"


def build_android_manifest_axml(pkg_name: str = PKG_NAME, version_name: str = VERSION_NAME) -> bytes:
    strings: list[str] = []
    str_idx: dict[str, int] = {}

    def sid(s: str) -> int:
        if s not in str_idx:
            str_idx[s] = len(strings)
            strings.append(s)
        return str_idx[s]

    # Reserve indices 0..len(ANDROID_ATTR_IDS)-1 for resource-mapped attr names
    attr_res_map = []
    attr_order = {}
    for i, (aname, arid) in enumerate(ANDROID_ATTR_IDS):
        assert sid(aname) == i
        attr_res_map.append(arid)
        attr_order[aname] = arid

    ns_prefix = sid("android")
    ns_uri = sid(ANDROID_NS)

    chunks = []
    line = 1

    def emit_start_ns():
        nonlocal line
        chunks.append(struct.pack(
            "<HHIIIII",
            0x0100, 16, 24, line, NO_STR, ns_prefix, ns_uri,
        ))
        line += 1

    def emit_end_ns():
        nonlocal line
        chunks.append(struct.pack(
            "<HHIIIII",
            0x0101, 16, 24, line, NO_STR, ns_prefix, ns_uri,
        ))
        line += 1

    def emit_start_elem(tag: str, attrs: list[tuple[bool, str, int, object]]):
        """
        attrs: list of (has_android_ns, attr_name, data_type, value)
        Sorted strictly per AOSP: android-namespaced sorted by resId ascending,
        then non-namespaced sorted lexicographically.
        """
        nonlocal line
        sorted_attrs = sorted(
            attrs,
            key=lambda a: (0, attr_order[a[1]]) if a[0] else (1, a[1]),
        )
        attr_bytes = bytearray()
        for has_ns, name, dtype, val in sorted_attrs:
            a_ns = ns_uri if has_ns else NO_STR
            a_name = sid(name)
            if dtype == TYPE_STRING:
                vs = sid(str(val))
                raw_val = vs
                data = vs
            elif dtype == TYPE_INT_BOOLEAN:
                raw_val = NO_STR
                data = 0xFFFFFFFF if val else 0x00000000
            else:
                raw_val = NO_STR
                data = int(val) & 0xFFFFFFFF
            attr_bytes += struct.pack(
                "<IIIHBBI",
                a_ns, a_name, raw_val,
                8, 0, dtype, data,
            )

        tag_id = sid(tag)
        size = 16 + 20 + len(attr_bytes)
        chunks.append(
            struct.pack(
                "<HHIIIIIHHHHHH",
                0x0102, 16, size, line, NO_STR,
                NO_STR, tag_id,
                0x0014, 0x0014, len(sorted_attrs),
                0, 0, 0,
            )
            + bytes(attr_bytes)
        )
        line += 1

    def emit_end_elem(tag: str):
        nonlocal line
        chunks.append(struct.pack(
            "<HHIIIII",
            0x0103, 16, 24, line, NO_STR, NO_STR, sid(tag),
        ))
        line += 1

    # Emit manifest tree
    emit_start_ns()
    emit_start_elem("manifest", [
        (True, "versionCode", TYPE_INT_DEC, VERSION_CODE),
        (True, "versionName", TYPE_STRING, version_name),
        (True, "compileSdkVersion", TYPE_INT_DEC, COMPILE_SDK),
        (True, "compileSdkVersionCodename", TYPE_STRING, COMPILE_SDK_CODENAME),
        (False, "package", TYPE_STRING, pkg_name),
        (False, "platformBuildVersionCode", TYPE_INT_DEC, COMPILE_SDK),
        (False, "platformBuildVersionName", TYPE_STRING, COMPILE_SDK_CODENAME),
    ])

    emit_start_elem("uses-sdk", [
        (True, "minSdkVersion", TYPE_INT_DEC, MIN_SDK),
        (True, "targetSdkVersion", TYPE_INT_DEC, TARGET_SDK),
    ])
    emit_end_elem("uses-sdk")

    # Network permissions for optional HTTPS /Learn_how web search, reading & downloading
    emit_start_elem("uses-permission", [
        (True, "name", TYPE_STRING, "android.permission.INTERNET"),
    ])
    emit_end_elem("uses-permission")
    emit_start_elem("uses-permission", [
        (True, "name", TYPE_STRING, "android.permission.ACCESS_NETWORK_STATE"),
    ])
    emit_end_elem("uses-permission")
    emit_start_elem("uses-permission", [
        (True, "name", TYPE_STRING, "android.permission.REQUEST_INSTALL_PACKAGES"),
    ])
    emit_end_elem("uses-permission")

    emit_start_elem("application", [
        (True, "theme", TYPE_REFERENCE, STYLE_MATERIAL_LIGHT_NO_ACTION_BAR),
        (True, "label", TYPE_REFERENCE, RES_ID_STRING_APP_NAME),
        (True, "icon", TYPE_REFERENCE, RES_ID_MIPMAP_ICON),
        (True, "allowBackup", TYPE_INT_BOOLEAN, True),
        (True, "hardwareAccelerated", TYPE_INT_BOOLEAN, True),
        (True, "supportsRtl", TYPE_INT_BOOLEAN, True),
        (True, "usesCleartextTraffic", TYPE_INT_BOOLEAN, False),
    ])

    # configChanges: keyboardHidden(0x20)|orientation(0x80)|screenLayout(0x100)|screenSize(0x400)|smallestScreenSize(0x800) = 0x0DA0
    emit_start_elem("activity", [
        (True, "label", TYPE_REFERENCE, RES_ID_STRING_APP_NAME),
        (True, "name", TYPE_STRING, f"{pkg_name}.MainActivity"),
        (True, "exported", TYPE_INT_BOOLEAN, True),
        (True, "configChanges", TYPE_INT_HEX, 0x0DA0),
        (True, "windowSoftInputMode", TYPE_INT_HEX, 0x0010),  # adjustResize
    ])

    emit_start_elem("intent-filter", [])
    emit_start_elem("action", [
        (True, "name", TYPE_STRING, "android.intent.action.MAIN"),
    ])
    emit_end_elem("action")
    emit_start_elem("category", [
        (True, "name", TYPE_STRING, "android.intent.category.LAUNCHER"),
    ])
    emit_end_elem("category")
    emit_end_elem("intent-filter")

    emit_end_elem("activity")
    emit_end_elem("application")
    emit_end_elem("manifest")
    emit_end_ns()

    str_pool = build_string_pool_utf16(strings)
    res_map_size = 8 + 4 * len(attr_res_map)
    res_map = struct.pack("<HHI", 0x0180, 8, res_map_size) + struct.pack(f"<{len(attr_res_map)}I", *attr_res_map)
    body = str_pool + res_map + b"".join(chunks)
    return struct.pack("<HHI", 0x0003, 8, 8 + len(body)) + body


# ==============================================================================
# 4. Compiled resources.arsc Builder (AOSP ResTable)
# ==============================================================================

def _make_res_table_config(density: int = 0) -> bytes:
    """Standard 64-byte AOSP ResTable_config struct (Android 14 / API 34)."""
    buf = bytearray(64)
    struct.pack_into("<I", buf, 0, 64)            # size = 64
    struct.pack_into("<H", buf, 14, density)      # screenType.density (offset 14)
    return bytes(buf)


def _make_type_spec(type_id: int, spec_flags: list[int]) -> bytes:
    header_size = 16
    size = header_size + 4 * len(spec_flags)
    hdr = struct.pack("<HHIBBHI", 0x0202, header_size, size, type_id, 0, 0, len(spec_flags))
    return hdr + struct.pack(f"<{len(spec_flags)}I", *spec_flags)


def _make_type_chunk(type_id: int, density: int, entries: list[tuple[int, int, int]]) -> bytes:
    """
    entries: list of (key_idx, data_type, data_val)
    """
    cfg = _make_res_table_config(density)
    header_size = 20 + len(cfg)  # 68 bytes
    entry_count = len(entries)
    offsets = []
    entry_blob = bytearray()
    for key_idx, dtype, dval in entries:
        offsets.append(len(entry_blob))
        # ResTable_entry (8 bytes: size=8, flags=0, key.index) + Res_value (8 bytes: size=8, res0=0, dataType, data)
        entry_blob += struct.pack("<HHIHBBI", 8, 0, key_idx, 8, 0, dtype, dval)
    entries_start = header_size + 4 * entry_count
    total_size = entries_start + len(entry_blob)
    hdr = struct.pack(
        "<HHIBBHII",
        0x0201,         # RES_TABLE_TYPE_TYPE
        header_size,
        total_size,
        type_id,
        0,              # flags
        0,              # reserved
        entry_count,
        entries_start,
    )
    off_blob = struct.pack(f"<{entry_count}I", *offsets)
    return hdr + cfg + off_blob + bytes(entry_blob)


def build_resources_arsc(pkg_name: str = PKG_NAME, app_name: str = APP_NAME) -> bytes:
    # Global value string pool: 5 icon paths + app_name
    global_strings = [f"res/mipmap-{bucket}/ic_launcher.png" for bucket, _, _ in DENSITIES]
    app_name_str_idx = len(global_strings)
    global_strings.append(app_name)
    global_pool = build_string_pool_utf16(global_strings)

    # Package typeStrings ("mipmap" -> type 1, "string" -> type 2)
    type_pool = build_string_pool_utf16(["mipmap", "string"])
    # Package keyStrings ("ic_launcher" -> 0, "app_name" -> 1)
    key_pool = build_string_pool_utf16(["ic_launcher", "app_name"])

    # Type 1: mipmap (0x7f010000 = ic_launcher across 5 densities)
    ACONFIGURATION_DENSITY = 0x0100
    t_mipmap = [_make_type_spec(1, [ACONFIGURATION_DENSITY])]
    for i, (_bucket, dpi, _px) in enumerate(DENSITIES):
        t_mipmap.append(_make_type_chunk(1, dpi, [(0, TYPE_STRING, i)]))

    # Type 2: string (0x7f020000 = app_name)
    t_string = [
        _make_type_spec(2, [0]),
        _make_type_chunk(2, 0, [(1, TYPE_STRING, app_name_str_idx)]),
    ]

    pkg_header_size = 288  # AOSP ResTable_package with typeIdOffset
    type_strings_off = pkg_header_size
    key_strings_off = type_strings_off + len(type_pool)
    pkg_body = type_pool + key_pool + b"".join(t_mipmap) + b"".join(t_string)
    pkg_total_size = pkg_header_size + len(pkg_body)

    pkg_name_u16 = pkg_name.encode("utf-16-le")
    pkg_name_padded = pkg_name_u16 + b"\x00" * (256 - len(pkg_name_u16))
    assert len(pkg_name_padded) == 256

    pkg_hdr = struct.pack(
        "<HHII",
        0x0200,           # RES_TABLE_PACKAGE_TYPE
        pkg_header_size,
        pkg_total_size,
        0x7F,             # id = 0x7f (application package)
    ) + pkg_name_padded + struct.pack(
        "<IIIII",
        type_strings_off,
        2,                # lastPublicType
        key_strings_off,
        2,                # lastPublicKey
        0,                # typeIdOffset
    )
    assert len(pkg_hdr) == pkg_header_size
    pkg_chunk = pkg_hdr + pkg_body

    table_header_size = 12
    table_total_size = table_header_size + len(global_pool) + len(pkg_chunk)
    table_hdr = struct.pack("<HHII", 0x0002, table_header_size, table_total_size, 1)
    return table_hdr + global_pool + pkg_chunk


# ==============================================================================
# 5. Dalvik Executable (classes.dex, DEX 035) Compiler for MainActivity
# ==============================================================================

def uleb128(val: int) -> bytes:
    assert val >= 0
    out = bytearray()
    while True:
        b = val & 0x7F
        val >>= 7
        if val != 0:
            out.append(b | 0x80)
        else:
            out.append(b)
            break
    return bytes(out)


def encode_mutf8(s: str) -> bytes:
    # ASCII-safe strings in our DEX (no astral codepoints or embedded NUL)
    raw = s.encode("utf-8")
    return uleb128(len(s)) + raw + b"\x00"


def pad4(buf: bytearray):
    while len(buf) % 4 != 0:
        buf.append(0)


class DexAssembler:
    """Minimal, strict AOSP DEX 035 assembler for MainActivity."""

    def __init__(self):
        self.strings: set[str] = set()
        self.types: set[str] = set()
        self.protos: set[tuple[str, tuple[str, ...]]] = set()
        self.fields: set[tuple[str, str, str]] = set()
        self.methods: set[tuple[str, str, str, tuple[str, ...]]] = set()

    def add_string(self, s: str):
        self.strings.add(s)

    def add_type(self, desc: str):
        self.types.add(desc)
        self.strings.add(desc)

    def _shorty(self, ret: str, params: tuple[str, ...]) -> str:
        def ch(t: str) -> str:
            return "L" if t[0] in ("L", "[") else t[0]
        return ch(ret) + "".join(ch(p) for p in params)

    def add_proto(self, ret: str, params: tuple[str, ...]):
        self.add_type(ret)
        for p in params:
            self.add_type(p)
        self.add_string(self._shorty(ret, params))
        self.protos.add((ret, params))

    def add_field(self, cls: str, name: str, typ: str):
        self.add_type(cls)
        self.add_string(name)
        self.add_type(typ)
        self.fields.add((cls, name, typ))

    def add_method(self, cls: str, name: str, ret: str, params: tuple[str, ...]):
        self.add_type(cls)
        self.add_string(name)
        self.add_proto(ret, params)
        self.methods.add((cls, name, ret, params))

    def build_main_activity_dex(self, pkg_name: str = PKG_NAME) -> bytes:
        CLS = f"L{pkg_name.replace('.', '/')}/MainActivity;"
        ACT = "Landroid/app/Activity;"
        BND = "Landroid/os/Bundle;"
        CTX = "Landroid/content/Context;"
        WIN = "Landroid/view/Window;"
        VIEW = "Landroid/view/View;"
        WV = "Landroid/webkit/WebView;"
        WS = "Landroid/webkit/WebSettings;"
        WVC = "Landroid/webkit/WebViewClient;"
        WCC = "Landroid/webkit/WebChromeClient;"
        DL = "Landroid/webkit/DownloadListener;"
        INTENT = "Landroid/content/Intent;"
        URI = "Landroid/net/Uri;"
        STR = "Ljava/lang/String;"
        URL = "file:///android_asset/index.html"
        ACTION_VIEW = "android.intent.action.VIEW"
        ALLOWED_RAW = f"https://raw.githubusercontent.com/{RELEASE_REPO}/"
        ALLOWED_GH = f"https://github.com/{RELEASE_REPO}/"
        SRC_FILE = "MainActivity.java"

        self.add_string(URL)
        self.add_string(ACTION_VIEW)
        self.add_string(ALLOWED_RAW)
        self.add_string(ALLOWED_GH)
        self.add_string(SRC_FILE)
        self.add_type(CLS)
        self.add_type(ACT)
        self.add_type(DL)

        # Instance field
        F_WV = (CLS, "webView", WV)
        self.add_field(*F_WV)

        # Declared methods on MainActivity
        M_INIT = (CLS, "<init>", "V", ())
        M_ONCREATE = (CLS, "onCreate", "V", (BND,))
        M_ONBACK = (CLS, "onBackPressed", "V", ())
        M_ONDOWNLOAD = (CLS, "onDownloadStart", "V", (STR, STR, STR, STR, "J"))
        M_ONRESUME = (CLS, "onResume", "V", ())
        M_ONPAUSE = (CLS, "onPause", "V", ())
        M_ONDESTROY = (CLS, "onDestroy", "V", ())

        # Framework methods called
        M_ACT_INIT = (ACT, "<init>", "V", ())
        M_ACT_ONCREATE = (ACT, "onCreate", "V", (BND,))
        M_ACT_ONBACK = (ACT, "onBackPressed", "V", ())
        M_ACT_ONRESUME = (ACT, "onResume", "V", ())
        M_ACT_ONPAUSE = (ACT, "onPause", "V", ())
        M_ACT_ONDESTROY = (ACT, "onDestroy", "V", ())
        M_ACT_GETWIN = (ACT, "getWindow", WIN, ())
        M_ACT_SETVIEW = (ACT, "setContentView", "V", (VIEW,))
        M_ACT_STARTACT = (ACT, "startActivity", "V", (INTENT,))

        M_WIN_STATUS = (WIN, "setStatusBarColor", "V", ("I",))
        M_WIN_NAV = (WIN, "setNavigationBarColor", "V", ("I",))
        M_WIN_DECOR = (WIN, "getDecorView", VIEW, ())
        M_VIEW_SYSUI = (VIEW, "setSystemUiVisibility", "V", ("I",))
        M_VIEW_OVERSCROLL = (VIEW, "setOverScrollMode", "V", ("I",))

        M_WV_INIT = (WV, "<init>", "V", (CTX,))
        M_WV_BG = (WV, "setBackgroundColor", "V", ("I",))
        M_WV_GETSET = (WV, "getSettings", WS, ())
        M_WV_SETCLIENT = (WV, "setWebViewClient", "V", (WVC,))
        M_WV_SETCHROME = (WV, "setWebChromeClient", "V", (WCC,))
        M_WV_SETDL = (WV, "setDownloadListener", "V", (DL,))
        M_WV_LOADURL = (WV, "loadUrl", "V", (STR,))
        M_WV_CANGOBACK = (WV, "canGoBack", "Z", ())
        M_WV_GOBACK = (WV, "goBack", "V", ())
        M_WV_ONRESUME = (WV, "onResume", "V", ())
        M_WV_ONPAUSE = (WV, "onPause", "V", ())
        M_WV_DESTROY = (WV, "destroy", "V", ())

        M_WS_JS = (WS, "setJavaScriptEnabled", "V", ("Z",))
        M_WS_DOM = (WS, "setDomStorageEnabled", "V", ("Z",))
        M_WS_DB = (WS, "setDatabaseEnabled", "V", ("Z",))
        M_WS_FILE = (WS, "setAllowFileAccess", "V", ("Z",))
        M_WS_FILE_URLS = (WS, "setAllowFileAccessFromFileURLs", "V", ("Z",))
        M_WS_UNIV_URLS = (WS, "setAllowUniversalAccessFromFileURLs", "V", ("Z",))
        M_WS_ZOOM = (WS, "setSupportZoom", "V", ("Z",))
        M_WS_BUILTIN_ZOOM = (WS, "setBuiltInZoomControls", "V", ("Z",))

        M_WVC_INIT = (WVC, "<init>", "V", ())
        M_WCC_INIT = (WCC, "<init>", "V", ())
        M_STR_STARTSWITH = (STR, "startsWith", "Z", (STR,))
        M_URI_PARSE = (URI, "parse", URI, (STR,))
        M_INTENT_INIT = (INTENT, "<init>", "V", (STR, URI))

        all_methods = [
            M_INIT, M_ONCREATE, M_ONBACK, M_ONDOWNLOAD, M_ONRESUME, M_ONPAUSE, M_ONDESTROY,
            M_ACT_INIT, M_ACT_ONCREATE, M_ACT_ONBACK, M_ACT_ONRESUME, M_ACT_ONPAUSE, M_ACT_ONDESTROY,
            M_ACT_GETWIN, M_ACT_SETVIEW, M_ACT_STARTACT,
            M_WIN_STATUS, M_WIN_NAV, M_WIN_DECOR, M_VIEW_SYSUI, M_VIEW_OVERSCROLL,
            M_WV_INIT, M_WV_BG, M_WV_GETSET, M_WV_SETCLIENT, M_WV_SETCHROME, M_WV_SETDL, M_WV_LOADURL,
            M_WV_CANGOBACK, M_WV_GOBACK, M_WV_ONRESUME, M_WV_ONPAUSE, M_WV_DESTROY,
            M_WS_JS, M_WS_DOM, M_WS_DB, M_WS_FILE, M_WS_FILE_URLS, M_WS_UNIV_URLS,
            M_WS_ZOOM, M_WS_BUILTIN_ZOOM,
            M_WVC_INIT, M_WCC_INIT,
            M_STR_STARTSWITH, M_URI_PARSE, M_INTENT_INIT,
        ]
        for m in all_methods:
            self.add_method(*m)

        # Strictly sort ID tables per AOSP DEX format specification!
        sorted_strings = sorted(self.strings, key=lambda s: s.encode("utf-8"))
        si = {s: i for i, s in enumerate(sorted_strings)}

        sorted_types = sorted(self.types, key=lambda t: si[t])
        ti = {t: i for i, t in enumerate(sorted_types)}

        sorted_protos = sorted(
            self.protos,
            key=lambda p: (ti[p[0]], tuple(ti[x] for x in p[1])),
        )
        pi = {p: i for i, p in enumerate(sorted_protos)}

        sorted_fields = sorted(
            self.fields,
            key=lambda f: (ti[f[0]], si[f[1]], ti[f[2]]),
        )
        fi = {f: i for i, f in enumerate(sorted_fields)}

        sorted_methods = sorted(
            self.methods,
            key=lambda m: (ti[m[0]], si[m[1]], pi[(m[2], m[3])]),
        )
        mi = {m: i for i, m in enumerate(sorted_methods)}

        # Dalvik instruction encoding helpers (return list of uint16 code units)
        def op_return_void():
            return [0x000E]

        def op_const4(reg, val):
            assert 0 <= reg <= 15 and -8 <= val <= 7
            return [((val & 0xF) << 12) | (reg << 8) | 0x12]

        def op_const16(reg, val):
            assert 0 <= reg <= 255 and -32768 <= val <= 32767
            return [(reg << 8) | 0x13, val & 0xFFFF]

        def op_const32(reg, val):
            u = val & 0xFFFFFFFF
            return [(reg << 8) | 0x14, u & 0xFFFF, (u >> 16) & 0xFFFF]

        def op_const_string(reg, s):
            return [(reg << 8) | 0x1A, si[s]]

        def op_new_instance(reg, desc):
            return [(reg << 8) | 0x22, ti[desc]]

        def op_move_result(reg):
            return [(reg << 8) | 0x0A]

        def op_move_result_object(reg):
            return [(reg << 8) | 0x0C]

        def op_if_eqz(reg, rel_units):
            return [(reg << 8) | 0x38, rel_units & 0xFFFF]

        def op_if_nez(reg, rel_units):
            return [(reg << 8) | 0x39, rel_units & 0xFFFF]

        def op_iget_object(dst, obj, fld):
            assert 0 <= dst <= 15 and 0 <= obj <= 15
            return [(obj << 12) | (dst << 8) | 0x54, fi[fld]]

        def op_iput_object(src, obj, fld):
            assert 0 <= src <= 15 and 0 <= obj <= 15
            return [(obj << 12) | (src << 8) | 0x5B, fi[fld]]

        def op_invoke(opcode, regs, meth):
            argc = len(regs)
            assert 0 <= argc <= 5
            r = list(regs) + [0] * (5 - argc)
            w0 = (argc << 12) | (r[4] << 8) | opcode
            w1 = mi[meth]
            w2 = (r[3] << 12) | (r[2] << 8) | (r[1] << 4) | r[0]
            return [w0, w1, w2]

        def inv_virtual(regs, meth): return op_invoke(0x6E, regs, meth)
        def inv_super(regs, meth): return op_invoke(0x6F, regs, meth)
        def inv_direct(regs, meth): return op_invoke(0x70, regs, meth)
        def inv_static(regs, meth): return op_invoke(0x71, regs, meth)

        def pack_code_item(regs_size, ins_size, outs_size, insns: list[int]) -> bytes:
            hdr = struct.pack("<HHHHII", regs_size, ins_size, outs_size, 0, 0, len(insns))
            return hdr + struct.pack(f"<{len(insns)}H", *insns)

        # ---- Method 1: <init>()V  (regs=1, ins=1: p0=v0, outs=1) ----
        code_init = pack_code_item(1, 1, 1, (
            inv_direct([0], M_ACT_INIT)
            + op_return_void()
        ))

        # ---- Method 2: onCreate(Bundle)V  (regs=6, ins=2: p0=v4 this, p1=v5 savedInstanceState, outs=2) ----
        c_oc = []
        c_oc += inv_super([4, 5], M_ACT_ONCREATE)
        # Window styling: refined dark charcoal #0E1015 with crisp light status/nav bar icons
        c_oc += inv_virtual([4], M_ACT_GETWIN)
        c_oc += op_move_result_object(0)                  # v0 = window
        c_oc += op_const32(1, 0xFF0E1015)                 # v1 = 0xFF0E1015 (v2.6 default dark bg)
        c_oc += inv_virtual([0, 1], M_WIN_STATUS)
        c_oc += inv_virtual([0, 1], M_WIN_NAV)
        c_oc += inv_virtual([0], M_WIN_DECOR)
        c_oc += op_move_result_object(2)                  # v2 = decorView
        c_oc += op_const16(3, 0x0000)                     # light system bar icons on dark background
        c_oc += inv_virtual([2, 3], M_VIEW_SYSUI)

        # WebView wv = new WebView(this)
        c_oc += op_new_instance(0, WV)
        c_oc += inv_direct([0, 4], M_WV_INIT)             # v0 = webView
        c_oc += op_iput_object(0, 4, F_WV)                # this.webView = v0
        c_oc += inv_virtual([0, 1], M_WV_BG)              # setBackgroundColor(0xFF0E1015)
        c_oc += op_const4(2, 2)                           # View.OVER_SCROLL_NEVER = 2
        c_oc += inv_virtual([0, 2], M_VIEW_OVERSCROLL)

        # WebSettings s = wv.getSettings()
        c_oc += inv_virtual([0], M_WV_GETSET)
        c_oc += op_move_result_object(1)                  # v1 = settings
        c_oc += op_const4(2, 1)                           # v2 = true
        c_oc += op_const4(3, 0)                           # v3 = false
        c_oc += inv_virtual([1, 2], M_WS_JS)              # setJavaScriptEnabled(true)
        c_oc += inv_virtual([1, 2], M_WS_DOM)             # setDomStorageEnabled(true)
        c_oc += inv_virtual([1, 2], M_WS_DB)              # setDatabaseEnabled(true)
        c_oc += inv_virtual([1, 2], M_WS_FILE)            # setAllowFileAccess(true)
        c_oc += inv_virtual([1, 2], M_WS_FILE_URLS)       # setAllowFileAccessFromFileURLs(true)
        c_oc += inv_virtual([1, 2], M_WS_UNIV_URLS)       # setAllowUniversalAccessFromFileURLs(true) -> HTTPS /Learn_how without CORS errors
        c_oc += inv_virtual([1, 3], M_WS_ZOOM)            # setSupportZoom(false)
        c_oc += inv_virtual([1, 3], M_WS_BUILTIN_ZOOM)    # setBuiltInZoomControls(false)

        # Clients & loadUrl("file:///android_asset/index.html")
        c_oc += op_new_instance(1, WVC)
        c_oc += inv_direct([1], M_WVC_INIT)
        c_oc += inv_virtual([0, 1], M_WV_SETCLIENT)

        c_oc += op_new_instance(1, WCC)
        c_oc += inv_direct([1], M_WCC_INIT)
        c_oc += inv_virtual([0, 1], M_WV_SETCHROME)
        c_oc += inv_virtual([0, 4], M_WV_SETDL)           # wv.setDownloadListener(this)

        c_oc += op_const_string(1, URL)
        c_oc += inv_virtual([0, 1], M_WV_LOADURL)
        c_oc += inv_virtual([4, 0], M_ACT_SETVIEW)        # setContentView(wv)
        c_oc += op_return_void()
        code_oncreate = pack_code_item(6, 2, 2, c_oc)

        # ---- Method 3: onBackPressed()V  (regs=3, ins=1: p0=v2 this, outs=1) ----
        #   0: iget-object v0, v2, webView       (2 units)
        #   2: if-eqz v0, -> fallback (offset)   (2 units)
        #   4: invoke-virtual {v0}, canGoBack    (3 units)
        #   7: move-result v1                    (1 unit)
        #   8: if-eqz v1, -> fallback (offset)   (2 units)
        #  10: invoke-virtual {v0}, goBack       (3 units)
        #  13: return-void                       (1 unit)
        #  14: invoke-super {v2}, onBackPressed  (3 units)
        #  17: return-void                       (1 unit)
        c_ob = (
            op_iget_object(0, 2, F_WV)           # pc 0..1
            + op_if_eqz(0, 14 - 2)               # pc 2..3 -> target pc 14
            + inv_virtual([0], M_WV_CANGOBACK)   # pc 4..6
            + op_move_result(1)                  # pc 7
            + op_if_eqz(1, 14 - 8)               # pc 8..9 -> target pc 14
            + inv_virtual([0], M_WV_GOBACK)      # pc 10..12
            + op_return_void()                   # pc 13
            + inv_super([2], M_ACT_ONBACK)       # pc 14..16
            + op_return_void()                   # pc 17
        )
        assert len(c_ob) == 18
        code_onback = pack_code_item(3, 1, 1, c_ob)

        # ---- Method 4: onResume()V  (regs=2, ins=1: p0=v1, outs=1) ----
        #   0: invoke-super {v1}, onResume       (3)
        #   3: iget-object v0, v1, webView       (2)
        #   5: if-eqz v0, +5 -> pc 10            (2)
        #   7: invoke-virtual {v0}, wv.onResume  (3)
        #  10: return-void                       (1)
        c_or = (
            inv_super([1], M_ACT_ONRESUME)
            + op_iget_object(0, 1, F_WV)
            + op_if_eqz(0, 10 - 5)
            + inv_virtual([0], M_WV_ONRESUME)
            + op_return_void()
        )
        code_onresume = pack_code_item(2, 1, 1, c_or)

        # ---- Method 5: onPause()V  (regs=2, ins=1: p0=v1, outs=1) ----
        #   0: iget-object v0, v1, webView       (2)
        #   2: if-eqz v0, +5 -> pc 7             (2)
        #   4: invoke-virtual {v0}, wv.onPause   (3)
        #   7: invoke-super {v1}, onPause        (3)
        #  10: return-void                       (1)
        c_op = (
            op_iget_object(0, 1, F_WV)
            + op_if_eqz(0, 7 - 2)
            + inv_virtual([0], M_WV_ONPAUSE)
            + inv_super([1], M_ACT_ONPAUSE)
            + op_return_void()
        )
        code_onpause = pack_code_item(2, 1, 1, c_op)

        # ---- Method 6: onDestroy()V  (regs=2, ins=1: p0=v1, outs=1) ----
        #   0: iget-object v0, v1, webView       (2)
        #   2: if-eqz v0, +8 -> pc 10            (2)
        #   4: invoke-virtual {v0}, wv.destroy   (3)
        #   7: const/4 v0, 0                     (1)
        #   8: iput-object v0, v1, webView       (2)
        #  10: invoke-super {v1}, onDestroy      (3)
        #  13: return-void                       (1)
        c_od = (
            op_iget_object(0, 1, F_WV)
            + op_if_eqz(0, 10 - 2)
            + inv_virtual([0], M_WV_DESTROY)
            + op_const4(0, 0)
            + op_iput_object(0, 1, F_WV)
            + inv_super([1], M_ACT_ONDESTROY)
            + op_return_void()
        )
        code_ondestroy = pack_code_item(2, 1, 1, c_od)

        # ---- Method 7: onDownloadStart(String,String,String,String,long)V ----
        #   regs=10, ins=7 (p0=v3 this, p1=v4 url, p2=v5 ua, p3=v6 cd, p4=v7 mime, p5=v8..v9 len), outs=3
        #   0: if-eqz v4, +32 -> pc 32                   (2)
        #   2: const-string v0, ALLOWED_RAW              (2)
        #   4: invoke-virtual {v4, v0}, startsWith       (3)
        #   7: move-result v1                            (1)
        #   8: if-nez v1, +10 -> pc 18                   (2)
        #  10: const-string v0, ALLOWED_GH               (2)
        #  12: invoke-virtual {v4, v0}, startsWith       (3)
        #  15: move-result v1                            (1)
        #  16: if-eqz v1, +16 -> pc 32                   (2)
        #  18: invoke-static {v4}, Uri.parse             (3)
        #  21: move-result-object v0                     (1)
        #  22: new-instance v1, Intent                   (2)
        #  24: const-string v2, "android.intent.action.VIEW" (2)
        #  26: invoke-direct {v1, v2, v0}, Intent.<init> (3)
        #  29: invoke-virtual {v3, v1}, startActivity    (3)
        #  32: return-void                               (1)
        c_dl = (
            op_if_eqz(4, 32 - 0)                         # pc 0..1 -> 32
            + op_const_string(0, ALLOWED_RAW)            # pc 2..3
            + inv_virtual([4, 0], M_STR_STARTSWITH)      # pc 4..6
            + op_move_result(1)                          # pc 7
            + op_if_nez(1, 18 - 8)                       # pc 8..9 -> 18
            + op_const_string(0, ALLOWED_GH)             # pc 10..11
            + inv_virtual([4, 0], M_STR_STARTSWITH)      # pc 12..14
            + op_move_result(1)                          # pc 15
            + op_if_eqz(1, 32 - 16)                      # pc 16..17 -> 32
            + inv_static([4], M_URI_PARSE)               # pc 18..20
            + op_move_result_object(0)                   # pc 21
            + op_new_instance(1, INTENT)                 # pc 22..23
            + op_const_string(2, ACTION_VIEW)            # pc 24..25
            + inv_direct([1, 2, 0], M_INTENT_INIT)       # pc 26..28
            + inv_virtual([3, 1], M_ACT_STARTACT)        # pc 29..31
            + op_return_void()                           # pc 32
        )
        assert len(c_dl) == 33, f"Expected 33 code units, got {len(c_dl)}"
        code_ondownload = pack_code_item(10, 7, 3, c_dl)

        # Collect unique non-empty param type_lists (includes (DL,) reused by class_def.interfaces_off)
        unique_param_lists = sorted({p[1] for p in sorted_protos if p[1]} | {(DL,)},
                                    key=lambda tup: tuple(ti[x] for x in tup))

        # Compute fixed header & ID table layout
        header_size = 0x70  # 112 bytes
        string_ids_off = header_size
        type_ids_off = string_ids_off + 4 * len(sorted_strings)
        proto_ids_off = type_ids_off + 4 * len(sorted_types)
        field_ids_off = proto_ids_off + 12 * len(sorted_protos)
        method_ids_off = field_ids_off + 8 * len(sorted_fields)
        class_defs_off = method_ids_off + 8 * len(sorted_methods)
        data_off = class_defs_off + 32 * 1  # 1 class_def

        data = bytearray()
        map_items = [
            (0x0000, 1, 0),                                   # TYPE_HEADER_ITEM
            (0x0001, len(sorted_strings), string_ids_off),    # TYPE_STRING_ID_ITEM
            (0x0002, len(sorted_types), type_ids_off),        # TYPE_TYPE_ID_ITEM
            (0x0003, len(sorted_protos), proto_ids_off),      # TYPE_PROTO_ID_ITEM
            (0x0004, len(sorted_fields), field_ids_off),      # TYPE_FIELD_ID_ITEM
            (0x0005, len(sorted_methods), method_ids_off),    # TYPE_METHOD_ID_ITEM
            (0x0006, 1, class_defs_off),                      # TYPE_CLASS_DEF_ITEM
        ]

        # Section: TYPE_TYPE_LIST (4-byte aligned)
        pad4(data)
        type_list_sec_off = data_off + len(data)
        plist_offs = {}
        for tup in unique_param_lists:
            pad4(data)
            plist_offs[tup] = data_off + len(data)
            data += struct.pack("<I", len(tup))
            for desc in tup:
                data += struct.pack("<H", ti[desc])
        if unique_param_lists:
            map_items.append((0x1001, len(unique_param_lists), type_list_sec_off))

        # Section: TYPE_CODE_ITEM (4-byte aligned)
        pad4(data)
        code_sec_off = data_off + len(data)
        code_blobs = [
            (M_INIT, 0x10001, code_init),            # public constructor (24 B)
            (M_ONBACK, 0x0001, code_onback),         # public (52 B)
            (M_ONCREATE, 0x0004, code_oncreate),     # protected
            (M_ONDOWNLOAD, 0x0001, code_ondownload), # public DownloadListener.onDownloadStart (82 B + 2 pad)
            (M_ONPAUSE, 0x0004, code_onpause),       # protected (38 B + 2 pad)
            (M_ONRESUME, 0x0004, code_onresume),     # protected (38 B + 2 pad)
            (M_ONDESTROY, 0x0004, code_ondestroy),   # protected (44 B -> ends 4-byte aligned!)
        ]
        code_offs = {}
        for mkey, _acc, blob in code_blobs:
            pad4(data)
            code_offs[mkey] = data_off + len(data)
            data += blob
        map_items.append((0x2001, len(code_blobs), code_sec_off))

        # Section: TYPE_STRING_DATA_ITEM (byte aligned)
        str_data_sec_off = data_off + len(data)
        str_data_offs = []
        for s in sorted_strings:
            str_data_offs.append(data_off + len(data))
            data += encode_mutf8(s)
        map_items.append((0x2002, len(sorted_strings), str_data_sec_off))

        # Section: TYPE_CLASS_DATA_ITEM (byte aligned)
        class_data_off = data_off + len(data)
        direct_methods = sorted([(M_INIT, 0x10001)], key=lambda x: mi[x[0]])
        virtual_methods = sorted([
            (M_ONBACK, 0x0001),
            (M_ONCREATE, 0x0004),
            (M_ONDESTROY, 0x0004),
            (M_ONDOWNLOAD, 0x0001),
            (M_ONPAUSE, 0x0004),
            (M_ONRESUME, 0x0004),
        ], key=lambda x: mi[x[0]])

        cd = bytearray()
        cd += uleb128(0)                     # static_fields_size
        cd += uleb128(1)                     # instance_fields_size
        cd += uleb128(len(direct_methods))   # direct_methods_size
        cd += uleb128(len(virtual_methods))  # virtual_methods_size
        # instance_field: private WebView webView (ACC_PRIVATE = 0x0002)
        cd += uleb128(fi[F_WV]) + uleb128(0x0002)
        prev = 0
        for mkey, acc in direct_methods:
            idx = mi[mkey]
            cd += uleb128(idx - prev) + uleb128(acc) + uleb128(code_offs[mkey])
            prev = idx
        prev = 0
        for mkey, acc in virtual_methods:
            idx = mi[mkey]
            cd += uleb128(idx - prev) + uleb128(acc) + uleb128(code_offs[mkey])
            prev = idx
        data += cd
        map_items.append((0x2000, 1, class_data_off))

        # Section: TYPE_MAP_LIST (4-byte aligned)
        pad4(data)
        map_off = data_off + len(data)
        map_items.append((0x1000, 1, map_off))
        data += struct.pack("<I", len(map_items))
        for mtype, msize, moff in map_items:
            data += struct.pack("<HHII", mtype, 0, msize, moff)

        pad4(data)
        data_size = len(data)
        file_size = data_off + data_size

        # Assemble ID tables
        out = bytearray(header_size)  # placeholder for header
        for off in str_data_offs:
            out += struct.pack("<I", off)
        for t in sorted_types:
            out += struct.pack("<I", si[t])
        for ret, params in sorted_protos:
            shorty = self._shorty(ret, params)
            poff = plist_offs[params] if params else 0
            out += struct.pack("<III", si[shorty], ti[ret], poff)
        for cls, name, typ in sorted_fields:
            out += struct.pack("<HHI", ti[cls], ti[typ], si[name])
        for cls, name, ret, params in sorted_methods:
            out += struct.pack("<HHI", ti[cls], pi[(ret, params)], si[name])

        # class_def_item (32 bytes)
        out += struct.pack(
            "<IIIIIIII",
            ti[CLS],            # class_idx
            0x0001,             # ACC_PUBLIC
            ti[ACT],            # superclass_idx
            plist_offs[(DL,)],  # interfaces_off -> implements android.webkit.DownloadListener
            si[SRC_FILE],       # source_file_idx
            0,                  # annotations_off
            class_data_off,     # class_data_off
            0,                  # static_values_off
        )
        assert len(out) == data_off
        out += data
        assert len(out) == file_size

        # Fill header (112 bytes), then compute SHA-1 signature & Adler-32 checksum
        hdr_tail = struct.pack(
            "<IIIIIIIIIIIIIIIIIIII",
            file_size,
            header_size,
            0x12345678,           # ENDIAN_CONSTANT
            0, 0,                 # link_size, link_off
            map_off,
            len(sorted_strings), string_ids_off,
            len(sorted_types), type_ids_off,
            len(sorted_protos), proto_ids_off,
            len(sorted_fields), field_ids_off,
            len(sorted_methods), method_ids_off,
            1, class_defs_off,
            data_size, data_off,
        )
        out[0:8] = b"dex\n035\x00"
        out[32:112] = hdr_tail
        sha1 = hashlib.sha1(bytes(out[32:])).digest()
        out[12:32] = sha1
        adler = zlib.adler32(bytes(out[12:])) & 0xFFFFFFFF
        struct.pack_into("<I", out, 8, adler)
        return bytes(out)


# ==============================================================================
# 6. Signing Certificate (RSA-2048 X.509 v3, stored outside Git in .cache/)
# ==============================================================================

def load_or_create_signing_key():
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    key_path = CACHE_DIR / "iskra_signing_key.pem"
    cert_path = CACHE_DIR / "iskra_signing_cert.pem"
    if key_path.exists() and cert_path.exists():
        key = serialization.load_pem_private_key(key_path.read_bytes(), password=None)
        cert = x509.load_pem_x509_certificate(cert_path.read_bytes())
        return key, cert

    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "Iskra Local AI"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Iskra Offline Project"),
        x509.NameAttribute(NameOID.COUNTRY_NAME, "DE"),
    ])
    now = datetime.datetime(2026, 1, 1, 0, 0, 0, tzinfo=datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(days=1))
        .not_valid_after(now + datetime.timedelta(days=365 * 25))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    key_path.write_bytes(key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return key, cert


# ==============================================================================
# 7. JAR v1 Signature (MANIFEST.MF, CERT.SF, CERT.RSA)
# ==============================================================================

def _wrap_mf_line(line: str) -> bytes:
    """Wrap JAR manifest lines to <= 72 UTF-8 bytes per JAR specification."""
    raw = line.encode("utf-8")
    if len(raw) <= 70:
        return raw + b"\r\n"
    out = bytearray()
    first = True
    i = 0
    while i < len(raw):
        limit = 70 if first else 69
        end = min(len(raw), i + limit)
        # Avoid splitting multi-byte UTF-8 character
        while end < len(raw) and (raw[end] & 0xC0) == 0x80:
            end -= 1
        if not first:
            out.append(0x20)
        out += raw[i:end] + b"\r\n"
        i = end
        first = False
    return bytes(out)


def _b64_sha256(data: bytes) -> str:
    return base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


def build_v1_signature_files(entries: list[tuple[str, bytes, bool]], key, cert) -> list[tuple[str, bytes, bool]]:
    mf_main = (
        b"Manifest-Version: 1.0\r\n"
        b"Created-By: Iskra APK Builder 1.0\r\n"
        b"\r\n"
    )
    mf_sections = []
    sf_sections = []
    for name, data, _compress in entries:
        sec = (
            _wrap_mf_line(f"Name: {name}")
            + _wrap_mf_line(f"SHA-256-Digest: {_b64_sha256(data)}")
            + b"\r\n"
        )
        mf_sections.append(sec)
        sf_sec = (
            _wrap_mf_line(f"Name: {name}")
            + _wrap_mf_line(f"SHA-256-Digest: {_b64_sha256(sec)}")
            + b"\r\n"
        )
        sf_sections.append(sf_sec)

    manifest_bytes = mf_main + b"".join(mf_sections)
    sf_main = (
        b"Signature-Version: 1.0\r\n"
        b"Created-By: Iskra APK Builder 1.0\r\n"
        + _wrap_mf_line(f"SHA-256-Digest-Manifest: {_b64_sha256(manifest_bytes)}")
        + _wrap_mf_line(f"SHA-256-Digest-Manifest-Main-Attributes: {_b64_sha256(mf_main)}")
        + b"X-Android-APK-Signed: 2\r\n"
        + b"\r\n"
    )
    sf_bytes = sf_main + b"".join(sf_sections)

    cert_rsa_bytes = (
        pkcs7.PKCS7SignatureBuilder()
        .set_data(sf_bytes)
        .add_signer(cert, key, hashes.SHA256())
        .sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary])
    )

    return [
        ("META-INF/MANIFEST.MF", manifest_bytes, True),
        ("META-INF/CERT.SF", sf_bytes, True),
        ("META-INF/CERT.RSA", cert_rsa_bytes, True),
    ]


# ==============================================================================
# 8. 4-Byte Aligned ZIP Builder + APK Signature Scheme v2 Signer
# ==============================================================================

def build_aligned_zip(entries: list[tuple[str, bytes, bool]]) -> tuple[bytes, bytes, bytes]:
    """
    Returns (sec1_entries, sec3_central_dir, sec4_eocd) where every uncompressed
    (ZIP_STORED) entry's data starts strictly at a 4-byte aligned file offset!
    """
    sec1 = bytearray()
    cd = bytearray()
    # Fixed deterministic DOS date/time (2026-01-01 00:00:00)
    dos_time = 0
    dos_date = ((2026 - 1980) << 9) | (1 << 5) | 1

    for name, raw, compress in entries:
        name_b = name.encode("utf-8")
        crc = zlib.crc32(raw) & 0xFFFFFFFF
        uncomp_size = len(raw)

        if compress:
            method = 8  # DEFLATE
            co = zlib.compressobj(level=9, method=zlib.DEFLATED, wbits=-15)
            payload = co.compress(raw) + co.flush()
            extra = b""
        else:
            method = 0  # STORED
            payload = raw
            data_start = len(sec1) + 30 + len(name_b)
            rem = data_start % 4
            pad_len = (4 - rem) % 4
            extra = b"\x00" * pad_len

        comp_size = len(payload)
        local_offset = len(sec1)
        flags = 0x0800  # UTF-8 filename flag (clean & standard)

        sec1 += struct.pack(
            "<IHHHHHIIIHH",
            0x04034B50,
            20,         # version needed: 2.0
            flags,
            method,
            dos_time,
            dos_date,
            crc,
            comp_size,
            uncomp_size,
            len(name_b),
            len(extra),
        )
        sec1 += name_b + extra
        if not compress:
            assert len(sec1) % 4 == 0, f"Unaligned stored entry: {name}"
        sec1 += payload

        cd += struct.pack(
            "<IHHHHHHIIIHHHHHII",
            0x02014B50,
            20,         # version made by
            20,         # version needed
            flags,
            method,
            dos_time,
            dos_date,
            crc,
            comp_size,
            uncomp_size,
            len(name_b),
            0,          # extra len in CD
            0,          # comment len
            0,          # disk start
            0,          # internal attrs
            0,          # external attrs
            local_offset,
        )
        cd += name_b

    cd_offset = len(sec1)
    cd_size = len(cd)
    eocd = struct.pack(
        "<IHHHHIIH",
        0x06054B50,
        0, 0,
        len(entries),
        len(entries),
        cd_size,
        cd_offset,
        0,
    )
    return bytes(sec1), bytes(cd), eocd


def _lp32(data: bytes) -> bytes:
    """uint32_le length-prefixed byte sequence."""
    return struct.pack("<I", len(data)) + data


def compute_apk_v2_sha256_digest(sec1: bytes, sec3: bytes, sec4_orig: bytes) -> bytes:
    """
    AOSP APK Signature Scheme v2 chunked SHA-256 content digest (1 MiB chunks).
    Each section is independently split into 1 MiB chunks; each leaf chunk is hashed as
      SHA256(0xa5 || uint32_le(len(chunk)) || chunk)
    Final top-level digest is:
      SHA256(0x5a || uint32_le(total_chunk_count) || concat(chunk_digests))
    """
    CHUNK = 1024 * 1024
    chunk_digests = []
    for section in (sec1, sec3, sec4_orig):
        pos = 0
        n = len(section)
        if n == 0:
            h = hashlib.sha256()
            h.update(b"\xa5" + struct.pack("<I", 0))
            chunk_digests.append(h.digest())
            continue
        while pos < n:
            part = section[pos:pos + CHUNK]
            h = hashlib.sha256()
            h.update(b"\xa5" + struct.pack("<I", len(part)))
            h.update(part)
            chunk_digests.append(h.digest())
            pos += CHUNK

    top = hashlib.sha256()
    top.update(b"\x5a" + struct.pack("<I", len(chunk_digests)))
    for d in chunk_digests:
        top.update(d)
    return top.digest()


def attach_apk_v2_signature(sec1: bytes, sec3: bytes, sec4_orig: bytes, key, cert) -> bytes:
    # Algorithm ID 0x0103 = RSASSA-PKCS1-v1_5 with SHA-256 (CONTENT_DIGEST_CHUNKED_SHA256)
    ALG_RSA_PKCS1_SHA256 = 0x0103
    V2_BLOCK_ID = 0x7109871A
    VERITY_PADDING_BLOCK_ID = 0x42726577

    content_digest = compute_apk_v2_sha256_digest(sec1, sec3, sec4_orig)
    digests_seq = _lp32(struct.pack("<I", ALG_RSA_PKCS1_SHA256) + _lp32(content_digest))

    cert_der = cert.public_bytes(serialization.Encoding.DER)
    certs_seq = _lp32(cert_der)
    add_attrs = b""

    signed_data = _lp32(digests_seq) + _lp32(certs_seq) + _lp32(add_attrs)

    sig_bytes = key.sign(signed_data, padding.PKCS1v15(), hashes.SHA256())
    sigs_seq = _lp32(struct.pack("<I", ALG_RSA_PKCS1_SHA256) + _lp32(sig_bytes))

    spki_der = key.public_key().public_bytes(
        serialization.Encoding.DER,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )

    signer = _lp32(signed_data) + _lp32(sigs_seq) + _lp32(spki_der)
    v2_value = _lp32(_lp32(signer))
    v2_pair = struct.pack("<QI", 4 + len(v2_value), V2_BLOCK_ID) + v2_value

    pairs = bytearray(v2_pair)
    # Pad total APK Signing Block (8 + len(pairs) + 8 + 16) to multiple of 4096 bytes like apksigner
    raw_total = 8 + len(pairs) + 24
    rem = (len(sec1) + raw_total) % 4096
    if rem != 0:
        need = 4096 - rem
        if need < 12:
            need += 4096
        pad_val = b"\x00" * (need - 12)
        pairs += struct.pack("<QI", 4 + len(pad_val), VERITY_PADDING_BLOCK_ID) + pad_val

    size_field = len(pairs) + 8 + 16
    sig_block = (
        struct.pack("<Q", size_field)
        + bytes(pairs)
        + struct.pack("<Q", size_field)
        + b"APK Sig Block 42"
    )
    assert len(sig_block) == 8 + size_field

    new_cd_offset = len(sec1) + len(sig_block)
    new_eocd = bytearray(sec4_orig)
    struct.pack_into("<I", new_eocd, 16, new_cd_offset)

    return sec1 + sig_block + sec3 + bytes(new_eocd)


# ==============================================================================
# Main Build Entrypoint
# ==============================================================================

def build_edition(ed: dict, key, cert) -> Path:
    out_apk: Path = ed["out_apk"]
    pkg_name: str = ed["pkg_name"]
    app_name: str = ed["app_name"]
    ver_name: str = ed["version_name"]
    is_admin: bool = ed["is_admin"]
    res_dir: Path = ed["res_dir"]
    overlay_dir: Path | None = ed["overlay_assets"]

    print(f"\n--- Building [{ed['key'].upper()}] {app_name} ({pkg_name}) ---")

    # 1. Launcher icons
    icon_files = generate_icons(res_dir=res_dir, is_admin=is_admin)
    print(f"  Generated {len(icon_files)} launcher icons into {res_dir.relative_to(ROOT)}")

    # 2. Binary AndroidManifest.xml (AXML)
    manifest_axml = build_android_manifest_axml(pkg_name=pkg_name, version_name=ver_name)
    print(f"  Compiled AndroidManifest.xml (AXML): {len(manifest_axml):,} bytes")

    # 3. Compiled resources.arsc
    arsc_bytes = build_resources_arsc(pkg_name=pkg_name, app_name=app_name)
    print(f"  Compiled resources.arsc:             {len(arsc_bytes):,} bytes")

    # 4. Compiled classes.dex (DEX 035)
    dex_bytes = DexAssembler().build_main_activity_dex(pkg_name=pkg_name)
    print(f"  Compiled classes.dex (DEX 035):      {len(dex_bytes):,} bytes")

    # 5. Collect assets (main + optional admin overlay; strictly exclude js/admin.js from User APK)
    asset_map: dict[str, bytes] = {}
    for p in sorted(ANDROID_ASSETS.rglob("*")):
        if p.is_file():
            rel = p.relative_to(ANDROID_ASSETS).as_posix()
            if not is_admin and rel == "js/admin.js":
                continue
            asset_map[rel] = p.read_bytes()
    if overlay_dir and overlay_dir.exists():
        for p in sorted(overlay_dir.rglob("*")):
            if p.is_file():
                rel = p.relative_to(overlay_dir).as_posix()
                asset_map[rel] = p.read_bytes()

    if not is_admin:
        assert "js/admin.js" not in asset_map, "SECURITY: js/admin.js must never enter User APK!"
        assert b"adminPassHash" not in asset_map.get("js/app_config.js", b""), "SECURITY: adminPassHash leaked into User APK!"
    else:
        assert "js/admin.js" in asset_map, "Admin APK must include js/admin.js!"
        assert b"isAdmin: true" in asset_map.get("js/app_config.js", b""), "Admin APK must set isAdmin: true!"

    asset_entries = [(f"assets/{rel}", asset_map[rel], True) for rel in sorted(asset_map)]
    print(f"  Collected {len(asset_entries)} asset files:")
    for name, raw, _ in asset_entries:
        print(f"    - {name} ({len(raw) / 1024:.1f} KB)")

    # Order entries cleanly; store resources.arsc, classes.dex, and PNGs uncompressed & 4-byte aligned!
    content_entries: list[tuple[str, bytes, bool]] = [
        ("AndroidManifest.xml", manifest_axml, True),
        ("resources.arsc", arsc_bytes, False),   # MUST be uncompressed & 4-byte aligned (Android 11+)
        ("classes.dex", dex_bytes, False),        # Uncompressed & 4-byte aligned (fast ART mmap)
    ]
    for iname in sorted(icon_files):
        content_entries.append((iname, icon_files[iname], False))
    content_entries.extend(asset_entries)

    # 6. Add v1 JAR signature entries
    v1_entries = build_v1_signature_files(content_entries, key, cert)
    all_entries = content_entries + v1_entries

    # 7. Build 4-byte aligned ZIP & attach APK Signature Scheme v2 Signing Block
    sec1, sec3, sec4_orig = build_aligned_zip(all_entries)
    apk_bytes = attach_apk_v2_signature(sec1, sec3, sec4_orig, key, cert)

    out_apk.write_bytes(apk_bytes)
    print(f"  Built: {out_apk.name} ({len(apk_bytes) / (1024 * 1024):.2f} MB / {len(apk_bytes):,} bytes)")
    print(f"  Package: {pkg_name} v{ver_name} ({VERSION_CODE}) | minSdk={MIN_SDK} | targetSdk={TARGET_SDK}")
    return out_apk


OTA_SCRIPT_ORDER = [
    "js/storage_db.js",
    "js/updater.js",
    "model/model_bundle.js",
    "js/neural_engine.js",
    "js/reasoning_engine.js",
    "js/chat_memory.js",
    "js/tools.js",
    "js/web_learner.js",
    "js/cloud_sync.js",
    "js/auto_learner.js",
    "js/free_apis.js",
    "js/local_llm.js",
    "js/app.js",
]


def _extract_body_html(index_html: str) -> str:
    """Return inner HTML of <body> with external bootstrap <script> tags stripped."""
    m = re.search(r"<body[^>]*>(.*)</body>", index_html, flags=re.IGNORECASE | re.DOTALL)
    inner = m.group(1) if m else index_html
    inner = re.sub(r"<script\b[^>]*>.*?</script>", "", inner, flags=re.IGNORECASE | re.DOTALL)
    return inner.strip()


def write_ota_bundles(built_at: str) -> dict[str, dict]:
    """Generate SHA-256-verified in-app OTA JSON bundles (excluding heavy model_bundle.js)."""
    index_html = (ANDROID_ASSETS / "index.html").read_text(encoding="utf-8")
    styles_css = (ANDROID_ASSETS / "styles.css").read_text(encoding="utf-8")
    body_html = _extract_body_html(index_html)

    base_scripts: dict[str, str] = {}
    for rel in OTA_SCRIPT_ORDER:
        if rel == "model/model_bundle.js":
            continue
        p = ANDROID_ASSETS / rel
        if not p.exists():
            raise FileNotFoundError(f"Missing OTA asset: {p}")
        base_scripts[rel] = p.read_text(encoding="utf-8")

    db_dir = ROOT / "db"
    db_dir.mkdir(parents=True, exist_ok=True)
    out_info: dict[str, dict] = {}

    for edition in ("user", "admin"):
        scripts = dict(base_scripts)
        if edition == "admin":
            admin_js_path = ANDROID_ADMIN_ASSETS / "js" / "admin.js"
            if not admin_js_path.exists():
                raise FileNotFoundError(f"Missing admin OTA script: {admin_js_path}")
            scripts["js/admin.js"] = admin_js_path.read_text(encoding="utf-8")
        else:
            # Strict edition isolation: NEVER ship admin.js in user OTA bundle!
            scripts.pop("js/admin.js", None)

        payload = {
            "schema": 1,
            "version": VERSION_NAME,
            "versionCode": VERSION_CODE,
            "edition": edition,
            "builtAt": built_at,
            "css": styles_css,
            "bodyHtml": body_html,
            "scriptOrder": list(OTA_SCRIPT_ORDER),
            "scripts": scripts,
        }
        raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        fname = f"ota_bundle_{edition}.json"
        out_p = db_dir / fname
        out_p.write_bytes(raw)
        sha = hashlib.sha256(raw).hexdigest()
        out_info[edition] = {"path": out_p, "name": fname, "size": len(raw), "sha256": sha}
        print(f"Generated OTA bundle: db/{fname} ({len(raw) / 1024:.1f} KB, sha256={sha[:16]}...)")

    return out_info


def write_version_manifest(built_paths: dict[str, Path]) -> Path:
    """Auto-generate db/version.json + db/ota_bundle_{user,admin}.json consumed by js/updater.js."""
    user_p = built_paths["user"]
    admin_p = built_paths["admin"]
    user_bytes = user_p.read_bytes()
    admin_bytes = admin_p.read_bytes()
    raw_base = f"https://raw.githubusercontent.com/{RELEASE_REPO}/{RELEASE_BRANCH}"
    released_at = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    ota_info = write_ota_bundles(released_at)

    manifest = {
        "schema": 2,
        "latest_version_code": VERSION_CODE,
        "latest_version_name": VERSION_NAME,
        "min_required_version_code": MIN_REQUIRED_VERSION_CODE,
        "min_native_version_code": MIN_NATIVE_VERSION_CODE,
        "force_update": True,
        "title": "Обновление illsuion gpt",
        "changelog": RELEASE_CHANGELOG,
        "released_at": released_at,
        "ota_user_url": f"{raw_base}/db/{ota_info['user']['name']}",
        "ota_user_size": ota_info["user"]["size"],
        "ota_user_sha256": ota_info["user"]["sha256"],
        "ota_admin_url": f"{raw_base}/db/{ota_info['admin']['name']}",
        "ota_admin_size": ota_info["admin"]["size"],
        "ota_admin_sha256": ota_info["admin"]["sha256"],
        "user_apk_url": f"{raw_base}/{user_p.name}",
        "user_apk_size": len(user_bytes),
        "user_apk_sha256": hashlib.sha256(user_bytes).hexdigest(),
        "admin_apk_url": f"{raw_base}/{admin_p.name}",
        "admin_apk_size": len(admin_bytes),
        "admin_apk_sha256": hashlib.sha256(admin_bytes).hexdigest(),
    }
    out_path = ROOT / "db" / "version.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"\nGenerated update manifest: {out_path.relative_to(ROOT)} (v{VERSION_NAME}, code={VERSION_CODE}, min_native={MIN_NATIVE_VERSION_CODE}, force=true)")
    return out_path


def main():
    print(f"=== Building illsuion gpt v{VERSION_NAME} Android APKs (User + Admin) ===")
    if not (ANDROID_ASSETS / "model" / "model_bundle.js").exists():
        raise FileNotFoundError("Missing model_bundle.js in Android assets. Run train.py first.")

    key, cert = load_or_create_signing_key()
    fp = cert.fingerprint(hashes.SHA256()).hex()
    print(f"Signing cert SHA-256: {fp[:32]}...")

    built: dict[str, Path] = {}
    for ed in EDITIONS:
        built[ed["key"]] = build_edition(ed, key, cert)

    write_version_manifest(built)
    print("\nAll APKs signed with JAR v1 (SHA-256 + RSA) + APK Signature Scheme v2 (0x7109871a).")


if __name__ == "__main__":
    main()
