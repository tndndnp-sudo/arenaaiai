#!/usr/bin/env python3
"""
Lightweight local HTTP preview server for illsuion gpt v2.3.0.
- Serves android/app/src/main/assets/ on 0.0.0.0:8000
- Supports ?admin=1 preview mode overlaying android/app/src/admin/assets/ (lock screen + DB editor)
- Injects preview-only download buttons for illsuion-gpt.apk (User) & illsuion-gpt-admin.apk (Admin)
- Serves /db/knowledge_base.json as a same-origin fallback during local preview
- Exposes SSRF-safe HTTPS-only GET /api/fetch?url=... and POST /api/llm for desktop browser previews
  (inside the Android APKs, WebView fetches HTTPS directly without any proxy).
"""

import http.server
import ipaddress
import json
import os
import socket
import socketserver
import sys
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit

ROOT = Path(__file__).resolve().parent
ASSETS_DIR = ROOT / "android" / "app" / "src" / "main" / "assets"
ADMIN_ASSETS_DIR = ROOT / "android" / "app" / "src" / "admin" / "assets"
USER_APK_PATH = ROOT / "illsuion-gpt.apk"
ADMIN_APK_PATH = ROOT / "illsuion-gpt-admin.apk"
CLOUD_DB_PATH = ROOT / "db" / "knowledge_base.json"
VERSION_JSON_PATH = ROOT / "db" / "version.json"
OTA_USER_PATH = ROOT / "db" / "ota_bundle_user.json"
OTA_ADMIN_PATH = ROOT / "db" / "ota_bundle_admin.json"

PORT = int(os.environ.get("PORT", sys.argv[1] if len(sys.argv) > 1 else "8000"))
MAX_PROXY_BYTES = 1200 * 1024
PROXY_TIMEOUT = 11

PREVIEW_CSS = """<style>
.apk-dl-wrap{display:inline-flex;align-items:center;gap:5px}
.apk-dl-btn{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:999px;background:#d45526;color:#fff;font-size:12px;font-weight:600;text-decoration:none;white-space:nowrap;box-shadow:0 1px 3px rgba(212,85,38,.28);transition:background .15s,transform .1s}
.apk-dl-btn:hover{background:#be471c}
.apk-dl-btn:active{transform:scale(.97)}
.apk-dl-btn-adm{background:#24201d;box-shadow:0 1px 3px rgba(0,0,0,.28)}
.apk-dl-btn-adm:hover{background:#3a332e}
.apk-dl-btn svg{flex-shrink:0}
@media (max-width:680px){.apk-dl-size{display:none}}
@media (max-width:460px){.apk-dl-btn{padding:5px 8px;font-size:11px}}
</style>
"""


def _is_safe_public_https(raw_url: str) -> tuple[bool, str]:
    try:
        u = urlsplit(raw_url.strip())
    except Exception:
        return False, "invalid url"
    if u.scheme != "https" or not u.hostname:
        return False, "only https urls allowed"
    if u.username or u.password:
        return False, "credentials in url forbidden"
    port = u.port or 443
    if port not in (443, 8443):
        return False, "only port 443 allowed"
    host = u.hostname.lower().rstrip(".")
    if host in ("localhost", "localhost.localdomain") or host.endswith(".local") or host.endswith(".internal"):
        return False, "local host forbidden"
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as e:
        return False, f"dns error: {e}"
    if not infos:
        return False, "no dns result"
    for info in infos:
        ip_str = info[4][0].split("%")[0]
        ip = ipaddress.ip_address(ip_str)
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            return False, "non-public ip forbidden"
    return True, u.geturl()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_OPENER = urllib.request.build_opener(_NoRedirect())


def _safe_fetch_https(start_url: str) -> tuple[int, str, bytes]:
    url = start_url
    for _ in range(4):
        ok, info = _is_safe_public_https(url)
        if not ok:
            raise ValueError(info)
        req = urllib.request.Request(
            info,
            method="GET",
            headers={
                "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 IllsuionGPT/2.0",
                "Accept": "text/html,application/json,text/markdown,text/plain;q=0.9,*/*;q=0.5",
                "Accept-Language": "ru-RU,ru;q=0.9,en-US;q=0.7,en;q=0.6",
            },
        )
        try:
            with _OPENER.open(req, timeout=PROXY_TIMEOUT) as resp:
                ctype = resp.headers.get("Content-Type", "text/plain; charset=utf-8")
                data = resp.read(MAX_PROXY_BYTES)
                return resp.status, ctype, data
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308):
                loc = e.headers.get("Location")
                if not loc:
                    raise
                url = urljoin(info, loc)
                continue
            return e.code, "text/plain; charset=utf-8", f"Upstream HTTP {e.code}".encode("utf-8")
    raise ValueError("too many redirects")


