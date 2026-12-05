package com.pspwlk.mt;

import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/**
 * Safe shell runner supporting both standard `sh` and elevated `su`
 * (Magisk / KernelSU / APatch / SuperSU) with timeouts & strict quoting.
 */
public final class RootShell {

    public static final class Result {
        public final int exitCode;
        public final String stdout;
        public final String stderr;
        public final boolean timedOut;

        public Result(int exitCode, String stdout, String stderr, boolean timedOut) {
            this.exitCode = exitCode;
            this.stdout = stdout != null ? stdout : "";
            this.stderr = stderr != null ? stderr : "";
            this.timedOut = timedOut;
        }

        public boolean ok() {
            return !timedOut && exitCode == 0;
        }
    }

    private static volatile Boolean cachedRoot = null;
    private static volatile String cachedSuInfo = "";

    private RootShell() {}

    /** POSIX single-quote escaping so arbitrary filenames cannot inject shell syntax. */
    public static String shQuote(String s) {
        if (s == null) return "''";
        return "'" + s.replace("'", "'\"'\"'") + "'";
    }

    public static boolean isRootCached() {
        return Boolean.TRUE.equals(cachedRoot);
    }

    public static String getSuInfo() {
        return cachedSuInfo != null ? cachedSuInfo : "";
    }

    /** Probe `su` access (may trigger Magisk / KernelSU prompt). */
    public static boolean checkRoot(boolean forceRefresh) {
        if (!forceRefresh && cachedRoot != null) {
            return cachedRoot;
        }
        try {
            Result r = exec("id -u", true, 8000);
            boolean granted = r.ok() && r.stdout.trim().equals("0");
            cachedRoot = granted;
            if (granted) {
                Result v = exec("su -v 2>/dev/null || which su", false, 3000);
                String raw = v.stdout.trim();
                if (raw.isEmpty()) {
                    Result kv = exec("ksud -V 2>/dev/null || magisk -v 2>/dev/null || echo su", true, 3000);
                    raw = kv.stdout.trim();
                }
                cachedSuInfo = raw.isEmpty() ? "su (uid=0)" : raw;
            } else {
                cachedSuInfo = hasSuBinary() ? "su found (denied)" : "no root";
            }
            return granted;
        } catch (Throwable t) {
            cachedRoot = false;
            cachedSuInfo = "no root";
            return false;
        }
    }

    public static boolean hasSuBinary() {
        String[] paths = {
            "/system/bin/su", "/system/xbin/su", "/sbin/su",
            "/vendor/bin/su", "/data/adb/ksu/bin/su", "/data/adb/ap/bin/su",
            "/data/adb/magisk/magisk", "/su/bin/su"
        };
        for (String p : paths) {
            if (new File(p).exists()) return true;
        }
        return false;
    }

    public static Result exec(String cmd, boolean asRoot, long timeoutMs) {
        return execWithInput(cmd, null, asRoot, timeoutMs, null);
    }

    public static Result execInDir(String cmd, String cwd, boolean asRoot, long timeoutMs) {
        String full = (cwd != null && !cwd.isEmpty())
            ? ("cd " + shQuote(cwd) + " 2>/dev/null; " + cmd)
            : cmd;
        return execWithInput(full, null, asRoot, timeoutMs, null);
    }

    public static Result execWithInput(String cmd, byte[] stdinBytes, boolean asRoot, long timeoutMs, String extraPath) {
        Process proc = null;
        try {
            String shell = asRoot ? "su" : "sh";
            ProcessBuilder pb = new ProcessBuilder(shell, "-c", wrapPath(cmd, extraPath));
            pb.redirectErrorStream(false);
            proc = pb.start();

            if (stdinBytes != null && stdinBytes.length > 0) {
                try (OutputStream os = proc.getOutputStream()) {
                    os.write(stdinBytes);
                    os.flush();
                } catch (Throwable ignored) {}
            } else {
                try {
                    proc.getOutputStream().close();
                } catch (Throwable ignored) {}
            }

            final Process pRef = proc;
            final ByteArrayOutputStream outBuf = new ByteArrayOutputStream();
            final ByteArrayOutputStream errBuf = new ByteArrayOutputStream();
            final int maxBytes = 4 * 1024 * 1024; // 4 MB cap to protect WebView RAM

            Thread tOut = new Thread(() -> drain(pRef.getInputStream(), outBuf, maxBytes), "sh-out");
            Thread tErr = new Thread(() -> drain(pRef.getErrorStream(), errBuf, 512 * 1024), "sh-err");
            tOut.start();
            tErr.start();

            long waitMs = Math.max(1000, timeoutMs);
            boolean finished = proc.waitFor(waitMs, TimeUnit.MILLISECONDS);
            if (!finished) {
                proc.destroyForcibly();
                tOut.join(500);
                tErr.join(500);
                return new Result(124,
                    outBuf.toString(StandardCharsets.UTF_8.name()),
                    errBuf.toString(StandardCharsets.UTF_8.name()) + "\n[timeout after " + (waitMs / 1000) + "s]",
                    true);
            }
            tOut.join(2000);
            tErr.join(2000);
            int code = proc.exitValue();
            return new Result(code,
                outBuf.toString(StandardCharsets.UTF_8.name()),
                errBuf.toString(StandardCharsets.UTF_8.name()),
                false);
        } catch (Throwable t) {
            if (proc != null) {
                try { proc.destroyForcibly(); } catch (Throwable ignored) {}
            }
            return new Result(-1, "", String.valueOf(t.getMessage()), false);
        }
    }

