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

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        // Menghubungkan WebView utama (jika menggunakan WebView untuk seluruh UI HTML/JS lokal)
        mainWebView = findViewById(R.id.mainWebView);

        if (mainWebView != null) {
            WebSettings webSettings = mainWebView.getSettings();
            
            // Konfigurasi penting agar aplikasi web mixer berjalan sempurna
            webSettings.setJavaScriptEnabled(true);
            webSettings.setDomStorageEnabled(true);
            webSettings.setLoadsImagesAutomatically(true);
            webSettings.setMediaPlaybackRequiresUserGesture(false); // Mengizinkan autoplay audio/video
            webSettings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

            // Mencegah link terbuka ke browser luar (Chrome/Safari)
            mainWebView.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    view.loadUrl(url);
                    return true;
                }
            });

            mainWebView.setWebChromeClient(new WebChromeClient());

            // Memuat file index.html utama dari folder assets proyek Anda
            mainWebView.loadUrl("file:///android_asset/index.html");
        }
    }

    // Menangani tombol kembali (Back) agar kembali ke halaman web sebelumnya alih-alih keluar aplikasi
    @Override
    public void onBackPressed() {
        if (mainWebView != null && mainWebView.canGoBack()) {
            mainWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
