package com.illsuion.gpt;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * Android host Activity for illsuion gpt v2.6.0 (User & Admin editions).
 * - Dark system bars by default (0xFF0E1015), dynamically synced with in-app theme toggle.
 * - Supports instant in-app OTA updates (IndexedDB) AND native in-app APK updates via
 *   Android PackageInstaller (zero browser redirect!).
 */
public class MainActivity extends Activity implements DownloadListener {
    private static final String ALLOWED_RAW_PREFIX =
            "https://raw.githubusercontent.com/tndndnp-sudo/arenaaiai/";
    private static final String ALLOWED_GH_PREFIX =
            "https://github.com/tndndnp-sudo/arenaaiai/";
    private static final String ACTION_INSTALL_RESULT =
            "com.illsuion.gpt.INSTALL_RESULT";

    private static final int DARK_BG = 0xFF0E1015;
    private static final int LIGHT_BG = 0xFFF7F6F2;

    private static final int REQ_FILE_CHOOSER = 7041;
    private WebView webView;
    private ValueCallback<Uri[]> filePathCallback;
    private volatile boolean installBusy = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        applySystemBars(true);

        WebView wv = new WebView(this);
        this.webView = wv;
        wv.setBackgroundColor(DARK_BG);
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);

        wv.setWebViewClient(new WebViewClient());
        wv.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    pick.addCategory(Intent.CATEGORY_OPENABLE);
                    pick.setType("*/*");
                    startActivityForResult(pick, REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });
        wv.setDownloadListener(this);
        wv.addJavascriptInterface(new NativeBridge(), "IllsuionNative");
        wv.loadUrl("file:///android_asset/index.html");

        setContentView(wv);
    }

    private void applySystemBars(boolean isDark) {
        Window window = getWindow();
        int bg = isDark ? DARK_BG : LIGHT_BG;
        window.setStatusBarColor(bg);
        window.setNavigationBarColor(bg);
        View decor = window.getDecorView();
        // 0 = light icons on dark bar; 0x2010 = dark icons on light bar (LIGHT_STATUS_BAR | LIGHT_NAVIGATION_BAR)
        decor.setSystemUiVisibility(isDark ? 0 : 0x2010);
        if (this.webView != null) {
            this.webView.setBackgroundColor(bg);
        }
    }

    private boolean isAllowedUpdateUrl(String url) {
        return url != null && (url.startsWith(ALLOWED_RAW_PREFIX) || url.startsWith(ALLOWED_GH_PREFIX));
    }

    private void emitProgress(int pct, long done, long total, String stage, String err) {
        final String safeStage = stage == null ? "" : stage.replace("'", "\\'");
        final String safeErr = err == null ? "" : err.replace("\\", "\\\\").replace("'", "\\'").replace("\n", " ");
        final String js = "window.__illsuionNativeUpdateProgress && window.__illsuionNativeUpdateProgress("
                + pct + "," + done + "," + total + ",'" + safeStage + "','" + safeErr + "');";
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private void startInAppApkInstall(final String apkUrl, final String expectedSha256) {
        if (!isAllowedUpdateUrl(apkUrl)) {
            emitProgress(0, 0, 0, "error", "URL обновления не из официального репозитория.");
            return;
        }
        if (installBusy) {
            return;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && !getPackageManager().canRequestPackageInstalls()) {
            emitProgress(92, 0, 0, "permission", "");
            try {
                Intent perm = new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())
                );
                startActivity(perm);
            } catch (Exception ignored) {
            }
            return;
        }

        installBusy = true;
        new Thread(() -> {
            File tmp = new File(getCacheDir(), "illsuion_update.apk");
            HttpURLConnection conn = null;
            try {
                URL u = new URL(apkUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(true);
                conn.connect();

                int code = conn.getResponseCode();
                if (code < 200 || code >= 300) {
                    throw new Exception("HTTP " + code);
                }
                long total = conn.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long done = 0;
                int lastPct = -1;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        md.update(buf, 0, n);
                        done += n;
                        int pct = total > 0 ? (int) Math.min(85, (done * 85L) / total) : 40;
                        if (pct != lastPct) {
                            lastPct = pct;
                            emitProgress(pct, done, total, "downloading", "");
                        }
                    }
                    out.flush();
                }

                if (expectedSha256 != null && expectedSha256.trim().length() == 64) {
                    emitProgress(88, done, total, "verify", "");
                    byte[] dig = md.digest();
                    StringBuilder sb = new StringBuilder(64);
                    for (byte b : dig) {
                        sb.append(String.format("%02x", b & 0xff));
                    }
                    if (!sb.toString().equalsIgnoreCase(expectedSha256.trim())) {
                        throw new Exception("Не совпал SHA-256 файла APK");
                    }
                }

                PackageInstaller installer = getPackageManager().getPackageInstaller();
                PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                        PackageInstaller.SessionParams.MODE_FULL_INSTALL
                );
                params.setAppPackageName(getPackageName());
                params.setSize(tmp.length());
                int sessionId = installer.createSession(params);
                try (PackageInstaller.Session session = installer.openSession(sessionId)) {
                    try (FileInputStream fis = new FileInputStream(tmp);
                         OutputStream sos = session.openWrite("update.apk", 0, tmp.length())) {
                        byte[] buf = new byte[32768];
                        int n;
                        while ((n = fis.read(buf)) > 0) {
                            sos.write(buf, 0, n);
                        }
                        session.fsync(sos);
                    }

                    Intent cb = new Intent(MainActivity.this, MainActivity.class);
                    cb.setAction(ACTION_INSTALL_RESULT);
                    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                    if (Build.VERSION.SDK_INT >= 31) {
                        flags |= PendingIntent.FLAG_MUTABLE;
                    }
                    PendingIntent pi = PendingIntent.getActivity(MainActivity.this, sessionId, cb, flags);
                    emitProgress(96, done, total, "installing", "");
                    session.commit(pi.getIntentSender());
                }
            } catch (Exception e) {
                emitProgress(0, 0, 0, "error", e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
                if (tmp.exists()) tmp.delete();
                installBusy = false;
            }
        }).start();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER && filePathCallback != null) {
            Uri[] result = null;
            if (resultCode == Activity.RESULT_OK && data != null && data.getData() != null) {
                result = new Uri[] { data.getData() };
            }
            filePathCallback.onReceiveValue(result);
            filePathCallback = null;
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent != null && ACTION_INSTALL_RESULT.equals(intent.getAction())) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
                if (confirm != null) {
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(confirm);
                }
            } else if (status != PackageInstaller.STATUS_SUCCESS) {
                String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                emitProgress(0, 0, 0, "error", msg != null ? msg : ("Код установки: " + status));
            }
        }
    }

    private class NativeBridge {
        @JavascriptInterface
        public void installApk(String url, String expectedSha256) {
            startInAppApkInstall(url, expectedSha256);
        }

        @JavascriptInterface
        public void setSystemBars(final boolean isDark) {
            runOnUiThread(() -> applySystemBars(isDark));
        }
    }

    @Override
    public void onDownloadStart(
            String url,
            String userAgent,
            String contentDisposition,
            String mimetype,
            long contentLength
    ) {
        if (!isAllowedUpdateUrl(url)) {
            return;
        }
        // Intercept APK downloads INSIDE the app using PackageInstaller (never launches Chrome!)
        startInAppApkInstall(url, "");
    }

    @Override
    public void onBackPressed() {
        if (this.webView != null && this.webView.canGoBack()) {
            this.webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (this.webView != null) {
            this.webView.onResume();
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (this.webView != null) {
            this.webView.onPause();
        }
    }

    @Override
    protected void onDestroy() {
        if (this.webView != null) {
            this.webView.destroy();
            this.webView = null;
        }
        super.onDestroy();
    }
}
