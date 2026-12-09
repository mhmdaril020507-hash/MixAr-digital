(() => {
  'use strict';

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  const toast = $('#toast');
  const channels = new Map();
  const activeChannelIds = [1, 2, 3, 4, 6];

  const defaults = {
    1: { level: 78, effects: { echo: 12, reverb: 8, harm: 0, chorus: 0 } },
    2: { level: 78, effects: { echo: 12, reverb: 8, harm: 0, chorus: 0 } },
    3: { level: 78 },
    4: { level: 78 },
    6: { level: 78 },
    5: { level: 82 }
  };

  let context = null;
  let masterGain = null;
  let masterSplitter = null;
  let masterL = null;
  let masterR = null;

  let playerSource = null;
  let playerBoundEl = null;
  let playerUrl = null;
  let toastTimer = 0;

  // State khusus Channel 6 (PAD / Soundboard)
  let padBuffer = null;
  let padActiveSource = null;
  let padUrl = null;
  let padRafId = 0;

  // Bus khusus Channel 3 (Browser / Stream)
  let browserInputGain = null;
  let browserSourceLevel = 1.0;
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

  function dbFor(value) {
    const n = Number(value);

    if (n <= 0) return '-∞';

    if (n <= 78) {
      const norm = n / 78;
      const curved = norm ** 0.72;
      return (-36 + curved * 36).toFixed(1);
    }

    return `+${(((n - 78) / 22) * 6).toFixed(1)}`;
  }

  function gainFor(value) {
    const n = Number(value);

    if (n <= 0) return 0;

    const db = n <= 78
      ? -36 + ((n / 78) ** 0.72) * 36
      : ((n - 78) / 22) * 6;

    return 10 ** (db / 20);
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
  // MASTER OUTPUT (CHANNEL 5)
  // --------------------------------------------------

  function masterOutputGain() {
    if (!context || !masterGain) return;

    const strip = $('.channel-strip[data-channel="5"]');
    const graph5 = channels.get(5);

    const muted = strip
      ? $('.mute-toggle', strip)?.classList.contains('active')
      : Boolean(graph5?.mute);
    const dimmed = strip
      ? $('.solo-toggle', strip)?.classList.contains('active')
      : Boolean(graph5?.solo);
    const fader = $('.channel-fader[data-channel="5"]');
    const level = Number(fader?.value ?? graph5?.level ?? defaults[5].level);

    const gain = muted
      ? 0
      : gainFor(level) * (dimmed ? 0.25 : 1);

    masterGain.gain.cancelScheduledValues(context.currentTime);
    masterGain.gain.setTargetAtTime(gain, context.currentTime, 0.008);
  }

  // --------------------------------------------------
  // REVERB IMPULSE
  // --------------------------------------------------

  function makeImpulse() {
    const length = Math.floor(context.sampleRate * 1.8);
    const buffer = context.createBuffer(2, length, context.sampleRate);

    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);

      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.2;
      }
    }

    return buffer;
  }

  // --------------------------------------------------
  // CHANNEL GRAPH (TERISOLASI PER CHANNEL 1-4 & 6)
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
      number,
      input,
      sum,
      panner,
      splitter,
      left,
      right,
      sources: [],
      mute: false,
      solo: false,
      level: defaults[number]?.level ?? 78,
      effects: {}
    };

    // Efek hanya untuk Channel 1 & 2 (Mic). Channel 3, 4 & 6 murni tanpa efek internal.
    if (number === 1 || number === 2) {
      const delay = context.createDelay(1.2);
      const feedback = context.createGain();
      const echo = context.createGain();

      delay.delayTime.value = 0.24;
      feedback.gain.value = 0.27;
      echo.gain.value = 0;

      input.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(echo);
      echo.connect(sum);

      const reverb = context.createConvolver();
      const reverbWet = context.createGain();

      reverb.buffer = makeImpulse();
      reverbWet.gain.value = 0;

      input.connect(reverb);
      reverb.connect(reverbWet);
      reverbWet.connect(sum);

      const chorusDelay = context.createDelay(0.1);
      const chorusWet = context.createGain();

      const lfo = context.createOscillator();
      const depth = context.createGain();

      chorusDelay.delayTime.value = 0.026;
      chorusWet.gain.value = 0;
      lfo.frequency.value = 0.75;
      depth.gain.value = 0.008;

      lfo.connect(depth);
      depth.connect(chorusDelay.delayTime);
      lfo.start();

      input.connect(chorusDelay);
      chorusDelay.connect(chorusWet);
      chorusWet.connect(sum);

      const shaper = context.createWaveShaper();
      const harmWet = context.createGain();

      const curve = new Float32Array(2048);

      for (let i = 0; i < curve.length; i++) {
        const x = (i * 2) / (curve.length - 1) - 1;
        curve[i] = Math.tanh(x * 2.2);
      }

      shaper.curve = curve;
      shaper.oversample = '2x';
      harmWet.gain.value = 0;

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

    sum.connect(panner);
    panner.connect(splitter);
    splitter.connect(left, 0);
    splitter.connect(right, 1);
    panner.connect(masterGain);

    return graph;
  }

  function ensurePlayerConnected() {
    const audioPlayerEl = $('#audioPlayer');
    const ch4 = channels.get(4);
    if (!context || !ch4 || !audioPlayerEl) return;

    try {
      audioPlayerEl.loop = false;
      audioPlayerEl.preservesPitch = true;
    } catch (_) {}

    if (!playerSource || playerBoundEl !== audioPlayerEl) {
      try {
        playerSource = context.createMediaElementSource(audioPlayerEl);
        playerBoundEl = audioPlayerEl;
      } catch (_) {}
    }

    if (playerSource) {
      try {
        playerSource.disconnect();
      } catch (_) {}
      playerSource.connect(ch4.input);
    }
  }

  function reconnectChannelGraph() {
    if (!context || !masterGain) return;

    if (!masterSplitter) {
      masterSplitter = context.createChannelSplitter(2);
    }
    if (!masterL) {
      masterL = context.createAnalyser();
      masterL.fftSize = 512;
      masterL.smoothingTimeConstant = 0.65;
    }
    if (!masterR) {
      masterR = context.createAnalyser();
      masterR.fftSize = 512;
      masterR.smoothingTimeConstant = 0.65;
    }

    try {
      masterGain.disconnect();
      masterSplitter.disconnect();
    } catch (_) {}

    masterGain.connect(masterSplitter);
    masterSplitter.connect(masterL, 0);
    masterSplitter.connect(masterR, 1);
    masterGain.connect(context.destination);

    for (const n of activeChannelIds) {
      const graph = channels.get(n);
      if (!graph) continue;
      try {
        graph.panner.disconnect();
        graph.splitter.disconnect();
      } catch (_) {}
      graph.panner.connect(graph.splitter);
      graph.splitter.connect(graph.left, 0);
      graph.splitter.connect(graph.right, 1);
      graph.panner.connect(masterGain);
    }

    const ch3 = channels.get(3);
    if (ch3 && browserInputGain) {
      try {
        browserInputGain.disconnect();
      } catch (_) {}
      browserInputGain.gain.value = browserSourceLevel;
      browserInputGain.connect(ch3.input);
    }

    ensurePlayerConnected();
  }

  // --------------------------------------------------
  // EFFECT CONTROL (TUNGGAL UNTUK CHANNEL 1 & 2)
  // --------------------------------------------------

  function applyEffect(input, explicitValue = null) {
    if (!input) return;

    const n = Number(input.dataset.channel);
    if (n !== 1 && n !== 2) return;

    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const raw = explicitValue !== null ? Number(explicitValue) : Number(input.value);
    const clamped = Math.max(min, Math.min(max, Math.round(Number.isFinite(raw) ? raw : 0)));

    input.value = String(clamped);

    const amount = Math.round(((clamped - min) / (max - min || 1)) * 100);
    const control = input.closest('.knob-control') || input.parentElement;
    if (!control) return;

    const knob = $('.knob', control);
    const output = $('output', control);

    if (knob) {
      knob.style.setProperty('--knob-angle', `${-135 + amount * 2.7}deg`);
      knob.style.setProperty('--knob-pct', String(amount));
    }

    if (output) {
      output.textContent = `${String(amount).padStart(2, '0')}%`;
    }

    const effect = input.dataset.fx;
    const node = channels.get(n)?.effects?.[effect];

    if (node && context) {
      const maximum = {
        echo: 0.48,
        reverb: 0.5,
        chorus: 0.48,
        harm: 0.55
      };

      const targetGain = (amount / 100) * (maximum[effect] ?? 0.48);
      node.gain.cancelScheduledValues(context.currentTime);
      node.gain.setTargetAtTime(targetGain, context.currentTime, 0.005);
    }
  }

  // --------------------------------------------------
  // START AUDIO ENGINE
  // --------------------------------------------------

  async function startAudio() {
    if (context && context.state !== 'closed') {
      if (context.state === 'suspended') {
        await context.resume().catch(() => {});
      }
      reconnectChannelGraph();
      refreshChannelGains();
      masterOutputGain();
      updateEngine();
      animateMeters();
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
        latencyHint: 'playback'
      });

      masterGain = context.createGain();
      masterSplitter = context.createChannelSplitter(2);
      masterL = context.createAnalyser();
      masterR = context.createAnalyser();
      masterL.fftSize = masterR.fftSize = 512;
      masterL.smoothingTimeConstant = 0.65;
      masterR.smoothingTimeConstant = 0.65;

      for (const n of activeChannelIds) {
        channels.set(n, makeChannel(n));
      }

      channels.set(5, {
        level: defaults[5].level,
        mute: false,
        solo: false,
        sources: []
      });

      const ch3 = channels.get(3);
      if (ch3) {
        browserInputGain = context.createGain();
        browserInputGain.gain.value = browserSourceLevel;
        browserInputGain.connect(ch3.input);
      }

      ensurePlayerConnected();

      for (const n of activeChannelIds) {
        const graph = channels.get(n);
        const faderInput = $(`.channel-fader[data-channel="${n}"]`);
        const panInput = $(`[data-pan="${n}"]`);

        if (graph && faderInput) {
          graph.level = Number(faderInput.value);
        }

        if (graph && panInput) {
          graph.panner.pan.value = Number(panInput.value) / 100;
        }

        if (graph) {
          graph.sum.gain.value = gainFor(graph.level);
        }
      }

      for (const input of $$('[data-fx]')) {
        applyEffect(input);
      }

      reconnectChannelGraph();
      refreshChannelGains();
      masterOutputGain();

      if (context.state === 'suspended') {
        await context.resume().catch(() => {});
      }

      updateEngine();
      animateMeters();
    } catch (error) {
      console.error(error);

      if (context) {
        context.close().catch(() => {});
      }

      context = null;
      browserInputGain = null;
      masterSplitter = null;
      masterL = null;
      masterR = null;
    }
  }

  window.refreshAudioOutputRoute = async function() {
    if (!context || context.state === 'closed') {
      await startAudio();
      return;
    }
    if (context.state === 'suspended') {
      await context.resume().catch(() => {});
    }
    reconnectChannelGraph();
    refreshChannelGains();
    masterOutputGain();
    updateEngine();
    animateMeters();
  };

  if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      window.refreshAudioOutputRoute().catch(() => {});
    });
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
      engineStatus.textContent = active ? 'ENGINE ONLINE' : 'ENGINE OFFLINE';
    }

    if (audioStart) {
      audioStart.classList.toggle('running', Boolean(active));
    }

    if (powerLabel) {
      powerLabel.textContent = active ? 'AUDIO ACTIVE' : 'START AUDIO';
    }
  }

  // --------------------------------------------------
  // CHANNEL FADER
  // --------------------------------------------------

  function applyLevel(number, value) {
    const numVal = Number(value);
    const graph = channels.get(number);

    if (graph) {
      graph.level = numVal;
    }

    if (number === 5) {
      masterOutputGain();
    } else if (graph && context) {
      refreshChannelGains();
    }

    setFader(number, numVal);
  }

  // --------------------------------------------------
  // MUTE / SOLO ROUTING
  // --------------------------------------------------

  function refreshChannelGains() {
    if (!context) return;

    const soloActive = activeChannelIds.some(n => channels.get(n)?.solo);

    for (const n of activeChannelIds) {
      const graph = channels.get(n);
      const strip = $(`.channel-strip[data-channel="${n}"]`);

      if (!graph || !strip) continue;

      const suppressed = soloActive && !graph.solo;
      const gain = graph.mute || suppressed ? 0 : gainFor(graph.level);

      graph.sum.gain.cancelScheduledValues(context.currentTime);
      graph.sum.gain.setTargetAtTime(gain, context.currentTime, 0.008);
      strip.classList.toggle('solo-suppressed', suppressed);
    }
  }

  // --------------------------------------------------
  // MICROPHONE INPUT (KHUSUS CHANNEL 1 & 2)
  // --------------------------------------------------

  function disconnectChannelMic(number) {
    const graph = channels.get(number);
    if (!graph) return;

    graph.sources
      .filter(item => item.kind === 'mic')
      .forEach(item => {
        try {
          item.source?.disconnect();
        } catch (_) {}
        item.stream?.getTracks().forEach(track => {
          try {
            track.stop();
          } catch (_) {}
        });
      });

    graph.sources = graph.sources.filter(item => item.kind !== 'mic');
  }

  async function connectMic(number) {
    if (number !== 1 && number !== 2) return;

    if (!context) {
      await startAudio();
    }

    if (!context) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      notify('Akses mic memerlukan HTTPS atau localhost.');
      return;
    }

    const graph = channels.get(number);
    const button = $(`.source-button[data-channel="${number}"]`);
    const state = $(`#micState${number}`);

    if (!graph || !button) return;

    if (graph.sources.some(item => item.kind === 'mic')) {
      disconnectChannelMic(number);
      button.classList.remove('connected');
      if (state) state.textContent = 'Microphone disconnected';
      notify(`Microphone dilepas dari Channel ${number}.`);
      return;
    }

    button.disabled = true;

    if (state) {
      state.textContent = 'Meminta izin mic…';
    }

    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false
          }
        });
      } catch (_) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      const source = context.createMediaStreamSource(stream);
      source.connect(graph.input);

      graph.sources.push({
        source,
        stream,
        kind: 'mic'
      });

      const track = stream.getAudioTracks()[0];

      if (state) {
        state.textContent = track?.label || 'Microphone connected';
      }

      button.classList.add('connected');

      track?.addEventListener('ended', () => {
        disconnectChannelMic(number);
        if (state) {
          state.textContent = 'Microphone disconnected';
        }
        button.classList.remove('connected');
      });

      notify(`Microphone terhubung ke Channel ${number}.`);
    } catch (error) {
      console.error(error);
      disconnectChannelMic(number);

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
  // BROWSER SOURCE LEVEL & PCM RECEIVER (KHUSUS CHANNEL 3)
  // --------------------------------------------------

  window.setBrowserSourceLevel = function(value01) {
    const level = Math.max(0, Math.min(1, Number(value01)));
    browserSourceLevel = Number.isFinite(level) ? level : 1.0;

    if (browserInputGain && context) {
      browserInputGain.gain.cancelScheduledValues(context.currentTime);
      browserInputGain.gain.setTargetAtTime(
        browserSourceLevel,
        context.currentTime,
        0.008
      );
    }
  };

  window.pushBrowserPcm = function(
    base64Audio,
    sampleRate = 48000,
    channelCount = 2
  ) {
    if (!context || context.state === 'closed') {
      startAudio().catch(() => {});
      return false;
    }

    if (context.state === 'suspended') {
      context.resume().catch(() => {});
    }

    if (!browserInputGain || typeof base64Audio !== 'string') {
      return false;
    }

    try {
      const rate = Number(sampleRate);
      const channelsCount = Number(channelCount);

      if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) {
        return false;
      }

      if (channelsCount !== 1 && channelsCount !== 2) {
        return false;
      }

      const now = context.currentTime;
      if (browserPcmActive && browserPcmNextTime > now + 0.25) {
        return false;
      }

      const binary = atob(base64Audio);
      const bytesPerFrame = channelsCount * 2;
      const frameCount = Math.floor(binary.length / bytesPerFrame);

      if (frameCount <= 0) {
        return false;
      }

      const note = $('#youtubeNote');
      if (note && note.textContent !== 'Audio browser aktif di Channel 3') {
        note.textContent = 'Audio browser aktif di Channel 3';
        note.style.color = '#c7fa54';
      }

      const audioBuffer = context.createBuffer(channelsCount, frameCount, rate);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const view = new DataView(bytes.buffer);

      for (let channel = 0; channel < channelsCount; channel++) {
        const output = audioBuffer.getChannelData(channel);

        for (let frame = 0; frame < frameCount; frame++) {
          const offset = (frame * channelsCount + channel) * 2;
          const sample = view.getInt16(offset, true);
          output[frame] = sample / 32768;
        }
      }

      const source = context.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(browserInputGain);

      if (!browserPcmActive || browserPcmNextTime < now + 0.005) {
        browserPcmNextTime = now + 0.08;
      }

      source.start(browserPcmNextTime);
      browserPcmNextTime += audioBuffer.duration;
      browserPcmActive = true;
      browserPcmSources.push(source);

      source.onended = () => {
        try {
          source.disconnect();
        } catch (_) {}
        browserPcmSources = browserPcmSources.filter(item => item !== source);
        if (browserPcmSources.length === 0 && context && context.currentTime >= browserPcmNextTime) {
          browserPcmActive = false;
        }
      };

      return true;
    } catch (error) {
      console.error('Browser PCM error:', error);
      return false;
    }
  };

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

    const note = $('#youtubeNote');
    if (note) {
      note.textContent = 'Putar video di browser untuk masuk ke Channel 3.';
      note.style.color = '';
    }

    return true;
  };

  // --------------------------------------------------
  // CHANNEL & MASTER METERS
  // --------------------------------------------------

  function meterValue(analyser) {
    if (!analyser) return 0;

    const data = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(data);

    let sum = 0;
    for (const sample of data) {
      sum += sample * sample;
    }

    const db = 20 * Math.log10(Math.max(Math.sqrt(sum / data.length), 0.00003)) + 60;
    return Math.max(0, Math.min(100, db * 1.65));
  }

  function meter(id, value) {
    const node = document.getElementById(id);
    if (node) {
      node.style.height = `${Math.max(0, Math.min(100, value))}%`;
    }
  }

  let meterAnimationRunning = false;

  function animateMeters() {
    if (meterAnimationRunning) return;
    meterAnimationRunning = true;

    function frame() {
      if (!context || context.state === 'closed') {
        meterAnimationRunning = false;
        return;
      }

      for (const n of activeChannelIds) {
        const graph = channels.get(n);
        if (graph) {
          meter(`meter${n}L`, meterValue(graph.left));
          meter(`meter${n}R`, meterValue(graph.right));
        }
      }

      const left = meterValue(masterL);
      const right = meterValue(masterR);

      meter('meter5L', left);
      meter('meter5R', right);
      meter('masterMeterL', left);
      meter('masterMeterR', right);

      $('#clipL')?.classList.toggle('clipping', left > 96);
      $('#clipR')?.classList.toggle('clipping', right > 96);

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  // --------------------------------------------------
  // PAN CONTROL
  // --------------------------------------------------

  function updatePan(input) {
    if (!input) return;

    const n = Number(input.dataset.pan);
    const value = Math.max(-100, Math.min(100, Number(input.value || 0)));
    input.value = String(value);

    const graph = channels.get(n);
    const panBox = input.closest('.pan-box') || input.parentElement;
    const outputEl = $('output', panBox);
    const trackEl = $('.pan-track', panBox);
    const thumbEl = $('.pan-thumb', panBox);

    const pct = ((value + 100) / 200) * 100;

    if (thumbEl) {
      thumbEl.style.setProperty('--pan-pct', String(pct));
    }

    if (trackEl) {
      const center = 50;
      const leftPct = Math.min(center, pct);
      const widthPct = Math.abs(pct - center);
      trackEl.style.setProperty('--pan-fill-left', `${leftPct}%`);
      trackEl.style.setProperty('--pan-fill-width', `${widthPct}%`);
    }

    if (outputEl) {
      outputEl.textContent =
        value === 0
          ? 'C'
          : value < 0
            ? `L${Math.round(Math.abs(value) * 0.64)}`
            : `R${Math.round(value * 0.64)}`;
    }

    if (graph && context) {
      graph.panner.pan.setTargetAtTime(value / 100, context.currentTime, 0.015);
    }
  }

  // --------------------------------------------------
  // AUDIO PLAYER (KHUSUS CHANNEL 4)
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

    if (playPlayer) playPlayer.textContent = '▶';
    if (playerState) playerState.textContent = 'PLAYER READY';
  }

  // --------------------------------------------------
  // PAD / SOUNDBOARD (KHUSUS CHANNEL 6)
  // --------------------------------------------------

  function stopPadPlayback() {
    if (padActiveSource) {
      try {
        padActiveSource.onended = null;
        padActiveSource.stop();
        padActiveSource.disconnect();
      } catch (_) {}
      padActiveSource = null;
    }

    cancelAnimationFrame(padRafId);

    const bar = $('#padProgress');
    const cur = $('#padCurrentTime');
    const state = $('#padState');

    if (bar) bar.style.width = '0%';
    if (cur) cur.textContent = '0:00';
    if (state && padBuffer) state.textContent = 'Ready';
  }

  $('#padAudioFile')?.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) return;

    if (!context) {
      await startAudio();
    }
    if (!context) return;

    stopPadPlayback();

    if (padUrl) {
      URL.revokeObjectURL(padUrl);
    }
    padUrl = URL.createObjectURL(file);

    try {
      const arrayBuffer = await file.arrayBuffer();
      padBuffer = await context.decodeAudioData(arrayBuffer);

      const nameEl = $('#padFileName');
      const durEl = $('#padDuration');
      const stateEl = $('#padState');

      if (nameEl) nameEl.textContent = file.name;
      if (durEl) durEl.textContent = timeText(padBuffer.duration);
      if (stateEl) stateEl.textContent = 'Ready';

      notify(`${file.name} siap dipicu di Channel PAD.`);
    } catch (error) {
      console.error(error);
      notify('File audio PAD tidak dapat didekode.');
    }
  });

  $('#triggerPad')?.addEventListener('click', async () => {
    if (!padBuffer) {
      notify('Pilih file SFX atau jingle terlebih dahulu.');
      $('#padAudioFile')?.click();
      return;
    }

    if (!context) {
      await startAudio();
    }
    if (context?.state === 'suspended') {
      await context.resume().catch(() => {});
    }

    const ch6 = channels.get(6);
    if (!context || !ch6) return;

    if (padActiveSource) {
      try {
        padActiveSource.onended = null;
        padActiveSource.stop();
        padActiveSource.disconnect();
      } catch (_) {}
    }
    cancelAnimationFrame(padRafId);

    const src = context.createBufferSource();
    src.buffer = padBuffer;
    src.connect(ch6.input);

    const startedAt = context.currentTime;
    const duration = padBuffer.duration;
    src.start(startedAt);
    padActiveSource = src;

    const stateEl = $('#padState');
    const bar = $('#padProgress');
    const cur = $('#padCurrentTime');

    if (stateEl) stateEl.textContent = 'Triggered';

    const tickProgress = () => {
      if (!padActiveSource || padActiveSource !== src || !context) return;
      const elapsed = Math.max(0, context.currentTime - startedAt);
      const pct = Math.min(100, (elapsed / Math.max(0.01, duration)) * 100);
      if (bar) bar.style.width = `${pct}%`;
      if (cur) cur.textContent = timeText(elapsed);
      if (elapsed < duration) {
        padRafId = requestAnimationFrame(tickProgress);
      }
    };
    padRafId = requestAnimationFrame(tickProgress);

    src.onended = () => {
      if (padActiveSource === src) {
        padActiveSource = null;
      }
      cancelAnimationFrame(padRafId);
      if (bar) bar.style.width = '0%';
      if (cur) cur.textContent = '0:00';
      if (stateEl) stateEl.textContent = 'Ready';
    };
  });

  $('#stopPad')?.addEventListener('click', stopPadPlayback);

  // --------------------------------------------------
  // AUTO START & UI CONTROLS
  // --------------------------------------------------

  function triggerAutoStartAudio() {
    if (!context || context.state === 'suspended' || context.state === 'closed') {
      startAudio().catch(() => {});
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', triggerAutoStartAudio, { once: true });
  } else {
    triggerAutoStartAudio();
  }

  document.addEventListener('pointerdown', triggerAutoStartAudio, { passive: true });
  document.addEventListener('touchstart', triggerAutoStartAudio, { passive: true });

  $('#audioStart')?.addEventListener('click', startAudio);

  $('#helpButton')?.addEventListener('click', () => {
    $('#helpDialog')?.showModal();
  });

  $('#resetButton')?.addEventListener('click', () => {
    stopPadPlayback();

    for (const n of [...activeChannelIds, 5]) {
      const strip = $(`.channel-strip[data-channel="${n}"]`);
      const fader = $(`.channel-fader[data-channel="${n}"]`);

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

      if (n === 1 || n === 2) {
        for (const [effect, value] of Object.entries(defaults[n].effects)) {
          const control = $(`[data-fx="${effect}"][data-channel="${n}"]`);
          if (control) {
            applyEffect(control, value);
          }
        }
      }
    }

    window.setBrowserSourceLevel(1.0);
    refreshChannelGains();
    masterOutputGain();

    notify('Semua level dan efek dikembalikan ke pengaturan awal.');
  });

  $$('.channel-fader').forEach(input => {
    const channelNum = Number(input.dataset.channel);
    const minVal = Number(input.min || 0);
    const maxVal = Number(input.max || 100);
    const span = maxVal - minVal || 100;

    const pxForFullRange = 230;

    let activePointerId = null;
    let lastY = 0;
    let floatVal = Number(input.value || defaults[channelNum]?.level || 78);

    const commitFaderValue = nextVal => {
      const clamped = Math.max(minVal, Math.min(maxVal, nextVal));
      const rounded = Math.round(clamped * 2) / 2;
      floatVal = clamped;
      input.value = String(rounded);
      applyLevel(channelNum, rounded);
    };

    input.addEventListener('pointerdown', e => {
      activePointerId = e.pointerId;
      lastY = e.clientY;
      floatVal = Number(input.value || 0);
      e.preventDefault();
      try {
        input.setPointerCapture?.(e.pointerId);
      } catch (_) {}
    });

    input.addEventListener('pointermove', e => {
      if (activePointerId !== e.pointerId) return;
      const dy = lastY - e.clientY;
      lastY = e.clientY;
      commitFaderValue(floatVal + (dy / pxForFullRange) * span);
    });

    const releaseFader = e => {
      if (activePointerId === e.pointerId) {
        activePointerId = null;
        try {
          input.releasePointerCapture?.(e.pointerId);
        } catch (_) {}
      }
    };

    input.addEventListener('pointerup', releaseFader);
    input.addEventListener('pointercancel', releaseFader);

    input.addEventListener('input', () => {
      floatVal = Number(input.value || 0);
      applyLevel(channelNum, input.value);
    });

    input.addEventListener('change', () => {
      commitFaderValue(Number(input.value));
    });
  });

  $$('[data-pan]').forEach(input => {
    const wrap = input.closest('.pan-slider-wrap') || input.parentElement;
    let activePointerId = null;

    const setPanFromClientX = clientX => {
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      if (rect.width <= 0) return;

      const thumbPad = 6;
      const usableWidth = Math.max(1, rect.width - thumbPad * 2);
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left - thumbPad) / usableWidth));
      const panValue = Math.round(ratio * 200 - 100);

      input.value = String(panValue);
      updatePan(input);
    };

    updatePan(input);

    input.addEventListener('input', () => {
      updatePan(input);
    });

    wrap?.addEventListener('pointerdown', e => {
      activePointerId = e.pointerId;
      e.preventDefault();
      try {
        wrap.setPointerCapture?.(e.pointerId);
      } catch (_) {}
      setPanFromClientX(e.clientX);
    });

    wrap?.addEventListener('pointermove', e => {
      if (activePointerId !== e.pointerId) return;
      setPanFromClientX(e.clientX);
    });

    const releasePan = e => {
      if (activePointerId === e.pointerId) {
        activePointerId = null;
        try {
          wrap.releasePointerCapture?.(e.pointerId);
        } catch (_) {}
      }
    };

    wrap?.addEventListener('pointerup', releasePan);
    wrap?.addEventListener('pointercancel', releasePan);

    wrap?.addEventListener('dblclick', () => {
      input.value = '0';
      updatePan(input);
    });
  });

  $$('.knob-control').forEach(control => {
    const input = $('input[type="range"][data-fx]', control);
    if (!input) return;

    applyEffect(input);

    let activePointerId = null;
    let lastX = 0;
    let lastY = 0;
    let currentFloatVal = Number(input.value || 0);

    const syncFromInput = () => {
      currentFloatVal = Number(input.value || 0);
      applyEffect(input);
    };

    input.addEventListener('input', syncFromInput);
    input.addEventListener('change', syncFromInput);

    control.addEventListener('pointerdown', e => {
      activePointerId = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      currentFloatVal = Number(input.value || 0);
      try {
        control.setPointerCapture?.(e.pointerId);
      } catch (_) {}
    });

    control.addEventListener('pointermove', e => {
      if (activePointerId !== e.pointerId) return;

      const dx = e.clientX - lastX;
      const dy = lastY - e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;

      const delta = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
      const span = Number(input.max || 100) - Number(input.min || 0);
      const stepPerPx = span / 170;

      const minVal = Number(input.min || 0);
      const maxVal = Number(input.max || 100);
      currentFloatVal = Math.max(minVal, Math.min(maxVal, currentFloatVal + delta * stepPerPx));

      applyEffect(input, currentFloatVal);
    });

    const endDrag = e => {
      if (activePointerId === e.pointerId) {
        activePointerId = null;
        try {
          control.releasePointerCapture?.(e.pointerId);
        } catch (_) {}
      }
    };

    control.addEventListener('pointerup', endDrag);
    control.addEventListener('pointercancel', endDrag);
  });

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

  $$('[data-action="mic"]').forEach(button => {
    button.addEventListener('click', () => {
      const ch = Number(button.dataset.channel);
      if (ch === 1 || ch === 2) {
        connectMic(ch);
      }
    });
  });

  $('#openBrowserModal')?.addEventListener('click', async () => {
    if (!context) {
      await startAudio();
    }

    if (window.AndroidBridge && typeof window.AndroidBridge.openBrowser === 'function') {
      window.AndroidBridge.openBrowser('https://m.youtube.com');
    } else {
      notify('Fitur In-App Browser tersedia pada aplikasi Android.');
    }
  });

  $('#audioFile')?.addEventListener('change', event => {
    const file = event.target.files?.[0];
    if (!file || !player) return;

    if (playerUrl) {
      URL.revokeObjectURL(playerUrl);
    }

    playerUrl = URL.createObjectURL(file);
    player.src = playerUrl;
    player.load();
    ensurePlayerConnected();

    const fileNameEl = $('#fileName');
    const playerStateEl = $('#playerState');
    const playerProgressEl = $('#playerProgress');

    if (fileNameEl) fileNameEl.textContent = file.name;
    if (playerStateEl) playerStateEl.textContent = 'FILE LOADED';
    if (playerProgressEl) playerProgressEl.style.width = '0%';

    notify(`${file.name} berhasil dimuat ke player (Channel 4).`);
  });

  $('#playPlayer')?.addEventListener('click', async () => {
    if (!player) return;

    if (!player.src) {
      notify('Pilih file audio terlebih dahulu.');
      $('#audioFile')?.click();
      return;
    }

    if (!context) {
      await startAudio();
    } else {
      ensurePlayerConnected();
    }

    try {
      const playPlayer = $('#playPlayer');
      const playerState = $('#playerState');

      if (player.paused) {
        await player.play();
        if (playPlayer) playPlayer.textContent = 'Ⅱ';
        if (playerState) playerState.textContent = 'PLAYING';
      } else {
        player.pause();
        if (playPlayer) playPlayer.textContent = '▶';
        if (playerState) playerState.textContent = 'PAUSED';
      }
    } catch (error) {
      console.error(error);
      notify('Audio tidak dapat diputar. Periksa format file.');
    }
  });

  $('#stopPlayer')?.addEventListener('click', stopPlayer);

  if (player) {
    player.addEventListener('timeupdate', () => {
      const playerProgress = $('#playerProgress');
      const currentTime = $('#currentTime');

      if (playerProgress) {
        playerProgress.style.width = `${player.duration ? (player.currentTime / player.duration) * 100 : 0}%`;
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

      if (playPlayer) playPlayer.textContent = '▶';
      if (playerState) playerState.textContent = 'PLAYBACK COMPLETE';
    });
  }

  for (const n of [...activeChannelIds, 5]) {
    const faderInput = $(`.channel-fader[data-channel="${n}"]`);
    if (faderInput) {
      setFader(n, faderInput.value);
    }
  }
  $$('[data-pan]').forEach(input => updatePan(input));
  $$('[data-fx]').forEach(input => applyEffect(input));

  // --------------------------------------------------
  // DYNAMIC CONSOLE HEIGHT VIA GARIS SERET PUTIH
  // --------------------------------------------------

  const consoleElement = $('.console');
  const dragHandle = $('#consoleDragHandle');
  const faderBoxes = $$('.fader-with-meter');

  let currentScaleHeight = 100;
  let dragPointerId = null;
  let dragLastY = 0;
  let dragHeightVh = 100;

  function applyConsoleScale(nextVh) {
    if (!consoleElement) return;

    const minVh = 60;
    const maxVh = 85;
    const clampedVh = Math.max(minVh, Math.min(maxVh, nextVh));

    currentScaleHeight = clampedVh;
    dragHeightVh = clampedVh;

    consoleElement.style.flex = '0 0 auto';
    consoleElement.style.height = `${clampedVh}vh`;

    // Batasi tinggi fader agar space tengah tidak memanjang & channel tetap kokoh
    const faderHeightPx = Math.max(190, Math.min(260, Math.round((clampedVh / 200) * 210)));
    faderBoxes.forEach(box => {
      box.style.height = `${faderHeightPx}px`;
    });

    document.body.style.overflowY = clampedVh > 96 ? 'auto' : 'hidden';
  }


  if (dragHandle && consoleElement) {
    dragHandle.addEventListener('pointerdown', e => {
      dragPointerId = e.pointerId;
      dragLastY = e.clientY;
      const vh = Math.max(1, window.innerHeight);
      dragHeightVh = consoleElement.getBoundingClientRect().height
        ? (consoleElement.getBoundingClientRect().height / vh) * 100
        : currentScaleHeight;

      dragHandle.classList.add('dragging');
      e.preventDefault();
      try {
        dragHandle.setPointerCapture?.(e.pointerId);
      } catch (_) {}
    });

    dragHandle.addEventListener('pointermove', e => {
      if (dragPointerId !== e.pointerId) return;
      const dy = dragLastY - e.clientY;
      dragLastY = e.clientY;
      const vh = Math.max(1, window.innerHeight);
      const deltaVh = (dy / vh) * 100 * 1.2;
      applyConsoleScale(dragHeightVh + deltaVh);
    });

    const endHandleDrag = e => {
      if (dragPointerId !== e.pointerId) return;
      dragPointerId = null;
      dragHandle.classList.remove('dragging');
      try {
        dragHandle.releasePointerCapture?.(e.pointerId);
      } catch (_) {}
    };

    dragHandle.addEventListener('pointerup', endHandleDrag);
    dragHandle.addEventListener('pointercancel', endHandleDrag);

    dragHandle.addEventListener('dblclick', () => {
      applyConsoleScale(100);
    });
  }

  // --------------------------------------------------
  // VISIBILITY & CLEANUP
  // --------------------------------------------------

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      window.refreshAudioOutputRoute().catch(() => {});
    }
  });

  window.addEventListener('pagehide', () => {
    window.stopBrowserPcm();
    stopPadPlayback();

    if (padUrl) {
      URL.revokeObjectURL(padUrl);
      padUrl = null;
    }

    disconnectChannelMic(1);
    disconnectChannelMic(2);

    if (playerUrl) {
      URL.revokeObjectURL(playerUrl);
      playerUrl = null;
    }

    if (context && context.state !== 'closed') {
      context.close().catch(() => {});
    }
  });
})();
