#!/usr/bin/env python3
"""
pspwlkMT — Local live preview server (serves Android WebView assets + db/ + pspwlkMT.apk).
Binds to 0.0.0.0 so Arena live preview proxy can reach it from any preview host.
"""
import http.server
import mimetypes
import os
import socketserver
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "android" / "app" / "src" / "main" / "assets"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8000

mimetypes.add_type("application/vnd.android.package-archive", ".apk")
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("text/css; charset=utf-8", ".css")
mimetypes.add_type("application/json; charset=utf-8", ".json")


class PreviewHandler(http.server.BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        sys.stdout.write("%s - %s\n" % (self.address_string(), fmt % args))
        sys.stdout.flush()

    def _resolve(self):
        raw = self.path.split("?", 1)[0].split("#", 1)[0]
        if raw == "/" or raw == "":
            return ASSETS / "index.html"
        rel = raw.lstrip("/")
        if rel == "pspwlkMT.apk":
            p = ROOT / "pspwlkMT.apk"
            return p if p.exists() else None
        if rel.startswith("db/"):
            p = (ROOT / rel).resolve()
            if str(p).startswith(str((ROOT / "db").resolve())) and p.is_file():
                return p
            return None
        p = (ASSETS / rel).resolve()
        if str(p).startswith(str(ASSETS.resolve())) and p.is_file():
            return p
        return None

    def _serve(self, head_only=False):
        p = self._resolve()
        if not p:
            self.send_response(404)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            if not head_only:
                self.wfile.write(b"Not found")
            return
        data = p.read_bytes()
        ctype, _ = mimetypes.guess_type(str(p))
        if not ctype:
            ctype = "application/octet-stream"
        if ctype.startswith("text/") and "charset=" not in ctype:
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        if not head_only:
            self.wfile.write(data)

    def do_GET(self):
        self._serve(False)

    def do_HEAD(self):
        self._serve(True)


class ReusableTCP(socketserver.ThreadingTCPServer):
    allow_reuse_address = True


if __name__ == "__main__":
    with ReusableTCP(("0.0.0.0", PORT), PreviewHandler) as httpd:
        print(f"pspwlkMT v1.1.0 live preview serving {ASSETS} on http://0.0.0.0:{PORT}", flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass
