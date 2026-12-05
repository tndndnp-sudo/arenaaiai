package com.pspwlk.mt;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Environment;
import android.os.StatFs;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.CRC32;

/**
 * Power-user tools beyond standard MT Manager:
 *  - App Manager (list, APK backup/pull, root freeze/unfreeze, clear cache)
 *  - Disk Usage Analyzer (directory sizes + top heaviest files)
 *  - Duplicate File Finder (by size + SHA-256)
 *  - System & Root Monitor (RAM/Swap, CPU cores, Battery/temp, Storage, Processes, Logcat, getprop)
 *  - Multi-hash calculator (MD5, SHA-1, SHA-256, SHA-512, CRC32)
 */
public final class SystemTools {

    private SystemTools() {}

    public static JSONObject computeHashes(String path) throws Exception {
        MessageDigest md5 = MessageDigest.getInstance("MD5");
        MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
        MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
        MessageDigest sha512 = MessageDigest.getInstance("SHA-512");
        CRC32 crc = new CRC32();
        long size = 0;

        File f = new File(path);
        if (f.exists() && f.canRead() && f.isFile()) {
            try (FileInputStream fis = new FileInputStream(f)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = fis.read(buf)) != -1) {
                    md5.update(buf, 0, n);
                    sha1.update(buf, 0, n);
                    sha256.update(buf, 0, n);
                    sha512.update(buf, 0, n);
                    crc.update(buf, 0, n);
                    size += n;
                }
            }
        } else if (RootShell.checkRoot(false)) {
            byte[] raw = RootShell.readFileBytesRoot(path, 0, 16 * 1024 * 1024);
            md5.update(raw);
            sha1.update(raw);
            sha256.update(raw);
            sha512.update(raw);
            crc.update(raw);
            size = raw.length;
        } else {
            throw new Exception("Нет доступа к файлу: " + path);
        }

        JSONObject o = new JSONObject();
        o.put("ok", true);
        o.put("path", path);
        o.put("size", size);
        o.put("crc32", String.format("%08x", crc.getValue()));
        o.put("md5", hex(md5.digest()));
        o.put("sha1", hex(sha1.digest()));
        o.put("sha256", hex(sha256.digest()));
        o.put("sha512", hex(sha512.digest()));
        return o;
    }

    @SuppressWarnings("deprecation")
    public static JSONObject listApps(Context ctx, String filter) throws Exception {
        PackageManager pm = ctx.getPackageManager();
        List<PackageInfo> pkgs = pm.getInstalledPackages(0);
        String flt = filter != null ? filter.toLowerCase() : "all";
        List<JSONObject> rows = new ArrayList<>();
        for (PackageInfo pi : pkgs) {
            ApplicationInfo ai = pi.applicationInfo;
            if (ai == null) continue;
            boolean isSys = (ai.flags & ApplicationInfo.FLAG_SYSTEM) != 0;
            boolean enabled = ai.enabled;
            if (flt.equals("user") && isSys) continue;
            if (flt.equals("system") && !isSys) continue;
            if (flt.equals("disabled") && enabled) continue;
            File apkFile = ai.sourceDir != null ? new File(ai.sourceDir) : null;
            JSONObject o = new JSONObject();
            o.put("pkg", pi.packageName);
            CharSequence l = ai.loadLabel(pm);
            o.put("name", l != null ? l.toString() : pi.packageName);
            o.put("version", pi.versionName != null ? pi.versionName : "");
            o.put("versionCode", Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode);
            o.put("system", isSys);
            o.put("enabled", enabled);
            o.put("apkPath", ai.sourceDir != null ? ai.sourceDir : "");
            o.put("dataDir", ai.dataDir != null ? ai.dataDir : ("/data/data/" + pi.packageName));
            o.put("apkSize", apkFile != null && apkFile.exists() ? apkFile.length() : 0);
            o.put("uid", ai.uid);
            rows.add(o);
        }
        Collections.sort(rows, (a, b) -> a.optString("name").compareToIgnoreCase(b.optString("name")));
        JSONArray arr = new JSONArray();
        for (JSONObject r : rows) arr.put(r);
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("count", arr.length());
        res.put("apps", arr);
        return res;
    }

    public static JSONObject extractAppApk(Context ctx, String pkgName, String dstDir) throws Exception {
        ApplicationInfo ai = ctx.getPackageManager().getApplicationInfo(pkgName, 0);
        if (ai.sourceDir == null) throw new Exception("APK путь не найден");
        File outDir = new File(dstDir != null && !dstDir.isEmpty()
            ? dstDir
            : new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "pspwlkMT_apks").getAbsolutePath());
        if (!outDir.exists()) outDir.mkdirs();
        File dst = new File(outDir, pkgName + ".apk");
        File src = new File(ai.sourceDir);
        if (src.canRead()) {
            try (FileInputStream fis = new FileInputStream(src);
                 FileOutputStream fos = new FileOutputStream(dst)) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = fis.read(buf)) != -1) fos.write(buf, 0, n);
            }
        } else if (RootShell.checkRoot(false)) {
            RootShell.Result r = RootShell.exec("cp " + RootShell.shQuote(ai.sourceDir) + " " + RootShell.shQuote(dst.getAbsolutePath()), true, 20000);
            if (!r.ok()) throw new Exception(r.stderr);
        } else {
            throw new Exception("Нет доступа к " + ai.sourceDir);
        }
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("dest", dst.getAbsolutePath());
        res.put("size", dst.length());
        return res;
    }

    public static JSONObject diskUsage(String dirPath) throws Exception {
        File root = new File(dirPath != null && !dirPath.isEmpty() ? dirPath : "/storage/emulated/0");
        File[] children = root.listFiles();
        List<JSONObject> items = new ArrayList<>();
        long total = 0;
        int[] visited = new int[]{0};
        final int maxFiles = 18000;

        if (children != null) {
            for (File c : children) {
                long[] sub = new long[]{0, 0}; // bytes, count
                if (c.isDirectory()) {
                    walkSize(c, sub, visited, maxFiles, 0);
                } else {
                    sub[0] = c.length();
                    sub[1] = 1;
                }
                total += sub[0];
                JSONObject o = new JSONObject();
                o.put("name", c.getName());
                o.put("path", c.getAbsolutePath());
                o.put("dir", c.isDirectory());
                o.put("size", sub[0]);
                o.put("files", sub[1]);
                items.add(o);
            }
        } else if (RootShell.checkRoot(false)) {
            RootShell.Result r = RootShell.exec("du -sk " + RootShell.shQuote(dirPath) + "/* 2>/dev/null | sort -rn | head -n 40", true, 15000);
            for (String ln : r.stdout.split("\n")) {
                ln = ln.trim();
                if (ln.isEmpty()) continue;
                int sp = ln.indexOf('\t');
                if (sp < 0) sp = ln.indexOf(' ');
                if (sp <= 0) continue;
                long kb = Long.parseLong(ln.substring(0, sp).trim());
                String p = ln.substring(sp + 1).trim();
                File f = new File(p);
                long b = kb * 1024L;
                total += b;
                JSONObject o = new JSONObject();
                o.put("name", f.getName());
                o.put("path", p);
                o.put("dir", f.isDirectory());
                o.put("size", b);
                o.put("files", 0);
                items.add(o);
            }
        }

        Collections.sort(items, (a, b) -> Long.compare(b.optLong("size"), a.optLong("size")));
        JSONArray arr = new JSONArray();
        for (int i = 0; i < Math.min(items.size(), 60); i++) arr.put(items.get(i));

        long fsTotal = 0, fsFree = 0;
        try {
            StatFs sf = new StatFs(root.getAbsolutePath());
            fsTotal = sf.getTotalBytes();
            fsFree = sf.getAvailableBytes();
        } catch (Throwable ignored) {}

        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("path", dirPath);
        res.put("total", total);
        res.put("fsTotal", fsTotal);
        res.put("fsFree", fsFree);
        res.put("items", arr);
        res.put("partial", visited[0] >= maxFiles);
        return res;
    }

    private static void walkSize(File d, long[] sub, int[] visited, int cap, int depth) {
        if (visited[0] >= cap || depth > 14) return;
        File[] list = d.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (visited[0] >= cap) return;
            visited[0]++;
            if (f.isDirectory()) {
                // Skip symlink loops
                try {
                    if (!f.getCanonicalPath().startsWith(d.getCanonicalPath())) continue;
                } catch (Throwable ignored) { continue; }
                walkSize(f, sub, visited, cap, depth + 1);
            } else {
                sub[0] += f.length();
                sub[1]++;
            }
        }
    }

    public static JSONObject findDuplicates(String dirPath, long minBytes) throws Exception {
        File root = new File(dirPath != null && !dirPath.isEmpty() ? dirPath : "/storage/emulated/0");
        Map<Long, List<File>> bySize = new HashMap<>();
        int[] scanned = new int[]{0};
        long floor = Math.max(1024L, minBytes);
        collectBySize(root, bySize, scanned, 12000, floor, 0);

        Map<String, List<File>> byHash = new HashMap<>();
        for (Map.Entry<Long, List<File>> e : bySize.entrySet()) {
            if (e.getValue().size() < 2) continue;
            for (File f : e.getValue()) {
                if (f.length() > 100L * 1024L * 1024L) continue;
                try {
                    String h = quickSha256(f);
                    List<File> grp = byHash.get(h);
                    if (grp == null) { grp = new ArrayList<>(); byHash.put(h, grp); }
                    grp.add(f);
                } catch (Throwable ignored) {}
            }
        }

        JSONArray groups = new JSONArray();
        long wasted = 0;
        for (Map.Entry<String, List<File>> e : byHash.entrySet()) {
            List<File> g = e.getValue();
            if (g.size() < 2) continue;
            long sz = g.get(0).length();
            wasted += sz * (g.size() - 1);
            JSONObject go = new JSONObject();
            go.put("hash", e.getKey().substring(0, 16));
            go.put("size", sz);
            JSONArray paths = new JSONArray();
            for (File f : g) paths.put(f.getAbsolutePath());
            go.put("files", paths);
            groups.put(go);
            if (groups.length() >= 80) break;
        }
        JSONObject res = new JSONObject();
        res.put("ok", true);
        res.put("scanned", scanned[0]);
        res.put("wastedBytes", wasted);
        res.put("groups", groups);
        return res;
    }

    private static void collectBySize(File d, Map<Long, List<File>> map, int[] cnt, int cap, long floor, int depth) {
        if (cnt[0] >= cap || depth > 10) return;
        File[] list = d.listFiles();
        if (list == null) return;
        for (File f : list) {
            if (cnt[0] >= cap) return;
            if (f.isDirectory()) {
                if (f.getName().equals("Android") && depth == 0) continue;
                collectBySize(f, map, cnt, cap, floor, depth + 1);
            } else if (f.isFile() && f.length() >= floor && f.canRead()) {
                cnt[0]++;
                List<File> l = map.get(f.length());
                if (l == null) { l = new ArrayList<>(); map.put(f.length(), l); }
                l.add(f);
            }
        }
    }

    private static String quickSha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = fis.read(buf)) != -1) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    public static JSONObject systemInfo(Context ctx) throws Exception {
        JSONObject o = new JSONObject();
        o.put("ok", true);
        o.put("device", Build.MANUFACTURER + " " + Build.MODEL);
        o.put("android", Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")");
        o.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown");
        o.put("cores", Runtime.getRuntime().availableProcessors());
        o.put("root", RootShell.isRootCached());
        o.put("suInfo", RootShell.getSuInfo());
        o.put("kernel", System.getProperty("os.version", ""));

        // Battery
        try {
            Intent bi = ctx.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (bi != null) {
                int lvl = bi.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = bi.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                int temp = bi.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0);
                o.put("batteryPct", scale > 0 ? (lvl * 100 / scale) : -1);
                o.put("batteryTempC", temp / 10.0);
            }
        } catch (Throwable ignored) {}

        // RAM from /proc/meminfo
        RootShell.Result mem = RootShell.exec("cat /proc/meminfo | head -n 16", false, 3000);
        long memTotal = 0, memAvail = 0, swapTotal = 0, swapFree = 0;
        for (String ln : mem.stdout.split("\n")) {
            if (ln.startsWith("MemTotal:")) memTotal = parseKb(ln);
            else if (ln.startsWith("MemAvailable:")) memAvail = parseKb(ln);
            else if (ln.startsWith("SwapTotal:")) swapTotal = parseKb(ln);
            else if (ln.startsWith("SwapFree:")) swapFree = parseKb(ln);
        }
        o.put("memTotal", memTotal);
        o.put("memUsed", Math.max(0, memTotal - memAvail));
        o.put("swapTotal", swapTotal);
        o.put("swapUsed", Math.max(0, swapTotal - swapFree));

        // Storage
        try {
            StatFs sf = new StatFs(Environment.getDataDirectory().getPath());
            o.put("storageTotal", sf.getTotalBytes());
            o.put("storageUsed", sf.getTotalBytes() - sf.getAvailableBytes());
        } catch (Throwable ignored) {}

        // Uptime & loadavg
        RootShell.Result up = RootShell.exec("uptime 2>/dev/null; echo '---'; df -h 2>/dev/null | head -n 20", RootShell.isRootCached(), 4000);
        String[] parts = up.stdout.split("---", 2);
        o.put("uptime", parts[0].trim());
        o.put("df", parts.length > 1 ? parts[1].trim() : "");

        // Top processes
        RootShell.Result ps = RootShell.exec("ps -A -o PID,USER,RSS,NAME 2>/dev/null | head -n 45 || ps | head -n 45", RootShell.isRootCached(), 4000);
        o.put("processes", ps.stdout);
        return o;
    }

    private static long parseKb(String line) {
        String digits = line.replaceAll("[^0-9]", "");
        if (digits.isEmpty()) return 0;
        try { return Long.parseLong(digits) * 1024L; } catch (Throwable t) { return 0; }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x & 0xff));
        return sb.toString();
    }
}
