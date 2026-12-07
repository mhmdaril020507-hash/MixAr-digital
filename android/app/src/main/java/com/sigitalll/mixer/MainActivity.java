package com.sigitalll.mixer;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Bundle;
import android.util.Base64;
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

    // Variabel pendukung Audio Capture (MediaProjection & AudioRecord)
    private MediaProjectionManager projectionManager;
    private MediaProjection mediaProjection;
    private AudioRecord audioRecord;
    private boolean isRecordingAudio = false;
    private Thread audioCaptureThread;

    private static final int REQUEST_MEDIA_PROJECTION = 1001;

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
        projectionManager = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);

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
            // Daftarkan jembatan komunikasi pada capWebView
            capWebView.addJavascriptInterface(this, "AndroidBridge");
        }

        // 1. Setup WebView Browser Atas (YouTube / Web)
        WebSettings bSettings = browserWebView.getSettings();
        bSettings.setJavaScriptEnabled(true);
        bSettings.setDomStorageEnabled(true);
        bSettings.setMediaPlaybackRequiresUserGesture(false);
        bSettings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        bSettings.setUserAgentString("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");

        // Daftarkan JavascriptInterface pada browserWebView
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
                // Script otomatisasi opsional untuk mendeteksi pemutaran media
                String injectionScript = 
                    "if (!window._audioHookInitialized) {" +
                    "   window._audioHookInitialized = true;" +
                    "   setInterval(function() {" +
                    "       var vids = document.querySelectorAll('video, audio');" +
                    "       var active = false;" +
                    "       for(var i=0; i<vids.length; i++) {" +
                    "           if(!vids[i].paused && !vids[i].ended) { active = true; break; }" +
                    "       }" +
                    "   }, 500);" +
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

    // -------------------------------------------------------------------------
    // INTEGRASI AUDIO CAPTURE (MEDIA PROJECTION & AUDIO RECORD) UNTUK APP.JS
    // -------------------------------------------------------------------------

    @JavascriptInterface
    public void startBrowserAudioCapture() {
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            if (projectionManager != null) {
                Intent permissionIntent = projectionManager.createScreenCaptureIntent();
                startActivityForResult(permissionIntent, REQUEST_MEDIA_PROJECTION);
            }
        } else {
            runOnUiThread(() -> {
                WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
                if (capWebView != null) {
                    capWebView.evaluateJavascript("if(typeof window.onBrowserCaptureStopped === 'function') { window.onBrowserCaptureStopped('Android minimal versi 10 (Q) diperlukan untuk audio capture.'); }", null);
                }
            });
        }
    }

    @JavascriptInterface
    public void stopBrowserAudioCapture() {
        stopAudioCaptureInternal();
        runOnUiThread(() -> {
            WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
            if (capWebView != null) {
                capWebView.evaluateJavascript("if(typeof window.onBrowserCaptureStopped === 'function') { window.onBrowserCaptureStopped('Audio capture dihentikan.'); }", null);
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_MEDIA_PROJECTION) {
            if (resultCode == RESULT_OK && projectionManager != null && android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
                mediaProjection = projectionManager.getMediaProjection(resultCode, data);
                startAudioCaptureService();
            } else {
                runOnUiThread(() -> {
                    WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
                    if (capWebView != null) {
                        capWebView.evaluateJavascript("if(typeof window.onBrowserCaptureStopped === 'function') { window.onBrowserCaptureStopped('Izin Audio Capture ditolak.'); }", null);
                    }
                });
            }
        }
    }

    @SuppressLint("MissingPermission")
    private void startAudioCaptureService() {
        if (mediaProjection == null || android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.Q) return;
        
        try {
            int sampleRate = 48000;
            int channelConfig = AudioFormat.CHANNEL_IN_STEREO;
            int audioFormat = AudioFormat.ENCODING_PCM_16BIT;
            int bufferSize = AudioRecord.getMinBufferSize(sampleRate, channelConfig, audioFormat);

            android.media.AudioPlaybackCaptureConfiguration captureConfig = 
                new android.media.AudioPlaybackCaptureConfiguration.Builder(mediaProjection)
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .build();

            audioRecord = new AudioRecord.Builder()
                .setAudioFormat(new AudioFormat.Builder()
                    .setEncoding(audioFormat)
                    .setSampleRate(sampleRate)
                    .setChannelMask(channelConfig)
                    .build())
                .setBufferSizeInBytes(bufferSize * 2)
                .setAudioPlaybackCaptureConfig(captureConfig)
                .build();

            audioRecord.startRecording();
            isRecordingAudio = true;

            // Beritahu app.js bahwa capture berhasil dimulai
            runOnUiThread(() -> {
                WebView capWebView = MainActivity.this.bridge != null ? MainActivity.this.bridge.getWebView() : null;
                if (capWebView != null) {
                    capWebView.evaluateJavascript("if(typeof window.onBrowserCaptureStarted === 'function') { window.onBrowserCaptureStarted(); }", null);
                }
            });

            audioCaptureThread = new Thread(() -> {
                byte[] buffer = new byte[bufferSize];
                while (isRecordingAudio) {
                    int read = audioRecord.read(buffer, 0, buffer.length);
                    if (read > 0) {
                        // Encode data PCM mentah ke Base64 agar dapat dibaca oleh fungsi pushBrowserPcm di app.js
                        String base64Audio = Base64.encodeToString(buffer, 0, read, Base64.NO_WRAP);

                        runOnUiThread(() -> {
                            WebView capWebView = MainActivity.this.bridge != null ? MainActivity.this.bridge.getWebView() : null;
                            if (capWebView != null) {
                                capWebView.evaluateJavascript("window.pushBrowserPcm('" + base64Audio + "', 48000, 2);", null);
                            }
                        });
                    }
                }
            });
            audioCaptureThread.start();
        } catch (Exception e) {
            e.printStackTrace();
        }
    }

    private void stopAudioCaptureInternal() {
        isRecordingAudio = false;
        if (audioRecord != null) {
            try {
                audioRecord.stop();
                audioRecord.release();
            } catch (Exception ignored) {}
            audioRecord = null;
        }
        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {}
            mediaProjection = null;
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        stopAudioCaptureInternal();
    }
}
