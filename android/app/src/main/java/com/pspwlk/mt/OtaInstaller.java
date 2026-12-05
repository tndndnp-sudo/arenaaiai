package com.pspwlk.mt;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * In-App APK downloader & installer:
 *  - Strict GitHub HTTPS host allowlist
 *  - Optional user-provided local Bearer token (for Private GitHub repositories!)
 *  - Exact SHA-256 verification before install
 *  - Installs via Root (`pm install -r`) if granted, else Android PackageInstaller.Session
 */
public final class OtaInstaller {

    public interface Listener {
        void onProgress(String stage, int pct, String message);
    }

    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
        "github.com",
        "raw.githubusercontent.com",
        "api.github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "codeload.github.com"
    ));

    private static volatile Listener activeListener;

    private OtaInstaller() {}

    public static void setListener(Listener l) {
        activeListener = l;
    }

    static void emitStatus(String stage, int pct, String msg) {
        Listener l = activeListener;
        if (l != null) {
            try { l.onProgress(stage, pct, msg); } catch (Throwable ignored) {}
        }
    }

    public static void downloadAndInstall(Context ctx, String apkUrl, String expectedSha256, String bearerToken, boolean preferRootInstall) {
        new Thread(() -> {
            File tmpApk = new File(ctx.getCacheDir(), "pspwlkmt_update.apk");
            try {
                validateUrl(apkUrl);
                emitStatus("download", 2, "Подключение к GitHub…");

                HttpURLConnection conn = openFollowingRedirects(apkUrl, bearerToken, 6);
                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new Exception("HTTP " + code + (code == 404 || code == 401 || code == 403
                        ? " (если репозиторий приватный — укажите read-only GitHub токен)"
                        : ""));
                }
                long total = conn.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long got = 0;
                int lastPct = -1;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream fos = new FileOutputStream(tmpApk)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                        md.update(buf, 0, n);
                        got += n;
                        int pct = total > 0 ? (int) Math.min(96, (got * 96) / total) : 50;
                        if (pct != lastPct) {
                            lastPct = pct;
                            String label = total > 0
                                ? String.format("Скачивание APK: %.2f / %.2f MB (%d%%)", got / 1048576.0, total / 1048576.0, pct)
                                : String.format("Скачивание APK: %.2f MB", got / 1048576.0);
                            emitStatus("download", pct, label);
                        }
                    }
                } finally {
                    conn.disconnect();
                }

                emitStatus("verify", 97, "Проверка SHA-256…");
                String actualSha = toHex(md.digest());
                if (expectedSha256 != null && expectedSha256.trim().length() == 64) {
                    if (!actualSha.equalsIgnoreCase(expectedSha256.trim())) {
                        tmpApk.delete();
                        throw new Exception("SHA-256 не совпал! Файл отклонён.");
                    }
                }

                // 1. Try silent direct root install if requested & root granted
                if (preferRootInstall && RootShell.checkRoot(false)) {
                    emitStatus("install", 99, "Установка через Root (pm install -r)…");
                    String staged = "/data/local/tmp/pspwlkmt_upd.apk";
                    String cmd = "cp " + RootShell.shQuote(tmpApk.getAbsolutePath()) + " " + staged
                            + " && chmod 0644 " + staged
                            + " && pm install -r " + staged
                            + "; rc=$?; rm -f " + staged + "; exit $rc";
                    RootShell.Result r = RootShell.exec(cmd, true, 90000);
                    if (r.ok() && r.stdout.contains("Success")) {
                        tmpApk.delete();
                        emitStatus("done", 100, "Обновление установлено через Root!");
                        return;
                    }
                }

                // 2. Standard Android PackageInstaller.Session (no external browser!)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        && !ctx.getPackageManager().canRequestPackageInstalls()) {
                    emitStatus("perm", 98, "Разрешите установку из неизвестных источников для pspwlkMT");
                    Intent pi = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + ctx.getPackageName()));
                    pi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(pi);
                    return;
                }

                emitStatus("install", 99, "Запуск PackageInstaller…");
                installWithSession(ctx, tmpApk);
            } catch (Throwable t) {
                emitStatus("error", 0, String.valueOf(t.getMessage()));
            }
        }, "pspwlk-ota").start();
    }

    private static void installWithSession(Context ctx, File apkFile) throws Exception {
        PackageInstaller installer = ctx.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setSize(apkFile.length());
        int sessionId = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(sessionId)) {
            // IMPORTANT: close session output stream before commit()!
            try (InputStream in = new FileInputStream(apkFile);
                 OutputStream sos = session.openWrite("pspwlkMT.apk", 0, apkFile.length())) {
                byte[] buf = new byte[32768];
                int n;
                while ((n = in.read(buf)) != -1) {
                    sos.write(buf, 0, n);
                }
                session.fsync(sos);
            }
            Intent cb = new Intent(ctx, InstallResultReceiver.class);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                flags |= PendingIntent.FLAG_MUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(ctx, sessionId, cb, flags);
            session.commit(pi.getIntentSender());
        }
    }

    private static HttpURLConnection openFollowingRedirects(String rawUrl, String token, int maxRedir) throws Exception {
        String cur = rawUrl;
        for (int i = 0; i <= maxRedir; i++) {
            validateUrl(cur);
            URL u = new URL(cur);
            HttpURLConnection conn = (HttpURLConnection) u.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "pspwlkMT-Updater/1.0");
            // Only forward GitHub token to GitHub API/raw hosts, NEVER to signed S3 redirects!
            String host = u.getHost().toLowerCase();
            if (token != null && !token.trim().isEmpty()
                    && (host.equals("api.github.com") || host.equals("raw.githubusercontent.com") || host.equals("github.com"))) {
                conn.setRequestProperty("Authorization", "Bearer " + token.trim());
                if (host.equals("api.github.com")) {
                    conn.setRequestProperty("Accept", "application/vnd.github.raw+json");
                }
            }
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new Exception("Пустой redirect");
                cur = new URL(u, loc).toString();
                continue;
            }
            return conn;
        }
        throw new Exception("Слишком много редиректов");
    }

    private static void validateUrl(String rawUrl) throws Exception {
        URL u = new URL(rawUrl);
        if (!"https".equalsIgnoreCase(u.getProtocol())) {
            throw new Exception("Разрешён только HTTPS");
        }
        String host = u.getHost().toLowerCase();
        if (!ALLOWED_HOSTS.contains(host)) {
            throw new Exception("Запрещённый хост обновления: " + host);
        }
    }

    private static String toHex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x & 0xff));
        return sb.toString();
    }
}
