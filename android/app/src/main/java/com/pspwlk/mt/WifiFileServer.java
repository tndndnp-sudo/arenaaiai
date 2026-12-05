package com.pspwlk.mt;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.Locale;

/**
 * Built-in local Wi-Fi HTTP File Server (browse, download, upload from PC/iPhone browser)
 * with optional PIN query/cookie auth and strict canonical path confinement.
 */
public final class WifiFileServer {

    private static volatile ServerSocket serverSocket;
    private static volatile Thread acceptThread;
    private static volatile String rootDir = "/storage/emulated/0";
    private static volatile int listenPort = 8787;
    private static volatile String authPin = "";
    private static volatile boolean running = false;

    private WifiFileServer() {}

    public static synchronized JSONObject start(String dir, int port, String pin) throws Exception {
        stop();
        File root = new File(dir != null && !dir.isEmpty() ? dir : "/storage/emulated/0");
        if (!root.exists() || !root.isDirectory()) {
            throw new Exception("Папка не существует: " + root.getAbsolutePath());
        }
        int p = (port >= 1024 && port <= 65535) ? port : 8787;
        serverSocket = new ServerSocket(p);
        rootDir = root.getCanonicalPath();
        listenPort = p;
        authPin = pin != null ? pin.trim() : "";
        running = true;

        final ServerSocket ss = serverSocket;
        acceptThread = new Thread(() -> {
            while (running && !ss.isClosed()) {
                try {
                    Socket sock = ss.accept();
                    new Thread(() -> handleClient(sock), "wifi-req").start();
                } catch (Throwable ignored) {}
            }
        }, "wifi-srv");
        acceptThread.start();
        return getStatus();
    }

    public static synchronized JSONObject stop() {
        running = false;
        if (serverSocket != null) {
            try { serverSocket.close(); } catch (Throwable ignored) {}
            serverSocket = null;
        }
        if (acceptThread != null) {
            acceptThread.interrupt();
            acceptThread = null;
        }
        try {
            return getStatus();
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public static JSONObject getStatus() throws Exception {
        JSONObject o = new JSONObject();
        o.put("ok", true);
        o.put("running", running);
        o.put("port", listenPort);
        o.put("root", rootDir);
        o.put("hasPin", authPin != null && !authPin.isEmpty());
        String ip = findLocalIp();
        o.put("ip", ip);
        o.put("url", running ? ("http://" + ip + ":" + listenPort + "/") : "");
        return o;
    }

    private static void handleClient(Socket sock) {
        try {
            sock.setSoTimeout(30000);
            BufferedInputStream in = new BufferedInputStream(sock.getInputStream());
            OutputStream out = sock.getOutputStream();

            String reqLine = readLine(in);
            if (reqLine == null || reqLine.isEmpty()) return;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) return;
            String method = parts[0].toUpperCase(Locale.US);
            String fullPath = parts[1];

            long contentLen = 0;
            String hdrPin = "";
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                int col = line.indexOf(':');
                if (col > 0) {
                    String k = line.substring(0, col).trim().toLowerCase(Locale.US);
                    String v = line.substring(col + 1).trim();
                    if (k.equals("content-length")) {
                        try { contentLen = Long.parseLong(v); } catch (Throwable ignored) {}
                    } else if (k.equals("x-pin")) {
                        hdrPin = v;
                    } else if (k.equals("cookie") && v.contains("pmt_pin=")) {
                        for (String c : v.split(";")) {
                            c = c.trim();
                            if (c.startsWith("pmt_pin=")) hdrPin = c.substring(8);
                        }
                    }
                }
            }

            String pathPart = fullPath;
            String query = "";
            int qIdx = fullPath.indexOf('?');
            if (qIdx >= 0) {
                pathPart = fullPath.substring(0, qIdx);
                query = fullPath.substring(qIdx + 1);
            }
            String qPin = getQueryParam(query, "pin");
            boolean setCookie = false;
            if (!authPin.isEmpty()) {
                if (authPin.equals(qPin)) {
                    setCookie = true;
                } else if (!authPin.equals(hdrPin)) {
                    sendHtml(out, 401, "<!doctype html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
                        + "<title>pspwlkMT Wi-Fi Lock</title><style>body{background:#090b14;color:#e5e7eb;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}"
                        + "form{background:#121629;padding:24px;border-radius:16px;border:1px solid #22d3ee55;text-align:center}input,button{padding:10px 14px;border-radius:10px;border:1px solid #334155;background:#090b14;color:#fff;margin:6px}button{background:#a855f7;border:0;font-weight:700;cursor:pointer}</style></head>"
                        + "<body><form method=GET><h2>🔒 pspwlkMT Wi-Fi</h2><input name=pin type=password placeholder='PIN' autofocus><br><button>Войти</button></form></body></html>", false);
                    return;
                }
            }

            String rel = URLDecoder.decode(pathPart, "UTF-8");
            if (rel.startsWith("/")) rel = rel.substring(1);

            if (method.equals("PUT") && pathPart.startsWith("/upload/")) {
                String upRel = URLDecoder.decode(pathPart.substring(8), "UTF-8");
                File target = resolveSafe(upRel);
                if (target == null) { sendText(out, 403, "Forbidden"); return; }
                File p = target.getParentFile();
                if (p != null && !p.exists()) p.mkdirs();
                try (FileOutputStream fos = new FileOutputStream(target)) {
                    byte[] buf = new byte[16384];
                    long rem = contentLen;
                    while (rem > 0) {
                        int n = in.read(buf, 0, (int) Math.min(buf.length, rem));
                        if (n == -1) break;
                        fos.write(buf, 0, n);
                        rem -= n;
                    }
                }
                sendText(out, 200, "Uploaded: " + target.getName());
                return;
            }

            File target = resolveSafe(rel);
            if (target == null || !target.exists()) {
                sendText(out, 404, "Not found");
                return;
            }
            if (target.isDirectory()) {
                sendDirHtml(out, target, rel, setCookie);
            } else {
                sendFile(out, target);
            }
        } catch (Throwable ignored) {
        } finally {
            try { sock.close(); } catch (Throwable ignored) {}
        }
    }

