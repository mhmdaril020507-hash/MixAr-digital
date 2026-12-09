name: Build Android APK

on:
  push:
    branches: ["main"]
  workflow_dispatch:

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout code
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Setup Java JDK 21
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '21'

      - name: Install Dependencies & Build Web Assets
        run: |
          npm install --legacy-peer-deps
          npm run build
          rm -rf android
          npx cap add android
          npx cap sync android

      - name: Setup Custom Split-Screen Browser & MainActivity
        run: |
          mkdir -p android/app/src/main/res/drawable
          cat << 'EOF' > android/app/src/main/res/drawable/bg_white_split_bar.xml
          <?xml version="1.0" encoding="utf-8"?>
          <layer-list xmlns:android="http://schemas.android.com/apk/res/android">
              <item android:background="#1f2329" />
              <item
                  android:width="48dp"
                  android:height="3.5dp"
                  android:gravity="center">
                  <shape android:shape="rectangle">
                      <solid android:color="#ffffff" />
                      <corners android:radius="999dp" />
                  </shape>
              </item>
          </layer-list>
          EOF

          mkdir -p android/app/src/main/java/com/sigitalll/mixer
          cat << 'EOF' > android/app/src/main/java/com/sigitalll/mixer/MainActivity.java
          package com.sigitalll.mixer;

          import android.annotation.SuppressLint;
          import android.graphics.Bitmap;
          import android.graphics.Color;
          import android.os.Bundle;
          import android.text.InputType;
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
          import android.widget.FrameLayout;
          import android.widget.LinearLayout;
          import android.widget.SeekBar;
          import android.widget.TextView;

          import androidx.core.content.ContextCompat;

          import com.getcapacitor.BridgeActivity;
          import java.net.URLEncoder;
          import java.util.Locale;

          public class MainActivity extends BridgeActivity {

              private static final String TAG = "MixerAudio";
              private static final float DEFAULT_BROWSER_WEIGHT = 0.48f;

              private WebView browserWebView;
              private LinearLayout browserPanel;
              private View splitDivider;
              private FrameLayout mainWebViewContainer;
              private EditText urlInput;
              private SeekBar browserVolumeBar;
              private TextView browserVolumeLabel;
              private boolean isExpanded = false;
              private float currentBrowserVolume = 1.0f;
              private float currentBrowserWeight = DEFAULT_BROWSER_WEIGHT;
              private float lastSplitRawY = 0f;
              private long lastDividerTapTime = 0L;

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
                      ViewGroup contentRoot = findViewById(android.R.id.content);
                      if (contentRoot == null || contentRoot.getChildCount() == 0) {
                          return;
                      }

                      View originalCapRoot = contentRoot.getChildAt(0);
                      contentRoot.removeView(originalCapRoot);

                      LinearLayout splitRoot = new LinearLayout(this);
                      splitRoot.setOrientation(LinearLayout.VERTICAL);
                      splitRoot.setBackgroundColor(Color.parseColor("#0d0f12"));

                      browserPanel = buildBrowserPanel();
                      splitRoot.addView(browserPanel, new LinearLayout.LayoutParams(
                          ViewGroup.LayoutParams.MATCH_PARENT,
                          0,
                          DEFAULT_BROWSER_WEIGHT
                      ));

                      splitDivider = new View(this);
                      splitDivider.setClickable(true);
                      splitDivider.setFocusable(true);
                      try {
                          splitDivider.setBackground(ContextCompat.getDrawable(this, R.drawable.bg_white_split_bar));
                      } catch (Exception ignored) {
                          splitDivider.setBackgroundColor(Color.WHITE);
                      }
                      splitRoot.addView(splitDivider, new LinearLayout.LayoutParams(
                          ViewGroup.LayoutParams.MATCH_PARENT,
                          dp(14)
                      ));

                      mainWebViewContainer = new FrameLayout(this);
                      mainWebViewContainer.addView(originalCapRoot, new FrameLayout.LayoutParams(
                          ViewGroup.LayoutParams.MATCH_PARENT,
                          ViewGroup.LayoutParams.MATCH_PARENT
                      ));
                      splitRoot.addView(mainWebViewContainer, new LinearLayout.LayoutParams(
                          ViewGroup.LayoutParams.MATCH_PARENT,
                          0,
                          1f - DEFAULT_BROWSER_WEIGHT
                      ));

                      contentRoot.addView(splitRoot, new FrameLayout.LayoutParams(
                          ViewGroup.LayoutParams.MATCH_PARENT,
                          ViewGroup.LayoutParams.MATCH_PARENT
                      ));

                      setupSplitDivider();

                      splitRoot.post(() -> {
                          try {
                              WebView capWebView = this.bridge != null ? this.bridge.getWebView() : null;
                              if (capWebView != null) {
                                  capWebView.addJavascriptInterface(this, "AndroidBridge");
                              }
                              initBrowserWebView();
                          } catch (Exception e) {
                              Log.e(TAG, "Gagal init WebView tertunda", e);
                          }
                      });
                  } catch (Exception e) {
                      Log.e(TAG, "Gagal inisialisasi MainActivity", e);
                  }
              }

              private int dp(int value) {
                  return Math.round(value * getResources().getDisplayMetrics().density);
              }

              private LinearLayout buildBrowserPanel() {
                  LinearLayout panel = new LinearLayout(this);
                  panel.setOrientation(LinearLayout.VERTICAL);
                  panel.setBackgroundColor(Color.parseColor("#1f2124"));

                  LinearLayout toolbar = new LinearLayout(this);
                  toolbar.setOrientation(LinearLayout.HORIZONTAL);
                  toolbar.setGravity(Gravity.CENTER_VERTICAL);
                  toolbar.setBackgroundColor(Color.parseColor("#17191c"));
                  toolbar.setPadding(dp(6), 0, dp(6), 0);

                  Button btnBack = makeNavButton("‹", 18f);
                  Button btnForward = makeNavButton("›", 18f);
                  Button btnReload = makeNavButton("↻", 15f);
                  Button btnHome = makeNavButton("⌂", 15f);

                  urlInput = new EditText(this);
                  urlInput.setHint("Search or type an address");
                  urlInput.setHintTextColor(Color.parseColor("#9aa0a6"));
                  urlInput.setTextColor(Color.WHITE);
                  urlInput.setTextSize(12f);
                  urlInput.setSingleLine(true);
                  urlInput.setImeOptions(EditorInfo.IME_ACTION_GO);
                  urlInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
                  urlInput.setBackgroundColor(Color.parseColor("#292c30"));
                  urlInput.setPadding(dp(12), 0, dp(12), 0);

                  Button btnToggleSize = makeNavButton("⇅", 14f);
                  btnToggleSize.setTextColor(Color.parseColor("#c7fa54"));
                  Button btnCloseBrowser = makeNavButton("✕", 14f);
                  btnCloseBrowser.setTextColor(Color.parseColor("#9aa0a6"));

                  toolbar.addView(btnBack, new LinearLayout.LayoutParams(dp(32), dp(34)));
                  toolbar.addView(btnForward, new LinearLayout.LayoutParams(dp(32), dp(34)));
                  toolbar.addView(btnReload, new LinearLayout.LayoutParams(dp(34), dp(34)));
                  toolbar.addView(btnHome, new LinearLayout.LayoutParams(dp(34), dp(34)));

                  LinearLayout.LayoutParams urlParams = new LinearLayout.LayoutParams(0, dp(32), 1f);
                  urlParams.setMargins(dp(4), 0, dp(4), 0);
                  toolbar.addView(urlInput, urlParams);

                  toolbar.addView(btnToggleSize, new LinearLayout.LayoutParams(dp(34), dp(34)));
                  toolbar.addView(btnCloseBrowser, new LinearLayout.LayoutParams(dp(34), dp(34)));

                  panel.addView(toolbar, new LinearLayout.LayoutParams(
                      ViewGroup.LayoutParams.MATCH_PARENT,
                      dp(44)
                  ));

                  browserWebView = new WebView(this);
                  browserWebView.setBackgroundColor(Color.parseColor("#202124"));
                  panel.addView(browserWebView, new LinearLayout.LayoutParams(
                      ViewGroup.LayoutParams.MATCH_PARENT,
                      0,
                      1f
                  ));

                  LinearLayout volumeRow = new LinearLayout(this);
                  volumeRow.setOrientation(LinearLayout.HORIZONTAL);
                  volumeRow.setGravity(Gravity.CENTER_VERTICAL);
                  volumeRow.setBackgroundColor(Color.parseColor("#181b20"));
                  volumeRow.setPadding(dp(10), dp(4), dp(10), dp(4));

                  TextView iconLabel = new TextView(this);
                  iconLabel.setText("♪ Browser");
                  iconLabel.setTextColor(Color.parseColor("#c7fa54"));
                  iconLabel.setTextSize(11f);
                  LinearLayout.LayoutParams iconParams = new LinearLayout.LayoutParams(
                      ViewGroup.LayoutParams.WRAP_CONTENT,
                      ViewGroup.LayoutParams.WRAP_CONTENT
                  );
                  iconParams.setMarginEnd(dp(8));
                  volumeRow.addView(iconLabel, iconParams);

                  browserVolumeBar = new SeekBar(this);
                  browserVolumeBar.setMax(100);
                  browserVolumeBar.setProgress(100);
                  volumeRow.addView(browserVolumeBar, new LinearLayout.LayoutParams(
                      0,
                      ViewGroup.LayoutParams.WRAP_CONTENT,
                      1f
                  ));

                  browserVolumeLabel = new TextView(this);
                  browserVolumeLabel.setText("0.0 dB");
                  browserVolumeLabel.setTextColor(Color.parseColor("#d0d7de"));
                  browserVolumeLabel.setTextSize(11f);
                  LinearLayout.LayoutParams valParams = new LinearLayout.LayoutParams(
                      ViewGroup.LayoutParams.WRAP_CONTENT,
                      ViewGroup.LayoutParams.WRAP_CONTENT
                  );
                  valParams.setMarginStart(dp(8));
                  volumeRow.addView(browserVolumeLabel, valParams);

                  panel.addView(volumeRow, new LinearLayout.LayoutParams(
                      ViewGroup.LayoutParams.MATCH_PARENT,
                      ViewGroup.LayoutParams.WRAP_CONTENT
                  ));

                  btnBack.setOnClickListener(v -> { if (browserWebView != null && browserWebView.canGoBack()) browserWebView.goBack(); });
                  btnForward.setOnClickListener(v -> { if (browserWebView != null && browserWebView.canGoForward()) browserWebView.goForward(); });
                  btnReload.setOnClickListener(v -> { if (browserWebView != null) browserWebView.reload(); });
                  btnHome.setOnClickListener(v -> loadHomePage());
                  btnToggleSize.setOnClickListener(v -> {
                      isExpanded = !isExpanded;
                      applySplitWeights(isExpanded ? 0.72f : DEFAULT_BROWSER_WEIGHT);
                  });
                  btnCloseBrowser.setOnClickListener(v -> setBrowserPanelVisible(false));

                  urlInput.setOnEditorActionListener((v, actionId, event) -> {
                      if (actionId == EditorInfo.IME_ACTION_GO || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                          navigateUrl(urlInput.getText().toString().trim());
                          return true;
                      }
                      return false;
                  });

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

                  return panel;
              }

              private Button makeNavButton(String label, float textSize) {
                  Button btn = new Button(this);
                  btn.setBackgroundColor(Color.TRANSPARENT);
                  btn.setText(label);
                  btn.setTextColor(Color.parseColor("#e8eaed"));
                  btn.setTextSize(textSize);
                  btn.setPadding(0, 0, 0, 0);
                  return btn;
              }

              @SuppressLint("SetJavaScriptEnabled")
              private void initBrowserWebView() {
                  if (browserWebView == null) return;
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
                      "  setInterval(scanAllMedia, 2500);" +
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
              public void onBackPressed() {
                  if (browserPanel != null && browserWebView != null && browserPanel.getVisibility() == View.VISIBLE && browserWebView.canGoBack()) {
                      browserWebView.goBack();
                  } else {
                      super.onBackPressed();
                  }
              }
          }
          EOF

          MANIFEST="android/app/src/main/AndroidManifest.xml"
          for perm in "android.permission.INTERNET" "android.permission.RECORD_AUDIO" "android.permission.MODIFY_AUDIO_SETTINGS"; do
            if ! grep -q "$perm" "$MANIFEST"; then
              sed -i "s|<application|    <uses-permission android:name=\"$perm\" />\n    <application|" "$MANIFEST"
            fi
          done
          sed -i 's/<application/<application android:usesCleartextTraffic="true" android:hardwareAccelerated="true" android:largeHeap="true"/' "$MANIFEST"

      - name: Build Debug APK
        run: |
          cd android
          chmod +x gradlew
          ./gradlew clean assembleDebug

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: MixAr-Digital-Debug-APK
          path: android/app/build/outputs/apk/debug/app-debug.apk