ALLOWED_LLM_HEADERS = {"content-type", "accept", "authorization", "http-referer", "x-title"}
MAX_LLM_REQ_BYTES = 512 * 1024


def _safe_post_llm(target_url: str, req_headers: dict, body_bytes: bytes) -> tuple[int, str, bytes]:
    ok, info = _is_safe_public_https(target_url)
    if not ok:
        raise ValueError(info)
    safe_headers = {
        "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 IllsuionGPT/2.2",
        "Content-Type": "application/json",
    }
    if isinstance(req_headers, dict):
        for k, v in req_headers.items():
            kl = str(k).lower().strip()
            if kl in ALLOWED_LLM_HEADERS and isinstance(v, str) and "\r" not in v and "\n" not in v:
                safe_headers[str(k).strip()] = v[:2048]
    req = urllib.request.Request(info, data=body_bytes, method="POST", headers=safe_headers)
    try:
        with _OPENER.open(req, timeout=45) as resp:
            ctype = resp.headers.get("Content-Type", "application/json; charset=utf-8")
            data = resp.read(MAX_PROXY_BYTES)
            return resp.status, ctype, data
    except urllib.error.HTTPError as e:
        err_body = b""
        try:
            err_body = e.read(65536)
        except Exception:
            pass
        return e.code, "application/json; charset=utf-8", err_body or f"Upstream HTTP {e.code}".encode("utf-8")


def _build_preview_html(is_admin: bool = False) -> bytes:
    html = (ASSETS_DIR / "index.html").read_text(encoding="utf-8")
    if is_admin:
        html = html.replace(
            '<script src="js/app_config.js"></script>',
            '<script src="js/app_config.js?admin=1"></script>',
            1,
        )

    dl_icon = (
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
        'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>'
        '<polyline points="7 10 12 15 17 10"/>'
        '<line x1="12" y1="15" x2="12" y2="3"/></svg>'
    )
    buttons = []
    if USER_APK_PATH.exists():
        mb = USER_APK_PATH.stat().st_size / (1024 * 1024)
        buttons.append(
            f'<a class="apk-dl-btn" href="illsuion-gpt.apk" download="illsuion-gpt.apk" '
            f'title="Скачать illsuion gpt APK для пользователей (v2.7.0)">'
            f'{dl_icon}<span>APK</span><span class="apk-dl-size">· {mb:.2f} МБ</span></a>'
        )
    if ADMIN_APK_PATH.exists():
        mb_a = ADMIN_APK_PATH.stat().st_size / (1024 * 1024)
        buttons.append(
            f'<a class="apk-dl-btn apk-dl-btn-adm" href="illsuion-gpt-admin.apk" download="illsuion-gpt-admin.apk" '
            f'title="Скачать illsuion gpt Admin APK (с паролем и редактором базы GitHub)">'
            f'{dl_icon}<span>Admin APK</span><span class="apk-dl-size">· {mb_a:.2f} МБ</span></a>'
        )
    if buttons:
        wrap = '<div class="apk-dl-wrap">' + "".join(buttons) + "</div>\n          "
        html = html.replace("</head>", PREVIEW_CSS + "</head>", 1)
        html = html.replace('<button id="btnNetToggle"', wrap + '<button id="btnNetToggle"', 1)
    return html.encode("utf-8")


class IllsuionHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ASSETS_DIR), **kwargs)

    def _serve_file(self, path: Path, content_type: str, download_name: str | None = None, head_only: bool = False):
        if not path.exists():
            self.send_error(404, f"{path.name} not found")
            return
        size = path.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        if download_name:
            self.send_header("Content-Disposition", f'attachment; filename="{download_name}"')
        self.send_header("Content-Length", str(size))
        self.end_headers()
        if not head_only:
            with path.open("rb") as f:
                while chunk := f.read(65536):
                    self.wfile.write(chunk)

    def _serve_index(self, query_str: str, head_only: bool = False):
        params = parse_qs(query_str)
        is_admin = (params.get("admin") or ["0"])[0] in ("1", "true", "yes")
        body = _build_preview_html(is_admin=is_admin)
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if not head_only:
            self.wfile.write(body)

    def _serve_proxy(self, query_str: str):
        params = parse_qs(query_str)
        target = (params.get("url") or [""])[0].strip()
        if not target:
            self.send_error(400, "missing url parameter")
            return
        try:
            code, ctype, data = _safe_fetch_https(target)
        except ValueError as e:
            msg = f"Blocked: {e}".encode("utf-8")
            self.send_response(403)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        except Exception as e:
            msg = f"Fetch failed: {e}".encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return

        self.send_response(code)
        safe_ct = "application/json; charset=utf-8" if "json" in ctype.lower() else "text/plain; charset=utf-8"
        self.send_header("Content-Type", safe_ct)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _route(self, head_only: bool) -> bool:
        parts = urlsplit(self.path)
        p = parts.path
        if p in ("/illsuion-gpt.apk", "/download/illsuion-gpt.apk"):
            self._serve_file(USER_APK_PATH, "application/vnd.android.package-archive", "illsuion-gpt.apk", head_only)
            return True
        if p in ("/illsuion-gpt-admin.apk", "/download/illsuion-gpt-admin.apk"):
            self._serve_file(ADMIN_APK_PATH, "application/vnd.android.package-archive", "illsuion-gpt-admin.apk", head_only)
            return True
        if p == "/db/knowledge_base.json":
            self._serve_file(CLOUD_DB_PATH, "application/json; charset=utf-8", None, head_only)
            return True
        if p == "/db/version.json":
            self._serve_file(VERSION_JSON_PATH, "application/json; charset=utf-8", None, head_only)
            return True
        if p == "/db/ota_bundle_user.json":
            self._serve_file(OTA_USER_PATH, "application/json; charset=utf-8", None, head_only)
            return True
        if p == "/db/ota_bundle_admin.json":
            self._serve_file(OTA_ADMIN_PATH, "application/json; charset=utf-8", None, head_only)
            return True
        if p == "/js/app_config.js":
            params = parse_qs(parts.query)
            if (params.get("admin") or ["0"])[0] in ("1", "true", "yes"):
                self._serve_file(ADMIN_ASSETS_DIR / "js" / "app_config.js", "application/javascript; charset=utf-8", None, head_only)
                return True
        if p == "/js/admin.js":
            self._serve_file(ADMIN_ASSETS_DIR / "js" / "admin.js", "application/javascript; charset=utf-8", None, head_only)
            return True
        if p == "/api/fetch" and not head_only:
            self._serve_proxy(parts.query)
            return True
        if p in ("/", "/index.html"):
            self._serve_index(parts.query, head_only=head_only)
            return True
        return False

    def _serve_llm_proxy(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_error(400, "invalid content-length")
            return
        if length <= 0 or length > MAX_LLM_REQ_BYTES:
            self.send_error(413, "payload too large or empty")
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            target = str(payload.get("url") or "").strip()
            headers = payload.get("headers") or {}
            raw_body = payload.get("body", "{}")
            body_bytes = raw_body.encode("utf-8") if isinstance(raw_body, str) else json.dumps(raw_body).encode("utf-8")
        except Exception as e:
            self.send_error(400, f"bad json: {e}")
            return
        try:
            code, ctype, data = _safe_post_llm(target, headers, body_bytes)
        except ValueError as e:
            msg = json.dumps({"error": {"message": f"Blocked: {e}"}}).encode("utf-8")
            self.send_response(403)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return
        except Exception as e:
            msg = json.dumps({"error": {"message": f"Upstream failed: {e}"}}).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(msg)))
            self.end_headers()
            self.wfile.write(msg)
            return

        self.send_response(code)
        cl = ctype.lower()
        safe_ct = "text/plain; charset=utf-8" if "event-stream" in cl else ("application/json; charset=utf-8" if "json" in cl else "text/plain; charset=utf-8")
        self.send_header("Content-Type", safe_ct)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        parts = urlsplit(self.path)
        if parts.path == "/api/llm":
            self._serve_llm_proxy()
            return
        self.send_error(404, "not found")

    def do_HEAD(self):
        if not self._route(head_only=True):
            super().do_HEAD()

    def do_GET(self):
        if not self._route(head_only=False):
            super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class ThreadingHTTPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    with ThreadingHTTPServer(("0.0.0.0", PORT), IllsuionHandler) as httpd:
        print(f"illsuion gpt v2.7.0 preview serving {ASSETS_DIR} on http://0.0.0.0:{PORT}", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
