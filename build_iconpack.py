#!/usr/bin/env python3
"""
pspwlkMT Monochrome Icon Resource Pack Generator.
Generates 68 crisp, strictly colorless (currentColor-only) 24x24 vector SVG icons:
  - android/app/src/main/assets/icons/<name>.svg   (individual files)
  - android/app/src/main/assets/icons/sprite.svg   (SVG symbol sprite)
  - android/app/src/main/assets/icons/pack.json    (resource pack manifest)
  - android/app/src/main/assets/js/icons.js        (runtime inline SVG helper for APK + OTA)
Also regenerates monochrome launcher PNGs in android/app/src/main/res/mipmap-*/.
"""
import json
import math
import re
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "android" / "app" / "src" / "main" / "assets"
ICONS_DIR = ASSETS / "icons"
JS_OUT = ASSETS / "js" / "icons.js"
RES_DIR = ROOT / "android" / "app" / "src" / "main" / "res"

PACK_META = {
    "id": "pspwlk-mono-line",
    "name": "pspwlkMT Mono Line",
    "version": "1.1.0",
    "style": "monochrome-stroke",
    "grid": 24,
    "strokeWidth": 1.65,
    "colorless": True,
}

# Every icon is pure vector geometry on a 24x24 grid — zero colors, currentColor only.
# Tuple: (category, inner_svg_elements)
ICONS: dict[str, tuple[str, str]] = {
    # Navigation & Shell
    "folder": (
        "files",
        '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3a1.5 1.5 0 0 1 1.1.48L11.4 7h8.1A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/>',
    ),
    "folder-open": (
        "files",
        '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2a1.5 1.5 0 0 1 1.1.48L11.3 7h7.2A1.5 1.5 0 0 1 20 8.5V10H6.2a1.5 1.5 0 0 0-1.45 1.12L3 17.5z"/>'
        '<path d="M3 17.5 4.75 11.12A1.5 1.5 0 0 1 6.2 10h13.7a1.2 1.2 0 0 1 1.16 1.5l-1.5 6A1.5 1.5 0 0 1 18.1 18.7H4.4A1.4 1.4 0 0 1 3 17.5z"/>',
    ),
    "folder-plus": (
        "files",
        '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3a1.5 1.5 0 0 1 1.1.48L11.4 7h8.1A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5z"/>'
        '<path d="M12 10.5v5M9.5 13h5"/>',
    ),
    "file": (
        "files",
        '<path d="M6 3.5h7.5L18.5 8.5V19a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5z"/>'
        '<path d="M13.5 3.5V8.5H18.5"/>',
    ),
    "file-text": (
        "files",
        '<path d="M6.5 3.5h7l5 5V19a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5.5 19V5a1.5 1.5 0 0 1 1-1.5z"/>'
        '<path d="M13.5 3.5V8.5H18.5M8.5 12.5h7M8.5 16h5"/>',
    ),
    "file-code": (
        "files",
        '<path d="M6.5 3.5h7l5 5V19a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5.5 19V5a1.5 1.5 0 0 1 1-1.5z"/>'
        '<path d="M13.5 3.5V8.5H18.5M10 12.5 8 14.5l2 2M14 12.5l2 2-2 2"/>',
    ),
    "file-plus": (
        "files",
        '<path d="M6.5 3.5h7l5 5V19a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 5.5 19V5a1.5 1.5 0 0 1 1-1.5z"/>'
        '<path d="M13.5 3.5V8.5H18.5M12 11.5v5M9.5 14h5"/>',
    ),
    "file-image": (
        "files",
        '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/>'
        '<circle cx="9" cy="9.5" r="1.4"/>'
        '<path d="m20.5 15.5-4.4-4.2a1 1 0 0 0-1.4 0l-6.2 6.2"/>',
    ),
    "file-audio": (
        "files",
        '<path d="M9 17.5V6.5l10-2v11"/>'
        '<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
    ),
    "file-video": (
        "files",
        '<rect x="3" y="5" width="18" height="14" rx="2"/>'
        '<path d="m10 9.2 5.2 2.8-5.2 2.8z"/>',
    ),
    "archive": (
        "files",
        '<rect x="3.5" y="4" width="17" height="4" rx="1"/>'
        '<path d="M5 8v10.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V8"/>'
        '<path d="M10 12h4M12 8v2.5"/>',
    ),
    "apk": (
        "files",
        '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9z"/>'
        '<path d="m12 12 8-4.5M12 12v9M12 12 4 7.5"/>',
    ),
    "database": (
        "files",
        '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/>'
        '<path d="M4.5 6v12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8V6"/>'
        '<path d="M4.5 12c0 1.55 3.36 2.8 7.5 2.8s7.5-1.25 7.5-2.8"/>',
    ),
    "link": (
        "files",
        '<path d="M10 13.5a4.2 4.2 0 0 0 6 0l2.5-2.5a4.2 4.2 0 0 0-6-6l-1.3 1.3"/>'
        '<path d="M14 10.5a4.2 4.2 0 0 0-6 0L5.5 13a4.2 4.2 0 0 0 6 6l1.3-1.3"/>',
    ),
    "binary": (
        "files",
        '<rect x="5" y="4" width="4.5" height="6.5" rx="1"/>'
        '<rect x="14.5" y="13.5" width="4.5" height="6.5" rx="1"/>'
        '<path d="M14.5 5.5 16.5 4v6.5M14.5 10.5h4M5.5 15l2-1.5V20M5.5 20h4"/>',
    ),
    "script": (
        "files",
        '<rect x="3" y="4.5" width="18" height="15" rx="2"/>'
        '<path d="m7.5 10 2.5 2-2.5 2M12.5 14h4"/>',
    ),
    "web": (
        "files",
        '<circle cx="12" cy="12" r="8.5"/>'
        '<path d="M3.5 12h17M12 3.5c2.6 2.4 4 5.4 4 8.5s-1.4 6.1-4 8.5c-2.6-2.4-4-5.4-4-8.5s1.4-6.1 4-8.5z"/>',
    ),
    "config": (
        "files",
        '<path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0"/>'
        '<circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/>',
    ),
    "vault-file": (
        "files",
        '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/>'
        '<path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7M12 14v2.5"/>',
    ),

    # Dock / Main tabs
    "code": (
        "nav",
        '<path d="m8 8-4.5 4L8 16M16 8l4.5 4L16 16M13.5 5.5l-3 13"/>',
    ),
    "terminal": (
        "nav",
        '<rect x="3" y="4.5" width="18" height="15" rx="2"/>'
        '<path d="m7 9.5 3.2 2.5L7 14.5M12.5 14.5H17"/>',
    ),
    "grid": (
        "nav",
        '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/>'
        '<rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/>'
        '<rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/>'
        '<rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
    ),
    "sliders": (
        "nav",
        '<path d="M4 6h8M16 6h4M4 12h4M12 12h8M4 18h10M18 18h2"/>'
        '<circle cx="14" cy="6" r="1.8"/><circle cx="10" cy="12" r="1.8"/><circle cx="16" cy="18" r="1.8"/>',
    ),
    "split": (
        "nav",
        '<rect x="3" y="4.5" width="18" height="15" rx="2"/>'
        '<path d="M12 4.5v15"/>',
    ),
    "single-pane": (
        "nav",
        '<rect x="3" y="4.5" width="18" height="15" rx="2"/>',
    ),

    # Actions / Toolbar
    "arrow-up": (
        "action",
        '<path d="M12 18.5V5.5M6.5 11 12 5.5 17.5 11"/>',
    ),
    "arrow-down": (
        "action",
        '<path d="M12 5.5v13M6.5 13 12 18.5 17.5 13"/>',
    ),
    "arrow-left": (
        "action",
        '<path d="M18.5 12H5.5M11 6.5 5.5 12 11 17.5"/>',
    ),
    "arrow-right": (
        "action",
        '<path d="M5.5 12h13M13 6.5 18.5 12 13 17.5"/>',
    ),
    "refresh": (
        "action",
        '<path d="M19.5 12a7.5 7.5 0 1 1-2-5.1L19.5 9"/>'
        '<path d="M19.5 4.5V9H15"/>',
    ),
    "search": (
        "action",
        '<circle cx="10.8" cy="10.8" r="6.3"/>'
        '<path d="m15.5 15.5 4.5 4.5"/>',
    ),
    "plus": (
        "action",
        '<path d="M12 5v14M5 12h14"/>',
    ),
    "close": (
        "action",
        '<path d="M6.5 6.5 17.5 17.5M17.5 6.5 6.5 17.5"/>',
    ),
    "check": (
        "action",
        '<path d="m5.5 12.5 4.2 4.2L18.8 7.5"/>',
    ),
    "check-all": (
        "action",
        '<rect x="4" y="4" width="16" height="16" rx="2.5"/>'
        '<path d="m8.2 12.3 2.6 2.6 5.2-5.4"/>',
    ),
    "more": (
        "action",
        '<circle cx="12" cy="5.5" r="1.3" fill="currentColor" stroke="none"/>'
        '<circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>'
        '<circle cx="12" cy="18.5" r="1.3" fill="currentColor" stroke="none"/>',
    ),
    "copy": (
        "action",
        '<rect x="9" y="9" width="11" height="11" rx="2"/>'
        '<path d="M5 15H4.5A1.5 1.5 0 0 1 3 13.5v-9A1.5 1.5 0 0 1 4.5 3h9A1.5 1.5 0 0 1 15 4.5V5"/>',
    ),
    "move": (
        "action",
        '<circle cx="6.5" cy="7" r="2.2"/><circle cx="6.5" cy="17" r="2.2"/>'
        '<path d="M8.3 8.4 19 16.5M19 7.5 8.3 15.6"/>',
    ),
    "edit": (
        "action",
        '<path d="M15.8 4.8a2.1 2.1 0 0 1 3 3L8.2 18.4l-4.2 1.1 1.1-4.2z"/>'
        '<path d="m13.8 6.8 3 3"/>',
    ),
    "trash": (
        "action",
        '<path d="M4.5 6.5h15M9.5 6.5V4.8A1.3 1.3 0 0 1 10.8 3.5h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7"/>'
        '<path d="M6.5 6.5 7.4 19a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12.5M10 10.5v6M14 10.5v6"/>',
    ),
    "save": (
        "action",
        '<path d="M5 4h11l3 3v12a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 4 19V5.5A1.5 1.5 0 0 1 5.5 4z"/>'
        '<path d="M8 4v5h7V4M8 20.5v-6h8v6"/>',
    ),
    "play": (
        "action",
        '<path d="M7 5.2 19 12 7 18.8z"/>',
    ),
    "stop": (
        "action",
        '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    ),
    "format": (
        "action",
        '<path d="M4 6h16M7 10h13M7 14h10M4 18h14"/>',
    ),
    "wrap": (
        "action",
        '<path d="M4 6h16M4 12h12.5a3 3 0 0 1 0 6H12"/>'
        '<path d="m14.5 15.5-2.5 2.5 2.5 2.5M4 18h4"/>',
    ),
    "goto": (
        "action",
        '<path d="M5 6h4M5 12h4M5 18h4M13 8l4 4-4 4M11 12h6"/>',
    ),
    "diff": (
        "action",
        '<path d="M16 4h4v4M4 20 19.5 4.5M4 8V4h4M10 10 4.5 4.5M16 20h4v-4M14 14l5.5 5.5"/>',
    ),
    "filter": (
        "action",
        '<path d="M4 5.5h16l-6.2 7.2v5.3l-3.6-1.8v-3.5z"/>',
    ),
    "sort": (
        "action",
        '<path d="M4 7h10M4 12h7M4 17h4M17 6v12M14 15l3 3 3-3"/>',
    ),
    "clear": (
        "action",
        '<path d="m5 15.5 8.5-9a1.8 1.8 0 0 1 2.6 0l3.4 3.4a1.8 1.8 0 0 1 0 2.6L12 20H6.5L5 18.5a2 2 0 0 1 0-3z"/>'
        '<path d="M12 20h8M10.5 9.5l5.5 5.5"/>',
    ),
    "download": (
        "action",
        '<path d="M12 4.5v11M7.5 11.5 12 16l4.5-4.5M4.5 19.5h15"/>',
    ),
    "upload": (
        "action",
        '<path d="M12 15.5v-11M7.5 8.5 12 4l4.5 4.5M4.5 19.5h15"/>',
    ),
    "eye": (
        "action",
        '<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6S2.5 12 2.5 12z"/>'
        '<circle cx="12" cy="12" r="2.7"/>',
    ),
    "eye-off": (
        "action",
        '<path d="M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.4 3.4"/>'
        '<path d="M6.7 6.8C4.2 8.5 2.5 12 2.5 12S6 18 12 18c1.9 0 3.6-.5 5-1.4M9.9 5.3A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a16 16 0 0 1-2.5 3.4"/>',
    ),
    "bookmark": (
        "action",
        '<path d="M6.5 4.5h11A1.5 1.5 0 0 1 19 6v14.5l-7-4.2-7 4.2V6a1.5 1.5 0 0 1 1.5-1.5z"/>',
    ),
    "backspace": (
        "action",
        '<path d="M9.5 6h10A1.5 1.5 0 0 1 21 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-10L3.5 12z"/>'
        '<path d="m12.5 9.5 5 5M17.5 9.5l-5 5"/>',
    ),
    "update": (
        "action",
        '<path d="M4.5 12a7.5 7.5 0 0 1 13.2-4.8L19.5 9M19.5 4.5V9H15"/>'
        '<path d="M19.5 12a7.5 7.5 0 0 1-13.2 4.8L4.5 15M4.5 19.5V15H9"/>',
    ),

    # Security & System Tools
    "lock": (
        "security",
        '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/>'
        '<path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/>',
    ),
    "unlock": (
        "security",
        '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/>'
        '<path d="M8 10.5V7.8a4 4 0 0 1 7.6-1.7"/>',
    ),
    "shield": (
        "security",
        '<path d="M12 3.2 19 6v5.8c0 4.5-3 7.8-7 9.2-4-1.4-7-4.7-7-9.2V6z"/>'
        '<path d="m9.2 12.1 2 2 3.8-4"/>',
    ),
    "key": (
        "security",
        '<circle cx="8" cy="14.5" r="3.8"/>'
        '<path d="m10.8 11.7 8.7-8.7M16.5 6l2.5 2.5M14 8.5l2 2"/>',
    ),
    "calc": (
        "security",
        '<rect x="5" y="3" width="14" height="18" rx="2"/>'
        '<path d="M8.5 6.8h7v2.8h-7zM8.5 13h1M11.5 13h1M14.5 13h1M8.5 16.5h1M11.5 16.5h1M14.5 16.5h1"/>',
    ),
    "root": (
        "tools",
        '<path d="M5 9h14M5 15h14M9.5 4.5 7.5 19.5M16.5 4.5l-2 15"/>',
    ),
    "hash": (
        "tools",
        '<path d="M4.5 9h15M4.5 15h15M10 4 8 20M16 4l-2 20"/>',
    ),
    "disk": (
        "tools",
        '<rect x="3.5" y="4" width="17" height="16" rx="2"/>'
        '<path d="M3.5 11.5h9.5M13 4v16M13 14h7.5"/>',
    ),
    "duplicates": (
        "tools",
        '<rect x="4" y="5" width="10" height="12" rx="1.8"/>'
        '<rect x="10" y="7" width="10" height="12" rx="1.8"/>',
    ),
    "wifi": (
        "tools",
        '<path d="M3.5 9.2a12.5 12.5 0 0 1 17 0M6.8 12.6a7.8 7.8 0 0 1 10.4 0M10 16a3.2 3.2 0 0 1 4 0"/>'
        '<circle cx="12" cy="19" r="1" fill="currentColor" stroke="none"/>',
    ),
    "apps": (
        "tools",
        '<rect x="6.5" y="2.8" width="11" height="18.4" rx="2.2"/>'
        '<path d="M10.5 17.8h3"/>',
    ),
    "cpu": (
        "tools",
        '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5"/>'
        '<rect x="9.5" y="9.5" width="5" height="5" rx="0.6"/>'
        '<path d="M9.5 3.5v3M14.5 3.5v3M9.5 17.5v3M14.5 17.5v3M3.5 9.5h3M3.5 14.5h3M17.5 9.5h3M17.5 14.5h3"/>',
    ),
    "log": (
        "tools",
        '<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v11A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 5 5z"/>'
        '<path d="M7 9.5h3M12 9.5h5M7 13h7M7 16h4"/>',
    ),
    "rename": (
        "tools",
        '<path d="M4 17h4l1-3h6l1 3h4M9.8 11 12 5l2.2 6"/>'
        '<path d="M18 4v6M15.5 4h5M15.5 10h5"/>',
    ),
    "sync": (
        "tools",
        '<path d="M4.5 8.5h15l-3.5-3.5M19.5 15.5h-15l3.5 3.5"/>',
    ),
    "storage": (
        "tools",
        '<rect x="3.5" y="6" width="17" height="12" rx="2"/>'
        '<path d="M3.5 13.5h17"/>'
        '<circle cx="16.5" cy="15.8" r="0.9" fill="currentColor" stroke="none"/>',
    ),
    "home": (
        "tools",
        '<path d="M3.5 11.2 12 4l8.5 7.2V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19z"/>'
        '<path d="M9.5 20.5v-6h5v6"/>',
    ),
    "alert": (
        "status",
        '<path d="M12 4 20.5 19H3.5z"/>'
        '<path d="M12 10v4.2"/>'
        '<circle cx="12" cy="16.6" r="0.8" fill="currentColor" stroke="none"/>',
    ),
    "info": (
        "status",
        '<circle cx="12" cy="12" r="8.5"/>'
        '<path d="M12 11v5"/>'
        '<circle cx="12" cy="8" r="0.8" fill="currentColor" stroke="none"/>',
    ),
    "audio-on": (
        "theme",
        '<path d="M5 10h3.5L13 6v12l-4.5-4H5a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1z"/>'
        '<path d="M16 9.2a4.5 4.5 0 0 1 0 5.6M18.5 6.8a8 8 0 0 1 0 10.4"/>',
    ),
    "audio-off": (
        "theme",
        '<path d="M5 10h3.5L13 6v12l-4.5-4H5a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1z"/>'
        '<path d="m16.5 9.5 4 5M20.5 9.5l-4 5"/>',
    ),
    "theme": (
        "theme",
        '<circle cx="12" cy="12" r="8.5"/>'
        '<path d="M12 3.5v17a8.5 8.5 0 0 0 0-17z" fill="currentColor" fill-opacity="0.22" stroke="none"/>',
    ),
    "theme-vibe": (
        "theme",
        '<circle cx="12" cy="12" r="8.5"/>'
        '<path d="M6.5 14c2-3 4-4 5.5-2s3.5 1 5.5-2"/>',
    ),
    "theme-hacker": (
        "theme",
        '<rect x="3.5" y="4.5" width="17" height="15" rx="1.8"/>'
        '<path d="M7.5 8.5v7M12 8.5v4M12 15v.5M16.5 8.5v7"/>',
    ),
    "theme-halloween": (
        "theme",
        '<path d="M19.5 14.5A7.8 7.8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
    ),
    "theme-newyear": (
        "theme",
        '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>'
        '<path d="m9.5 5.2 2.5 2 2.5-2M9.5 18.8l2.5-2 2.5 2"/>',
    ),
    "theme-sakura": (
        "theme",
        '<circle cx="12" cy="12" r="2"/>'
        '<path d="M12 4.2c1.8 1.6 1.8 4.2 0 5.8-1.8-1.6-1.8-4.2 0-5.8z"/>'
        '<path d="M19.4 9.6c-1 2.2-3.4 3-5.6 1.8 1-2.2 3.4-3 5.6-1.8z"/>'
        '<path d="M16.6 18.3c-2.4-.2-3.9-2.2-3.4-4.6 2.4.2 3.9 2.2 3.4 4.6z"/>'
        '<path d="M7.4 18.3c-.5-2.4 1-4.4 3.4-4.6.5 2.4-1 4.4-3.4 4.6z"/>'
        '<path d="M4.6 9.6c2.2-1.2 4.6-.4 5.6 1.8-2.2 1.2-4.6.4-5.6-1.8z"/>',
    ),
    "theme-oled": (
        "theme",
        '<circle cx="12" cy="12" r="8"/>'
        '<circle cx="12" cy="12" r="3"/>',
    ),
    "spark": (
        "theme",
        '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
    ),
    "wind": (
        "theme",
        '<path d="M3.5 9h11a2.3 2.3 0 1 0-2.1-3.2M3.5 13h14.5a2.3 2.3 0 1 1-2.1 3.2M3.5 17h8"/>',
    ),
    "keyboard": (
        "theme",
        '<rect x="3" y="6" width="18" height="12" rx="2"/>'
        '<path d="M6.5 10h1M10 10h1M13.5 10h1M17 10h.5M7.5 14h9"/>',
    ),
    "pack": (
        "theme",
        '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/>'
        '<circle cx="16.75" cy="7.25" r="3.25"/>'
        '<path d="m7.25 13.5 3.5 6.5h-7z"/>'
        '<path d="M13.8 14.5h6M16.8 13.5v6.5"/>',
    ),
    "clock": (
        "theme",
        '<circle cx="12" cy="12" r="8.5"/>'
        '<path d="M12 7.5V12l3.2 2"/>',
    ),
    "brand": (
        "nav",
        '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.2l1.8 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>'
        '<path d="m8 11.2 2.2 2-2.2 2M12.2 15.2H16"/>',
    ),
}

COLOR_CHECK = re.compile(r'#[0-9a-fA-F]{3,8}\b|\brgb\s*\(|\bhsl\s*\(', re.I)


def make_svg(inner: str) -> str:
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" '
        'fill="none" stroke="currentColor" stroke-width="1.65" '
        'stroke-linecap="round" stroke-linejoin="round">'
        + inner
        + "</svg>\n"
    )


