package com.sigitalll.mixer;

import android.annotation.SuppressLint;
import android.os.Bundle;
import android.view.View;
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

        // 1. Inisialisasi WebView Utama (Aplikasi Mixer)
        mainWebView = findViewById(R.id.mainWebView);
        if (mainWebView != null) {
            WebSettings settings = mainWebView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            
            mainWebView.setWebViewClient(new WebViewClient());
            mainWebView.setWebChromeClient(new WebChromeClient());
            mainWebView.loadUrl("file:///android_asset/index.html");
        }

        // 2. Inisialisasi WebView Modal (In-App Browser Native)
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
            dialogWebView.loadUrl("https://m.youtube.com");
        }
    }

    // Fungsi untuk menampilkan WebView dialog browser native
    public void showDialogBrowser(String url) {
        if (dialogWebView != null) {
            dialogWebView.loadUrl(url);
            dialogWebView.setVisibility(View.VISIBLE);
        }
    }

    // Fungsi untuk menyembunyikan WebView dialog browser native
    public void hideDialogBrowser() {
        if (dialogWebView != null) {
            dialogWebView.setVisibility(View.GONE);
        }
    }

    // Menangani tombol kembali fisik/navigasi Android
    @Override
    public void onBackPressed() {
        if (dialogWebView != null && dialogWebView.getVisibility() == View.VISIBLE) {
            dialogWebView.setVisibility(View.GONE);
        } else if (mainWebView != null && mainWebView.canGoBack()) {
            mainWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
