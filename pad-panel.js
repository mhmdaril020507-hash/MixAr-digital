(function() {
  const PAD_COLORS = ['#c7fa54', '#3a86ff', '#ff6b6b', '#f7b801', '#00d4aa', '#b565ff'];

  const DEFAULT_BANKS = {
    A: [
      { id: 'A1', name: 'APPLAUSE', mode: 'ONE', freq: 523.25 },
      { id: 'A2', name: 'DRUM ROLL', mode: 'LOOP', freq: 392.0 },
      { id: 'A3', name: 'AIR HORN', mode: 'ONE', freq: 659.25 },
      { id: 'A4', name: 'RIMSHOT', mode: 'ONE', freq: 587.33 },
      { id: 'A5', name: 'LAUGH', mode: 'ONE', freq: 440.0 },
      { id: 'A6', name: 'TADA!', mode: 'ONE', freq: 783.99 },
      { id: 'A7', name: 'BASS DROP', mode: 'ONE', freq: 110.0 },
      { id: 'A8', name: 'WHOOSH', mode: 'ONE', freq: 329.63 },
      { id: 'A9', name: 'BELL', mode: 'ONE', freq: 880.0 },
      { id: 'A10', name: 'CLAP', mode: 'ONE', freq: 493.88 },
      { id: 'A11', name: 'INTRO BEAT', mode: 'LOOP', freq: 220.0 },
      { id: 'A12', name: 'OUTRO', mode: 'ONE', freq: 261.63 }
    ],
    B: Array.from({ length: 12 }, (_, i) => ({
      id: 'B' + (i + 1),
      name: 'SFX ' + (i + 1),
      mode: 'ONE',
      freq: 260 + i * 35
    })),
    C: Array.from({ length: 12 }, (_, i) => ({
      id: 'C' + (i + 1),
      name: 'USER ' + (i + 1),
      mode: 'ONE',
      freq: 300 + i * 30
    }))
  };

  let currentBank = 'A';
  let editMode = false;
  let pendingLoadPad = null;
  let masterPadGain = 0.78;
  let isSyncingPadVolume = false;
  const activePlayers = new Map();
  let fallbackCtx = null;

  const volSlider = document.getElementById('padMasterVolume');
  const volVal = document.getElementById('padMasterVolVal');
  const channel6Fader = document.querySelector('.channel-fader[data-channel="6"]');

  function getAudioCtx() {
    if (window.audioCtx) return window.audioCtx;
    if (!fallbackCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) fallbackCtx = new Ctx();
    }
    if (fallbackCtx && fallbackCtx.state === 'suspended') {
      fallbackCtx.resume().catch(() => {});
    }
    return fallbackCtx;
  }

  function refreshFaderVisual(faderEl) {
    if (!faderEl) return;
    const min = parseFloat(faderEl.min ?? '0');
    const max = parseFloat(faderEl.max ?? '100');
    const val = parseFloat(faderEl.value ?? '0');
    const pct = max === min ? 0 : Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));

    const control = faderEl.closest('.fader-control');
    const cap = control?.querySelector('.fader-cap');
    if (cap) {
      cap.style.bottom = `calc(${pct}% - 14px)`;
    }
  }

  function applyPadVolume01(vol01) {
    const clamped = Math.max(0, Math.min(1, vol01));
    masterPadGain = clamped;
    const pct = Math.round(clamped * 100);

    if (volVal) volVal.textContent = pct + '%';

    activePlayers.forEach((p) => {
      if (p.audio) {
        p.audio.volume = clamped;
      }
      if (p.gain && p.ctx) {
        p.gain.gain.setTargetAtTime(Math.max(0.0001, clamped * 0.35), p.ctx.currentTime, 0.015);
      }
    });

    if (window.padGainNode && window.padGainNode.gain && window.audioCtx) {
      window.padGainNode.gain.setTargetAtTime(clamped, window.audioCtx.currentTime, 0.015);
    }

    return pct;
  }

  function syncFromPadSlider() {
    if (isSyncingPadVolume || !volSlider) return;
    isSyncingPadVolume = true;
    try {
      const rawVal = parseFloat(volSlider.value) || 0;
      const pct = applyPadVolume01(rawVal / 100);

      if (channel6Fader && Math.abs(parseFloat(channel6Fader.value) - pct) >= 0.1) {
        channel6Fader.value = String(pct);
        refreshFaderVisual(channel6Fader);
        channel6Fader.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        channel6Fader.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      }
    } finally {
      isSyncingPadVolume = false;
    }
  }

  function syncFromChannel6Fader() {
    if (isSyncingPadVolume || !channel6Fader) return;
    isSyncingPadVolume = true;
    try {
      const rawVal = parseFloat(channel6Fader.value) || 0;
      const pct = applyPadVolume01(rawVal / 100);
      refreshFaderVisual(channel6Fader);

      if (volSlider) {
        volSlider.value = String(pct);
      }
    } finally {
      isSyncingPadVolume = false;
    }
  }

  function stopPad(padId) {
    const active = activePlayers.get(padId);
    if (!active) return;
    try {
      if (active.audio) {
        active.audio.pause();
        active.audio.currentTime = 0;
      }
      if (active.osc) {
        active.osc.stop();
      }
    } catch (_) {}
    activePlayers.delete(padId);
    const btn = document.querySelector(`.sound-pad-btn[data-pad-id="${padId}"]`);
    btn?.classList.remove('is-playing');
  }

  function stopAllPads() {
    Array.from(activePlayers.keys()).forEach(stopPad);
  }

  function triggerPad(pad, btnEl) {
    if (activePlayers.has(pad.id)) {
      stopPad(pad.id);
      return;
    }

    if (pad.fileUrl) {
      const audio = new Audio(pad.fileUrl);
      audio.volume = masterPadGain;
      audio.loop = pad.mode === 'LOOP';
      activePlayers.set(pad.id, { audio });
      btnEl.classList.add('is-playing');

      audio.addEventListener('ended', () => {
        if (!audio.loop) stopPad(pad.id);
      });
      audio.play().catch(() => stopPad(pad.id));
      return;
    }

    // Nada synth bawaan jika belum diisi file audio
    const ctx = getAudioCtx();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = pad.mode === 'LOOP' ? 'sawtooth' : 'triangle';
    osc.frequency.value = pad.freq || 440;

    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.05, masterPadGain * 0.35), now + 0.02);

    osc.connect(gain);
    gain.connect(window.padBusNode || ctx.destination);
    osc.start(now);

    activePlayers.set(pad.id, { osc, gain, ctx });
    btnEl.classList.add('is-playing');

    if (pad.mode !== 'LOOP') {
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
      setTimeout(() => stopPad(pad.id), 360);
    }
  }

  function renderPadGrid() {
    const grid = document.getElementById('padGrid');
    if (!grid) return;

    const list = DEFAULT_BANKS[currentBank] || [];
    grid.innerHTML = '';

    list.forEach((pad, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sound-pad-btn' + (editMode ? ' is-edit-target' : '');
      btn.dataset.padId = pad.id;
      btn.style.setProperty('--pad-accent', PAD_COLORS[idx % PAD_COLORS.length]);

      if (activePlayers.has(pad.id)) {
        btn.classList.add('is-playing');
      }

      btn.innerHTML = `
        <span class="pad-top-meta">
          <span>${pad.id}</span>
          <span class="pad-mode-tag">${pad.mode}</span>
        </span>
        <span class="pad-name">${pad.name}</span>
        <span class="pad-sub">${editMode ? '+ PILIH FILE' : (pad.fileName || 'BUILT-IN')}</span>
      `;

      btn.addEventListener('click', () => {
        if (editMode) {
          pendingLoadPad = pad;
          const fileInput = document.getElementById('padAudioFile');
          if (fileInput) {
            fileInput.value = '';
            fileInput.click();
          }
          return;
        }
        triggerPad(pad, btn);
      });

      grid.appendChild(btn);
    });
  }

  function openPadPanel() {
    const panel = document.getElementById('padDetailPanel');
    if (!panel) return;
    syncFromChannel6Fader();
    renderPadGrid();
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
  }

  function closePadPanel() {
    const panel = document.getElementById('padDetailPanel');
    if (!panel) return;
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
  }

  // Hubungkan ke input file #padAudioFile di HTML utama
  const padFileInput = document.getElementById('padAudioFile');
  padFileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file || !pendingLoadPad) return;

    if (pendingLoadPad.fileUrl) {
      URL.revokeObjectURL(pendingLoadPad.fileUrl);
    }
    pendingLoadPad.fileUrl = URL.createObjectURL(file);
    pendingLoadPad.fileName = file.name;
    pendingLoadPad.name = file.name.replace(/\.[^/.]+$/, '').slice(0, 14).toUpperCase();
    pendingLoadPad = null;
    renderPadGrid();
  });

  // Tombol Bank A / B / C
  document.querySelectorAll('.pad-bank-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.pad-bank-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentBank = btn.dataset.bank || 'A';
      renderPadGrid();
    });
  });

  // Mode Edit / Load Audio
  const editBtn = document.getElementById('padEditModeBtn');
  const hintText = document.getElementById('padHintText');
  editBtn?.addEventListener('click', () => {
    editMode = !editMode;
    editBtn.classList.toggle('active', editMode);
    if (hintText) {
      hintText.textContent = editMode
        ? 'Mode EDIT aktif: Ketuk slot pad untuk memilih file audio lokal'
        : 'Ketuk pad untuk memutar · Aktifkan EDIT / LOAD untuk ganti audio';
    }
    renderPadGrid();
  });

  document.getElementById('padStopAllBtn')?.addEventListener('click', stopAllPads);
  document.getElementById('padCloseBtn')?.addEventListener('click', closePadPanel);

  // Sinkronisasi 2 arah: Volume Pad <-> Fader Channel 6
  volSlider?.addEventListener('input', syncFromPadSlider);
  volSlider?.addEventListener('change', syncFromPadSlider);

  channel6Fader?.addEventListener('input', syncFromChannel6Fader);
  channel6Fader?.addEventListener('change', syncFromChannel6Fader);

  // Pemicu buka panel Pad dari tombol dock bawah "Pad" atau kartu Channel 6
  document.querySelector('[data-dock-tab="pad"]')?.addEventListener('click', openPadPanel);
  document.querySelector('.channel-strip[data-channel="6"] .card-title-only')?.addEventListener('click', openPadPanel);

  window.openPadPanel = openPadPanel;
  window.stopAllPads = stopAllPads;

  if (channel6Fader) {
    syncFromChannel6Fader();
  } else if (volSlider) {
    syncFromPadSlider();
  }
  renderPadGrid();
})();
