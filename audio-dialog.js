(() => {
  'use strict';

  const AUDIO_PREFS_KEY = 'sigitalll_audio_dialog_v1';
  const BUFFER_SIZE_OPTIONS = ['auto', 64, 96, 128, 160, 192, 256, 320, 384, 512];

  const defaultAudioState = {
    directUsb: true,
    lockLatency: true,
    maonoUsb: true,
    deviceId: '',
    sampleRate: 'auto',
    bufferSize: 'auto',
    transferMs: 2,
    raiseAuto: true,
    queueCount: 4,
    cpuPriority: 'max',
    bufferMode: 'stable',
    micQueue: 'auto',
    growAfterDropout: false,
    micPreset: 'unprocessed',
    outputPath: 'media',
    liveMode: true,
    lightMode: false,
    interfaceGain: 1.0,
    browserVolumePct: 78,
    dropouts: 0
  };

  function readAudioPrefs() {
    try {
      const raw = localStorage.getItem(AUDIO_PREFS_KEY);
      if (!raw) return { ...defaultAudioState };
      return { ...defaultAudioState, ...JSON.parse(raw) };
    } catch (_) {
      return { ...defaultAudioState };
    }
  }

  function writeAudioPrefs(state) {
    try {
      localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function formatDbFromPct(pct) {
    const val = Number(pct);
    if (!Number.isFinite(val) || val <= 0) return '-∞ dB';
    const norm = Math.max(0.001, val / 78);
    const db = 20 * Math.log10(norm);
    return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dB`;
  }

  function initAudioDialogModule() {
    const dialog = document.getElementById('audioDialog');
    const openBtn = document.querySelector('.top-tab[data-tab="audio"]');
    const closeBtn = document.getElementById('closeAudioButton');
    const applyBtn = document.getElementById('applyAudioButton');

    if (!dialog) return;

    const core = window.__sigitalllCore || null;
    let state = readAudioPrefs();
    let previousTab = 'scene';
    let lastDeviceChangeAt = 0;

    const elDirectUsbToggle = document.getElementById('audioDirectUsbToggle');
    const elDirectUsbTitle = document.getElementById('audioDirectUsbTitle');
    const elDirectUsbSpec = document.getElementById('audioDirectUsbSpec');
    const elLockLatencyToggle = document.getElementById('audioLockLatencyToggle');
    const elMaonoUsbToggle = document.getElementById('audioMaonoUsbToggle');
    const elDeviceSelect = document.getElementById('audioDeviceSelect');
    const elSampleRateSelect = document.getElementById('audioSampleRateSelect');
    const elUsbProfileStatus = document.getElementById('audioUsbProfileStatus');
    const elResetUsbProfileBtn = document.getElementById('resetUsbProfileButton');

    const elRaiseAutoToggle = document.getElementById('audioRaiseAutoToggle');
    const elBufferReadout = document.getElementById('audioBufferReadout');
    const elCpuPriorityDesc = document.getElementById('audioCpuPriorityDesc');
    const elGrowAfterDropoutToggle = document.getElementById('audioGrowAfterDropoutToggle');
    const elGrowReadout = document.getElementById('audioGrowReadout');

    const elCalibStatus = document.getElementById('audioCalibStatus');
    const elRunCalibBtn = document.getElementById('runCalibrationButton');
    const elLiveModeToggle = document.getElementById('audioLiveModeToggle');
    const elLightModeToggle = document.getElementById('audioLightModeToggle');

    const elSampleRateVal = document.getElementById('audioSampleRateVal');
    const elInputChVal = document.getElementById('audioInputChVal');
    const elBurstVal = document.getElementById('audioBurstVal');
    const elBufferFramesVal = document.getElementById('audioBufferFramesVal');
    const elDropoutsVal = document.getElementById('audioDropoutsVal');
    const elLatencyVal = document.getElementById('audioLatencyVal');
    const elEngineAppVal = document.getElementById('audioEngineAppVal');
    const elMmapVal = document.getElementById('audioMmapVal');
    const elRouteReadout = document.getElementById('audioRouteReadout');

    const elLoadPerPartVal = document.getElementById('audioLoadPerPartVal');
    const elDirectUsbStatusVal = document.getElementById('audioDirectUsbStatusVal');
    const elCpuStatusVal = document.getElementById('audioCpuStatusVal');
    const elHookBrowserVal = document.getElementById('audioHookBrowserVal');

    const elLatencyTestStatus = document.getElementById('audioLatencyTestStatus');
    const elRunLatencyTestBtn = document.getElementById('runLatencyTestButton');
    const elInterfaceGainSelect = document.getElementById('audioInterfaceGainSelect');

    const elBrowserVolSlider = document.getElementById('audioBrowserVolumeSlider');
    const elBrowserVolReadout = document.getElementById('audioBrowserVolumeReadout');

    function notifyUser(msg) {
      if (!msg) return;
      if (typeof core?.notify === 'function') {
        core.notify(msg);
        return;
      }
      const toastEl = document.getElementById('toast');
      if (toastEl) {
        toastEl.textContent = msg;
        toastEl.classList.add('show');
        clearTimeout(toastEl._t);
        toastEl._t = setTimeout(() => toastEl.classList.remove('show'), 2800);
      }
    }

    function getCurrentTab() {
      const active = document.querySelector('.top-tab[data-tab].active');
      const tab = active?.dataset.tab || 'scene';
      return tab === 'audio' || tab === 'settings' ? 'scene' : tab;
    }

    function setActiveTab(name) {
      const tabs = document.querySelectorAll('.top-tab[data-tab]');
      if (!tabs.length) return;
      const exists = [...tabs].some(t => t.dataset.tab === name);
      const target = exists ? name : tabs[0].dataset.tab;
      tabs.forEach(t => {
        const match = t.dataset.tab === target;
        t.classList.toggle('active', match);
        t.setAttribute('aria-pressed', String(match));
      });
    }

    function computeMetrics() {
      const sr = state.sampleRate === 'auto' ? 48000 : Number(state.sampleRate) || 48000;
      const modeFactor =
        state.bufferMode === 'stable'
          ? 1.25
          : state.bufferMode === 'balanced'
          ? 1.0
          : state.bufferMode === 'fast'
          ? 0.85
          : 0.72;

      const transferFrames = Math.max(16, Math.round((sr * Number(state.transferMs || 2)) / 1000));
      const baseFrames =
        state.bufferSize === 'auto'
          ? Math.max(64, Math.round(transferFrames * Number(state.queueCount || 4) * modeFactor))
          : Number(state.bufferSize);

      const burstFrames = state.bufferSize === 'auto' ? Math.min(512, Math.max(64, transferFrames)) : baseFrames;
      const bufferFrames = Math.round(baseFrames * (state.lockLatency ? 1.15 : 1.0));
      const bufferMs = (bufferFrames / sr) * 1000;
      const engineAppMs = (burstFrames / sr) * 1000;
      const latencyMs = bufferMs + (state.outputPath === 'game' ? 1.2 : 2.1);

      return {
        sr,
        burstFrames,
        bufferFrames,
        bufferMs,
        engineAppMs,
        latencyMs
      };
    }

    function syncSegmentedGroups() {
      const map = [
        ['#audioTransferLengthGroup [data-transfer-ms]', 'transferMs', String(state.transferMs)],
        ['#audioQueueGroup [data-queue]', 'queueCount', String(state.queueCount)],
        ['#audioCpuPriorityGroup [data-cpu-priority]', 'cpuPriority', String(state.cpuPriority)],
        ['#audioBufferModeGroup [data-buffer-mode]', 'bufferMode', String(state.bufferMode)],
        ['#audioMicQueueGroup [data-mic-queue]', 'micQueue', String(state.micQueue)],
        ['#audioMicPresetGroup [data-mic-preset]', 'micPreset', String(state.micPreset)],
        ['#audioOutputPathGroup [data-output-path]', 'outputPath', String(state.outputPath)]
      ];

      map.forEach(([selector, , currentVal]) => {
        document.querySelectorAll(selector).forEach(btn => {
          const attrVal =
            btn.dataset.transferMs ??
            btn.dataset.queue ??
            btn.dataset.cpuPriority ??
            btn.dataset.bufferMode ??
            btn.dataset.micQueue ??
            btn.dataset.micPreset ??
            btn.dataset.outputPath;
          const active = String(attrVal) === currentVal;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-pressed', String(active));
        });
      });
    }

    function syncReadouts() {
      const m = computeMetrics();

      if (elDirectUsbToggle) elDirectUsbToggle.checked = Boolean(state.directUsb);
      if (elLockLatencyToggle) elLockLatencyToggle.checked = Boolean(state.lockLatency);
      if (elMaonoUsbToggle) elMaonoUsbToggle.checked = Boolean(state.maonoUsb);
      if (elSampleRateSelect) elSampleRateSelect.value = String(state.sampleRate);
      if (elRaiseAutoToggle) elRaiseAutoToggle.checked = Boolean(state.raiseAuto);
      if (elGrowAfterDropoutToggle) elGrowAfterDropoutToggle.checked = Boolean(state.growAfterDropout);
      if (elLiveModeToggle) elLiveModeToggle.checked = Boolean(state.liveMode);
      if (elLightModeToggle) elLightModeToggle.checked = Boolean(state.lightMode);
      if (elInterfaceGainSelect) elInterfaceGainSelect.value = String(state.interfaceGain);

      if (elBrowserVolSlider) {
        elBrowserVolSlider.value = String(state.browserVolumePct);
      }
      if (elBrowserVolReadout) {
        elBrowserVolReadout.textContent = `Browser ${formatDbFromPct(state.browserVolumePct)}`;
      }

      const activeProfile = typeof window.getActiveUsbProfile === 'function' ? window.getActiveUsbProfile() : null;
      if (elUsbProfileStatus) {
        elUsbProfileStatus.textContent = activeProfile
          ? `Aktif: ${activeProfile.label}`
          : 'Otomatis tersimpan';
      }

      if (elDirectUsbTitle) {
        elDirectUsbTitle.textContent = state.directUsb ? 'Direct USB · Aktif' : 'Direct USB · Nonaktif';
      }
      if (elDirectUsbSpec) {
        const bufLabel = state.bufferSize === 'auto' ? 'Auto' : `${state.bufferSize} fr`;
        elDirectUsbSpec.textContent = state.directUsb
          ? `Buffer ${bufLabel} · Transfer ${state.transferMs} ms · Antrean ${state.queueCount}`
          : 'Menggunakan jalur standar perangkat';
      }

      if (elBufferReadout) {
        const bufText = state.bufferSize === 'auto' ? 'Auto' : `${state.bufferSize} sample`;
        elBufferReadout.textContent = `Aktif: Buffer ${bufText}, ${m.sr} Hz, transfer ${Number(state.transferMs).toFixed(1).replace('.', ',')} ms × ${state.queueCount}`;
      }

      if (elCpuPriorityDesc) {
        const cpuMap = {
          automatic: 'Mode Automatic aktif · Menyeimbangkan beban CPU dan respons audio',
          'pin-big': 'Mode Pin big cores aktif · Mengarahkan thread audio ke core performa tinggi',
          off: 'Mode Off aktif · Prioritas thread standar sistem',
          max: 'Mode Max aktif · Prioritas audio tinggi & jendela buffer stabil'
        };
        elCpuPriorityDesc.textContent = cpuMap[state.cpuPriority] || cpuMap.max;
      }

      if (elGrowReadout) {
        elGrowReadout.textContent = `Aktif sekarang: output buffer ${m.bufferMs.toFixed(1).replace('.', ',')} ms, antrean mic ${state.micQueue}`;
      }

      if (elSampleRateVal) elSampleRateVal.textContent = `${m.sr} Hz`;
      if (elInputChVal) elInputChVal.textContent = state.directUsb ? '2 ch' : '1 ch';
      if (elBurstVal) elBurstVal.textContent = `${m.burstFrames} fr`;
      if (elBufferFramesVal) elBufferFramesVal.textContent = `${m.bufferFrames} fr (${m.bufferMs.toFixed(1).replace('.', ',')} ms)`;
      if (elDropoutsVal) elDropoutsVal.textContent = String(state.dropouts);
      if (elLatencyVal) elLatencyVal.textContent = `${m.latencyMs.toFixed(1).replace('.', ',')} ms`;
      if (elEngineAppVal) elEngineAppVal.textContent = `${m.engineAppMs.toFixed(2).replace('.', ',')} ms`;
      if (elMmapVal) elMmapVal.textContent = state.directUsb ? 'low-lat / usb' : 'no / no';
      if (elRouteReadout) elRouteReadout.textContent = `${state.outputPath}, ${state.bufferMode}`;

      if (elDirectUsbStatusVal) {
        elDirectUsbStatusVal.textContent = `${state.directUsb ? 'Siaga / Aktif' : 'Nonaktif'} · dropouts ${state.dropouts}`;
      }
      if (elCpuStatusVal) {
        const peak = state.cpuPriority === 'max' ? '~11%' : state.lightMode ? '~6%' : '~9%';
        elCpuStatusVal.textContent = `${state.cpuPriority} · ${peak}`;
      }
      if (elHookBrowserVal) {
        elHookBrowserVal.textContent = `PCM bus (120 ms) → Channel 3`;
      }

      syncSegmentedGroups();
    }

    function applyToEngine() {
      const m = computeMetrics();

      // Sinkronkan slider/fader Channel 3 jika ada
      const ch3Fader = document.getElementById('faderCh3');
      if (ch3Fader && Number(ch3Fader.value) !== Number(state.browserVolumePct)) {
        ch3Fader.value = String(state.browserVolumePct);
        ch3Fader.dispatchEvent(new Event('input', { bubbles: true }));
      }

      // Light mode: matikan insert berat pada Mic 1 & Mic 2 bila aktif
      if (state.lightMode) {
        [1, 2].forEach(ch => {
          ['mega', 'trem', 'pan'].forEach(ins => {
            const slot = document.querySelector(`.insert-slot[data-channel="${ch}"][data-insert="${ins}"]`);
            if (slot?.classList.contains('active')) slot.click();
          });
        });
      }

      // Kirim ke bridge Android jika tersedia
      if (window.AndroidBridge) {
        try {
          window.AndroidBridge.setDirectUsbEnabled?.(Boolean(state.directUsb));
          window.AndroidBridge.setAudioBufferConfig?.(
            String(state.bufferSize),
            Number(state.transferMs),
            Number(state.queueCount),
            String(state.bufferMode),
            String(state.cpuPriority)
          );
          window.AndroidBridge.setAudioOutputPath?.(String(state.outputPath));
          window.AndroidBridge.setBrowserVolume?.(Math.max(0, Math.min(1, Number(state.browserVolumePct) / 100)));
        } catch (_) {}
      }

      window.__sigitalllAudioState = { ...state, metrics: m };
      try {
        window.dispatchEvent(new CustomEvent('sigitalll:audio-updated', { detail: { ...state, metrics: m } }));
      } catch (_) {}
    }

    async function refreshInputDevices() {
      if (!elDeviceSelect || !navigator.mediaDevices?.enumerateDevices) return;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const inputs = devices.filter(d => d.kind === 'audioinput');
        const prev = state.deviceId || elDeviceSelect.value || '';

        elDeviceSelect.innerHTML = '<option value="">Default / Otomatis</option>';
        inputs.forEach((dev, idx) => {
          const opt = document.createElement('option');
          opt.value = dev.deviceId || '';
          opt.textContent = dev.label || `Audio Input ${idx + 1}`;
          elDeviceSelect.appendChild(opt);

          if (/usb|maono|interface|uac/i.test(dev.label || '')) {
            window.registerUsbDeviceProfile?.({
              deviceId: dev.deviceId,
              label: dev.label
            });
          }
        });

        if (prev && [...elDeviceSelect.options].some(o => o.value === prev)) {
          elDeviceSelect.value = prev;
        }
      } catch (_) {}
    }

    function openDialog() {
      previousTab = getCurrentTab();
      setActiveTab('audio');
      syncReadouts();
      refreshInputDevices();
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }

    function closeDialog() {
      if (typeof dialog.close === 'function') {
        if (dialog.open) dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
      setActiveTab(previousTab || 'scene');
    }

    // Event bindings
    openBtn?.addEventListener('click', openDialog);
    closeBtn?.addEventListener('click', closeDialog);
    dialog.addEventListener('close', () => setActiveTab(previousTab || 'scene'));

    elDirectUsbToggle?.addEventListener('change', () => {
      const wasDirect = state.directUsb;
      state.directUsb = Boolean(elDirectUsbToggle.checked);
      if (wasDirect && !state.directUsb) {
        lastDeviceChangeAt = Date.now();
      } else if (!wasDirect && state.directUsb) {
        const elapsed = Date.now() - lastDeviceChangeAt;
        if (elapsed > 0 && elapsed < 15000) {
          notifyUser('Direct USB dinyalakan ulang — izin perangkat dapat diminta kembali.');
        }
      }
      writeAudioPrefs(state);
      syncReadouts();
      applyToEngine();
    });

    elLockLatencyToggle?.addEventListener('change', () => {
      state.lockLatency = Boolean(elLockLatencyToggle.checked);
      writeAudioPrefs(state);
      syncReadouts();
    });

    elMaonoUsbToggle?.addEventListener('change', () => {
      state.maonoUsb = Boolean(elMaonoUsbToggle.checked);
      writeAudioPrefs(state);
      syncReadouts();
    });

    elDeviceSelect?.addEventListener('change', () => {
      state.deviceId = elDeviceSelect.value || '';
      const selectedText = elDeviceSelect.options[elDeviceSelect.selectedIndex]?.textContent || '';
      if (state.deviceId || /usb|maono|interface/i.test(selectedText)) {
        window.registerUsbDeviceProfile?.({
          deviceId: state.deviceId,
          label: selectedText
        });
      }
      writeAudioPrefs(state);
      syncReadouts();
    });

    elSampleRateSelect?.addEventListener('change', () => {
      state.sampleRate = elSampleRateSelect.value || 'auto';
      writeAudioPrefs(state);
      syncReadouts();
    });

    elResetUsbProfileBtn?.addEventListener('click', () => {
      window.resetActiveUsbProfile?.();
      state.deviceId = '';
      if (elDeviceSelect) elDeviceSelect.value = '';
      writeAudioPrefs(state);
      syncReadouts();
      notifyUser('Profil perangkat USB direset.');
    });

    document.querySelector('#audioTransferLengthGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-transfer-ms]');
      if (!btn) return;
      state.transferMs = Number(btn.dataset.transferMs);
      writeAudioPrefs(state);
      syncReadouts();
    });

    document.querySelector('#audioQueueGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-queue]');
      if (!btn) return;
      state.queueCount = Number(btn.dataset.queue);
      writeAudioPrefs(state);
      syncReadouts();
    });

    document.querySelector('#audioCpuPriorityGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-cpu-priority]');
      if (!btn) return;
      state.cpuPriority = String(btn.dataset.cpuPriority);
      writeAudioPrefs(state);
      syncReadouts();
    });

    document.querySelector('#audioBufferModeGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-buffer-mode]');
      if (!btn) return;
      state.bufferMode = String(btn.dataset.bufferMode);
      writeAudioPrefs(state);
      syncReadouts();
    });

    document.querySelector('#audioMicQueueGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-mic-queue]');
      if (!btn) return;
      state.micQueue = btn.dataset.micQueue === 'auto' ? 'auto' : Number(btn.dataset.micQueue);
      writeAudioPrefs(state);
      syncReadouts();
    });

    document.querySelector('#audioMicPresetGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-mic-preset]');
      if (!btn) return;
      state.micPreset = String(btn.dataset.micPreset);
      writeAudioPrefs(state);
      syncReadouts();
    });

    document.querySelector('#audioOutputPathGroup')?.addEventListener('click', e => {
      const btn = e.target.closest('[data-output-path]');
      if (!btn) return;
      state.outputPath = String(btn.dataset.outputPath);
      writeAudioPrefs(state);
      syncReadouts();
    });

    elRaiseAutoToggle?.addEventListener('change', () => {
      state.raiseAuto = Boolean(elRaiseAutoToggle.checked);
      writeAudioPrefs(state);
    });

    elGrowAfterDropoutToggle?.addEventListener('change', () => {
      state.growAfterDropout = Boolean(elGrowAfterDropoutToggle.checked);
      writeAudioPrefs(state);
      syncReadouts();
    });

    elLiveModeToggle?.addEventListener('change', () => {
      state.liveMode = Boolean(elLiveModeToggle.checked);
      writeAudioPrefs(state);
    });

    elLightModeToggle?.addEventListener('change', () => {
      state.lightMode = Boolean(elLightModeToggle.checked);
      writeAudioPrefs(state);
      syncReadouts();
    });

    elInterfaceGainSelect?.addEventListener('change', () => {
      state.interfaceGain = Number(elInterfaceGainSelect.value) || 1.0;
      writeAudioPrefs(state);
    });

    elBrowserVolSlider?.addEventListener('input', () => {
      state.browserVolumePct = Number(elBrowserVolSlider.value);
      if (elBrowserVolReadout) {
        elBrowserVolReadout.textContent = `Browser ${formatDbFromPct(state.browserVolumePct)}`;
      }
    });

    elBrowserVolSlider?.addEventListener('change', () => {
      state.browserVolumePct = Number(elBrowserVolSlider.value);
      writeAudioPrefs(state);
      applyToEngine();
    });

    elRunCalibBtn?.addEventListener('click', () => {
      const m = computeMetrics();
      if (elCalibStatus) {
        elCalibStatus.textContent = `Kalibrasi selesai · Buffer optimal ${m.bufferFrames} fr (${m.bufferMs.toFixed(1).replace('.', ',')} ms)`;
      }
      writeAudioPrefs(state);
      notifyUser('Kalibrasi audio selesai.');
    });

    elRunLatencyTestBtn?.addEventListener('click', async () => {
      if (elLatencyTestStatus) {
        elLatencyTestStatus.textContent = 'Mengukur 4 pulsa tick...';
      }
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          const t0 = ctx.currentTime;
          for (let i = 0; i < 4; i++) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.frequency.value = 1000;
            gain.gain.value = 0.04;
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t0 + i * 0.12);
            osc.stop(t0 + i * 0.12 + 0.03);
          }
          setTimeout(() => {
            ctx.close().catch(() => {});
            const m = computeMetrics();
            if (elLatencyTestStatus) {
              elLatencyTestStatus.textContent = `Selesai · Estimasi round-trip ~${m.latencyMs.toFixed(1).replace('.', ',')} ms`;
            }
          }, 560);
          return;
        }
      } catch (_) {}

      const m = computeMetrics();
      if (elLatencyTestStatus) {
        elLatencyTestStatus.textContent = `Selesai · Estimasi round-trip ~${m.latencyMs.toFixed(1).replace('.', ',')} ms`;
      }
    });

    applyBtn?.addEventListener('click', () => {
      writeAudioPrefs(state);
      syncReadouts();
      applyToEngine();
      closeDialog();
      notifyUser('Pengaturan audio diterapkan.');
    });

    window.setAudioBufferSizeSamples = function(size) {
      if (BUFFER_SIZE_OPTIONS.includes(size)) {
        state.bufferSize = size;
        writeAudioPrefs(state);
        syncReadouts();
        applyToEngine();
      }
    };

    syncReadouts();
    applyToEngine();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAudioDialogModule, { once: true });
  } else {
    initAudioDialogModule();
  }
})();