    private static File resolveSafe(String rel) throws Exception {
        File root = new File(rootDir);
        File f = rel.isEmpty() ? root : new File(root, rel);
        String cRoot = root.getCanonicalPath();
        String cFile = f.getCanonicalPath();
        if (cFile.equals(cRoot) || cFile.startsWith(cRoot + File.separator)) {
            return f;
        }
        return null;
    }

    private static void sendDirHtml(OutputStream out, File dir, String rel, boolean setCookie) throws Exception {
        File[] list = dir.listFiles();
        if (list == null) list = new File[0];
        Arrays.sort(list, (a, b) -> {
            if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
            return a.getName().compareToIgnoreCase(b.getName());
        });
        StringBuilder sb = new StringBuilder();
        sb.append("<!doctype html><html><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>")
          .append("<title>pspwlkMT — /").append(esc(rel)).append("</title>")
          .append("<style>body{background:#090b14;color:#e5e7eb;font-family:system-ui,sans-serif;max-width:920px;margin:0 auto;padding:16px}")
          .append("h1{font-size:18px;background:linear-gradient(90deg,#22d3ee,#a855f7);-webkit-background-clip:text;color:transparent}")
          .append(".up{display:flex;gap:8px;margin:12px 0;padding:12px;background:#121629;border:1px solid #22d3ee44;border-radius:12px;align-items:center;flex-wrap:wrap}")
          .append("button{background:#a855f7;color:#fff;border:0;padding:8px 14px;border-radius:8px;font-weight:600;cursor:pointer}")
          .append("a{color:#67e8f9;text-decoration:none}table{width:100%;border-collapse:collapse}td{padding:8px;border-bottom:1px solid #1e293b;font-size:14px}")
          .append("tr:hover{background:#111827}</style></head><body>")
          .append("<h1>📡 pspwlkMT Wi-Fi · /").append(esc(rel)).append("</h1>")
          .append("<div class=up><input id=f type=file multiple><button onclick='go()'>⬆ Загрузить сюда</button><span id=s></span></div>")
          .append("<table>");
        if (!rel.isEmpty()) {
            int sl = rel.lastIndexOf('/');
            String parent = sl > 0 ? rel.substring(0, sl) : "";
            sb.append("<tr><td><a href='/").append(encodePath(parent)).append("'>📁 ..</a></td><td></td></tr>");
        }
        for (File c : list) {
            String childRel = rel.isEmpty() ? c.getName() : (rel + "/" + c.getName());
            String icon = c.isDirectory() ? "📁 " : "📄 ";
            String sz = c.isDirectory() ? "DIR" : humanSize(c.length());
            sb.append("<tr><td><a href='/").append(encodePath(childRel)).append("'>").append(icon).append(esc(c.getName()))
              .append("</a></td><td style='text-align:right;color:#94a3b8;font-family:monospace'>").append(sz).append("</td></tr>");
        }
        sb.append("</table><script>const base='").append(esc(rel)).append("';async function go(){const inp=document.getElementById('f');const st=document.getElementById('s');"
          + "for(const f of inp.files){st.textContent='Uploading '+f.name+'…';const p=(base?base+'/':'')+f.name;"
          + "await fetch('/upload/'+encodeURIComponent(p).replace(/%2F/g,'/'),{method:'PUT',body:f});}location.reload();}</script></body></html>");
        sendHtml(out, 200, sb.toString(), setCookie);
    }