    /** Read raw bytes of a file via root using base64 encoding. */
    public static byte[] readFileBytesRoot(String path, long offset, int maxLen) throws Exception {
        String cmd;
        if (offset > 0 || maxLen > 0) {
            long count = maxLen > 0 ? maxLen : (2 * 1024 * 1024);
            cmd = "dd if=" + shQuote(path) + " bs=1 skip=" + offset + " count=" + count + " 2>/dev/null | base64";
        } else {
            cmd = "base64 " + shQuote(path);
        }
        Result r = exec(cmd, true, 20000);
        if (!r.ok() && r.stdout.trim().isEmpty()) {
            throw new Exception("root read failed: " + r.stderr.trim());
        }
        String cleaned = r.stdout.replaceAll("\\s+", "");
        if (cleaned.isEmpty()) return new byte[0];
        return Base64.decode(cleaned, Base64.DEFAULT);
    }

    /** Write raw bytes safely to a file via root (optional .bak backup). */
    public static void writeFileBytesRoot(String path, byte[] data, boolean makeBackup) throws Exception {
        String q = shQuote(path);
        String tmp = shQuote(path + ".pmt_tmp_" + System.currentTimeMillis());
        StringBuilder sb = new StringBuilder();
        if (makeBackup) {
            sb.append("if [ -f ").append(q).append(" ]; then cp -p ").append(q)
              .append(" ").append(shQuote(path + ".bak")).append(" 2>/dev/null || true; fi; ");
        }
        sb.append("cat > ").append(tmp).append(" && ");
        sb.append("if [ -e ").append(q).append(" ]; then ");
        sb.append("chmod --reference=").append(q).append(" ").append(tmp).append(" 2>/dev/null || true; ");
        sb.append("chown --reference=").append(q).append(" ").append(tmp).append(" 2>/dev/null || true; ");
        sb.append("fi; mv -f ").append(tmp).append(" ").append(q);
        Result r = execWithInput(sb.toString(), data, true, 25000, null);
        if (!r.ok()) {
            exec("rm -f " + tmp, true, 5000);
            throw new Exception("root write failed: " + r.stderr.trim());
        }
    }

    public static Result remount(String mountPoint, boolean rw) {
        String mode = rw ? "rw" : "ro";
        String mp = (mountPoint == null || mountPoint.isEmpty()) ? "/system" : mountPoint;
        String q = shQuote(mp);
        String cmd = "mount -o " + mode + ",remount " + q + " 2>&1 || toybox mount -o " + mode + ",remount " + q + " 2>&1";
        return exec(cmd, true, 10000);
    }

    private static String wrapPath(String cmd, String extra) {
        String termuxBin = "/data/data/com.termux/files/usr/bin";
        String base = "export PATH=\"$PATH:/system/bin:/system/xbin:/vendor/bin:/sbin";
        if (new File(termuxBin).isDirectory()) {
            base += ":" + termuxBin;
        }
        if (extra != null && !extra.isEmpty()) {
            base += ":" + extra;
        }
        base += "\"; ";
        return base + cmd;
    }

    private static void drain(InputStream in, ByteArrayOutputStream dst, int maxBytes) {
        byte[] buf = new byte[8192];
        int total = 0;
        try {
            int n;
            while ((n = in.read(buf)) != -1) {
                if (total < maxBytes) {
                    int keep = Math.min(n, maxBytes - total);
                    dst.write(buf, 0, keep);
                    total += keep;
                }
            }
        } catch (Throwable ignored) {
        } finally {
            try { in.close(); } catch (Throwable ignored) {}
        }
    }
}
