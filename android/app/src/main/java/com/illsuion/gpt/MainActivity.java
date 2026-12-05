package com.illsuion.gpt;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.DownloadListener;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Android host Activity for illsuion gpt (User & Admin editions).
 * Loads the embedded local neural engine and Int8 trained weights from file:///android_asset/.
 * Supports optional HTTPS web reading, GitHub cloud DB sync, /Learn_how self-learning,
 * unlimited IndexedDB storage, and mandatory in-app APK update downloads via DownloadListener.
 * Remote content is parsed strictly as escaped plain text / Markdown (never raw innerHTML).
 */
public class MainActivity extends Activity implements DownloadListener {
    private static final String ALLOWED_RAW_PREFIX =
            "https://raw.githubusercontent.com/tndndnp-sudo/arenaaiai/";
    private static final String ALLOWED_GH_PREFIX =
            "https://github.com/tndndnp-sudo/arenaaiai/";

    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        Window window = getWindow();
        window.setStatusBarColor(0xFFF7F6F2);
        window.setNavigationBarColor(0xFFF7F6F2);
        View decor = window.getDecorView();
        // SYSTEM_UI_FLAG_LIGHT_STATUS_BAR (0x2000) | SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR (0x0010)
        decor.setSystemUiVisibility(0x2010);

        WebView wv = new WebView(this);
        this.webView = wv;
        wv.setBackgroundColor(0xFFF7F6F2);
        wv.setOverScrollMode(View.OVER_SCROLL_NEVER);

        WebSettings settings = wv.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(true);
        // Enables cross-origin HTTPS fetch() from bundled file:///android_asset/index.html for GitHub DB sync & /Learn_how
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);

        wv.setWebViewClient(new WebViewClient());
        wv.setWebChromeClient(new WebChromeClient());
        wv.setDownloadListener(this);
        wv.loadUrl("file:///android_asset/index.html");

        setContentView(wv);
    }

    @Override
    public void onDownloadStart(
            String url,
            String userAgent,
            String contentDisposition,
            String mimetype,
            long contentLength
    ) {
        if (url == null) {
            return;
        }
        if (!url.startsWith(ALLOWED_RAW_PREFIX) && !url.startsWith(ALLOWED_GH_PREFIX)) {
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            startActivity(intent);
        } catch (Exception ignored) {
            // Best-effort handoff to Android browser / package installer
        }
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