    private static void sendFile(OutputStream out, File f) throws Exception {
        String name = f.getName().replace("\"", "");
        String hdr = "HTTP/1.1 200 OK\r\n"
                + "Content-Type: application/octet-stream\r\n"
                + "Content-Length: " + f.length() + "\r\n"
                + "Content-Disposition: attachment; filename=\"" + name + "\"\r\n"
                + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.UTF_8));
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = fis.read(buf)) != -1) out.write(buf, 0, n);
        }
        out.flush();
    }

    private static void sendHtml(OutputStream out, int code, String html, boolean setCookie) throws Exception {
        byte[] body = html.getBytes(StandardCharsets.UTF_8);
        StringBuilder hdr = new StringBuilder();
        hdr.append("HTTP/1.1 ").append(code).append(" OK\r\n")
           .append("Content-Type: text/html; charset=utf-8\r\n")
           .append("Content-Length: ").append(body.length).append("\r\n");
        if (setCookie && !authPin.isEmpty()) {
            hdr.append("Set-Cookie: pmt_pin=").append(authPin).append("; Path=/; HttpOnly\r\n");
        }
        hdr.append("Connection: close\r\n\r\n");
        out.write(hdr.toString().getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    private static void sendText(OutputStream out, int code, String txt) throws Exception {
        byte[] body = txt.getBytes(StandardCharsets.UTF_8);
        String hdr = "HTTP/1.1 " + code + " OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: "
                + body.length + "\r\nConnection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.UTF_8));
        out.write(body);
        out.flush();
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') bos.write(b);
            if (bos.size() > 8192) break;
        }
        if (b == -1 && bos.size() == 0) return null;
        return bos.toString("UTF-8");
    }

    private static String getQueryParam(String q, String key) {
        if (q == null || q.isEmpty()) return "";
        for (String pair : q.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && pair.substring(0, eq).equals(key)) {
                try { return URLDecoder.decode(pair.substring(eq + 1), "UTF-8"); } catch (Throwable ignored) {}
            }
        }
        return "";
    }

    private static String encodePath(String p) throws Exception {
        return URLEncoder.encode(p, "UTF-8").replace("+", "%20").replace("%2F", "/");
    }

    private static String esc(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;");
    }

    private static String humanSize(long b) {
        if (b >= 1073741824L) return String.format(Locale.US, "%.2f GB", b / 1073741824.0);
        if (b >= 1048576L) return String.format(Locale.US, "%.2f MB", b / 1048576.0);
        if (b >= 1024L) return String.format(Locale.US, "%.1f KB", b / 1024.0);
        return b + " B";
    }

    private static String findLocalIp() {
        try {
            Enumeration<NetworkInterface> nics = NetworkInterface.getNetworkInterfaces();
            while (nics.hasMoreElements()) {
                NetworkInterface ni = nics.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress()) {
                        return a.getHostAddress();
                    }
                }
            }
        } catch (Throwable ignored) {}
        return "127.0.0.1";
    }
}
