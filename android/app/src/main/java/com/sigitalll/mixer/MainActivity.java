package com.sigitalll.mixer;

import android.annotation.SuppressLint;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.inputmethod.EditorInfo;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;

import com.getcapacitor.BridgeActivity;
import java.net.URLEncoder;

public class MainActivity extends BridgeActivity {

    private WebView browserWebView;
    private LinearLayout browserPanel;
    private EditText urlInput;
    private boolean isExpanded = false;

    private static final String HOME_HTML = "<!DOCTYPE html><html><head><meta name='viewport' content='width=device-width,initial-scale=1'>" +
        "<style>body{margin:0;background:#26282b;color:#e8eaed;font-family:sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;padding:16px;box-sizing:border-box}" +
        "h2{font-weight:500;font-size:18px;margin-bottom:16px;color:#f1f3f4}" +
        ".search-row{display:flex;width:100%;max-width:460px;gap:8px;margin-bottom:20px}" +
        "input{flex:1;height:40px;border-radius:20px;border:1px solid #3c4043;background:#303134;color:#fff;padding:0 16px;font-size:13px;outline:none}" +
        "button.go{height:40px;padding:0 20px;border-radius:20px;border:1px solid #3c4043;background:#3c4043;color:#e8eaed;font-size:13px;cursor:pointer}" +
        ".shortcuts{display:flex;gap:12px;width:100%;max-width:460px;justify-content:center}" +
        ".card{flex:1;background:#303134;border:1px solid #3c4043;border-radius:10px;padding:14px 8px;text-align:center;text-decoration:none;color:#e8eaed;display:flex;flex-direction:column;align-items:center;gap:6px}" +
        ".card b{font-size:16px}.card span{font-size:11px;color:#bdc1c6}</style></head><body>" +
        "<h2>Cari atau ketik alamat</h2>" +
        "<form class='search-row' onsubmit=\"event.preventDefault();var q=document.getElementById('q').value.trim();if(q){location.href=q.includes('.')&&!q.includes(' ')?(q.startsWith('http')?q:'https://'+q):'https://www.google.com/search?q='+encodeURIComponent(q);}\">" +
        "<input id='q' placeholder='Cari di web'><button class='go' type='submit'>Cari</button></form>" +
        "<div class='shortcuts'>" +
        "<a class='card' href='https://m.youtube.com'><b>▶</b><span>YouTube</span></a>" +
        "<a class='card' href='https://www.google.com'><b>G</b><span>Google</span></a>" +
        "<a class='card' href='https://id.m.wikipedia.org'><b>W</b><span>Wikipedia</span></a>" +
        "</div></body></html>";

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        browserPanel = findViewById(R.id.browserPanel);
        urlInput = findViewById(R.id.urlInput);
        browserWebView = findViewById(R.id.browserWebView);

        // Menyelipkan WebView bawaan Capacitor ke dalam container bawah secara aman
        WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
        if (capWebView != null) {
            if (capWebView.getParent() != null) {
                ((android.view.ViewGroup) capWebView.getParent()).removeView(capWebView);
            }
            LinearLayout mainContainer = findViewById(R.id.mainWebViewContainer);
            if (mainContainer != null) {
                mainContainer.addView(capWebView, new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.MATCH_PARENT
                ));
            }
        }

        // 1. Setup WebView Browser Atas (YouTube / Web)
        WebSettings bSettings = browserWebView.getSettings();
        bSettings.setJavaScriptEnabled(true);
        bSettings.setDomStorageEnabled(true);
        bSettings.setMediaPlaybackRequiresUserGesture(false);
        bSettings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        bSettings.setUserAgentString("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");

        // Daftarkan JavascriptInterface agar dapat diakses dari halaman web atas
        browserWebView.addJavascriptInterface(this, "AndroidBridge");

        browserWebView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (url != null && !url.startsWith("data:") && !url.equals("about:blank")) {
                    urlInput.setText(url);
                } else {
                    urlInput.setText("");
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Menyuntikkan skrip pemantau audio ke dalam halaman YouTube/Browser Atas secara otomatis
                String injectionScript = 
                    "if (!window._audioHookInitialized) {" +
                    "   window._audioHookInitialized = true;" +
                    "   setInterval(function() {" +
                    "       var vids = document.querySelectorAll('video, audio');" +
                    "       for(var i=0; i<vids.length; i++) {" +
                    "           if(!vids[i]._hooked && !vids[i].paused) {" +
                    "               vids[i]._hooked = true;" +
                    "               try {" +
                    "                   var audioCtx = new (window.AudioContext || window.webkitAudioContext)();" +
                    "                   var src = audioCtx.createMediaElementSource(vids[i]);" +
                    "                   var analyser = audioCtx.createAnalyser();" +
                    "                   src.connect(analyser);" +
                    "                   analyser.connect(audioCtx.destination);" +
                    "                   analyser.fftSize = 256;" +
                    "                   var dataArray = new Uint8Array(analyser.frequencyBinCount);" +
                    "                   setInterval(function() {" +
                    "                       analyser.getByteFrequencyData(dataArray);" +
                    "                       var sum = 0;" +
                    "                       for(var j=0; j<dataArray.length; j++) { sum += dataArray[j]; }" +
                    "                       var avg = sum / dataArray.length;" +
                    "                       if(window.AndroidBridge && typeof window.AndroidBridge.onBrowserAudioLevel === 'function') {" +
                    "                           window.AndroidBridge.onBrowserAudioLevel(avg);" +
                    "                       }" +
                    "                   }, 100);" +
                    "               } catch(e) {}" +
                    "           }" +
                    "       }" +
                    "   }, 1500);" +
                    "}";
                browserWebView.evaluateJavascript(injectionScript, null);
            }
        });

        browserWebView.setWebChromeClient(new WebChromeClient());
        loadHomePage();

        // 2. Tombol Kontrol Browser Native
        Button btnBack = findViewById(R.id.btnBack);
        Button btnForward = findViewById(R.id.btnForward);
        Button btnReload = findViewById(R.id.btnReload);
        Button btnHome = findViewById(R.id.btnHome);
        Button btnToggleSize = findViewById(R.id.btnToggleSize);
        Button btnCloseBrowser = findViewById(R.id.btnCloseBrowser);

        if (btnBack != null) btnBack.setOnClickListener(v -> { if (browserWebView.canGoBack()) browserWebView.goBack(); });
        if (btnForward != null) btnForward.setOnClickListener(v -> { if (browserWebView.canGoForward()) browserWebView.goForward(); });
        if (btnReload != null) btnReload.setOnClickListener(v -> browserWebView.reload());
        if (btnHome != null) btnHome.setOnClickListener(v -> loadHomePage());

        if (btnToggleSize != null) {
            btnToggleSize.setOnClickListener(v -> {
                isExpanded = !isExpanded;
                LinearLayout.LayoutParams bParams = (LinearLayout.LayoutParams) browserPanel.getLayoutParams();
                View containerView = findViewById(R.id.mainWebViewContainer);
                LinearLayout.LayoutParams mParams = (LinearLayout.LayoutParams) containerView.getLayoutParams();
                if (isExpanded) {
                    bParams.weight = 0.72f;
                    mParams.weight = 0.28f;
                } else {
                    bParams.weight = 0.48f;
                    mParams.weight = 0.52f;
                }
                browserPanel.setLayoutParams(bParams);
                containerView.setLayoutParams(mParams);
            });
        }

        if (btnCloseBrowser != null) {
            btnCloseBrowser.setOnClickListener(v -> browserPanel.setVisibility(View.GONE));
        }

        if (urlInput != null) {
            urlInput.setOnEditorActionListener((v, actionId, event) -> {
                if (actionId == EditorInfo.IME_ACTION_GO || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                    navigateUrl(urlInput.getText().toString().trim());
                    return true;
                }
                return false;
            });
        }
    }

    private void loadHomePage() {
        if (urlInput != null) urlInput.setText("");
        browserWebView.loadDataWithBaseURL("https://home.local", HOME_HTML, "text/html", "UTF-8", null);
    }

    private void navigateUrl(String query) {
        if (query.isEmpty()) return;
        try {
            if (query.startsWith("http://") || query.startsWith("https://")) {
                browserWebView.loadUrl(query);
            } else if (query.contains(".") && !query.contains(" ")) {
                browserWebView.loadUrl("https://" + query);
            } else {
                browserWebView.loadUrl("https://www.google.com/search?q=" + URLEncoder.encode(query, "UTF-8"));
            }
        } catch (Exception e) {
            browserWebView.loadUrl("https://m.youtube.com");
        }
    }

    @JavascriptInterface
    public void openBrowser(String url) {
        runOnUiThread(() -> {
            browserPanel.setVisibility(View.VISIBLE);
            if (url != null && !url.isEmpty()) {
                navigateUrl(url);
            }
        });
    }

    @JavascriptInterface
    public void closeBrowser() {
        runOnUiThread(() -> browserPanel.setVisibility(View.GONE));
    }

    // Menerima perintah volume dari fader Channel 3 di app.js
    @JavascriptInterface
    public void setBrowserVolume(float volume) {
        runOnUiThread(() -> {
            if (browserWebView != null) {
                String js = "var mediaElements = document.querySelectorAll('video, audio');" +
                            "for(var i=0; i<mediaElements.length; i++) { mediaElements[i].volume = " + volume + "; }";
                browserWebView.evaluateJavascript(js, null);
            }
        });
    }

    // Mengirim data level audio dari browser atas ke WebView Capacitor bawah (Channel 3 Meter)
    @JavascriptInterface
    public void onBrowserAudioLevel(float level) {
        runOnUiThread(() -> {
            WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
            if (capWebView != null) {
                // Meneruskan data amplitudo ke fungsi JavaScript di app.js mixer bawah
                String js = "if(window.updateBrowserMeter) { window.updateBrowserMeter(" + level + "); }";
                capWebView.evaluateJavascript(js, null);
            }
        });
    }
}
