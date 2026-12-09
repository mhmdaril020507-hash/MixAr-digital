package com.sigitalll.mixer;

import android.annotation.SuppressLint;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.hardware.usb.UsbManager;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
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
import android.widget.SeekBar;
import android.widget.TextView;

import com.getcapacitor.BridgeActivity;
import java.net.URLEncoder;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "MixerAudio";
    private static final float DEFAULT_BROWSER_WEIGHT = 0.48f;

    private WebView browserWebView;
    private LinearLayout browserPanel;
    private View splitDivider;
    private View mainWebViewContainer;
    private EditText urlInput;
    private SeekBar browserVolumeBar;
    private TextView browserVolumeLabel;
    private boolean isExpanded = false;
    private float currentBrowserVolume = 1.0f;
    private float currentBrowserWeight = DEFAULT_BROWSER_WEIGHT;
    private float lastSplitRawY = 0f;
    private long lastDividerTapTime = 0L;

    private AudioManager audioManager;
    private AudioDeviceCallback audioDeviceCallback;
    private BroadcastReceiver usbReceiver;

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

    @SuppressLint({"SetJavaScriptEnabled", "ClickableViewAccessibility"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        try {
            setContentView(R.layout.activity_main);

            audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            browserPanel = findViewById(R.id.browserPanel);
            splitDivider = findViewById(R.id.splitDivider);
            mainWebViewContainer = findViewById(R.id.mainWebViewContainer);
            urlInput = findViewById(R.id.urlInput);
            browserWebView = findViewById(R.id.browserWebView);

            setupBrowserVolumeBar();
            setupSplitDivider();
            setupAudioDeviceListeners();

            WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
            if (capWebView != null && mainWebViewContainer instanceof LinearLayout) {
                if (capWebView.getParent() instanceof ViewGroup) {
                    ((ViewGroup) capWebView.getParent()).removeView(capWebView);
                }
                ((LinearLayout) mainWebViewContainer).addView(capWebView, new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                ));
                capWebView.addJavascriptInterface(this, "AndroidBridge");
            }

            if (browserWebView != null) {
                WebSettings bSettings = browserWebView.getSettings();
                bSettings.setJavaScriptEnabled(true);
                bSettings.setDomStorageEnabled(true);
                bSettings.setMediaPlaybackRequiresUserGesture(false);
                bSettings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
                bSettings.setUserAgentString("Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36");

                browserWebView.addJavascriptInterface(this, "AndroidBridge");

                browserWebView.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, String url) {
                        view.loadUrl(url);
                        return true;
                    }

                    @Override
                    public void onPageStarted(WebView view, String url, Bitmap favicon) {
                        if (urlInput == null) return;
                        if (url != null && !url.startsWith("data:") && !url.equals("about:blank")) {
                            urlInput.setText(url);
                        } else {
                            urlInput.setText("");
                        }
                    }

                    @Override
                    public void onPageFinished(WebView view, String url) {
                        super.onPageFinished(view, url);
                        applyVolumeToWebMedia(currentBrowserVolume);
                        injectBrowserAudioHook(view);
                    }
                });
                browserWebView.setWebChromeClient(new WebChromeClient());
                loadHomePage();
            }

            Button btnBack = findViewById(R.id.btnBack);
            Button btnForward = findViewById(R.id.btnForward);
            Button btnReload = findViewById(R.id.btnReload);
            Button btnHome = findViewById(R.id.btnHome);
            Button btnToggleSize = findViewById(R.id.btnToggleSize);
            Button btnCloseBrowser = findViewById(R.id.btnCloseBrowser);

            if (btnBack != null && browserWebView != null) {
                btnBack.setOnClickListener(v -> { if (browserWebView.canGoBack()) browserWebView.goBack(); });
            }
            if (btnForward != null && browserWebView != null) {
                btnForward.setOnClickListener(v -> { if (browserWebView.canGoForward()) browserWebView.goForward(); });
            }
            if (btnReload != null && browserWebView != null) {
                btnReload.setOnClickListener(v -> browserWebView.reload());
            }
            if (btnHome != null) {
                btnHome.setOnClickListener(v -> loadHomePage());
            }
            if (btnToggleSize != null) {
                btnToggleSize.setOnClickListener(v -> {
                    isExpanded = !isExpanded;
                    applySplitWeights(isExpanded ? 0.72f : DEFAULT_BROWSER_WEIGHT);
                });
            }
            if (btnCloseBrowser != null) {
                btnCloseBrowser.setOnClickListener(v -> setBrowserPanelVisible(false));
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
        } catch (Exception e) {
            Log.e(TAG, "Gagal inisialisasi MainActivity", e);
        }
    }

    private void applySplitWeights(float targetBrowserWeight) {
        if (browserPanel == null || mainWebViewContainer == null) return;
        if (browserPanel.getVisibility() != View.VISIBLE) return;

        float clamped = Math.max(0.15f, Math.min(0.80f, targetBrowserWeight));
        currentBrowserWeight = clamped;

        if (browserPanel.getLayoutParams() instanceof LinearLayout.LayoutParams) {
            LinearLayout.LayoutParams bParams = (LinearLayout.LayoutParams) browserPanel.getLayoutParams();
            bParams.height = 0;
            bParams.weight = clamped;
            browserPanel.setLayoutParams(bParams);
        }

        if (mainWebViewContainer.getLayoutParams() instanceof LinearLayout.LayoutParams) {
            LinearLayout.LayoutParams mParams = (LinearLayout.LayoutParams) mainWebViewContainer.getLayoutParams();
            mParams.height = 0;
            mParams.weight = 1f - clamped;
            mainWebViewContainer.setLayoutParams(mParams);
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    private void setupSplitDivider() {
        if (splitDivider == null || browserPanel == null || mainWebViewContainer == null) return;

        splitDivider.setOnTouchListener((v, event) -> {
            if (browserPanel.getVisibility() != View.VISIBLE) return false;
            View parent = (View) v.getParent();
            int parentHeight = parent != null ? parent.getHeight() : 0;
            if (parentHeight <= 0) return false;

            int action = event.getActionMasked();
            if (action == MotionEvent.ACTION_DOWN) {
                long now = System.currentTimeMillis();
                if (now - lastDividerTapTime < 300L) {
                    isExpanded = false;
                    applySplitWeights(DEFAULT_BROWSER_WEIGHT);
                    lastDividerTapTime = 0L;
                    return true;
                }
                lastDividerTapTime = now;
                lastSplitRawY = event.getRawY();
                v.setPressed(true);
                return true;
            } else if (action == MotionEvent.ACTION_MOVE) {
                float dy = event.getRawY() - lastSplitRawY;
                lastSplitRawY = event.getRawY();
                float deltaWeight = dy / (float) parentHeight;
                applySplitWeights(currentBrowserWeight + deltaWeight);
                return true;
            } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
                v.setPressed(false);
                return true;
            }
            return false;
        });
    }

    private void setBrowserPanelVisible(boolean visible) {
        if (browserPanel == null || mainWebViewContainer == null) return;
        if (visible) {
            browserPanel.setVisibility(View.VISIBLE);
            if (splitDivider != null) splitDivider.setVisibility(View.VISIBLE);
            applySplitWeights(currentBrowserWeight);
        } else {
            browserPanel.setVisibility(View.GONE);
            if (splitDivider != null) splitDivider.setVisibility(View.GONE);
            if (mainWebViewContainer.getLayoutParams() instanceof LinearLayout.LayoutParams) {
                LinearLayout.LayoutParams mParams = (LinearLayout.LayoutParams) mainWebViewContainer.getLayoutParams();
                mParams.height = 0;
                mParams.weight = 1f;
                mainWebViewContainer.setLayoutParams(mParams);
            }
        }
    }

    private void setupAudioDeviceListeners() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && audioManager != null) {
                audioDeviceCallback = new AudioDeviceCallback() {
                    @Override
                    public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                        refreshMixerOutputRoute();
                    }

                    @Override
                    public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                        refreshMixerOutputRoute();
                    }
                };
                audioManager.registerAudioDeviceCallback(audioDeviceCallback, null);
            }

            usbReceiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    refreshMixerOutputRoute();
                }
            };

            IntentFilter filter = new IntentFilter();
            filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
            filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);
            filter.addAction(Intent.ACTION_HEADSET_PLUG);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(usbReceiver, filter);
            }
        } catch (Exception e) {
            Log.e(TAG, "Gagal mendaftarkan listener perangkat audio", e);
        }
    }

    private void refreshMixerOutputRoute() {
        runOnUiThread(() -> {
            applyVolumeToWebMedia(currentBrowserVolume);
            WebView mixerWebView = bridge != null ? bridge.getWebView() : null;
            if (mixerWebView != null) {
                mixerWebView.evaluateJavascript(
                    "if(typeof window.refreshAudioOutputRoute === 'function') { window.refreshAudioOutputRoute(); }" +
                    "if(typeof window.setBrowserSourceLevel === 'function') { window.setBrowserSourceLevel(" + currentBrowserVolume + "); }",
                    null
                );
            }
        });
    }

    private void setupBrowserVolumeBar() {
        if (browserPanel == null || browserWebView == null) return;

        ViewGroup parent = (ViewGroup) browserWebView.getParent();
        if (parent == null) return;

        LinearLayout volumeRow = new LinearLayout(this);
        volumeRow.setOrientation(LinearLayout.HORIZONTAL);
        volumeRow.setGravity(Gravity.CENTER_VERTICAL);
        volumeRow.setBackgroundColor(Color.parseColor("#181b20"));
        int padH = (int) (10 * getResources().getDisplayMetrics().density);
        int padV = (int) (4 * getResources().getDisplayMetrics().density);
        volumeRow.setPadding(padH, padV, padH, padV);

        TextView iconLabel = new TextView(this);
        iconLabel.setText("♪ Browser");
        iconLabel.setTextColor(Color.parseColor("#c7fa54"));
        iconLabel.setTextSize(11f);
        LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        iconParams.setMarginEnd((int) (8 * getResources().getDisplayMetrics().density));
        volumeRow.addView(iconLabel, iconParams);

        browserVolumeBar = new SeekBar(this);
        browserVolumeBar.setMax(100);
        browserVolumeBar.setProgress(100);
        LinearLayout.LayoutParams seekParams = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        );
        volumeRow.addView(browserVolumeBar, seekParams);

        browserVolumeLabel = new TextView(this);
        browserVolumeLabel.setText("0.0 dB");
        browserVolumeLabel.setTextColor(Color.parseColor("#d0d7de"));
        browserVolumeLabel.setTextSize(11f);
        LinearLayout.LayoutParams valParams = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        );
        valParams.setMarginStart((int) (8 * getResources().getDisplayMetrics().density));
        volumeRow.addView(browserVolumeLabel, valParams);

        int webIndex = parent.indexOfChild(browserWebView);
        parent.addView(volumeRow, webIndex + 1, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        browserVolumeBar.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(SeekBar seekBar, int progress, boolean fromUser) {
                float vol = Math.max(0f, Math.min(1f, progress / 100f));
                currentBrowserVolume = vol;
                updateBrowserVolumeDbText(progress);
                applyVolumeToWebMedia(vol);
                notifyMixerBrowserLevel(vol);
            }

            @Override
            public void onStartTrackingTouch(SeekBar seekBar) {}

            @Override
            public void onStopTrackingTouch(SeekBar seekBar) {}
        });
    }

    private void updateBrowserVolumeDbText(int progress) {
        if (browserVolumeLabel == null) return;
        if (progress <= 0) {
            browserVolumeLabel.setText("-∞ dB");
            return;
        }
        double db = 20.0 * Math.log10(progress / 100.0);
        browserVolumeLabel.setText(String.format(Locale.US, "%.1f dB", db));
    }

    private void applyVolumeToWebMedia(float safeVolume) {
        if (browserWebView == null) return;
        String js = "(function() {" +
            "var els = document.querySelectorAll('video, audio');" +
            "for (var i = 0; i < els.length; i++) {" +
            "  els[i].muted = false;" +
            "  els[i].volume = 1.0;" +
            "}" +
            "})();";
        browserWebView.evaluateJavascript(js, null);
    }

    private void notifyMixerBrowserLevel(float level01) {
        WebView mixerWebView = bridge != null ? bridge.getWebView() : null;
        if (mixerWebView == null) return;
        mixerWebView.evaluateJavascript(
            "if(typeof window.setBrowserSourceLevel === 'function') { window.setBrowserSourceLevel(" + level01 + "); }",
            null
        );
    }

    private void injectBrowserAudioHook(WebView view) {
        if (view == null) return;
        String hookJs = "(function() {" +
            "var AudioCtx = window.AudioContext || window.webkitAudioContext;" +
            "if (!AudioCtx) return;" +
            "if (!window.__sigitalllCtx) window.__sigitalllCtx = new AudioCtx();" +
            "var ctx = window.__sigitalllCtx;" +
            "if (!window.__sigitalllSilentSink) {" +
            "  var g = ctx.createGain();" +
            "  g.gain.value = 0;" +
            "  g.connect(ctx.destination);" +
            "  window.__sigitalllSilentSink = g;" +
            "}" +
            "if (!window.__sigitalllHookedMap) window.__sigitalllHookedMap = new WeakMap();" +
            "var hookedMap = window.__sigitalllHookedMap;" +
            "function bytesToBase64(bytes) {" +
            "  var bin = '';" +
            "  var chunk = 0x8000;" +
            "  for (var i = 0; i < bytes.length; i += chunk) {" +
            "    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));" +
            "  }" +
            "  return btoa(bin);" +
            "}" +
            "function attachMedia(el) {" +
            "  if (!el) return;" +
            "  el.muted = false;" +
            "  el.volume = 1.0;" +
            "  var srcKey = el.currentSrc || el.src || 'default';" +
            "  var existing = hookedMap.get(el);" +
            "  if (existing && existing.srcKey === srcKey) return;" +
            "  try {" +
            "    if (ctx.state === 'suspended') ctx.resume().catch(function(){});" +
            "    var src = existing ? existing.src : ctx.createMediaElementSource(el);" +
            "    if (!existing) {" +
            "      var proc = ctx.createScriptProcessor(4096, 2, 2);" +
            "      src.connect(proc);" +
            "      proc.connect(window.__sigitalllSilentSink);" +
            "      proc.onaudioprocess = function(ev) {" +
            "        if (!window.AndroidBridge || typeof window.AndroidBridge.forwardBrowserPcm !== 'function') return;" +
            "        var l = ev.inputBuffer.getChannelData(0);" +
            "        var r = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : l;" +
            "        var len = l.length;" +
            "        var pcm = new Int16Array(len * 2);" +
            "        var hasSignal = false;" +
            "        for (var i = 0; i < len; i++) {" +
            "          var sl = l[i];" +
            "          var sr = r[i];" +
            "          if (!hasSignal && (sl > 0.0001 || sl < -0.0001 || sr > 0.0001 || sr < -0.0001)) hasSignal = true;" +
            "          sl = sl > 1 ? 1 : (sl < -1 ? -1 : sl);" +
            "          sr = sr > 1 ? 1 : (sr < -1 ? -1 : sr);" +
            "          pcm[i * 2] = sl < 0 ? sl * 0x8000 : sl * 0x7FFF;" +
            "          pcm[i * 2 + 1] = sr < 0 ? sr * 0x8000 : sr * 0x7FFF;" +
            "        }" +
            "        if (!hasSignal) return;" +
            "        var b64 = bytesToBase64(new Uint8Array(pcm.buffer));" +
            "        window.AndroidBridge.forwardBrowserPcm(b64, Math.round(ctx.sampleRate), 2);" +
            "      };" +
            "    }" +
            "    hookedMap.set(el, { src: src, srcKey: srcKey });" +
            "  } catch (e) {}" +
            "}" +
            "function scanAllMedia() {" +
            "  var els = document.querySelectorAll('video, audio');" +
            "  for (var i = 0; i < els.length; i++) {" +
            "    els[i].muted = false;" +
            "    if (!els[i].paused) attachMedia(els[i]);" +
            "  }" +
            "}" +
            "if (!window.__sigitalllListenersBound) {" +
            "  window.__sigitalllListenersBound = true;" +
            "  document.addEventListener('play', function(e) {" +
            "    if (e && e.target && (e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO')) {" +
            "      attachMedia(e.target);" +
            "    }" +
            "  }, true);" +
            "  document.addEventListener('loadedmetadata', function(e) {" +
            "    if (e && e.target && (e.target.tagName === 'VIDEO' || e.target.tagName === 'AUDIO')) {" +
            "      attachMedia(e.target);" +
            "    }" +
            "  }, true);" +
            "  new MutationObserver(function() { scanAllMedia(); }).observe(document.documentElement || document.body, { childList: true, subtree: true });" +
            "  setInterval(scanAllMedia, 1000);" +
            "}" +
            "scanAllMedia();" +
            "})();";
        view.evaluateJavascript(hookJs, null);
    }

    private void loadHomePage() {
        if (browserWebView == null) return;
        if (urlInput != null) urlInput.setText("");
        browserWebView.loadDataWithBaseURL("https://home.local", HOME_HTML, "text/html", "UTF-8", null);
    }

    private void navigateUrl(String query) {
        if (browserWebView == null || query == null || query.isEmpty()) return;
        try {
            if (query.startsWith("http://") || query.startsWith("https://")) {
                browserWebView.loadUrl(query);
            } else if (query.contains(".") && !query.contains(" ")) {
                browserWebView.loadUrl("https://" + query);
            } else {
                browserWebView.loadUrl("https://www.google.com/search?q=" + URLEncoder.encode(query, "UTF-8"));
            }
        } catch (Exception e) {
            Log.e(TAG, "Gagal membuka URL", e);
            browserWebView.loadUrl("https://m.youtube.com");
        }
    }

    @JavascriptInterface
    public void openBrowser(String url) {
        runOnUiThread(() -> {
            setBrowserPanelVisible(true);
            if (url != null && !url.isEmpty()) {
                navigateUrl(url);
            }
            refreshMixerOutputRoute();
        });
    }

    @JavascriptInterface
    public void closeBrowser() {
        runOnUiThread(() -> setBrowserPanelVisible(false));
    }

    @JavascriptInterface
    public void setBrowserVolume(float volume) {
        final float safeVolume = Math.max(0f, Math.min(1f, volume));
        runOnUiThread(() -> {
            currentBrowserVolume = safeVolume;
            int prog = Math.round(safeVolume * 100f);
            if (browserVolumeBar != null && browserVolumeBar.getProgress() != prog) {
                browserVolumeBar.setProgress(prog);
            }
            updateBrowserVolumeDbText(prog);
            applyVolumeToWebMedia(safeVolume);
            notifyMixerBrowserLevel(safeVolume);
        });
    }

    @JavascriptInterface
    public void forwardBrowserPcm(String base64Audio, int sampleRate, int channels) {
        if (base64Audio == null || base64Audio.isEmpty()) return;
        runOnUiThread(() -> {
            WebView mixerWebView = bridge != null ? bridge.getWebView() : null;
            if (mixerWebView == null) return;
            String safeData = org.json.JSONObject.quote(base64Audio);
            mixerWebView.evaluateJavascript(
                "if(typeof window.pushBrowserPcm === 'function') { window.pushBrowserPcm(" + safeData + ", " + sampleRate + ", " + channels + "); }",
                null
            );
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        refreshMixerOutputRoute();
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && audioManager != null && audioDeviceCallback != null) {
            try {
                audioManager.unregisterAudioDeviceCallback(audioDeviceCallback);
            } catch (Exception ignored) {}
        }
        if (usbReceiver != null) {
            try {
                unregisterReceiver(usbReceiver);
            } catch (Exception ignored) {}
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (browserPanel != null && browserWebView != null && browserPanel.getVisibility() == View.VISIBLE && browserWebView.canGoBack()) {
            browserWebView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
