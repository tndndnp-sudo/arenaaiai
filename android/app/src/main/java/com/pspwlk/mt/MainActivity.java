package com.pspwlk.mt;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.ConsoleMessage;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

/**
 * Main host Activity for pspwlkMT — hybrid native Android root backend + hardware-accelerated
 * animated WebView UI with In-App OTA support, auto-lock on background & optional FLAG_SECURE.
 */
public class MainActivity extends Activity {

    private static final int REQ_STORAGE = 4101;
    private static final int REQ_FILE_CHOOSER = 4102;

    private WebView webView;
    private NativeBridge bridge;
    private ValueCallback<Uri[]> fileUploadCb;

    @SuppressLint({"SetJavaScriptEnabled", "JavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        SharedPreferences prefs = getSharedPreferences("pspwlk_mt_prefs", MODE_PRIVATE);
        if (prefs.getBoolean("flag_secure", false)) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }

        applySystemBars("#090B14", false);

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#090B14"));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        ws.setAllowFileAccessFromFileURLs(true);
        ws.setAllowUniversalAccessFromFileURLs(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);
        ws.setBuiltInZoomControls(false);
        ws.setDisplayZoomControls(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            ws.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        bridge = new NativeBridge(this);
        webView.addJavascriptInterface(bridge, "PspwlkNative");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme() != null ? uri.getScheme().toLowerCase() : "";
                if (scheme.equals("file") || scheme.equals("blob") || scheme.equals("data") || scheme.equals("about")) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Throwable ignored) {}
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView wv, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileUploadCb != null) {
                    fileUploadCb.onReceiveValue(null);
                }
                fileUploadCb = cb;
                try {
                    Intent i = params.createIntent();
                    startActivityForResult(i, REQ_FILE_CHOOSER);
                    return true;
                } catch (Throwable t) {
                    fileUploadCb = null;
                    return false;
                }
            }
        });

        setContentView(webView);
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onPause() {
        super.onPause();
        emitJsEvent("background", "{}");
    }

    @Override
    protected void onResume() {
        super.onResume();
        emitJsEvent("resume", "{\"storageGranted\":" + hasStoragePermission() + "}");
    }

    @Override
    protected void onDestroy() {
        if (bridge != null) bridge.shutdown();
        if (webView != null) {
            webView.removeJavascriptInterface("PspwlkNative");
            webView.destroy();
        }
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript(
                "(function(){ return window.__pspwlkOnBack ? window.__pspwlkOnBack() : false; })()",
                val -> {
                    if (!"true".equals(val)) {
                        runOnUiThread(super::onBackPressed);
                    }
                }
            );
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER && fileUploadCb != null) {
            Uri[] res = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            fileUploadCb.onReceiveValue(res);
            fileUploadCb = null;
        }
    }

    public boolean hasStoragePermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    public void requestAllFilesPermission() {
        runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                try {
                    Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                            Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Throwable t) {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
                    } catch (Throwable ignored) {}
                }
            } else {
                requestPermissions(new String[]{
                    Manifest.permission.READ_EXTERNAL_STORAGE,
                    Manifest.permission.WRITE_EXTERNAL_STORAGE
                }, REQ_STORAGE);
            }
        });
    }

    @SuppressWarnings("deprecation")
    public void applySystemBars(String hex, boolean lightIcons) {
        runOnUiThread(() -> {
            try {
                int color = Color.parseColor(hex != null && hex.startsWith("#") ? hex : "#090B14");
                Window w = getWindow();
                w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
                w.setStatusBarColor(color);
                w.setNavigationBarColor(color);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    WindowInsetsController c = w.getInsetsController();
                    if (c != null) {
                        int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                                 | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                        c.setSystemBarsAppearance(lightIcons ? mask : 0, mask);
                    }
                } else {
                    int flags = w.getDecorView().getSystemUiVisibility();
                    if (lightIcons) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    w.getDecorView().setSystemUiVisibility(flags);
                }
            } catch (Throwable ignored) {}
        });
    }

    public void applyFlagSecure(boolean secure) {
        runOnUiThread(() -> {
            if (secure) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        });
    }

    public void resolveJsCall(String reqId, String jsonPayload) {
        final String js = "window.__pspwlkNativeResolve&&window.__pspwlkNativeResolve("
                + JSONObject.quote(reqId) + "," + JSONObject.quote(jsonPayload) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    public void emitJsEvent(String name, String jsonPayload) {
        final String js = "window.__pspwlkNativeEvent&&window.__pspwlkNativeEvent("
                + JSONObject.quote(name) + "," + JSONObject.quote(jsonPayload) + ");";
        runOnUiThread(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    public String getVersionNameSafe() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return pi.versionName != null ? pi.versionName : "1.0.0";
        } catch (Throwable t) {
            return "1.0.0";
        }
    }

    @SuppressWarnings("deprecation")
    public long getVersionCodeSafe() {
        try {
            PackageInfo pi = getPackageManager().getPackageInfo(getPackageName(), 0);
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? pi.getLongVersionCode() : pi.versionCode;
        } catch (Throwable t) {
            return 1L;
        }
    }
}
