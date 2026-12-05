#!/usr/bin/env python3
"""
pspwlkMT — In-App OTA Bundle & Manifest Builder.
Generates:
  - db/ota_bundle.json  (hot-reloadable UI/CSS/JS bundle verified by SHA-256)
  - db/version.json     (update manifest for both Hot OTA and full APK install)
"""
import datetime
import hashlib
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "android" / "app" / "src" / "main" / "assets"
DB_DIR = ROOT / "db"
APK_PATH = ROOT / "pspwlkMT.apk"

VERSION_NAME = "1.0.0"
VERSION_CODE = 1
MIN_NATIVE_VERSION_CODE = 1
REPO = "tndndnp-sudo/arenaaiai"
BRANCH = "arena/18f50696-arenaaiai"
CHANGELOG = (
    "v1.0.0: Релиз pspwlkMT — двухпанельный Root-проводник (su/Magisk/KernelSU/APatch), "
    "IDE на 22+ языка с офлайн-подсветкой/Live Preview/Run, 6 живых тем (Vibe Neon + Lo-Fi, "
    "Hacker Matrix + CRT, Halloween, Новый год + гирлянда/салют/таймер, Sakura, OLED), "
    "APK/AXML/DEX Inspector, SQLite Studio, HEX-редактор, Code/Folder Diff, Disk Treemap, "
    "Поиск дубликатов, Wi-Fi File Server, AES-256-GCM Сейф, маскировка «Калькулятор» и In-App OTA."
)

SCRIPT_ORDER = [
    "js/themes.js",
    "js/bridge.js",
    "js/syntax.js",
    "js/security.js",
    "js/tools_ui.js",
    "js/updater.js",
    "js/app.js",
]


def extract_app_root_inner(html: str) -> str:
    m = re.search(
        r'<div\s+id="appRoot">([\s\S]*?)</div>\s*<script\s+src="js/app_config\.js"',
        html,
    )
    if not m:
        raise RuntimeError("Could not locate <div id=\"appRoot\">...</div> in index.html")
    return m.group(1).strip()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def build() -> None:
    DB_DIR.mkdir(parents=True, exist_ok=True)
    html = (ASSETS / "index.html").read_text(encoding="utf-8")
    css = (ASSETS / "styles.css").read_text(encoding="utf-8")
    body_html = extract_app_root_inner(html)

    scripts = {}
    for rel in SCRIPT_ORDER:
        p = ASSETS / rel
        if not p.exists():
            raise FileNotFoundError(f"Missing asset script: {p}")
        scripts[rel] = p.read_text(encoding="utf-8")

    now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    bundle = {
        "schema": 1,
        "app": "pspwlkMT",
        "version": VERSION_NAME,
        "versionCode": VERSION_CODE,
        "builtAt": now_iso,
        "css": css,
        "bodyHtml": body_html,
        "scriptOrder": SCRIPT_ORDER,
        "scripts": scripts,
    }
    bundle_raw = json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    bundle_path = DB_DIR / "ota_bundle.json"
    bundle_path.write_bytes(bundle_raw)
    bundle_sha = sha256_bytes(bundle_raw)

    apk_sha = ""
    apk_size = 0
    if APK_PATH.exists():
        apk_bytes = APK_PATH.read_bytes()
        apk_size = len(apk_bytes)
        apk_sha = sha256_bytes(apk_bytes)

    manifest = {
        "schema": 1,
        "app": "pspwlkMT",
        "package": "com.pspwlk.mt",
        "latest_version_name": VERSION_NAME,
        "latest_version_code": VERSION_CODE,
        "min_native_version_code": MIN_NATIVE_VERSION_CODE,
        "repo": REPO,
        "branch": BRANCH,
        "built_at": now_iso,
        "changelog": CHANGELOG,
        "ota_path": "db/ota_bundle.json",
        "ota_size": len(bundle_raw),
        "ota_sha256": bundle_sha,
        "apk_path": "pspwlkMT.apk",
        "apk_size": apk_size,
        "apk_sha256": apk_sha,
    }
    (DB_DIR / "version.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Built db/ota_bundle.json: {len(bundle_raw) / 1024:.1f} KB (sha256={bundle_sha[:16]}...)")
    print(
        f"Built db/version.json: v{VERSION_NAME} (code={VERSION_CODE}, min_native={MIN_NATIVE_VERSION_CODE}, "
        f"apk={'present ' + str(apk_size) + ' B' if apk_size else 'pending CI'})"
    )


if __name__ == "__main__":
    build()
