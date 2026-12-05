package com.pspwlk.mt;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Environment;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.util.Base64;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Unified async + sync JavaScript bridge exposed as `window.PspwlkNative`.
 * All heavy I/O, root commands, crypto, SQLite & APK inspection run on a background thread pool.
 */
public final class NativeBridge {

    private static final String PREFS_NAME = "pspwlk_mt_prefs";
    private final MainActivity activity;
    private final ExecutorService pool = Executors.newFixedThreadPool(4);
    private final SharedPreferences prefs;

    public NativeBridge(MainActivity activity) {
        this.activity = activity;
        this.prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        OtaInstaller.setListener((stage, pct, message) -> {
            try {
                JSONObject o = new JSONObject();
                o.put("stage", stage);
                o.put("pct", pct);
                o.put("message", message);
                activity.emitJsEvent("otaProgress", o.toString());
            } catch (Throwable ignored) {}
        });
    }

    public void shutdown() {
        WifiFileServer.stop();
        pool.shutdownNow();
    }

    @JavascriptInterface
    public String getEnvInfo() {
        try {
            JSONObject o = new JSONObject();
            o.put("native", true);
            o.put("versionName", activity.getVersionNameSafe());
            o.put("versionCode", activity.getVersionCodeSafe());
            o.put("packageName", activity.getPackageName());
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("device", Build.MANUFACTURER + " " + Build.MODEL);
            o.put("storageGranted", activity.hasStoragePermission());
            o.put("rootGranted", RootShell.isRootCached());
            o.put("hasSuBinary", RootShell.hasSuBinary());
            o.put("suInfo", RootShell.getSuInfo());
            o.put("sdcard", Environment.getExternalStorageDirectory().getAbsolutePath());
            return o.toString();
        } catch (Throwable t) {
            return "{\"native\":true}";
        }
    }

    @JavascriptInterface
    public void setSystemBars(String bgHex, boolean lightIcons) {
        activity.applySystemBars(bgHex, lightIcons);
    }

    @JavascriptInterface
    public void setScreenSecure(boolean secure) {
        prefs.edit().putBoolean("flag_secure", secure).apply();
        activity.applyFlagSecure(secure);
    }

    @JavascriptInterface
    public void requestStoragePermission() {
        activity.requestAllFilesPermission();
    }

