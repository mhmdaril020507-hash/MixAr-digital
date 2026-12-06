package com.sigitalll.mixer;

import android.annotation.SuppressLint;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import androidx.appcompat.app.AppCompatActivity;

public class MainActivity extends AppCompatActivity {

    private WebView mainWebView;
    private WebView dialogWebView;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        // 1. Menghubungkan WebView utama untuk UI HTML/JS mixer lokal
        mainWebView = findViewById(R.id.mainWebView);

        if (mainWebView != null) {
            WebSettings webSettings = mainWebView.getSettings();
            webSettings.setJavaScriptEnabled(true);
            webSettings.setDomStorageEnabled(true);
            webSettings.setLoadsImagesAutomatically(true);
            webSettings.setMediaPlaybackRequiresUserGesture(false);
            webSettings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

            mainWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    view.loadUrl(url);
                    return true;
                }
            });
            mainWebView.setWebChromeClient(new WebChromeClient());
            mainWebView.loadUrl("file:///android_asset/index.html");
        }

        // 2. Menghubungkan dan Mengonfigurasi WebView Modal (In-App Browser)
        // Pastikan Anda sudah menambahkan id R.id.dialogWebView di dalam file layout modal XML Anda
        dialogWebView = findViewById(R.id.dialogWebView);

        if (dialogWebView != null) {
            WebSettings dialogSettings = dialogWebView.getSettings();
            dialogSettings.setJavaScriptEnabled(true);
            dialogSettings.setDomStorageEnabled(true);
            dialogSettings.setLoadsImagesAutomatically(true);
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

            // Memuat halaman default (YouTube mobile) saat dialog siap
            dialogWebView.loadUrl("https://m.youtube.com");
        }
    }

    // Menangani tombol kembali (Back) agar kembali ke halaman web sebelumnya atau menutup dialog browser
    @Override
    public void onBackPressed() {
        if (dialogWebView != null && dialogWebView.isShown() && dialogWebView.canGoBack()) {
            dialogWebView.goBack();
        } else if (mainWebView != null && mainWebView.canGoBack()) {
            mainWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
