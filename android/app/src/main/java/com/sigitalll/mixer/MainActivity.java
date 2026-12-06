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
    private View browserModalContainer; // Wadah modal jika dibungkus layout terpisah, atau gunakan langsung dialogWebView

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

        // 3. Menghubungkan tombol "Browser" di antarmuka untuk memunculkan WebView dialog
        View openBrowserBtn = findViewById(R.id.openBrowserModal);
        if (openBrowserBtn != null && dialogWebView != null) {
            openBrowserBtn.setOnClickListener(v -> {
                // Ubah visibilitas menjadi tampil di atas mixer
                dialogWebView.setVisibility(View.VISIBLE);
                dialogWebView.bringToFront();
            });
        }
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
