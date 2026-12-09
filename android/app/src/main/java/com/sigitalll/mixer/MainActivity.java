    private void injectBrowserAudioHook(WebView view) {
        if (view == null) return;
        String hookJs = "(function() {" +
            "var AudioCtx = window.AudioContext || window.webkitAudioContext;" +
            "if (!AudioCtx) return;" +
            "if (!window.__sigitalllCtx) window.__sigitalllCtx = new AudioCtx();" +
            "var ctx = window.__sigitalllCtx;" +
            "function ensureRunning() {" +
            "  if (ctx && ctx.state === 'suspended') { ctx.resume().catch(function(){}); }" +
            "}" +
            "if (!window.__sigitalllSilentSink) {" +
            "  var g = ctx.createGain();" +
            "  g.gain.value = 0;" +
            "  g.connect(ctx.destination);" +
            "  window.__sigitalllSilentSink = g;" +
            "}" +
            "if (!window.__sigitalllHookedMap) window.__sigitalllHookedMap = new WeakMap();" +
            "var hookedMap = window.__sigitalllHookedMap;" +
            "function attachMedia(el) {" +
            "  if (!el) return;" +
            "  el.muted = false;" +
            "  el.volume = 1.0;" +
            "  ensureRunning();" +
            "  if (hookedMap.has(el)) return;" +
            "  try {" +
            "    var src = ctx.createMediaElementSource(el);" +
            "    var proc = ctx.createScriptProcessor(4096, 2, 2);" +
            "    src.connect(proc);" +
            "    proc.connect(window.__sigitalllSilentSink);" +
            "    proc.onaudioprocess = function(ev) {" +
            "      if (!window.AndroidBridge || typeof window.AndroidBridge.forwardBrowserMonoJson !== 'function') return;" +
            "      ensureRunning();" +
            "      var l = ev.inputBuffer.getChannelData(0);" +
            "      var r = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : l;" +
            "      var len = l.length;" +
            "      var mono = new Array(len);" +
            "      var hasSignal = false;" +
            "      for (var i = 0; i < len; i++) {" +
            "        var sm = (l[i] + r[i]) * 0.5;" +
            "        if (!hasSignal && (sm > 0.00001 || sm < -0.00001)) hasSignal = true;" +
            "        sm = sm > 1 ? 1 : (sm < -1 ? -1 : sm);" +
            "        mono[i] = Math.round(sm < 0 ? sm * 32768 : sm * 32767);" +
            "      }" +
            "      if (!hasSignal) return;" +
            "      window.AndroidBridge.forwardBrowserMonoJson(JSON.stringify(mono), Math.round(ctx.sampleRate));" +
            "    };" +
            "    hookedMap.set(el, { src: src, proc: proc });" +
            "  } catch (e) {" +
            "    console.warn('attachMedia error:', e);" +
            "  }" +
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
            "  document.addEventListener('pointerdown', ensureRunning, true);" +
            "  document.addEventListener('touchstart', ensureRunning, true);" +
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
            "  window.__sigitalllScanTimer = setInterval(scanAllMedia, 1500);" +
            "}" +
            "scanAllMedia();" +
            "})();";
        view.evaluateJavascript(hookJs, null);
    }
