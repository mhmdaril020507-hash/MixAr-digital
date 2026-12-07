
(() => {
  'use strict';

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  const toast = $('#toast');
  const channels = new Map();

  const defaults = {
    1: { level: 78, effects: { echo: 12, reverb: 8, harm: 0, chorus: 0 } },
    2: { level: 78, effects: { echo: 12, reverb: 8, harm: 0, chorus: 0 } },
    3: { level: 78 },
    4: { level: 78 },
    5: { level: 82 }
  };

  let context = null;
  let masterGain = null;
  let masterL = null;
  let masterR = null;

  let playerSource = null;
  let playerUrl = null;
  let toastTimer = 0;

  // Browser audio input untuk Channel 3
  let browserInputGain = null;
  let browserPcmNextTime = 0;
  let browserPcmActive = false;
  let browserPcmSources = [];

  // --------------------------------------------------
  // NOTIFICATION
  // --------------------------------------------------

  function notify(message) {
    if (!toast) return;

    toast.textContent = message;
    toast.classList.add('show');

    clearTimeout(toastTimer);

    toastTimer = setTimeout(() => {
      toast.classList.remove('show');
    }, 3400);
  }

  // --------------------------------------------------
  // GAIN DAN DECIBEL
  // --------------------------------------------------

  function gainFor(value) {
    const n = Number(value);

    if (n <= 0) return 0;

    const db = n <= 78
      ? -60 + n / 78 * 60
      : (n - 78) / 22 * 6;

    return 10 ** (db / 20);
  }

  function dbFor(value) {
    const n = Number(value);

    if (!n) return '-∞';

    return n <= 78
      ? (-60 + n / 78 * 60).toFixed(1)
      : `+${((n - 78) / 22 * 6).toFixed(1)}`;
  }

  function setFader(number, value) {
    const strip = $(`.channel-strip[data-channel="${number}"]`);

    if (!strip) return;

    const cap = $('.fader-cap', strip);
    const faderInput = $('.channel-fader', strip);
    const dbOut = $('.fader-db', strip);

    if (cap) {
      cap.style.setProperty('--fader', value);
    }

    if (faderInput) {
      faderInput.style.setProperty('--fader', value);
    }

    if (dbOut) {
      dbOut.textContent = `${dbFor(value)} dB`;
    }

    if (number === 5) {
      const masterVal = $('#masterValue');

      if (masterVal) {
        masterVal.innerHTML = `${dbFor(value)} <small>dB</small>`;
      }
    }
  }

  // --------------------------------------------------
  // MASTER OUTPUT
  // --------------------------------------------------

  function masterOutputGain() {
    if (!context || !masterGain) return;

    const strip = $('.channel-strip[data-channel="5"]');

    if (!strip) return;

    const muteButton = $('.mute-toggle', strip);
    const soloButton = $('.solo-toggle', strip);

    const muted = muteButton?.classList.contains('active');
    const dimmed = soloButton?.classList.contains('active');

    const fader = $('.channel-fader[data-channel="5"]');

    const level = Number(fader?.value ?? defaults[5].level);

    const gain = muted
      ? 0
      : gainFor(level) * (dimmed ? 0.25 : 1);

    masterGain.gain.setTargetAtTime(
      gain,
      context.currentTime,
      0.02
    );
  }

  // --------------------------------------------------
  // REVERB IMPULSE
  // --------------------------------------------------

  function makeImpulse() {
    const length = Math.floor(context.sampleRate * 1.8);

    const buffer = context.createBuffer(
      2,
      length,
      context.sampleRate
    );

    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);

      for (let i = 0; i < length; i++) {
        data[i] =
          (Math.random() * 2 - 1) *
          (1 - i / length) ** 2.2;
      }
    }

    return buffer;
  }

  // --------------------------------------------------
  // CHANNEL GRAPH
  // --------------------------------------------------

  function makeChannel(number) {
    const input = context.createGain();
    const sum = context.createGain();

    const panner = context.createStereoPanner();
    const splitter = context.createChannelSplitter(2);

    const left = context.createAnalyser();
    const right = context.createAnalyser();

    left.fftSize = right.fftSize = 512;

    left.smoothingTimeConstant = 0.58;
    right.smoothingTimeConstant = 0.58;

    input.connect(sum);

    const graph = {
      input,
      sum,
      panner,
      left,
      right,
      sources: [],
      mute: false,
      solo: false,
      level: defaults[number].level,
      effects: {}
    };

    // Efek Channel 1 dan 2
    if (number <= 2) {

      // ECHO
      const delay = context.createDelay(1.2);
      const feedback = context.createGain();
      const echo = context.createGain();

      delay.delayTime.value = 0.24;
      feedback.gain.value = 0.27;

      input.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(echo);
      echo.connect(sum);

      // REVERB
      const reverb = context.createConvolver();
      const reverbWet = context.createGain();

      reverb.buffer = makeImpulse();

      input.connect(reverb);
      reverb.connect(reverbWet);
      reverbWet.connect(sum);

      // CHORUS
      const chorusDelay = context.createDelay(0.1);
      const chorusWet = context.createGain();

      const lfo = context.createOscillator();
      const depth = context.createGain();

      chorusDelay.delayTime.value = 0.026;
      lfo.frequency.value = 0.75;
      depth.gain.value = 0.008;

      lfo.connect(depth);
      depth.connect(chorusDelay.delayTime);
      lfo.start();

      input.connect(chorusDelay);
      chorusDelay.connect(chorusWet);
      chorusWet.connect(sum);

      // HARMONIC
      const shaper = context.createWaveShaper();
      const harmWet = context.createGain();

      const curve = new Float32Array(2048);

      for (let i = 0; i < curve.length; i++) {
        const x = i * 2 / (curve.length - 1) - 1;
        curve[i] = Math.tanh(x * 2.2);
      }

      shaper.curve = curve;
      shaper.oversample = '2x';

      input.connect(shaper);
      shaper.connect(harmWet);
      harmWet.connect(sum);

      graph.effects = {
        echo,
        reverb: reverbWet,
        chorus: chorusWet,
        harm: harmWet
      };
    }

    // CHANNEL METER
    sum.connect(panner);

    panner.connect(splitter);

    splitter.connect(left, 0);
    splitter.connect(right, 1);

    // MASTER ROUTING
    panner.connect(masterGain);

    return graph;
  }

  // --------------------------------------------------
  // START AUDIO ENGINE
  // --------------------------------------------------

  async function startAudio() {
    if (context && context.state !== 'closed') {
      await context.resume();

      updateEngine();

      return;
    }

    const AudioContextClass =
      window.AudioContext ||
      window.webkitAudioContext;

    if (!AudioContextClass) {
      notify('Browser belum mendukung Web Audio.');
      return;
    }

    try {
      context = new AudioContextClass({
        latencyHint: 'interactive'
      });

      // MASTER
      masterGain = context.createGain();

      const splitter = context.createChannelSplitter(2);

      masterL = context.createAnalyser();
      masterR = context.createAnalyser();

      masterL.fftSize = masterR.fftSize = 512;

      masterL.smoothingTimeConstant = 0.65;
      masterR.smoothingTimeConstant = 0.65;

      masterGain.connect(splitter);

      splitter.connect(masterL, 0);
      splitter.connect(masterR, 1);

      masterGain.connect(context.destination);

      // CHANNEL 1-4
      for (let n = 1; n <= 4; n++) {
        channels.set(n, makeChannel(n));
      }

      // CHANNEL 5 MASTER
      channels.set(5, {
        level: defaults[5].level,
        mute: false,
        solo: false,
        sources: []
      });

      // BROWSER INPUT CHANNEL 3
      const browserChannel = channels.get(3);

      if (browserChannel) {
        browserInputGain = context.createGain();

        browserInputGain.gain.value = 0.8;

        // Browser PCM -> Pre-Gain -> Channel 3
        browserInputGain.connect(browserChannel.input);
      }

      // AUDIO PLAYER -> CHANNEL 4
      const audioPlayerEl = $('#audioPlayer');

      if (audioPlayerEl) {
        playerSource = context.createMediaElementSource(
          audioPlayerEl
        );

        playerSource.connect(channels.get(4).input);
      }

      // PAN INITIALIZATION
      for (let n = 1; n <= 4; n++) {
        const graph = channels.get(n);
        const panInput = $(`[data-pan="${n}"]`);

        if (graph && panInput) {
          graph.panner.pan.value =
            Number(panInput.value) / 100;
        }

        if (graph) {
          graph.sum.gain.value = gainFor(graph.level);
        }
      }

      // EFFECT INITIALIZATION
      for (const input of $$('[data-fx]')) {
        applyEffect(input);
      }

      // PRE-GAIN INITIALIZATION
      const preGain = $('#browserPreGain');

      if (preGain && browserInputGain) {
        browserInputGain.gain.value =
          Number(preGain.value) / 100;
      }

      masterOutputGain();

      await context.resume();

      updateEngine();
      animateMeters();

      notify('Audio engine aktif. Hubungkan sumber audio.');

    } catch (error) {
      console.error(error);

      notify('Audio engine gagal dijalankan.');

      if (context) {
        context.close().catch(() => {});
      }

      context = null;
      browserInputGain = null;
    }
  }

  // --------------------------------------------------
  // ENGINE STATUS
  // --------------------------------------------------

  function updateEngine() {
    const active = context?.state === 'running';

    const engineLight = $('#engineLight');
    const engineStatus = $('#engineStatus');
    const audioStart = $('#audioStart');
    const powerLabel = $('#powerLabel');

    if (engineLight) {
      engineLight.classList.toggle('active', Boolean(active));
    }

    if (engineStatus) {
      engineStatus.textContent =
        active ? 'ENGINE ONLINE' : 'ENGINE OFFLINE';
    }

    if (audioStart) {
      audioStart.classList.toggle('running', Boolean(active));
    }

    if (powerLabel) {
      powerLabel.textContent =
        active ? 'AUDIO ACTIVE' : 'START AUDIO';
    }
  }

  // --------------------------------------------------
  // CHANNEL FADER
  // --------------------------------------------------

  function applyLevel(number, value) {
    const graph = channels.get(number);

    if (graph) {
      graph.level = Number(value);
    }

    if (number === 5) {
      masterOutputGain();
    } else if (graph && context) {
      refreshChannelGains();
    }

    setFader(number, value);

    // Penting:
    // Fader Channel 3 hanya mengatur mixer.
    // Tidak mengubah volume browser Android.
  }

  // --------------------------------------------------
  // MUTE / SOLO ROUTING
  // --------------------------------------------------

  function refreshChannelGains() {
    if (!context) return;

    const soloActive = [1, 2, 3, 4].some(
      n => channels.get(n)?.solo
    );

    for (let n = 1; n <= 4; n++) {
      const graph = channels.get(n);

      const strip =
        $(`.channel-strip[data-channel="${n}"]`);

      if (!graph || !strip) continue;

      const suppressed = soloActive && !graph.solo;

      const gain =
        graph.mute || suppressed
          ? 0
          : gainFor(graph.level);

      graph.sum.gain.setTargetAtTime(
        gain,
        context.currentTime,
        0.02
      );

      strip.classList.toggle(
        'solo-suppressed',
        suppressed
      );
    }
  }

  // --------------------------------------------------
  // EFFECT CONTROL
  // --------------------------------------------------

  function applyEffect(input) {
    const n = Number(input.dataset.channel);
    const effect = input.dataset.fx;
    const amount = Number(input.value);

    const parent = input.parentElement;

    if (!parent) return;

    const knob = $('.knob', parent);
    const output = $('output', parent);

    if (knob) {
      knob.style.setProperty(
        '--knob-angle',
        `${-135 + amount * 2.7}deg`
      );
    }

    if (output) {
      output.textContent =
        `${String(amount).padStart(2, '0')}%`;
    }

    const node = channels.get(n)?.effects[effect];

    if (node && context) {
      const maximum = {
        echo: 0.48,
        reverb: 0.5,
        chorus: 0.48,
        harm: 0.55
      };

      node.gain.setTargetAtTime(
        amount / 100 * maximum[effect],
        context.currentTime,
        0.025
      );
    }
  }

  // --------------------------------------------------
  // MICROPHONE INPUT
  // --------------------------------------------------

  async function connectMic(number) {
    if (!context) {
      await startAudio();
    }

    if (!context) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      notify('Akses mic memerlukan HTTPS atau localhost.');
      return;
    }

    const graph = channels.get(number);

    const button =
      $(`.source-button[data-channel="${number}"]`);

    const state = $(`#micState${number}`);

    if (!graph || !button) return;

    if (graph.sources.some(item => item.kind === 'mic')) {
      notify(`Mic sudah terhubung ke Channel ${number}.`);
      return;
    }

    button.disabled = true;

    if (state) {
      state.textContent = 'Meminta izin mic…';
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });

      const source = context.createMediaStreamSource(stream);

      source.connect(graph.input);

      graph.sources.push({
        source,
        stream,
        kind: 'mic'
      });

      const track = stream.getAudioTracks()[0];

      if (state) {
        state.textContent =
          track?.label || 'Microphone connected';
      }

      button.classList.add('connected');

      track?.addEventListener('ended', () => {
        if (state) {
          state.textContent = 'Microphone disconnected';
        }

        button.classList.remove('connected');
      });

      notify(`Microphone terhubung ke Channel ${number}.`);

    } catch (error) {
      console.error(error);

      if (state) {
        state.textContent =
          error.name === 'NotAllowedError'
            ? 'Permission denied'
            : 'No device connected';
      }

      notify(
        error.name === 'NotAllowedError'
          ? 'Izin microphone ditolak.'
          : 'Microphone tidak dapat diakses.'
      );

    } finally {
      button.disabled = false;
    }
  }

  // --------------------------------------------------
  // ANDROID PCM RECEIVER
  //
  // Format:
  // PCM signed 16-bit little-endian
  // Base64
  // Sample rate: contoh 44100 atau 48000
  // Channels: 1 atau 2
  //
  // Android harus memanggil:
  // window.pushBrowserPcm(base64, 48000, 2)
  // --------------------------------------------------

  window.pushBrowserPcm = function(
    base64Audio,
    sampleRate = 48000,
    channelCount = 2
  ) {
    if (!context || context.state === 'closed') {
      return false;
    }

    if (!browserInputGain) {
      return false;
    }

    if (!base64Audio || typeof base64Audio !== 'string') {
      return false;
    }

    try {
      const rate = Number(sampleRate);
      const channelsCount = Number(channelCount);

      if (
        !Number.isFinite(rate) ||
        rate < 8000 ||
        rate > 192000
      ) {
        return false;
      }

      if (channelsCount !== 1 && channelsCount !== 2) {
        return false;
      }

      const binary = atob(base64Audio);

      const bytesPerFrame = channelsCount * 2;

      const frameCount = Math.floor(
        binary.length / bytesPerFrame
      );

      if (frameCount <= 0) {
        return false;
      }

      const audioBuffer = context.createBuffer(
        channelsCount,
        frameCount,
        rate
      );

      const view = new DataView(
        new ArrayBuffer(binary.length)
      );

      for (let i = 0; i < binary.length; i++) {
        view.setUint8(i, binary.charCodeAt(i));
      }

      // PCM16 -> Float32
      for (let channel = 0; channel < channelsCount; channel++) {
        const output = audioBuffer.getChannelData(channel);

        for (let frame = 0; frame < frameCount; frame++) {
          const offset =
            (frame * channelsCount + channel) * 2;

          const sample = view.getInt16(offset, true);

          output[frame] = sample / 32768;
        }
      }

      const source = context.createBufferSource();

      source.buffer = audioBuffer;

      // PCM masuk ke jalur Channel 3
      source.connect(browserInputGain);

      const now = context.currentTime;

      // Buffer kecil untuk mengurangi putus-putus
      if (
        !browserPcmActive ||
        browserPcmNextTime < now
      ) {
        browserPcmNextTime = now + 0.035;
      }

      source.start(browserPcmNextTime);

      browserPcmNextTime += audioBuffer.duration;

      browserPcmActive = true;

      browserPcmSources.push(source);

      source.onended = () => {
        source.disconnect();

        browserPcmSources =
          browserPcmSources.filter(item => item !== source);

        if (browserPcmSources.length === 0) {
          browserPcmActive = false;
        }
      };

      return true;

    } catch (error) {
      console.error('Browser PCM error:', error);
      return false;
    }
  };

  // --------------------------------------------------
  // STOP BROWSER PCM
  // --------------------------------------------------

  window.stopBrowserPcm = function() {
    browserPcmSources.forEach(source => {
      try {
        source.stop();
        source.disconnect();
      } catch (_) {}
    });

    browserPcmSources = [];

    browserPcmNextTime = 0;
    browserPcmActive = false;

    return true;
  };

  // --------------------------------------------------
  // CHANNEL METER
  // --------------------------------------------------

  function meterValue(analyser) {
    if (!analyser) return 0;

    const data = new Float32Array(analyser.fftSize);

    analyser.getFloatTimeDomainData(data);

    let sum = 0;

    for (const sample of data) {
      sum += sample * sample;
    }

    const db =
      20 * Math.log10(
        Math.max(
          Math.sqrt(sum / data.length),
          0.00003
        )
      ) + 60;

    return Math.max(0, Math.min(100, db * 1.65));
  }

  function meter(id, value) {
    const node = document.getElementById(id);

    if (node) {
      node.style.height =
        `${Math.max(0, Math.min(100, value))}%`;
    }
  }

  // --------------------------------------------------
  // ANIMATE VU METERS
  // --------------------------------------------------

  let meterAnimationRunning = false;

  function animateMeters() {
    if (meterAnimationRunning) return;

    meterAnimationRunning = true;

    function frame() {
      if (!context || context.state === 'closed') {
        meterAnimationRunning = false;
        return;
      }

      // Semua channel termasuk Channel 3
      for (let n = 1; n <= 4; n++) {
        const graph = channels.get(n);

        if (graph) {
          meter(`meter${n}L`, meterValue(graph.left));
          meter(`meter${n}R`, meterValue(graph.right));
        }
      }

      // MASTER METER
      const left = meterValue(masterL);
      const right = meterValue(masterR);

      meter('meter5L', left);
      meter('meter5R', right);

      meter('masterMeterL', left);
      meter('masterMeterR', right);

      const clipL = $('#clipL');
      const clipR = $('#clipR');

      if (clipL) {
        clipL.classList.toggle('clipping', left > 96);
      }

      if (clipR) {
        clipR.classList.toggle('clipping', right > 96);
      }

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  // --------------------------------------------------
  // PAN CONTROL
  // --------------------------------------------------

  function updatePan(input) {
    const n = Number(input.dataset.pan);
    const value = Number(input.value);

    const graph = channels.get(n);

    const outputEl = $('output', input.parentElement);

    if (outputEl) {
      outputEl.textContent =
        value === 0
          ? 'C'
          : value < 0
            ? `L${Math.round(Math.abs(value) * 0.64)}`
            : `R${Math.round(value * 0.64)}`;
    }

    if (graph && context) {
      graph.panner.pan.setTargetAtTime(
        value / 100,
        context.currentTime,
        0.015
      );
    }
  }

  // --------------------------------------------------
  // BROWSER CAPTURE START
  // --------------------------------------------------

  const captureTabBtn = $('#captureTab');

  if (captureTabBtn) {
    captureTabBtn.addEventListener('click', async () => {
      if (!context) {
        await startAudio();
      }

      if (!context) return;

      if (!window.AndroidBridge ||
          typeof window.AndroidBridge.startBrowserAudioCapture !== 'function') {

        notify(
          'Android Audio Capture belum tersedia. Periksa MainActivity.java.'
        );

        return;
      }

      try {
        captureTabBtn.disabled = true;

        const note = $('#youtubeNote');

        if (note) {
          note.textContent = 'Meminta izin Audio Capture Android…';
          note.style.color = '#facc15';
        }

        window.AndroidBridge.startBrowserAudioCapture();

        notify('Permintaan Audio Capture dikirim ke Android.');

      } catch (error) {
        console.error(error);

        captureTabBtn.disabled = false;

        notify('Gagal meminta Audio Capture Android.');
      }
    });
  }

  // Dipanggil oleh Android setelah proses capture berhasil dimulai.
  window.onBrowserCaptureStarted = function() {
    const note = $('#youtubeNote');

    if (note) {
      note.textContent = 'Browser audio sedang dikirim ke Channel 3';
      note.style.color = '#c7fa54';
    }

    if (captureTabBtn) {
      captureTabBtn.disabled = false;
      captureTabBtn.classList.add('connected');
    }

    notify('Browser audio diterima. Periksa meter Channel 3.');
  };

  // Dipanggil Android jika capture gagal atau dihentikan.
  window.onBrowserCaptureStopped = function(message) {
    window.stopBrowserPcm();

    const note = $('#youtubeNote');

    if (note) {
      note.textContent = message || 'Browser audio terputus';
      note.style.color = '#f87171';
    }

    if (captureTabBtn) {
      captureTabBtn.disabled = false;
      captureTabBtn.classList.remove('connected');
    }

    notify(message || 'Browser audio capture dihentikan.');
  };

  // --------------------------------------------------
  // STOP BROWSER CAPTURE
  // --------------------------------------------------

  const stopCaptureBtn = $('#stopBrowserCapture');

  if (stopCaptureBtn) {
    stopCaptureBtn.addEventListener('click', () => {
      try {
        if (
          window.AndroidBridge &&
          typeof window.AndroidBridge.stopBrowserAudioCapture === 'function'
        ) {
          window.AndroidBridge.stopBrowserAudioCapture();
        }

        window.stopBrowserPcm();

        notify('Browser capture dihentikan.');

      } catch (error) {
        console.error(error);
        notify('Gagal menghentikan browser capture.');
      }
    });
  }

  // --------------------------------------------------
  // CHANNEL 3 FADER
  // --------------------------------------------------

  const faderCh3 = $('#faderCh3');

  if (faderCh3) {
    faderCh3.addEventListener('input', event => {
      applyLevel(3, event.target.value);
    });
  }

  // --------------------------------------------------
  // BROWSER PRE-GAIN
  // --------------------------------------------------

  const browserPreGain = $('#browserPreGain');
  const preGainVal = $('#preGainVal');

  if (browserPreGain) {
    browserPreGain.addEventListener('input', event => {
      const value = Number(event.target.value);

      if (preGainVal) {
        preGainVal.textContent = `${value}%`;
      }

      // Pre-gain bekerja di mixer, bukan volume browser.
      if (browserInputGain && context) {
        browserInputGain.gain.setTargetAtTime(
          value / 100,
          context.currentTime,
          0.02
        );
      }
    });
  }

  // --------------------------------------------------
  // CHANNEL 3 MUTE
  // --------------------------------------------------

  const muteCh3 = $('#muteCh3');

  if (muteCh3) {
    muteCh3.addEventListener('click', () => {
      const graph = channels.get(3);

      if (graph) {
        graph.mute = muteCh3.classList.contains('active');
        refreshChannelGains();
      }
    });
  }

  // --------------------------------------------------
  // LEGACY METER CALLBACK
  //
  // Tidak menggunakan angka simulasi lama.
  // Meter Channel 3 sekarang membaca analyser asli.
  // --------------------------------------------------

  window.updateBrowserMeter = function() {
    // Sengaja dikosongkan agar angka simulasi
    // dari MainActivity lama tidak menimpa VU meter.
  };

  // --------------------------------------------------
  // AUDIO PLAYER
  // --------------------------------------------------

  const timeText = seconds =>
    Number.isFinite(seconds)
      ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
      : '0:00';

  const player = $('#audioPlayer');

  function stopPlayer() {
    if (!player) return;

    player.pause();
    player.currentTime = 0;

    const playPlayer = $('#playPlayer');
    const playerState = $('#playerState');

    if (playPlayer) {
      playPlayer.textContent = '▶';
    }

    if (playerState) {
      playerState.textContent = 'PLAYER READY';
    }
  }

  // --------------------------------------------------
  // START BUTTON
  // --------------------------------------------------

  const audioStartBtn = $('#audioStart');

  if (audioStartBtn) {
    audioStartBtn.addEventListener('click', startAudio);
  }

  // --------------------------------------------------
  // HELP
  // --------------------------------------------------

  const helpBtn = $('#helpButton');

  if (helpBtn) {
    helpBtn.addEventListener('click', () => {
      const helpDialog = $('#helpDialog');

      if (helpDialog) {
        helpDialog.showModal();
      }
    });
  }

  // --------------------------------------------------
  // RESET MIXER
  // --------------------------------------------------

  const resetBtn = $('#resetButton');

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {

      for (let n = 1; n <= 5; n++) {
        const strip =
          $(`.channel-strip[data-channel="${n}"]`);

        const fader =
          $(`.channel-fader[data-channel="${n}"]`);

        if (strip && fader) {
          fader.value = defaults[n].level;

          applyLevel(n, fader.value);

          strip.querySelectorAll('.mix-toggle').forEach(button => {
            button.classList.remove('active');
          });
        }

        const pan = $(`[data-pan="${n}"]`);

        if (pan) {
          pan.value = 0;
          updatePan(pan);
        }

        const graph = channels.get(n);

        if (graph) {
          graph.mute = false;
          graph.solo = false;
        }

        if (n <= 2) {
          for (const [effect, value] of Object.entries(defaults[n].effects)) {
            const control =
              $(`[data-fx="${effect}"][data-channel="${n}"]`);

            if (control) {
              control.value = value;
              applyEffect(control);
            }
          }
        }
      }

      // Reset browser pre-gain
      if (browserPreGain) {
        browserPreGain.value = 80;

        if (preGainVal) {
          preGainVal.textContent = '80%';
        }

        if (browserInputGain && context) {
          browserInputGain.gain.setTargetAtTime(
            0.8,
            context.currentTime,
            0.02
          );
        }
      }

      refreshChannelGains();
      masterOutputGain();

      notify('Semua level dan efek dikembalikan ke pengaturan awal.');
    });
  }

  // --------------------------------------------------
  // ALL CHANNEL FADERS
  // --------------------------------------------------

  $$('.channel-fader').forEach(input => {
    input.addEventListener('input', () => {
      const ch = Number(input.dataset.channel);

      applyLevel(ch, input.value);
    });
  });

  // --------------------------------------------------
  // ALL PAN
  // --------------------------------------------------

  $$('[data-pan]').forEach(input => {
    input.addEventListener('input', () => {
      updatePan(input);
    });
  });

  // --------------------------------------------------
  // ALL EFFECTS
  // --------------------------------------------------

  $$('[data-fx]').forEach(input => {
    input.addEventListener('input', () => {
      applyEffect(input);
    });
  });

  // --------------------------------------------------
  // MUTE / SOLO BUTTONS
  // --------------------------------------------------

  $$('.mix-toggle').forEach(button => {
    button.addEventListener('click', () => {
      const n = Number(button.dataset.channel);
      const graph = channels.get(n);

      button.classList.toggle('active');

      if (n === 5) {
        masterOutputGain();
        return;
      }

      if (!graph) return;

      if (button.dataset.toggle === 'mute') {
        graph.mute = button.classList.contains('active');
      } else {
        graph.solo = button.classList.contains('active');
      }

      refreshChannelGains();
    });
  });

  // --------------------------------------------------
  // MICROPHONE BUTTONS
  // --------------------------------------------------

  $$('[data-action="mic"]').forEach(button => {
    button.addEventListener('click', () => {
      connectMic(Number(button.dataset.channel));
    });
  });

  // --------------------------------------------------
  // OPEN BROWSER
  // --------------------------------------------------

  const openBrowserModal = $('#openBrowserModal');

  if (openBrowserModal) {
    openBrowserModal.addEventListener('click', () => {
      if (
        window.AndroidBridge &&
        typeof window.AndroidBridge.openBrowser === 'function'
      ) {
        window.AndroidBridge.openBrowser('https://m.youtube.com');
      } else {
        notify('Fitur In-App Browser tersedia pada aplikasi Android.');
      }
    });
  }

  // --------------------------------------------------
  // AUDIO FILE INPUT
  // --------------------------------------------------

  const audioFileEl = $('#audioFile');

  if (audioFileEl) {
    audioFileEl.addEventListener('change', event => {
      const file = event.target.files?.[0];

      if (!file || !player) return;

      if (playerUrl) {
        URL.revokeObjectURL(playerUrl);
      }

      playerUrl = URL.createObjectURL(file);

      player.src = playerUrl;
      player.load();

      const fileNameEl = $('#fileName');
      const playerStateEl = $('#playerState');
      const playerProgressEl = $('#playerProgress');

      if (fileNameEl) {
        fileNameEl.textContent = file.name;
      }

      if (playerStateEl) {
        playerStateEl.textContent = 'FILE LOADED';
      }

      if (playerProgressEl) {
        playerProgressEl.style.width = '0%';
      }

      notify(`${file.name} berhasil dimuat ke player.`);
    });
  }

  // --------------------------------------------------
  // PLAY / PAUSE
  // --------------------------------------------------

  const playPlayerBtn = $('#playPlayer');

  if (playPlayerBtn && player) {
    playPlayerBtn.addEventListener('click', async () => {
      if (!player.src) {
        notify('Pilih file audio terlebih dahulu.');

        const audioFile = $('#audioFile');

        if (audioFile) {
          audioFile.click();
        }

        return;
      }

      if (!context) {
        await startAudio();
      }

      try {
        const playPlayer = $('#playPlayer');
        const playerState = $('#playerState');

        if (player.paused) {
          await player.play();

          if (playPlayer) {
            playPlayer.textContent = 'Ⅱ';
          }

          if (playerState) {
            playerState.textContent = 'PLAYING';
          }

        } else {
          player.pause();

          if (playPlayer) {
            playPlayer.textContent = '▶';
          }

          if (playerState) {
            playerState.textContent = 'PAUSED';
          }
        }

      } catch (error) {
        console.error(error);

        notify('Audio tidak dapat diputar. Periksa format file.');
      }
    });
  }

  // --------------------------------------------------
  // STOP PLAYER
  // --------------------------------------------------

  const stopPlayerBtn = $('#stopPlayer');

  if (stopPlayerBtn) {
    stopPlayerBtn.addEventListener('click', stopPlayer);
  }

  // --------------------------------------------------
  // PLAYER PROGRESS
  // --------------------------------------------------

  if (player) {
    player.addEventListener('timeupdate', () => {
      const playerProgress = $('#playerProgress');
      const currentTime = $('#currentTime');

      if (playerProgress) {
        playerProgress.style.width =
          `${player.duration
            ? player.currentTime / player.duration * 100
            : 0}%`;
      }

      if (currentTime) {
        currentTime.textContent = timeText(player.currentTime);
      }
    });

    player.addEventListener('loadedmetadata', () => {
      const durationEl = $('#duration');

      if (durationEl) {
        durationEl.textContent = timeText(player.duration);
      }
    });

    player.addEventListener('ended', () => {
      const playPlayer = $('#playPlayer');
      const playerState = $('#playerState');

      if (playPlayer) {
        playPlayer.textContent = '▶';
      }

      if (playerState) {
        playerState.textContent = 'PLAYBACK COMPLETE';
      }
    });
  }

  // --------------------------------------------------
  // INITIAL FADER DISPLAY
  // --------------------------------------------------

  for (let n = 1; n <= 5; n++) {
    const faderInput =
      $(`.channel-fader[data-channel="${n}"]`);

    if (faderInput) {
      setFader(n, faderInput.value);
    }
  }

  // --------------------------------------------------
  // INITIAL EFFECT DISPLAY
  // --------------------------------------------------

  $$('[data-fx]').forEach(applyEffect);

  // --------------------------------------------------
  // DYNAMIC CONSOLE HEIGHT
  // --------------------------------------------------

  const consoleElement = $('.console');

  const expandBtn = $('#expandConsole');
  const shrinkBtn = $('#shrinkConsole');

  let currentScaleHeight = 100;

  if (expandBtn && shrinkBtn && consoleElement) {

    expandBtn.addEventListener('click', () => {
      if (currentScaleHeight < 120) {
        currentScaleHeight += 5;

        consoleElement.style.flex = '0 0 auto';

        consoleElement.style.height =
          `${currentScaleHeight}vh`;

        document.body.style.overflowY = 'auto';
      }
    });

    shrinkBtn.addEventListener('click', () => {
      if (currentScaleHeight > 65) {
        currentScaleHeight -= 5;

        consoleElement.style.flex = '0 0 auto';

        consoleElement.style.height =
          `${currentScaleHeight}vh`;

        if (currentScaleHeight <= 85) {
          document.body.style.overflowY = 'hidden';
        }
      }
    });
  }

  // --------------------------------------------------
  // VISIBILITY
  // --------------------------------------------------

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      updateEngine();
    }
  });

  // --------------------------------------------------
  // CLEANUP
  // --------------------------------------------------

  window.addEventListener('pagehide', () => {

    window.stopBrowserPcm();

    for (const graph of channels.values()) {
      graph.sources?.forEach(item => {
        item.stream?.getTracks().forEach(track => {
          track.stop();
        });
      });
    }

    if (playerUrl) {
      URL.revokeObjectURL(playerUrl);
      playerUrl = null;
    }

    if (context && context.state !== 'closed') {
      context.close().catch(() => {});
    }
  });

})();