def build_pack() -> None:
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    for old in ICONS_DIR.glob("*.svg"):
        old.unlink()

    symbols = []
    manifest_items = []
    js_map = {}

    for name in sorted(ICONS.keys()):
        cat, inner = ICONS[name]
        if COLOR_CHECK.search(inner):
            raise ValueError(f"Color literal forbidden in icon '{name}': {inner}")
        (ICONS_DIR / f"{name}.svg").write_text(make_svg(inner), encoding="utf-8")
        symbols.append(f'  <symbol id="ic-{name}" viewBox="0 0 24 24">{inner}</symbol>')
        manifest_items.append({"name": name, "category": cat, "file": f"icons/{name}.svg"})
        js_map[name] = inner

    sprite = (
        '<svg xmlns="http://www.w3.org/2000/svg" style="display:none">\n'
        + "\n".join(symbols)
        + "\n</svg>\n"
    )
    (ICONS_DIR / "sprite.svg").write_text(sprite, encoding="utf-8")

    manifest = {**PACK_META, "count": len(manifest_items), "icons": manifest_items}
    (ICONS_DIR / "pack.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    js_content = (
        "/**\n"
        " * pspwlkMT — Generated Monochrome Button & File Icon Resource Pack.\n"
        f" * Pack: {PACK_META['name']} v{PACK_META['version']} ({len(js_map)} strictly colorless SVG icons).\n"
        " * Generated by build_iconpack.py — uses currentColor only.\n"
        " */\n"
        "(function (root) {\n"
        '  "use strict";\n\n'
        f"  const META = {json.dumps(PACK_META, ensure_ascii=False)};\n"
        f"  const CATEGORIES = {json.dumps({k: ICONS[k][0] for k in sorted(ICONS)}, ensure_ascii=False)};\n"
        f"  const PATHS = {json.dumps(js_map, ensure_ascii=False, separators=(',', ':'))};\n\n"
        "  function svg(name, size, extraClass) {\n"
        '    const key = PATHS[name] ? name : "file";\n'
        "    const sz = size ? Number(size) : 16;\n"
        '    const cls = extraClass ? ("ic " + extraClass) : "ic";\n'
        "    return ("
        '\'<svg class="\' + cls + \'" width="\' + sz + \'" height="\' + sz + \'" '
        'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" '
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">\' + PATHS[key] + "</svg>"'
        ");\n"
        "  }\n\n"
        "  function mountAll(container) {\n"
        "    const scope = container || document;\n"
        "    const nodes = scope.querySelectorAll(\"[data-ic]\");\n"
        "    for (let i = 0; i < nodes.length; i++) {\n"
        "      const el = nodes[i];\n"
        '      const name = el.getAttribute("data-ic");\n'
        '      const sz = Number(el.getAttribute("data-ic-size") || 16);\n'
        '      el.innerHTML = svg(name, sz, el.getAttribute("data-ic-cls") || "");\n'
        "    }\n"
        "  }\n\n"
        "  function list() {\n"
        "    return Object.keys(PATHS).map((name) => ({ name, category: CATEGORIES[name] || 'other' }));\n"
        "  }\n\n"
        "  root.PspwlkIcons = { META, PATHS, svg, mountAll, list };\n"
        '})(typeof window !== "undefined" ? window : globalThis);\n'
    )
    JS_OUT.write_text(js_content, encoding="utf-8")
    print(f"Generated {len(js_map)} colorless monochrome SVG icons in {ICONS_DIR.relative_to(ROOT)}/ and {JS_OUT.relative_to(ROOT)}")


