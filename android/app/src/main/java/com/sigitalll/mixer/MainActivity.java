package com.sigitalll.mixer;

import android.annotation.SuppressLint;
import android.os.Bundle;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.appcompat.app.AppCompatActivity;

public class MainActivity extends AppCompatActivity {

    private WebView mainWebView;
    private WebView dialogWebView;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        // 1. Inisialisasi WebView Utama (Aplikasi Mixer HTML/JS lokal)
        mainWebView = findViewById(R.id.mainWebView);
        if (mainWebView != null) {
            WebSettings settings = mainWebView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            
            // Daftarkan Jembatan (Bridge) agar file web (app.js) bisa memanggil fungsi Android
            mainWebView.addJavascriptInterface(this, "AndroidBridge");

            mainWebView.setWebViewClient(new WebViewClient());
            mainWebView.setWebChromeClient(new WebChromeClient());
            mainWebView.loadUrl("file:///android_asset/index.html");
        }

        // 2. Inisialisasi WebView Dialog In-App Browser
        dialogWebView = findViewById(R.id.dialogWebView);
        if (dialogWebView != null) {
            WebSettings dialogSettings = dialogWebView.getSettings();
            dialogSettings.setJavaScriptEnabled(true);
            dialogSettings.setDomStorageEnabled(true);
            dialogSettings.setMediaPlaybackRequiresUserGesture(false);
            dialogSettings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

            dialogWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    view.loadUrl(url);
                    return true;
                }
            });
            dialogWebView.setWebChromeClient(new WebChromeClient());
            
            // Muat URL default YouTube mobile
            dialogWebView.loadUrl("https://m.youtube.com");
        }
    }

    // --- FUNGSI BRIDGE YANG DAPAT DIPANGGIL DARI JAVASCRIPT (app.js) ---
    @JavascriptInterface
    public void openBrowser(String url) {
        runOnUiThread(() -> {
            if (dialogWebView != null) {
                if (url != null && !url.isEmpty()) {
                    dialogWebView.loadUrl(url);
                }
                // Paksa tampil, bawa ke lapisan teratas, dan berikan fokus interaksi
                dialogWebView.setVisibility(View.VISIBLE);
                dialogWebView.bringToFront();
                dialogWebView.requestFocus();
            }
        });
    }

    @JavascriptInterface
    public void closeBrowser() {
        runOnUiThread(() -> {
            if (dialogWebView != null) {
                dialogWebView.setVisibility(View.GONE);
            }
        });
    }

    // Menangani tombol kembali fisik/navigasi Android agar menutup browser modal terlebih dahulu
    @Override
    public void onBackPressed() {
        if (dialogWebView != null && dialogWebView.getVisibility() == View.VISIBLE) {
            // Jika browser dialog sedang terbuka, sembunyikan kembali
            dialogWebView.setVisibility(View.GONE);
        } else if (mainWebView != null && mainWebView.canGoBack()) {
            mainWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
