#!/usr/bin/env python3
"""
Lightweight local HTTP preview server for Iskra Local AI.
- Serves android/app/src/main/assets/ on 0.0.0.0:8000
- Injects a preview-only "Скачать APK" button into index.html (leaving the APK assets untouched)
- Exposes /iskra-ai.apk for direct download
- Exposes SSRF-safe HTTPS-only /api/fetch?url=... so desktop browser previews can read non-CORS sites
  (inside the Android APK, WebView fetches HTTPS directly without any proxy).
"""

import http.server
import ipaddress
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
APK_PATH = ROOT / "iskra-ai.apk"
PORT = int(os.environ.get("PORT", sys.argv[1] if len(sys.argv) > 1 else "8000"))
MAX_PROXY_BYTES = 1200 * 1024
PROXY_TIMEOUT = 11

PREVIEW_CSS = """<style>
.apk-dl-btn{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;border-radius:999px;background:#d45526;color:#fff;font-size:12.5px;font-weight:600;text-decoration:none;white-space:nowrap;box-shadow:0 1px 3px rgba(212,85,38,.28);transition:background .15s,transform .1s}
.apk-dl-btn:hover{background:#be471c}
.apk-dl-btn:active{transform:scale(.97)}
.apk-dl-btn svg{flex-shrink:0}
@media (max-width:560px){.apk-dl-size{display:none}}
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
                "User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 IskraLocalAI/1.1",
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


def _build_preview_html() -> bytes:
    html = (ASSETS_DIR / "index.html").read_text(encoding="utf-8")
    if APK_PATH.exists():
        mb = APK_PATH.stat().st_size / (1024 * 1024)
        btn = (
            '<a class="apk-dl-btn" href="iskra-ai.apk" download="iskra-ai.apk" '
            'title="Скачать подписанный Android APK v1.1 (с доступом в интернет и /Learn_how)">'
            '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" '
            'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">'
            '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>'
            '<polyline points="7 10 12 15 17 10"/>'
            '<line x1="12" y1="15" x2="12" y2="3"/></svg>'
            f'<span>Скачать APK</span><span class="apk-dl-size">· {mb:.2f} МБ</span></a>\n          '
        )
        html = html.replace("</head>", PREVIEW_CSS + "</head>", 1)
        html = html.replace('<button id="btnNetToggle"', btn + '<button id="btnNetToggle"', 1)
    return html.encode("utf-8")


class IskraHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ASSETS_DIR), **kwargs)

    def _serve_apk(self, head_only: bool = False):
        if not APK_PATH.exists():
            self.send_error(404, "iskra-ai.apk not found")
            return
        size = APK_PATH.stat().st_size
        self.send_response(200)
        self.send_header("Content-Type", "application/vnd.android.package-archive")
        self.send_header("Content-Disposition", 'attachment; filename="iskra-ai.apk"')
        self.send_header("Content-Length", str(size))
        self.end_headers()
        if not head_only:
            with APK_PATH.open("rb") as f:
                while chunk := f.read(65536):
                    self.wfile.write(chunk)

    def _serve_index(self, head_only: bool = False):
        body = _build_preview_html()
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

        # Never execute proxied HTML directly if someone visits /api/fetch in a browser tab
        self.send_response(code)
        safe_ct = "application/json; charset=utf-8" if "json" in ctype.lower() else "text/plain; charset=utf-8"
        self.send_header("Content-Type", safe_ct)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_HEAD(self):
        parts = urlsplit(self.path)
        if parts.path in ("/iskra-ai.apk", "/download/iskra-ai.apk"):
            self._serve_apk(head_only=True)
            return
        if parts.path in ("/", "/index.html"):
            self._serve_index(head_only=True)
            return
        super().do_HEAD()

    def do_GET(self):
        parts = urlsplit(self.path)
        if parts.path in ("/iskra-ai.apk", "/download/iskra-ai.apk"):
            self._serve_apk(head_only=False)
            return
        if parts.path == "/api/fetch":
            self._serve_proxy(parts.query)
            return
        if parts.path in ("/", "/index.html"):
            self._serve_index(head_only=False)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class ThreadingHTTPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    with ThreadingHTTPServer(("0.0.0.0", PORT), IskraHandler) as httpd:
        print(f"Iskra Local AI preview serving {ASSETS_DIR} on http://0.0.0.0:{PORT}", flush=True)
        httpd.serve_forever()


if __name__ == "__main__":
    main()