    @JavascriptInterface
    @SuppressWarnings("deprecation")
    public void haptic(int ms) {
        try {
            Vibrator v = (Vibrator) activity.getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            int dur = Math.max(5, Math.min(ms, 80));
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                v.vibrate(VibrationEffect.createOneShot(dur, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(dur);
            }
        } catch (Throwable ignored) {}
    }

    @JavascriptInterface
    public void copyText(String text) {
        activity.runOnUiThread(() -> {
            try {
                ClipboardManager cm = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("pspwlkMT", text != null ? text : ""));
                }
            } catch (Throwable ignored) {}
        });
    }

    @JavascriptInterface
    public String getPref(String key, String defVal) {
        return prefs.getString(key, defVal != null ? defVal : "");
    }

    @JavascriptInterface
    public void setPref(String key, String val) {
        if (val == null) prefs.edit().remove(key).apply();
        else prefs.edit().putString(key, val).apply();
    }

    /** Main async dispatcher invoked by bridge.js. */
    @JavascriptInterface
    public void callAsync(final String reqId, final String method, final String argsJson) {
        pool.execute(() -> {
            String reply;
            try {
                JSONObject a = (argsJson != null && !argsJson.isEmpty()) ? new JSONObject(argsJson) : new JSONObject();
                JSONObject res = dispatch(method, a);
                reply = res.toString();
            } catch (Throwable t) {
                try {
                    JSONObject err = new JSONObject();
                    err.put("ok", false);
                    err.put("error", t.getMessage() != null ? t.getMessage() : t.toString());
                    reply = err.toString();
                } catch (Throwable ignored) {
                    reply = "{\"ok\":false,\"error\":\"internal error\"}";
                }
            }
            activity.resolveJsCall(reqId, reply);
        });
    }

    private JSONObject dispatch(String m, JSONObject a) throws Exception {
        switch (m) {
            case "checkRoot": {
                boolean granted = RootShell.checkRoot(a.optBoolean("force", true));
                return new JSONObject().put("ok", true).put("root", granted)
                    .put("hasSuBinary", RootShell.hasSuBinary()).put("suInfo", RootShell.getSuInfo());
            }
            case "listDir":
                return listDir(a.optString("path", "/storage/emulated/0"), a.optBoolean("useRoot", false));
            case "readFile":
                return readFile(a.optString("path"), a.optString("encoding", "UTF-8"), a.optInt("maxBytes", 2 * 1024 * 1024));
            case "readFileBase64":
                return readFileBase64(a.optString("path"), a.optInt("maxBytes", 6 * 1024 * 1024));
            case "writeFile":
                return writeFile(a.optString("path"), a.optString("content", ""), a.optString("encoding", "UTF-8"), a.optBoolean("backup", true));
            case "readHex":
                return readHex(a.optString("path"), a.optLong("offset", 0), a.optInt("length", 512));
            case "writeHex":
                return writeHex(a.optString("path"), a.optLong("offset", 0), a.optString("hex", ""));
            case "mkdir":
                return mkdir(a.optString("path"));
            case "mkfile":
                return writeFile(a.optString("path"), a.optString("content", ""), "UTF-8", false);
            case "delete":
                return deletePaths(jsonStrList(a.optJSONArray("paths")));
            case "rename":
                return renamePath(a.optString("src"), a.optString("dst"));
            case "copy":
                return copyOrMove(jsonStrList(a.optJSONArray("paths")), a.optString("dstDir"), false);
            case "move":
                return copyOrMove(jsonStrList(a.optJSONArray("paths")), a.optString("dstDir"), true);
            case "chmod":
                return chmod(a.optString("path"), a.optString("mode", "0644"), a.optBoolean("recursive", false));
            case "chown":
                return chown(a.optString("path"), a.optString("owner", "root:root"), a.optBoolean("recursive", false));
            case "chcon":
                return chcon(a.optString("path"), a.optString("context", ""));
            case "symlink":
                return createSymlink(a.optString("target"), a.optString("linkPath"));
            case "remount": {
                RootShell.Result r = RootShell.remount(a.optString("mount", "/system"), a.optBoolean("rw", true));
                return new JSONObject().put("ok", r.ok()).put("out", r.stdout + r.stderr).put("code", r.exitCode);
            }
            case "stat":
                return statPath(a.optString("path"));
            case "searchFiles":
                return searchFiles(a.optString("root"), a.optString("query"), a.optBoolean("regex", false), a.optInt("maxResults", 200));
            case "grepFiles":
                return grepFiles(a.optString("root"), a.optString("query"), a.optBoolean("regex", false), a.optBoolean("caseSensitive", false), a.optInt("maxHits", 200));
            case "execShell": {
                boolean wantRoot = a.optBoolean("root", false);
                RootShell.Result r = RootShell.execInDir(a.optString("cmd", ""), a.optString("cwd", "/"), wantRoot, a.optLong("timeoutMs", 20000));
                return new JSONObject().put("ok", true).put("exitCode", r.exitCode).put("stdout", r.stdout).put("stderr", r.stderr).put("timedOut", r.timedOut);
            }
            case "runCode":
                return runCode(a.optString("lang"), a.optString("path"), a.optString("code"), a.optBoolean("root", false));
            case "hashes":
                return SystemTools.computeHashes(a.optString("path"));
            case "listZip":
                return ApkInspector.listZip(a.optString("path"), a.optInt("maxEntries", 2000));
            case "readZipEntry":
                return ApkInspector.readZipEntry(a.optString("path"), a.optString("entry"), a.optBoolean("decodeAxml", true));
            case "extractZip":
                return ApkInspector.extractZip(a.optString("path"), a.optString("dest"));
            case "createZip":
                return ApkInspector.createZip(jsonStrList(a.optJSONArray("paths")), a.optString("outPath"));
            case "inspectApk":
                return ApkInspector.inspectApk(activity, a.optString("path"), a.optString("dexSearch", ""));
            case "sqlTables":
                return SqliteBridge.listTables(activity, a.optString("path"));
            case "sqlQuery":
                return SqliteBridge.runQuery(activity, a.optString("path"), a.optString("sql"), a.optInt("limit", 250));
            case "encryptFile": {
                String out = CryptoVault.encryptFile(a.optString("path"), a.optString("dst", ""), a.optString("password"), a.optBoolean("deleteOrig", false));
                return new JSONObject().put("ok", true).put("outPath", out);
            }
            case "decryptFile": {
                String out = CryptoVault.decryptFile(a.optString("path"), a.optString("dst", ""), a.optString("password"), a.optBoolean("deleteOrig", false));
                return new JSONObject().put("ok", true).put("outPath", out);
            }
            case "listApps":
                return SystemTools.listApps(activity, a.optString("filter", "all"));
            case "extractApk":
                return SystemTools.extractAppApk(activity, a.optString("pkg"), a.optString("dstDir", ""));
            case "appAction":
                return appAction(a.optString("pkg"), a.optString("action"));
            case "diskUsage":
                return SystemTools.diskUsage(a.optString("path"));
            case "findDuplicates":
                return SystemTools.findDuplicates(a.optString("path"), a.optLong("minBytes", 4096));
            case "sysInfo":
                return SystemTools.systemInfo(activity);
            case "logcat":
                return readLogcat(a.optString("level", "V"), a.optString("filter", ""), a.optInt("lines", 180));
            case "getprop": {
                RootShell.Result r = RootShell.exec("getprop", RootShell.isRootCached(), 5000);
                return new JSONObject().put("ok", true).put("text", r.stdout);
            }
            case "killPid": {
                int pid = a.optInt("pid", -1);
                if (pid <= 1) throw new Exception("Некорректный PID");
                RootShell.Result r = RootShell.exec("kill -9 " + pid, true, 5000);
                return new JSONObject().put("ok", r.ok()).put("out", r.stdout + r.stderr);
            }
            case "wifiStart":
                return WifiFileServer.start(a.optString("dir"), a.optInt("port", 8787), a.optString("pin", ""));
            case "wifiStop":
                return WifiFileServer.stop();
            case "wifiStatus":
                return WifiFileServer.getStatus();
            case "installApkUpdate": {
                OtaInstaller.downloadAndInstall(
                    activity,
                    a.optString("url"),
                    a.optString("sha256", ""),
                    a.optString("token", ""),
                    a.optBoolean("preferRoot", true)
                );
                return new JSONObject().put("ok", true).put("started", true);
            }
            default:
                throw new Exception("Unknown native method: " + m);
        }
    }

    private JSONObject listDir(String rawPath, boolean forceRoot) throws Exception {
        String path = normalizePath(rawPath);
        File dir = new File(path);
        boolean usedRoot = false;
        JSONArray items = new JSONArray();

        boolean tryRoot = forceRoot || !dir.canRead() || dir.listFiles() == null
                || path.equals("/") || path.startsWith("/data") || path.startsWith("/system")
                || path.startsWith("/vendor") || path.startsWith("/proc") || path.startsWith("/sys");

        if (tryRoot && (RootShell.isRootCached() || (forceRoot && RootShell.checkRoot(false)))) {
            // Try `ls -laZ` first for SELinux context + mode + owner + size + mtime + symlink
            String q = RootShell.shQuote(path);
            RootShell.Result r = RootShell.exec("ls -la --full-time " + q + " 2>/dev/null || ls -la " + q, true, 12000);
            if (r.ok() || !r.stdout.trim().isEmpty()) {
                usedRoot = true;
                parseLsOutput(r.stdout, path, items);
            }
        }

        if (!usedRoot) {
            File[] files = dir.listFiles();
            if (files == null) {
                // Retry with root automatically if available
                if (RootShell.checkRoot(false)) {
                    RootShell.Result r = RootShell.exec("ls -la " + RootShell.shQuote(path), true, 12000);
                    if (r.ok() || !r.stdout.trim().isEmpty()) {
                        usedRoot = true;
                        parseLsOutput(r.stdout, path, items);
                    }
                }
                if (!usedRoot) {
                    throw new Exception("Нет доступа к папке: " + path + " (выдайте доступ к файлам или Root)");
                }
            } else {
                for (File f : files) {
                    JSONObject o = new JSONObject();
                    String name = f.getName();
                    boolean isDir = f.isDirectory();
                    String target = "";
                    boolean isLink = false;
                    try {
                        String abs = f.getAbsolutePath();
                        String canon = f.getCanonicalPath();
                        File pf = f.getParentFile();
                        if (pf != null) {
                            String expected = pf.getCanonicalPath() + (pf.getCanonicalPath().equals("/") ? "" : "/") + name;
                            if (!canon.equals(expected)) {
                                isLink = true;
                                target = canon;
                            }
                        } else if (!canon.equals(abs)) {
                            isLink = true;
                            target = canon;
                        }
                    } catch (Throwable ignored) {}
                    o.put("name", name);
                    o.put("path", joinPath(path, name));
                    o.put("dir", isDir);
                    o.put("link", isLink);
                    o.put("target", target);
                    o.put("size", isDir ? 0 : f.length());
                    o.put("mtime", f.lastModified());
                    o.put("perms", (isDir ? "d" : (isLink ? "l" : "-"))
                        + (f.canRead() ? "r" : "-") + (f.canWrite() ? "w" : "-") + (f.canExecute() ? "x" : "-")
                        + "------");
                    o.put("owner", "");
                    o.put("hidden", name.startsWith("."));
                    items.put(o);
                }
            }
        }

        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("path", path);
        res.put("viaRoot", usedRoot);
        res.put("items", items);
        return res;
    }

    private static final Pattern LS_LINE = Pattern.compile(
        "^([dlcbps-][rwxstST-]{9}[.+@]?)\\s+\\d+\\s+(\\S+)\\s+(\\S+)\\s+(\\d+)\\s+(\\d{4}-\\d{2}-\\d{2}\\s+[\\d:.+-]+(?:\\s+[+-]\\d{4})?|[A-Za-z]{3}\\s+\\d+\\s+[\\d:]+)\\s+(.+)$"
    );

    private void parseLsOutput(String stdout, String parent, JSONArray out) throws Exception {
        for (String line : stdout.split("\n")) {
            if (line.isEmpty() || line.startsWith("total ")) continue;
            Matcher m = LS_LINE.matcher(line);
            if (!m.matches()) continue;
            String perms = m.group(1);
            String user = m.group(2);
            String grp = m.group(3);
            long size = 0;
            try { size = Long.parseLong(m.group(4)); } catch (Throwable ignored) {}
            String dateStr = m.group(5);
            String rawName = m.group(6);

            boolean isLink = perms.startsWith("l");
            boolean isDir = perms.startsWith("d");
            String name = rawName;
            String target = "";
            if (isLink && rawName.contains(" -> ")) {
                int idx = rawName.indexOf(" -> ");
                name = rawName.substring(0, idx);
                target = rawName.substring(idx + 4);
                File tf = new File(target.startsWith("/") ? target : joinPath(parent, target));
                if (tf.isDirectory()) isDir = true;
            }
            if (name.equals(".") || name.equals("..")) continue;
            JSONObject o = new JSONObject();
            o.put("name", name);
            o.put("path", joinPath(parent, name));
            o.put("dir", isDir);
            o.put("link", isLink);
            o.put("target", target);
            o.put("size", isDir ? 0 : size);
            o.put("mtime", 0);
            o.put("mtimeStr", dateStr);
            o.put("perms", perms);
            o.put("owner", user + ":" + grp);
            o.put("hidden", name.startsWith("."));
            out.put(o);
        }
    }

    private JSONObject readFile(String path, String encName, int maxBytes) throws Exception {
        int cap = Math.max(1024, Math.min(maxBytes, 4 * 1024 * 1024));
        File f = new File(path);
        byte[] raw;
        long totalSize;
        boolean viaRoot = false;
        if (f.exists() && f.canRead() && f.isFile()) {
            totalSize = f.length();
            try (FileInputStream fis = new FileInputStream(f);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                byte[] buf = new byte[16384];
                int n, got = 0;
                while ((n = fis.read(buf)) != -1 && got < cap) {
                    int keep = Math.min(n, cap - got);
                    bos.write(buf, 0, keep);
                    got += keep;
                }
                raw = bos.toByteArray();
            }
        } else if (RootShell.checkRoot(false)) {
            raw = RootShell.readFileBytesRoot(path, 0, cap);
            totalSize = raw.length;
            viaRoot = true;
        } else {
            throw new Exception("Нет доступа к файлу: " + path);
        }
        Charset cs = safeCharset(encName);
        String text = new String(raw, cs);
        return new JSONObject()
            .put("ok", true)
            .put("path", path)
            .put("size", totalSize)
            .put("truncated", totalSize > raw.length)
            .put("viaRoot", viaRoot)
            .put("encoding", cs.name())
            .put("content", text);
    }

    private JSONObject readFileBase64(String path, int maxBytes) throws Exception {
        int cap = Math.max(1024, Math.min(maxBytes, 10 * 1024 * 1024));
        File f = new File(path);
        byte[] raw;
        if (f.exists() && f.canRead() && f.isFile()) {
            if (f.length() > cap) throw new Exception("Файл больше " + (cap / 1048576) + " MB");
            try (FileInputStream fis = new FileInputStream(f);
                 ByteArrayOutputStream bos = new ByteArrayOutputStream((int) f.length())) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = fis.read(buf)) != -1) bos.write(buf, 0, n);
                raw = bos.toByteArray();
            }
        } else if (RootShell.checkRoot(false)) {
            raw = RootShell.readFileBytesRoot(path, 0, cap);
        } else {
            throw new Exception("Нет доступа: " + path);
        }
        return new JSONObject().put("ok", true).put("size", raw.length)
            .put("base64", Base64.encodeToString(raw, Base64.NO_WRAP));
    }

    private JSONObject writeFile(String path, String content, String encName, boolean backup) throws Exception {
        Charset cs = safeCharset(encName);
        byte[] bytes = content.getBytes(cs);
        File f = new File(path);
        boolean viaRoot = false;
        boolean directOk = false;
        try {
            File p = f.getParentFile();
            if (p != null && !p.exists()) p.mkdirs();
            if ((!f.exists() && p != null && p.canWrite()) || (f.exists() && f.canWrite())) {
                if (backup && f.exists() && f.isFile()) {
                    copyFileSimple(f, new File(path + ".bak"));
                }
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(bytes);
                }
                directOk = true;
            }
        } catch (Throwable ignored) {}

        if (!directOk) {
            if (!RootShell.checkRoot(false)) {
                throw new Exception("Нет прав на запись: " + path + " (включите Root или Remount RW)");
            }
            RootShell.writeFileBytesRoot(path, bytes, backup);
            viaRoot = true;
        }
        return new JSONObject().put("ok", true).put("path", path).put("bytes", bytes.length).put("viaRoot", viaRoot);
    }

    private JSONObject readHex(String path, long offset, int length) throws Exception {
        int len = Math.max(16, Math.min(length, 4096));
        long off = Math.max(0, offset);
        File f = new File(path);
        byte[] data;
        long totalSize;
        if (f.exists() && f.canRead() && f.isFile()) {
            totalSize = f.length();
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                if (off >= totalSize) {
                    data = new byte[0];
                } else {
                    int take = (int) Math.min(len, totalSize - off);
                    data = new byte[take];
                    raf.seek(off);
                    raf.readFully(data);
                }
            }
        } else if (RootShell.checkRoot(false)) {
            RootShell.Result sz = RootShell.exec("stat -c %s " + RootShell.shQuote(path) + " 2>/dev/null || wc -c < " + RootShell.shQuote(path), true, 5000);
            totalSize = 0;
            try { totalSize = Long.parseLong(sz.stdout.trim()); } catch (Throwable ignored) {}
            data = RootShell.readFileBytesRoot(path, off, len);
        } else {
            throw new Exception("Нет доступа к файлу: " + path);
        }
        StringBuilder hx = new StringBuilder(data.length * 2);
        for (byte b : data) hx.append(String.format("%02x", b & 0xff));
        return new JSONObject().put("ok", true).put("offset", off).put("totalSize", totalSize).put("hex", hx.toString());
    }

    private JSONObject writeHex(String path, long offset, String hexStr) throws Exception {
        String clean = hexStr.replaceAll("[^0-9a-fA-F]", "");
        if (clean.length() % 2 != 0) throw new Exception("Нечётное число HEX-символов");
        byte[] patch = new byte[clean.length() / 2];
        for (int i = 0; i < patch.length; i++) {
            patch[i] = (byte) Integer.parseInt(clean.substring(i * 2, i * 2 + 2), 16);
        }
        File f = new File(path);
        if (f.exists() && f.canWrite()) {
            try (RandomAccessFile raf = new RandomAccessFile(f, "rw")) {
                raf.seek(offset);
                raf.write(patch);
            }
        } else if (RootShell.checkRoot(false)) {
            String cmd = "dd of=" + RootShell.shQuote(path) + " bs=1 seek=" + offset + " conv=notrunc 2>&1";
            RootShell.Result r = RootShell.execWithInput(cmd, patch, true, 15000, null);
            if (!r.ok()) throw new Exception(r.stderr + r.stdout);
        } else {
            throw new Exception("Нет прав на запись HEX");
        }
        return new JSONObject().put("ok", true).put("written", patch.length);
    }

    private JSONObject mkdir(String path) throws Exception {
        File f = new File(path);
        if (f.mkdirs() || f.isDirectory()) return new JSONObject().put("ok", true).put("path", path);
        if (RootShell.checkRoot(false)) {
            RootShell.Result r = RootShell.exec("mkdir -p " + RootShell.shQuote(path), true, 8000);
            if (r.ok()) return new JSONObject().put("ok", true).put("path", path).put("viaRoot", true);
            throw new Exception(r.stderr);
        }
        throw new Exception("Не удалось создать папку: " + path);
    }

    private JSONObject deletePaths(List<String> paths) throws Exception {
        int removed = 0;
        for (String p : paths) {
            if (p.equals("/") || p.equals("/system") || p.equals("/data") || p.equals("/storage/emulated/0")) {
                throw new Exception("Защита от случайного удаления корневого раздела: " + p);
            }
            File f = new File(p);
            if (deleteRecursive(f)) {
                removed++;
            } else if (RootShell.checkRoot(false)) {
                RootShell.Result r = RootShell.exec("rm -rf -- " + RootShell.shQuote(p), true, 20000);
                if (!r.ok()) throw new Exception("rm failed: " + r.stderr);
                removed++;
            } else {
                throw new Exception("Не удалось удалить: " + p);
            }
        }
        return new JSONObject().put("ok", true).put("removed", removed);
    }

    private boolean deleteRecursive(File f) {
        if (!f.exists()) return true;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) {
                for (File c : kids) {
                    if (!deleteRecursive(c)) return false;
                }
            }
        }
        return f.delete();
    }

    private JSONObject renamePath(String src, String dst) throws Exception {
        File s = new File(src);
        File d = new File(dst);
        if (s.renameTo(d)) return new JSONObject().put("ok", true).put("dst", dst);
        if (RootShell.checkRoot(false)) {
            RootShell.Result r = RootShell.exec("mv -f -- " + RootShell.shQuote(src) + " " + RootShell.shQuote(dst), true, 15000);
            if (r.ok()) return new JSONObject().put("ok", true).put("dst", dst).put("viaRoot", true);
            throw new Exception(r.stderr);
        }
        throw new Exception("Не удалось переименовать");
    }

    private JSONObject copyOrMove(List<String> paths, String dstDir, boolean move) throws Exception {
        File dd = new File(dstDir);
        int count = 0;
        for (String sp : paths) {
            File src = new File(sp);
            File dst = new File(dd, src.getName());
            if (dst.getAbsolutePath().equals(src.getAbsolutePath()) && !move) {
                dst = new File(dd, "copy_" + src.getName());
            }
            boolean done = false;
            try {
                if (move && src.renameTo(dst)) {
                    done = true;
                } else if (src.canRead() && dd.canWrite()) {
                    copyRecursive(src, dst);
                    if (move) deleteRecursive(src);
                    done = true;
                }
            } catch (Throwable ignored) {}
            if (!done) {
                if (!RootShell.checkRoot(false)) {
                    throw new Exception("Нет прав для " + (move ? "перемещения" : "копирования") + ": " + sp);
                }
                String op = move ? "mv -f -- " : "cp -a -- ";
                RootShell.Result r = RootShell.exec(op + RootShell.shQuote(sp) + " " + RootShell.shQuote(dst.getAbsolutePath()), true, 45000);
                if (!r.ok()) throw new Exception(r.stderr);
            }
            count++;
        }
        return new JSONObject().put("ok", true).put("count", count);
    }

    private void copyRecursive(File src, File dst) throws Exception {
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) throw new Exception("mkdir failed: " + dst);
            File[] list = src.listFiles();
            if (list != null) {
                for (File c : list) copyRecursive(c, new File(dst, c.getName()));
            }
        } else {
            copyFileSimple(src, dst);
        }
    }

    private void copyFileSimple(File src, File dst) throws Exception {
        try (FileInputStream fis = new FileInputStream(src);
             FileOutputStream fos = new FileOutputStream(dst)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = fis.read(buf)) != -1) fos.write(buf, 0, n);
        }
    }

    private JSONObject chmod(String path, String mode, boolean rec) throws Exception {
        if (!mode.matches("^[0-7]{3,4}$")) throw new Exception("Неверный режим chmod (пример: 0755)");
        String cmd = "chmod " + (rec ? "-R " : "") + mode + " " + RootShell.shQuote(path);
        RootShell.Result r = RootShell.exec(cmd, RootShell.checkRoot(false), 12000);
        if (!r.ok()) throw new Exception(r.stderr.isEmpty() ? "chmod failed" : r.stderr);
        return new JSONObject().put("ok", true);
    }

    private JSONObject chown(String path, String owner, boolean rec) throws Exception {
        if (!owner.matches("^[a-zA-Z0-9_.-]+(:[a-zA-Z0-9_.-]+)?$")) throw new Exception("Неверный формат owner:group");
        String cmd = "chown " + (rec ? "-R " : "") + owner + " " + RootShell.shQuote(path);
        RootShell.Result r = RootShell.exec(cmd, true, 12000);
        if (!r.ok()) throw new Exception(r.stderr);
        return new JSONObject().put("ok", true);
    }

    private JSONObject chcon(String path, String ctx) throws Exception {
        if (!ctx.matches("^[a-zA-Z0-9_:.-]+$")) throw new Exception("Неверный SELinux контекст");
        RootShell.Result r = RootShell.exec("chcon " + RootShell.shQuote(ctx) + " " + RootShell.shQuote(path), true, 10000);
        if (!r.ok()) throw new Exception(r.stderr);
        return new JSONObject().put("ok", true);
    }

    private JSONObject createSymlink(String target, String linkPath) throws Exception {
        RootShell.Result r = RootShell.exec("ln -sfn " + RootShell.shQuote(target) + " " + RootShell.shQuote(linkPath), RootShell.checkRoot(false), 8000);
        if (!r.ok()) throw new Exception(r.stderr);
        return new JSONObject().put("ok", true);
    }

    private JSONObject statPath(String path) throws Exception {
        String q = RootShell.shQuote(path);
        RootShell.Result r = RootShell.exec("stat " + q + " 2>/dev/null; echo '---SELINUX---'; ls -ldZ " + q + " 2>/dev/null", RootShell.isRootCached(), 6000);
        String[] parts = r.stdout.split("---SELINUX---", 2);
        return new JSONObject().put("ok", true).put("stat", parts[0].trim()).put("selinux", parts.length > 1 ? parts[1].trim() : "");
    }

    private JSONObject searchFiles(String root, String query, boolean isRegex, int cap) throws Exception {
        int limit = Math.max(1, Math.min(cap, 500));
        Pattern pat = isRegex
            ? Pattern.compile(query, Pattern.CASE_INSENSITIVE)
            : Pattern.compile(Pattern.quote(query), Pattern.CASE_INSENSITIVE);
        JSONArray hits = new JSONArray();
        File rDir = new File(normalizePath(root));
        int[] visited = new int[]{0};
        if (rDir.canRead()) {
            searchWalk(rDir, pat, hits, limit, visited, 25000, 0);
        } else if (RootShell.checkRoot(false)) {
            RootShell.Result r = RootShell.exec("find " + RootShell.shQuote(root) + " -maxdepth 8 -iname " + RootShell.shQuote("*" + query + "*") + " 2>/dev/null | head -n " + limit, true, 18000);
            for (String ln : r.stdout.split("\n")) {
                ln = ln.trim();
                if (ln.isEmpty()) continue;
                File f = new File(ln);
                hits.put(new JSONObject().put("path", ln).put("name", f.getName()).put("dir", f.isDirectory()).put("size", f.length()));
            }
        }
        return new JSONObject().put("ok", true).put("hits", hits);
    }

    private void searchWalk(File d, Pattern pat, JSONArray hits, int limit, int[] visited, int maxVisit, int depth) throws Exception {
        if (hits.length() >= limit || visited[0] >= maxVisit || depth > 12) return;
        File[] list = d.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (hits.length() >= limit || visited[0] >= maxVisit) return;
            visited[0]++;
            if (pat.matcher(f.getName()).find()) {
                hits.put(new JSONObject().put("path", f.getAbsolutePath()).put("name", f.getName()).put("dir", f.isDirectory()).put("size", f.isDirectory() ? 0 : f.length()));
            }
            if (f.isDirectory()) searchWalk(f, pat, hits, limit, visited, maxVisit, depth + 1);
        }
    }

    private JSONObject grepFiles(String root, String query, boolean isRegex, boolean caseSens, int cap) throws Exception {
        int limit = Math.max(1, Math.min(cap, 300));
        int flags = caseSens ? 0 : Pattern.CASE_INSENSITIVE;
        Pattern pat = isRegex ? Pattern.compile(query, flags) : Pattern.compile(Pattern.quote(query), flags);
        JSONArray hits = new JSONArray();
        int[] visited = new int[]{0};
        grepWalk(new File(normalizePath(root)), pat, hits, limit, visited, 4000, 0);
        return new JSONObject().put("ok", true).put("hits", hits);
    }

    private void grepWalk(File d, Pattern pat, JSONArray hits, int limit, int[] visited, int maxFiles, int depth) throws Exception {
        if (hits.length() >= limit || visited[0] >= maxFiles || depth > 8) return;
        File[] list = d.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (hits.length() >= limit || visited[0] >= maxFiles) return;
            if (f.isDirectory()) {
                if (f.getName().equals(".git") || f.getName().equals("node_modules")) continue;
                grepWalk(f, pat, hits, limit, visited, maxFiles, depth + 1);
            } else if (f.isFile() && f.canRead() && f.length() > 0 && f.length() <= 512 * 1024) {
                visited[0]++;
                try (FileInputStream fis = new FileInputStream(f)) {
                    byte[] raw = new byte[(int) f.length()];
                    int n = fis.read(raw);
                    if (n <= 0) continue;
                    // Skip binary files containing NUL byte in first 512 bytes
                    boolean bin = false;
                    for (int i = 0; i < Math.min(n, 512); i++) {
                        if (raw[i] == 0) { bin = true; break; }
                    }
                    if (bin) continue;
                    String text = new String(raw, 0, n, StandardCharsets.UTF_8);
                    String[] lines = text.split("\n", -1);
                    for (int ln = 0; ln < lines.length && hits.length() < limit; ln++) {
                        if (pat.matcher(lines[ln]).find()) {
                            String prev = lines[ln].trim();
                            if (prev.length() > 140) prev = prev.substring(0, 140) + "…";
                            hits.put(new JSONObject().put("path", f.getAbsolutePath()).put("line", ln + 1).put("text", prev));
                        }
                    }
                } catch (Throwable ignored) {}
            }
        }
    }

    private JSONObject runCode(String lang, String path, String code, boolean asRoot) throws Exception {
        File tmpDir = new File(activity.getCacheDir(), "run_tmp");
        if (!tmpDir.exists()) tmpDir.mkdirs();
        String l = lang != null ? lang.toLowerCase() : "sh";
        String cmd;
        if (l.equals("sh") || l.equals("bash")) {
            File f = new File(tmpDir, "script.sh");
            try (FileOutputStream fos = new FileOutputStream(f)) { fos.write(code.getBytes(StandardCharsets.UTF_8)); }
            cmd = "sh " + RootShell.shQuote(f.getAbsolutePath());
        } else if (l.equals("python") || l.equals("py")) {
            File f = new File(tmpDir, "script.py");
            try (FileOutputStream fos = new FileOutputStream(f)) { fos.write(code.getBytes(StandardCharsets.UTF_8)); }
            cmd = "if command -v python3 >/dev/null 2>&1; then python3 " + RootShell.shQuote(f.getAbsolutePath())
                + "; else echo 'python3 не найден в системе (установите Termux: pkg install python)' >&2; exit 127; fi";
        } else if (l.equals("lua")) {
            File f = new File(tmpDir, "script.lua");
            try (FileOutputStream fos = new FileOutputStream(f)) { fos.write(code.getBytes(StandardCharsets.UTF_8)); }
            cmd = "if command -v lua >/dev/null 2>&1; then lua " + RootShell.shQuote(f.getAbsolutePath())
                + "; else echo 'lua не найден (установите в Termux: pkg install lua54)' >&2; exit 127; fi";
        } else if (l.equals("c") || l.equals("cpp")) {
            File f = new File(tmpDir, l.equals("c") ? "main.c" : "main.cpp");
            File bin = new File(tmpDir, "a.out");
            try (FileOutputStream fos = new FileOutputStream(f)) { fos.write(code.getBytes(StandardCharsets.UTF_8)); }
            String cc = l.equals("c") ? "clang" : "clang++";
            cmd = "if command -v " + cc + " >/dev/null 2>&1; then " + cc + " " + RootShell.shQuote(f.getAbsolutePath())
                + " -O2 -o " + RootShell.shQuote(bin.getAbsolutePath()) + " && " + RootShell.shQuote(bin.getAbsolutePath())
                + "; else echo '" + cc + " не найден (установите в Termux: pkg install clang)' >&2; exit 127; fi";
        } else {
            throw new Exception("Прямой запуск в shell поддерживается для sh/bash/python/lua/c/cpp (JS и HTML запускаются встроенно)");
        }
        RootShell.Result r = RootShell.exec(cmd, asRoot, 25000);
        return new JSONObject().put("ok", true).put("exitCode", r.exitCode).put("stdout", r.stdout).put("stderr", r.stderr);
    }

    private JSONObject appAction(String pkg, String action) throws Exception {
        if (!pkg.matches("^[a-zA-Z0-9_.]+$")) throw new Exception("Неверное имя пакета");
        if (!RootShell.checkRoot(false)) throw new Exception("Для управления приложениями нужен Root");
        String cmd;
        switch (action) {
            case "disable": cmd = "pm disable-user --user 0 " + pkg; break;
            case "enable": cmd = "pm enable " + pkg; break;
            case "clearCache": cmd = "rm -rf /data/data/" + pkg + "/cache/* /data/user/0/" + pkg + "/cache/* /sdcard/Android/data/" + pkg + "/cache/* 2>&1"; break;
            case "forceStop": cmd = "am force-stop " + pkg; break;
            default: throw new Exception("Неизвестное действие: " + action);
        }
        RootShell.Result r = RootShell.exec(cmd, true, 15000);
        return new JSONObject().put("ok", r.ok()).put("out", (r.stdout + "\n" + r.stderr).trim());
    }

    private JSONObject readLogcat(String level, String filter, int lines) throws Exception {
        String lvl = Arrays.asList("V","D","I","W","E","F").contains(level) ? level : "V";
        int n = Math.max(20, Math.min(lines, 1000));
        String cmd = "logcat -d -t " + n + " *:" + lvl + " 2>&1";
        RootShell.Result r = RootShell.exec(cmd, RootShell.isRootCached(), 8000);
        String out = r.stdout;
        if (filter != null && !filter.trim().isEmpty()) {
            String fLow = filter.trim().toLowerCase();
            StringBuilder sb = new StringBuilder();
            for (String ln : out.split("\n")) {
                if (ln.toLowerCase().contains(fLow)) sb.append(ln).append('\n');
            }
            out = sb.toString();
        }
        return new JSONObject().put("ok", true).put("text", out);
    }

    private static Charset safeCharset(String name) {
        try { return Charset.forName(name); } catch (Throwable t) { return StandardCharsets.UTF_8; }
    }

    private static String normalizePath(String p) {
        if (p == null || p.trim().isEmpty()) return "/";
        String s = p.trim().replaceAll("/+", "/");
        if (s.length() > 1 && s.endsWith("/")) s = s.substring(0, s.length() - 1);
        return s;
    }

    private static String joinPath(String parent, String name) {
        return parent.equals("/") ? ("/" + name) : (parent + "/" + name);
    }

    private static List<String> jsonStrList(JSONArray arr) {
        List<String> out = new ArrayList<>();
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            String s = arr.optString(i, "");
            if (!s.isEmpty()) out.add(s);
        }
        return out;
    }
}
