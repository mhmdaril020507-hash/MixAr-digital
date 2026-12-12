(function () {
  const ECHO_PRESETS = {
    slapback: { delayTime: 115, stereoSpread: 10, feedback: 18, damping: 4800, highPass: 220, wetMix: 30 },
    vocal:    { delayTime: 320, stereoSpread: 18, feedback: 42, damping: 3600, highPass: 180, wetMix: 35 },
    dub:      { delayTime: 460, stereoSpread: 32, feedback: 68, damping: 2100, highPass: 260, wetMix: 48 },
    ambient:  { delayTime: 640, stereoSpread: 40, feedback: 58, damping: 2900, highPass: 150, wetMix: 45 }
  };

  const DEFAULT_STATE = {
    enabled: true,
    pingPong: false,
    delayTime: 320,
    stereoSpread: 18,
    feedback: 42,
    damping: 3600,
    highPass: 180,
    wetMix: 35
  };

  const channelConfigs = {};
  let activeChannelId = 'MASTER';
  let dsp = null;

  function getChannelConfig(chId) {
    if (!channelConfigs[chId]) {
      channelConfigs[chId] = { ...DEFAULT_STATE };
    }
    return channelConfigs[chId];
  }

  function syncEchoDsp() {
    if (!dsp) return;
    const cfg = getChannelConfig(activeChannelId);
    const now = dsp.audioCtx.currentTime;
    const tL = Math.max(0.005, Math.min(1.95, cfg.delayTime / 1000));
    const tR = Math.max(0.005, Math.min(1.95, (cfg.delayTime + cfg.stereoSpread) / 1000));
    const fb = cfg.enabled ? Math.max(0, Math.min(0.88, cfg.feedback / 100)) : 0;
    const wet = cfg.enabled ? Math.max(0, Math.min(1, cfg.wetMix / 100)) : 0;

    dsp.delayL.delayTime.setTargetAtTime(tL, now, 0.02);
    dsp.delayR.delayTime.setTargetAtTime(tR, now, 0.02);
    dsp.fbL.gain.setTargetAtTime(fb, now, 0.02);
    dsp.fbR.gain.setTargetAtTime(fb, now, 0.02);
    dsp.lpf.frequency.setTargetAtTime(cfg.damping, now, 0.02);
    dsp.hpf.frequency.setTargetAtTime(cfg.highPass, now, 0.02);
    dsp.wetGain.gain.setTargetAtTime(wet, now, 0.02);

    try {
      dsp.fbL.disconnect();
      dsp.fbR.disconnect();
    } catch (_) {}

    if (cfg.pingPong) {
      dsp.fbL.connect(dsp.delayR);
      dsp.fbR.connect(dsp.delayL);
    } else {
      dsp.fbL.connect(dsp.delayL);
      dsp.fbR.connect(dsp.delayR);
    }
  }

  function setKnobVisual(knobEl, val) {
    const min = parseFloat(knobEl.dataset.min ?? '0');
    const max = parseFloat(knobEl.dataset.max ?? '100');
    const clamped = Math.max(min, Math.min(max, val));
    const norm = max === min ? 0 : (clamped - min) / (max - min);
    const angle = -135 + norm * 270;
    const pct = (norm * 75).toFixed(2) + '%';

    knobEl.dataset.value = String(Math.round(clamped));
    knobEl.style.setProperty('--angle', angle.toFixed(1) + 'deg');
    knobEl.style.setProperty('--pct', pct);
  }

  function renderParamKnob(knobEl, rawVal) {
    const cfg = getChannelConfig(activeChannelId);
    const param = knobEl.dataset.param;
    const min = parseFloat(knobEl.dataset.min);
    const max = parseFloat(knobEl.dataset.max);
    const unit = knobEl.dataset.unit || '';
    const clamped = Math.max(min, Math.min(max, Math.round(rawVal)));

    if (param) cfg[param] = clamped;
    setKnobVisual(knobEl, clamped);

    const readout = document.getElementById('val-' + param);
    if (readout) readout.textContent = unit ? `${clamped} ${unit}` : `${clamped}`;

    syncEchoDsp();
  }

  function loadChannel(chId) {
    activeChannelId = chId || 'MASTER';
    const cfg = getChannelConfig(activeChannelId);
    const titleEl = document.getElementById('echoPanelTitle');
    const bypassBtn = document.getElementById('echoBypassBtn');
    const powerLed = document.getElementById('echoPowerLed');
    const pingPongBtn = document.getElementById('echoPingPongBtn');

    if (titleEl) {
      titleEl.textContent = `FX 1 — STEREO DIGITAL ECHO (CH ${activeChannelId})`;
    }
    if (bypassBtn) {
      bypassBtn.textContent = cfg.enabled ? 'ON' : 'OFF';
      bypassBtn.classList.toggle('active', cfg.enabled);
    }
    powerLed?.classList.toggle('active', cfg.enabled);
    pingPongBtn?.classList.toggle('active', cfg.pingPong);

    document.querySelectorAll('#echoDetailPanel .echo-param-knob').forEach((knob) => {
      const param = knob.dataset.param;
      if (param && typeof cfg[param] === 'number') {
        renderParamKnob(knob, cfg[param]);
      }
    });

    syncEchoDsp();
  }

  function resolveEchoKnobTarget(target) {
    if (!target || !target.closest) return null;
    const direct = target.closest('.channel-echo-knob, .echo-knob, [data-fx="echo"], [data-knob="echo"]');
    if (direct) return direct;

    const controlBox = target.closest('.knob-control');
    if (controlBox) {
      const echoInput = controlBox.querySelector('[data-fx="echo"], [data-knob="echo"]');
      if (echoInput) return echoInput;
    }
    return null;
  }

  function openEchoDetail(knobEl) {
    const panel = document.getElementById('echoDetailPanel');
    if (!panel) return;

    const padPanel = document.getElementById('padDetailPanel');
    if (padPanel && padPanel.classList.contains('is-open')) {
      padPanel.classList.remove('is-open');
      padPanel.setAttribute('aria-hidden', 'true');
    }

    const chId =
      knobEl?.dataset.channel ||
      knobEl?.dataset.channelId ||
      knobEl?.closest('[data-channel]')?.dataset.channel ||
      'MASTER';

    loadChannel(chId);
    panel.dataset.activeChannel = activeChannelId;
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
  }

  function closeEchoDetail() {
    const panel = document.getElementById('echoDetailPanel');
    if (!panel) return;
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
  }

  // Putar knob parameter di dalam panel detail Echo
  document.querySelectorAll('#echoDetailPanel .echo-param-knob').forEach((knob) => {
    const defaultVal = parseFloat(knob.dataset.value);
    renderParamKnob(knob, defaultVal);

    let dragging = false;
    let startY = 0;
    let startVal = defaultVal;
    let lastTap = 0;

    knob.addEventListener('pointerdown', (e) => {
      const now = Date.now();
      if (now - lastTap < 300) {
        renderParamKnob(knob, defaultVal);
        lastTap = 0;
        return;
      }
      lastTap = now;
      dragging = true;
      startY = e.clientY;
      startVal = parseFloat(knob.dataset.value);
      try {
        knob.setPointerCapture(e.pointerId);
      } catch (_) {}
    });

    knob.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const min = parseFloat(knob.dataset.min);
      const max = parseFloat(knob.dataset.max);
      const dy = startY - e.clientY;
      renderParamKnob(knob, startVal + (dy / 140) * (max - min));
    });

    const stopDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      try {
        if (knob.hasPointerCapture(e.pointerId)) {
          knob.releasePointerCapture(e.pointerId);
        }
      } catch (_) {}
    };
    knob.addEventListener('pointerup', stopDrag);
    knob.addEventListener('pointercancel', stopDrag);
  });

  // Knob Echo di channel: klik 2x untuk buka halaman detail Echo
  let activeChannelKnob = null;
  let downX = 0;
  let downY = 0;
  let didDrag = false;
  let lastTapTime = 0;
  let lastTappedKnob = null;

  document.addEventListener('pointerdown', (e) => {
    const knob = resolveEchoKnobTarget(e.target);
    if (!knob) {
      activeChannelKnob = null;
      return;
    }

    activeChannelKnob = knob;
    downX = e.clientX;
    downY = e.clientY;
    didDrag = false;
  }, true);

  document.addEventListener('pointermove', (e) => {
    if (!activeChannelKnob) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 8) {
      didDrag = true;
    }
  }, true);

  document.addEventListener('pointerup', () => {
    if (!activeChannelKnob) return;
    const knob = activeChannelKnob;
    activeChannelKnob = null;
    if (didDrag) return;

    const now = Date.now();
    if (lastTappedKnob === knob && now - lastTapTime <= 350) {
      lastTapTime = 0;
      lastTappedKnob = null;
      openEchoDetail(knob);
    } else {
      lastTapTime = now;
      lastTappedKnob = knob;
    }
  }, true);

  document.addEventListener('dblclick', (e) => {
    const knob = resolveEchoKnobTarget(e.target);
    if (knob) {
      lastTapTime = 0;
      lastTappedKnob = null;
      openEchoDetail(knob);
    }
  }, true);

  // Tombol ON/OFF, Ping-Pong, Preset, dan Close
  const bypassBtn = document.getElementById('echoBypassBtn');
  const powerLed = document.getElementById('echoPowerLed');
  bypassBtn?.addEventListener('click', () => {
    const cfg = getChannelConfig(activeChannelId);
    cfg.enabled = !cfg.enabled;
    bypassBtn.textContent = cfg.enabled ? 'ON' : 'OFF';
    bypassBtn.classList.toggle('active', cfg.enabled);
    powerLed?.classList.toggle('active', cfg.enabled);
    syncEchoDsp();
  });

  const pingPongBtn = document.getElementById('echoPingPongBtn');
  pingPongBtn?.addEventListener('click', () => {
    const cfg = getChannelConfig(activeChannelId);
    cfg.pingPong = !cfg.pingPong;
    pingPongBtn.classList.toggle('active', cfg.pingPong);
    syncEchoDsp();
  });

  document.querySelectorAll('.echo-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.echo-preset-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const preset = ECHO_PRESETS[btn.dataset.preset];
      if (!preset) return;
      Object.keys(preset).forEach((key) => {
        const knob = document.querySelector(`#echoDetailPanel .echo-param-knob[data-param="${key}"]`);
        if (knob) renderParamKnob(knob, preset[key]);
      });
    });
  });

  document.getElementById('echoCloseBtn')?.addEventListener('click', closeEchoDetail);

  window.initEchoDsp = function (audioCtx, inputNode, outputNode) {
    const delayL = audioCtx.createDelay(2.0);
    const delayR = audioCtx.createDelay(2.0);
    const fbL = audioCtx.createGain();
    const fbR = audioCtx.createGain();
    const lpf = audioCtx.createBiquadFilter();
    const hpf = audioCtx.createBiquadFilter();
    const wetGain = audioCtx.createGain();
    const merger = audioCtx.createChannelMerger(2);

    lpf.type = 'lowpass';
    hpf.type = 'highpass';

    // Jalur input -> HPF -> LPF -> Delay L/R -> Merger -> Wet Gain -> Output
    inputNode.connect(hpf);
    hpf.connect(lpf);
    lpf.connect(delayL);
    lpf.connect(delayR);

    delayL.connect(fbL);
    delayR.connect(fbR);

    delayL.connect(merger, 0, 0);
    delayR.connect(merger, 0, 1);
    merger.connect(wetGain);
    wetGain.connect(outputNode);

    dsp = { audioCtx, delayL, delayR, fbL, fbR, lpf, hpf, wetGain };
    syncEchoDsp();
  };

  window.syncEchoDsp = syncEchoDsp;
  loadChannel('MASTER');
})();
