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
import android.os.Build;
import android.os.Bundle;
import android.util.Base64;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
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

    private static final String TAG = "MixerAudio";
    private static final int REQUEST_MEDIA_PROJECTION = 1001;
    private static final int PCM_SAMPLE_RATE = 48000;

    private WebView browserWebView;
    private LinearLayout browserPanel;
    private EditText urlInput;
    private boolean isExpanded = false;

    private MediaProjectionManager projectionManager;
    private MediaProjection mediaProjection;
    private AudioRecord audioRecord;
    private boolean isRecordingAudio = false;
    private Thread audioCaptureThread;

    private static final String HOME_HTML =
        "<!DOCTYPE html><html><head>" +
        "<meta name='viewport' content='width=device-width,initial-scale=1'>" +
        "<style>" +
        "body{margin:0;background:#26282b;color:#e8eaed;font-family:sans-serif;" +
        "display:flex;flex-direction:column;align-items:center;justify-content:center;" +
        "min-height:100vh;padding:16px;box-sizing:border-box}" +
        "h2{font-weight:500;font-size:18px;margin-bottom:16px;color:#f1f3f4}" +
        ".search-row{display:flex;width:100%;max-width:460px;gap:8px;margin-bottom:20px}" +
        "input{flex:1;height:40px;border-radius:20px;border:1px solid #3c4043;" +
        "background:#303134;color:#fff;padding:0 16px;font-size:13px;outline:none}" +
        "button.go{height:40px;padding:0 20px;border-radius:20px;" +
        "border:1px solid #3c4043;background:#3c4043;color:#e8eaed;" +
        "font-size:13px;cursor:pointer}" +
        ".shortcuts{display:flex;gap:12px;width:100%;max-width:460px;justify-content:center}" +
        ".card{flex:1;background:#303134;border:1px solid #3c4043;border-radius:10px;" +
        "padding:14px 8px;text-align:center;text-decoration:none;color:#e8eaed;" +
        "display:flex;flex-direction:column;align-items:center;gap:6px}" +
        ".card b{font-size:16px}.card span{font-size:11px;color:#bdc1c6}" +
        "</style></head><body>" +
        "<h2>Cari atau ketik alamat</h2>" +
        "<form class='search-row' onsubmit=\"event.preventDefault();" +
        "var q=document.getElementById('q').value.trim();if(q){" +
        "location.href=q.includes('.')&&!q.includes(' ')?" +
        "(q.startsWith('http')?q:'https://'+q):" +
        "'https://www.google.com/search?q='+encodeURIComponent(q);}\">" +
        "<input id='q' placeholder='Cari di web'>" +
        "<button class='go' type='submit'>Cari</button></form>" +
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

        projectionManager =
            (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);

        // Pindahkan WebView bawaan Capacitor ke container mixer.
        WebView capWebView = bridge != null ? bridge.getWebView() : null;
        if (capWebView != null) {
            if (capWebView.getParent() instanceof ViewGroup) {
                ((ViewGroup) capWebView.getParent()).removeView(capWebView);
            }

            LinearLayout mainContainer =
                findViewById(R.id.mainWebViewContainer);

            if (mainContainer != null) {
                mainContainer.addView(
                    capWebView,
                    new LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                );
            }

            capWebView.addJavascriptInterface(this, "AndroidBridge");
        }

        // Konfigurasi WebView browser.
        WebSettings browserSettings = browserWebView.getSettings();
        browserSettings.setJavaScriptEnabled(true);
        browserSettings.setDomStorageEnabled(true);
        browserSettings.setMediaPlaybackRequiresUserGesture(false);
        browserSettings.setMixedContentMode(
            WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
        );
        browserSettings.setUserAgentString(
            "Mozilla/5.0 (Linux; Android 13) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/120.0.0.0 Mobile Safari/537.36"
        );

        browserWebView.addJavascriptInterface(this, "AndroidBridge");

        browserWebView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(
                WebView view,
                String url,
                Bitmap favicon
            ) {
                if (urlInput == null) return;

                if (url != null
                        && !url.startsWith("data:")
                        && !url.equals("about:blank")) {
                    urlInput.setText(url);
                } else {
                    urlInput.setText("");
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);

                String script =
                    "if (!window._audioHookInitialized) {" +
                    " window._audioHookInitialized = true;" +
                    " window._activeMediaState = function() {" +
                    "  var media = document.querySelectorAll('video,audio');" +
                    "  for (var i=0;i<media.length;i++) {" +
                    "   if (!media[i].paused && !media[i].ended) return true;" +
                    "  }" +
                    "  return false;" +
                    " };" +
                    "}";

                browserWebView.evaluateJavascript(script, null);
            }
        });

        browserWebView.setWebChromeClient(new WebChromeClient());
        loadHomePage();

        setupBrowserButtons();
    }

    private void setupBrowserButtons() {
        Button btnBack = findViewById(R.id.btnBack);
        Button btnForward = findViewById(R.id.btnForward);
        Button btnReload = findViewById(R.id.btnReload);
        Button btnHome = findViewById(R.id.btnHome);
        Button btnToggleSize = findViewById(R.id.btnToggleSize);
        Button btnCloseBrowser = findViewById(R.id.btnCloseBrowser);

        if (btnBack != null) {
            btnBack.setOnClickListener(v -> {
                if (browserWebView.canGoBack()) browserWebView.goBack();
            });
        }

        if (btnForward != null) {
            btnForward.setOnClickListener(v -> {
                if (browserWebView.canGoForward()) browserWebView.goForward();
            });
        }

        if (btnReload != null) {
            btnReload.setOnClickListener(v -> browserWebView.reload());
        }

        if (btnHome != null) {
            btnHome.setOnClickListener(v -> loadHomePage());
        }

        if (btnToggleSize != null) {
            btnToggleSize.setOnClickListener(v -> {
                isExpanded = !isExpanded;

                LinearLayout.LayoutParams browserParams =
                    (LinearLayout.LayoutParams) browserPanel.getLayoutParams();

                View mixerView =
                    findViewById(R.id.mainWebViewContainer);

                LinearLayout.LayoutParams mixerParams =
                    (LinearLayout.LayoutParams) mixerView.getLayoutParams();

                if (isExpanded) {
                    browserParams.weight = 0.72f;
                    mixerParams.weight = 0.28f;
                } else {
                    browserParams.weight = 0.48f;
                    mixerParams.weight = 0.52f;
                }

                browserPanel.setLayoutParams(browserParams);
                mixerView.setLayoutParams(mixerParams);
            });
        }

        if (btnCloseBrowser != null) {
            btnCloseBrowser.setOnClickListener(
                v -> browserPanel.setVisibility(View.GONE)
            );
        }

        if (urlInput != null) {
            urlInput.setOnEditorActionListener((view, actionId, event) -> {
                boolean enterPressed =
                    event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER;

                if (actionId == EditorInfo.IME_ACTION_GO || enterPressed) {
                    navigateUrl(urlInput.getText().toString().trim());
                    return true;
                }

                return false;
            });
        }
    }

    private void loadHomePage() {
        if (urlInput != null) urlInput.setText("");
        browserWebView.loadDataWithBaseURL(
            "https://home.local",
            HOME_HTML,
            "text/html",
            "UTF-8",
            null
        );
    }

    private void navigateUrl(String query) {
        if (query == null || query.isEmpty()) return;

        try {
            if (query.startsWith("http://") || query.startsWith("https://")) {
                browserWebView.loadUrl(query);
            } else if (query.contains(".") && !query.contains(" ")) {
                browserWebView.loadUrl("https://" + query);
            } else {
                browserWebView.loadUrl(
                    "https://www.google.com/search?q="
                        + URLEncoder.encode(query, "UTF-8")
                );
            }
        } catch (Exception error) {
            Log.e(TAG, "Gagal membuka URL", error);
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
        runOnUiThread(() ->
            browserPanel.setVisibility(View.GONE)
        );
    }

    @JavascriptInterface
    public void setBrowserVolume(float volume) {
        final float safeVolume =
            Math.max(0f, Math.min(1f, volume));

        runOnUiThread(() -> {
            if (browserWebView == null) return;

            browserWebView.evaluateJavascript(
                "var mediaElements=document.querySelectorAll('video,audio');" +
                "for(var i=0;i<mediaElements.length;i++){" +
                "mediaElements[i].volume=" + safeVolume + ";" +
                "}",
                null
            );
        });
    }

    // ---------------------------------------------------------
    // AUDIO CAPTURE
    // ---------------------------------------------------------

    @JavascriptInterface
    public void startBrowserAudioCapture() {
        runOnUiThread(() -> {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
                notifyCaptureStopped(
                    "Android 10 atau lebih baru diperlukan."
                );
                return;
            }

            if (projectionManager == null) {
                notifyCaptureStopped(
                    "Media Projection tidak tersedia."
                );
                return;
            }

            Intent intent =
                projectionManager.createScreenCaptureIntent();

            startActivityForResult(
                intent,
                REQUEST_MEDIA_PROJECTION
            );
        });
    }

    @JavascriptInterface
    public void stopBrowserAudioCapture() {
        runOnUiThread(() -> {
            stopAudioCaptureInternal();
            notifyCaptureStopped("Audio capture dihentikan.");
        });
    }

    @Override
    protected void onActivityResult(
        int requestCode,
        int resultCode,
        Intent data
    ) {
        super.onActivityResult(requestCode, resultCode, data);

        if (requestCode != REQUEST_MEDIA_PROJECTION) return;

        if (resultCode == RESULT_OK
                && data != null
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startAudioCapture(resultCode, data);
        } else {
            stopAudioCaptureInternal();
            notifyCaptureStopped("Izin Audio Capture ditolak.");
        }
    }

    @SuppressLint("MissingPermission")
    private void startAudioCapture(int resultCode, Intent data) {
        stopAudioCaptureInternal();

        try {
            mediaProjection =
                projectionManager.getMediaProjection(resultCode, data);

            if (mediaProjection == null) {
                throw new IllegalStateException(
                    "MediaProjection tidak berhasil dibuat."
                );
            }

            int channelConfig =
                AudioFormat.CHANNEL_IN_STEREO;

            int encoding =
                AudioFormat.ENCODING_PCM_16BIT;

            int minimumBufferSize =
                AudioRecord.getMinBufferSize(
                    PCM_SAMPLE_RATE,
                    channelConfig,
                    encoding
                );

            if (minimumBufferSize == AudioRecord.ERROR
                    || minimumBufferSize == AudioRecord.ERROR_BAD_VALUE) {
                throw new IllegalStateException(
                    "Konfigurasi AudioRecord tidak didukung."
                );
            }

            AudioPlaybackCaptureConfiguration captureConfig =
                new AudioPlaybackCaptureConfiguration.Builder(
                    mediaProjection
                )
                    .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
                    .addMatchingUsage(AudioAttributes.USAGE_GAME)
                    .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
                    .build();

            AudioFormat audioFormat =
                new AudioFormat.Builder()
                    .setEncoding(encoding)
                    .setSampleRate(PCM_SAMPLE_RATE)
                    .setChannelMask(channelConfig)
                    .build();

            audioRecord =
                new AudioRecord.Builder()
                    .setAudioFormat(audioFormat)
                    .setBufferSizeInBytes(minimumBufferSize * 4)
                    .setAudioPlaybackCaptureConfig(captureConfig)
                    .build();

            if (audioRecord.getState()
                    != AudioRecord.STATE_INITIALIZED) {
                throw new IllegalStateException(
                    "AudioRecord gagal diinisialisasi."
                );
            }

            audioRecord.startRecording();

            if (audioRecord.getRecordingState()
                    != AudioRecord.RECORDSTATE_RECORDING) {
                throw new IllegalStateException(
                    "AudioRecord tidak masuk mode recording."
                );
            }

            isRecordingAudio = true;
            notifyCaptureStarted();

            audioCaptureThread = new Thread(() -> {
                byte[] buffer =
                    new byte[Math.max(
                        minimumBufferSize,
                        4096
                    )];

                int noReadCounter = 0;

                while (isRecordingAudio
                        && audioRecord != null
                        && !Thread.currentThread().isInterrupted()) {
                    int readBytes;

                    try {
                        readBytes =
                            audioRecord.read(
                                buffer,
                                0,
                                buffer.length
                            );
                    } catch (Exception error) {
                        Log.e(TAG, "AudioRecord read gagal", error);
                        runOnUiThread(() ->
                            notifyCaptureStopped(
                                "Audio capture berhenti karena error."
                            )
                        );
                        break;
                    }

                    if (readBytes > 0) {
                        noReadCounter = 0;

                        String base64Audio =
                            Base64.encodeToString(
                                buffer,
                                0,
                                readBytes,
                                Base64.NO_WRAP
                            );

                        runOnUiThread(() -> {
                            WebView mixerWebView =
                                bridge != null
                                    ? bridge.getWebView()
                                    : null;

                            if (mixerWebView == null) return;

                            String safeData =
                                org.json.JSONObject.quote(base64Audio);

                            mixerWebView.evaluateJavascript(
                                "window.pushBrowserPcm("
                                    + safeData
                                    + ",48000,2);",
                                result -> Log.d(
                                    TAG,
                                    "pushBrowserPcm result=" + result
                                )
                            );
                        });
                    } else if (readBytes == AudioRecord.ERROR_INVALID_OPERATION
                            || readBytes == AudioRecord.ERROR_BAD_VALUE) {
                        Log.e(
                            TAG,
                            "AudioRecord error: " + readBytes
                        );

                        runOnUiThread(() ->
                            notifyCaptureStopped(
                                "Capture PCM mengembalikan error."
                            )
                        );
                        break;
                    } else {
                        noReadCounter++;

                        if (noReadCounter > 100) {
                            Log.w(
                                TAG,
                                "Tidak ada sampel audio playback."
                            );
                            noReadCounter = 0;
                        }
                    }
                }
            }, "BrowserAudioCapture");

            audioCaptureThread.start();

        } catch (Exception error) {
            Log.e(TAG, "Audio capture gagal dimulai", error);
            stopAudioCaptureInternal();
            notifyCaptureStopped(
                "Gagal memulai capture: "
                    + error.getMessage()
            );
        }
    }

    private void notifyCaptureStarted() {
        WebView mixerWebView =
            bridge != null ? bridge.getWebView() : null;

        if (mixerWebView == null) return;

        mixerWebView.evaluateJavascript(
            "if(typeof window.onBrowserCaptureStarted===" +
            "'function'){window.onBrowserCaptureStarted();}",
            null
        );
    }

    private void notifyCaptureStopped(String message) {
        WebView mixerWebView =
            bridge != null ? bridge.getWebView() : null;

        if (mixerWebView == null) return;

        mixerWebView.evaluateJavascript(
            "if(typeof window.onBrowserCaptureStopped===" +
            "'function'){window.onBrowserCaptureStopped(" +
            org.json.JSONObject.quote(message) + ");}",
            null
        );
    }

    private void stopAudioCaptureInternal() {
        isRecordingAudio = false;

        if (audioCaptureThread != null) {
            audioCaptureThread.interrupt();
            audioCaptureThread = null;
        }

        if (audioRecord != null) {
            try {
                if (audioRecord.getRecordingState()
                        == AudioRecord.RECORDSTATE_RECORDING) {
                    audioRecord.stop();
                }
            } catch (Exception error) {
                Log.w(TAG, "Gagal menghentikan AudioRecord", error);
            }

            try {
                audioRecord.release();
            } catch (Exception error) {
                Log.w(TAG, "Gagal melepaskan AudioRecord", error);
            }

            audioRecord = null;
        }

        if (mediaProjection != null) {
            try {
                mediaProjection.stop();
            } catch (Exception error) {
                Log.w(TAG, "Gagal menghentikan MediaProjection", error);
            }

            mediaProjection = null;
        }
    }

    @Override
    protected void onDestroy() {
        stopAudioCaptureInternal();
        super.onDestroy();
    }
}
