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
    private View browserDialogContainer; // Referensi untuk panel kontainer browser di atas

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        // 1. Inisialisasi WebView Utama (Aplikasi Mixer HTML/JS lokal di bagian bawah)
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

        // Inisialisasi kontainer panel browser di atas
        browserDialogContainer = findViewById(R.id.browserDialog);

        // 2. Inisialisasi WebView Dialog In-App Browser (di bagian atas)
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
            // Tampilkan panel browser di atas
            if (browserDialogContainer != null) {
                browserDialogContainer.setVisibility(View.VISIBLE);
            }

            // Muat URL dan aktifkan fokus pada dialogWebView
            if (dialogWebView != null) {
                if (url != null && !url.isEmpty()) {
                    dialogWebView.loadUrl(url);
                }
                dialogWebView.setVisibility(View.VISIBLE);
                dialogWebView.requestFocus();
            }
        });
    }

    @JavascriptInterface
    public void closeBrowser() {
        runOnUiThread(() -> {
            // Sembunyikan panel browser di atas
            if (browserDialogContainer != null) {
                browserDialogContainer.setVisibility(View.GONE);
            }
            if (dialogWebView != null) {
                dialogWebView.setVisibility(View.GONE);
            }
        });
    }

    // Menangani tombol kembali fisik/navigasi Android
    @Override
    public void onBackPressed() {
        // Jika panel browser sedang terbuka dan halaman web di dalamnya bisa kembali, lakukan navigasi mundur di browser dulu
        if (browserDialogContainer != null && browserDialogContainer.getVisibility() == View.VISIBLE) {
            if (dialogWebView != null && dialogWebView.canGoBack()) {
                dialogWebView.goBack();
            } else {
                // Jika sudah mentok, tutup panel browser
                browserDialogContainer.setVisibility(View.GONE);
                if (dialogWebView != null) {
                    dialogWebView.setVisibility(View.GONE);
                }
            }
        } else if (mainWebView != null && mainWebView.canGoBack()) {
            mainWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