def _write_png(path: Path, w: int, h: int, rgba: bytearray) -> None:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = w * 4
    for y in range(h):
        raw.append(0)
        raw.extend(rgba[y * stride : (y + 1) * stride])
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(bytes(raw), 9))
        + chunk(b"IEND", b"")
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(png)


def _dist_seg(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    if l2 == 0:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def _sdf_rrect(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    qx = abs(px - cx) - hw + r
    qy = abs(py - cy) - hh + r
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def render_mono_launcher(size: int, is_round: bool) -> bytearray:
    buf = bytearray(size * size * 4)
    s = float(size)
    # Minimalist folder outline segments in normalized [0..1] space
    folder_segs = [
        (0.24, 0.34, 0.43, 0.34),
        (0.43, 0.34, 0.49, 0.41),
        (0.49, 0.41, 0.76, 0.41),
        (0.76, 0.41, 0.76, 0.69),
        (0.76, 0.69, 0.24, 0.69),
        (0.24, 0.69, 0.24, 0.34),
        # >_ glyph inside folder
        (0.36, 0.50, 0.45, 0.56),
        (0.45, 0.56, 0.36, 0.62),
        (0.51, 0.62, 0.64, 0.62),
    ]
    stroke_r = 0.024
    aa = 1.15 / s

    for y in range(size):
        ny = (y + 0.5) / s
        for x in range(size):
            nx = (x + 0.5) / s
            if is_round:
                d_bg = math.hypot(nx - 0.5, ny - 0.5) - 0.46
            else:
                d_bg = _sdf_rrect(nx, ny, 0.5, 0.5, 0.44, 0.44, 0.12)
            a_bg = max(0.0, min(1.0, 0.5 - d_bg / aa))
            if a_bg <= 0.0:
                continue

            # Subtle monochrome matte-glass dark tone (strictly colorless grayscale)
            lum = 15.0 + (1.0 - ny) * 14.0
            # Soft diagonal glass highlight inside inner card
            d_card = _sdf_rrect(nx, ny, 0.5, 0.5, 0.38, 0.38, 0.09)
            if d_card < 0:
                lum += 10.0 * max(0.0, 1.0 - (nx + ny) * 0.72)
            # Crisp thin translucent card border
            card_ring = max(0.0, min(1.0, 1.0 - abs(d_card) / (0.008 + aa)))
            lum += card_ring * 36.0
            # Outer hairline border
            outer_ring = max(0.0, min(1.0, 1.0 - abs(d_bg + 0.004) / (0.007 + aa)))
            lum += outer_ring * 44.0

            # Crisp white vector folder + >_ stroke
            md = 99.0
            for ax, ay, bx, by in folder_segs:
                d = _dist_seg(nx, ny, ax, ay, bx, by)
                if d < md:
                    md = d
            a_fg = max(0.0, min(1.0, 0.5 - (md - stroke_r) / aa))
            val = int(max(0, min(255, round(lum * (1.0 - a_fg) + 242.0 * a_fg))))
            idx = (y * size + x) * 4
            buf[idx] = val
            buf[idx + 1] = val
            buf[idx + 2] = val
            buf[idx + 3] = int(round(a_bg * 255.0))
    return buf


def build_launchers() -> None:
    densities = {
        "mdpi": 48,
        "hdpi": 72,
        "xhdpi": 96,
        "xxhdpi": 144,
        "xxxhdpi": 192,
    }
    for dpi, px in densities.items():
        d = RES_DIR / f"mipmap-{dpi}"
        _write_png(d / "ic_launcher.png", px, px, render_mono_launcher(px, False))
        _write_png(d / "ic_launcher_round.png", px, px, render_mono_launcher(px, True))
    print("Regenerated 10 monochrome launcher PNGs (48..192 px).")


if __name__ == "__main__":
    build_pack()
    build_launchers()
