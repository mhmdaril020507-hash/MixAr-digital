(() => {
  'use strict';

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];

  const toast = $('#toast');
  const channels = new Map();
  const activeChannelIds = [1, 2, 3, 4, 6, 11];
  const micChannelIds = [1, 2, 11];

  const defaults = {
    1: { level: 78, effects: { echo: 0, reverb: 0, harm: 0, chorus: 0 } },
    2: { level: 78, effects: { echo: 0, reverb: 0, harm: 0, chorus: 0 } },
    3: { level: 78, inserts: { trans: false, eq: false, wide: false, duck: false } },
    4: { level: 78, inserts: { trans: false, eq: false, wide: false, duck: false } },
    6: { level: 78 },
    11: { level: 78 },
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
  let browserSourceLevel = 1.5;
  let browserPcmNextTime = 0;
  let browserPcmActive = false;
  let browserPcmSources = [];
  const browserPcmJitterTarget = 0.26;
  const browserPcmMaxLead = 1.6;

  // State auto-ducking
  let currentDuckDepth = 0;

  // Scratch buffer untuk menghindari alokasi memori berulang di loop meter/gate
  const meterScratchBuffer = new Float32Array(512);
  const gateScratchBuffer = new Float32Array(512);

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
  // CHANNEL GRAPH (TERISOLASI PER CHANNEL 1-4, 6 & 11)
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

    if (micChannelIds.includes(number)) {
      const humCut = context.createBiquadFilter();
      humCut.type = 'highpass';
      humCut.frequency.value = 65;
      humCut.Q.value = 0.707;

      const hissCut = context.createBiquadFilter();
      hissCut.type = 'lowpass';
      hissCut.frequency.value = 15000;
      hissCut.Q.value = 0.707;

      const gateGain = context.createGain();
      gateGain.gain.value = 0.0;

      const gateAnalyser = context.createAnalyser();
      gateAnalyser.fftSize = 512;
      gateAnalyser.smoothingTimeConstant = 0.5;

      try {
        input.disconnect(sum);
      } catch (_) {}

      input.connect(humCut);
      humCut.connect(hissCut);
      hissCut.connect(gateAnalyser);
      hissCut.connect(gateGain);

      graph.gateGain = gateGain;
      graph.gateAnalyser = gateAnalyser;
      graph.gateOpen = false;

      if (number === 1 || number === 2) {
        const insertOut = context.createGain();

        const stripHpf = context.createBiquadFilter();
        stripHpf.type = 'highpass';
        stripHpf.frequency.value = 85;
        const stripComp = context.createDynamicsCompressor();
        stripComp.threshold.value = -22;
        stripComp.knee.value = 12;
        stripComp.ratio.value = 3.5;
        stripComp.attack.value = 0.008;
        stripComp.release.value = 0.18;
        stripHpf.connect(stripComp);

        const tuneFilter = context.createBiquadFilter();
        tuneFilter.type = 'peaking';
        tuneFilter.frequency.value = 2800;
        tuneFilter.Q.value = 1.6;
        tuneFilter.gain.value = 3.5;

        const distShaper = context.createWaveShaper();
        const distCurve = new Float32Array(2048);
        for (let i = 0; i < distCurve.length; i++) {
          const x = (i * 2) / (distCurve.length - 1) - 1;
          distCurve[i] = Math.tanh(x * 4.5);
        }
        distShaper.curve = distCurve;
        distShaper.oversample = '2x';
        const distTrim = context.createGain();
        distTrim.gain.value = 0.65;
        distShaper.connect(distTrim);

        const megaFilter = context.createBiquadFilter();
        megaFilter.type = 'bandpass';
        megaFilter.frequency.value = 1400;
        megaFilter.Q.value = 2.4;
        const megaGain = context.createGain();
        megaGain.gain.value = 1.9;
        megaFilter.connect(megaGain);

        const tremGain = context.createGain();
        tremGain.gain.value = 1.0;
        const tremLfo = context.createOscillator();
        const tremDepth = context.createGain();
        tremLfo.frequency.value = 5.5;
        tremDepth.gain.value = 0.38;
        tremLfo.connect(tremDepth);
        tremDepth.connect(tremGain.gain);
        tremLfo.start();

        const insertAutoPan = context.createStereoPanner();
        const panLfo = context.createOscillator();
        const panDepth = context.createGain();
        panLfo.frequency.value = 0.6;
        panDepth.gain.value = 0.65;
        panLfo.connect(panDepth);
        panDepth.connect(insertAutoPan.pan);
        panLfo.start();

        graph.inserts = {
          state: {
            strip: false,
            tune: false,
            dist: false,
            mega: false,
            trem: false,
            pan: false
          },
          nodes: {
            strip: { in: stripHpf, out: stripComp },
            tune: { in: tuneFilter, out: tuneFilter },
            dist: { in: distShaper, out: distTrim },
            mega: { in: megaFilter, out: megaGain },
            trem: { in: tremGain, out: tremGain },
            pan: { in: insertAutoPan, out: insertAutoPan }
          },
          insertOut,
          rebuild() {
            try {
              gateGain.disconnect();
              gateGain.connect(gateAnalyser);
              stripComp.disconnect();
              tuneFilter.disconnect();
              distTrim.disconnect();
              megaGain.disconnect();
              tremGain.disconnect();
              insertAutoPan.disconnect();
            } catch (_) {}

            let cursor = gateGain;
            const order = ['strip', 'tune', 'dist', 'mega', 'trem', 'pan'];
            for (const key of order) {
              if (this.state[key]) {
                cursor.connect(this.nodes[key].in);
                cursor = this.nodes[key].out;
              }
            }
            cursor.connect(insertOut);
          }
        };

        graph.inserts.rebuild();
        insertOut.connect(sum);

        const delay = context.createDelay(1.2);
        const feedback = context.createGain();
        const echo = context.createGain();

        delay.delayTime.value = 0.24;
        feedback.gain.value = 0.27;
        echo.gain.value = 0;

        insertOut.connect(delay);
        delay.connect(feedback);
        feedback.connect(delay);
        delay.connect(echo);
        echo.connect(sum);

        const reverb = context.createConvolver();
        const reverbWet = context.createGain();

        reverb.buffer = makeImpulse();
        reverbWet.gain.value = 0;

        insertOut.connect(reverb);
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

        insertOut.connect(chorusDelay);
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

        insertOut.connect(shaper);
        shaper.connect(harmWet);
        harmWet.connect(sum);

        graph.effects = {
          echo,
          reverb: reverbWet,
          chorus: chorusWet,
          harm: harmWet
        };
      } else {
        gateGain.connect(sum);
      }
    } else if (number === 3 || number === 4) {
      const insertOut = context.createGain();

      const transShaper = context.createWaveShaper();
      const transCurve = new Float32Array(2048);
      for (let i = 0; i < transCurve.length; i++) {
        const x = (i * 2) / (transCurve.length - 1) - 1;
        transCurve[i] = Math.tanh(x * 1.85) * 1.08;
      }
      transShaper.curve = transCurve;
      transShaper.oversample = '2x';
      const transTrim = context.createGain();
      transTrim.gain.value = 0.94;
      transShaper.connect(transTrim);

      const eqFilter = context.createBiquadFilter();
      eqFilter.type = 'peaking';
      eqFilter.frequency.value = 1850;
      eqFilter.Q.value = 1.25;
      eqFilter.gain.value = 3.0;

      const wideIn = context.createGain();
      const wideSplitter = context.createChannelSplitter(2);
      const wideMerger = context.createChannelMerger(2);
      const wideLeftGain = context.createGain();
      const wideRightDelay = context.createDelay(0.05);
      const wideRightGain = context.createGain();
      const wideOut = context.createGain();

      wideLeftGain.gain.value = 1.0;
      wideRightDelay.delayTime.value = 0.011;
      wideRightGain.gain.value = 1.05;

      const wireWide = () => {
        try {
          wideIn.disconnect();
          wideSplitter.disconnect();
          wideLeftGain.disconnect();
          wideRightDelay.disconnect();
          wideRightGain.disconnect();
          wideMerger.disconnect();
        } catch (_) {}

        wideIn.connect(wideSplitter);
        wideSplitter.connect(wideLeftGain, 0);
        wideSplitter.connect(wideRightDelay, 1);
        wideRightDelay.connect(wideRightGain);

        wideLeftGain.connect(wideMerger, 0, 0);
        wideRightGain.connect(wideMerger, 0, 1);
        wideLeftGain.connect(wideRightDelay);
        wideMerger.connect(wideOut);
      };
      wireWide();

      const duckGain = context.createGain();
      duckGain.gain.value = 1.0;

      graph.inserts = {
        state: {
          trans: Boolean(defaults[number]?.inserts?.trans),
          eq: Boolean(defaults[number]?.inserts?.eq),
          wide: Boolean(defaults[number]?.inserts?.wide),
          duck: Boolean(defaults[number]?.inserts?.duck)
        },
        nodes: {
          trans: { in: transShaper, out: transTrim },
          eq: { in: eqFilter, out: eqFilter },
          wide: { in: wideIn, out: wideOut },
          duck: { in: duckGain, out: duckGain }
        },
        duckGain,
        insertOut,
        rebuild() {
          try {
            input.disconnect();
            transTrim.disconnect();
            eqFilter.disconnect();
            wideOut.disconnect();
            duckGain.disconnect();
          } catch (_) {}

          wireWide();

          let cursor = input;
          const order = ['trans', 'eq', 'wide', 'duck'];
          for (const key of order) {
            if (this.state[key]) {
              cursor.connect(this.nodes[key].in);
              cursor = this.nodes[key].out;
            }
          }
          cursor.connect(insertOut);

          if (number === 3 && browserInputGain) {
            try {
              browserInputGain.disconnect();
            } catch (_) {}
            browserInputGain.connect(input);
          }
        }
      };

      try {
        input.disconnect(sum);
      } catch (_) {}
      graph.inserts.rebuild();
      insertOut.connect(sum);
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

  function ensureBrowserBusConnected(forceReconnect = false) {
    const ch3 = channels.get(3);
    if (!context || !ch3) return;

    if (!browserInputGain) {
      browserInputGain = context.createGain();
      browserInputGain.gain.value = browserSourceLevel;
      browserInputGain.connect(ch3.input);
      return;
    }

    browserInputGain.gain.value = browserSourceLevel;
    if (forceReconnect) {
      try {
        browserInputGain.disconnect();
      } catch (_) {}
      browserInputGain.connect(ch3.input);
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

    ensureBrowserBusConnected(true);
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

      const targetGain = amount <= 0 ? 0 : (amount / 100) * (maximum[effect] ?? 0.48);
      node.gain.cancelScheduledValues(context.currentTime);
      node.gain.setTargetAtTime(targetGain, context.currentTime, 0.005);
    }
  }

  // --------------------------------------------------
  // START AUDIO ENGINE
  // --------------------------------------------------

  let startAudioPromise = null;

  async function startAudio() {
    if (startAudioPromise) {
      return startAudioPromise;
    }

    startAudioPromise = (async () => {
      if (context && context.state !== 'closed') {
        if (context.state === 'suspended') {
          await context.resume().catch(() => {});
        }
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

        ensureBrowserBusConnected(true);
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
          const ch = Number(input.dataset.channel);
          const fx = input.dataset.fx;
          applyEffect(input, defaults[ch]?.effects?.[fx] ?? 0);
        }

        $$('.insert-slot[data-channel][data-insert]').forEach(btn => {
          const chNum = Number(btn.dataset.channel);
          const insKey = btn.dataset.insert;
          const graph = channels.get(chNum);
          if (graph?.inserts && insKey in graph.inserts.state) {
            graph.inserts.state[insKey] = btn.classList.contains('active');
          }
        });
        for (const chNum of activeChannelIds) {
          channels.get(chNum)?.inserts?.rebuild();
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
    })().finally(() => {
      startAudioPromise = null;
    });

    return startAudioPromise;
  }

  window.refreshAudioOutputRoute = async function() {
    if (!context || context.state === 'closed') {
      await startAudio();
      return;
    }
    if (context.state === 'suspended') {
      await context.resume().catch(() => {});
    }
    if (context && browserPcmActive) {
      browserPcmNextTime = Math.max(browserPcmNextTime, context.currentTime + browserPcmJitterTarget);
    }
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
  // MICROPHONE INPUT (CHANNEL 1, 2 & 11 GUEST)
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
    if (!micChannelIds.includes(number)) return;

    if (window.AndroidBridge && typeof window.AndroidBridge.requestMicPermission === 'function') {
      try {
        window.AndroidBridge.requestMicPermission();
      } catch (_) {}
    }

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
      notify(`Microphone dilepas dari Channel ${number === 11 ? 'GUEST' : number}.`);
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
            echoCancellation: true,
            noiseSuppression: true,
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

      notify(`Microphone terhubung ke Channel ${number === 11 ? 'GUEST' : number}.`);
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
    const raw = Number(value01);
    const safeLevel = Number.isFinite(raw) ? Math.max(0, Math.min(2.5, raw)) : 1.5;
    browserSourceLevel = safeLevel;

    if (browserInputGain && context) {
      browserInputGain.gain.cancelScheduledValues(context.currentTime);
      browserInputGain.gain.setTargetAtTime(
        safeLevel,
        context.currentTime,
        0.015
      );
    }
  };

  function decodeBase64Int16(base64Str) {
    const binary = atob(base64Str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  }

  function resampleChannelLinear(channelSamples, srcRate, dstRate) {
    if (srcRate === dstRate || channelSamples.length === 0) {
      return channelSamples;
    }
    const ratio = srcRate / dstRate;
    const outLength = Math.max(1, Math.round(channelSamples.length / ratio));
    const out = new Float32Array(outLength);
    const maxIdx = channelSamples.length - 1;

    for (let i = 0; i < outLength; i++) {
      const srcPos = i * ratio;
      const idx0 = Math.min(maxIdx, Math.floor(srcPos));
      const idx1 = Math.min(maxIdx, idx0 + 1);
      const frac = srcPos - idx0;
      out[i] = channelSamples[idx0] + (channelSamples[idx1] - channelSamples[idx0]) * frac;
    }

    return out;
  }

  function stopBrowserSourceItem(item) {
    if (!item || !item.source) return;
    try {
      item.source.onended = null;
      item.source.stop();
      item.source.disconnect();
    } catch (_) {}
  }

  window.pushBrowserPcm = async function(
    pcmData,
    sampleRate = 48000,
    channelCount = 2
  ) {
    if (!context || context.state === 'closed') {
      await startAudio().catch(() => {});
    }

    if (context && context.state === 'suspended') {
      await context.resume().catch(() => {});
    }

    if (!browserInputGain) {
      ensureBrowserBusConnected(false);
    }

    if (!context || context.state !== 'running' || !browserInputGain || !pcmData) {
      return false;
    }

    try {
      const rate = Number(sampleRate);
      if (!Number.isFinite(rate) || rate < 8000 || rate > 192000) {
        return false;
      }

      const chCount = Math.max(1, Math.min(2, Number(channelCount) || 1));
      let int16Samples = null;

      if (typeof pcmData === 'string') {
        if (!pcmData.length) return false;
        int16Samples = decodeBase64Int16(pcmData);
      } else if (Array.isArray(pcmData)) {
        int16Samples = Int16Array.from(pcmData);
      } else if (Array.isArray(pcmData?.samples)) {
        int16Samples = Int16Array.from(pcmData.samples);
      }

      if (!int16Samples || int16Samples.length <= 0) {
        return false;
      }

      const frameCount = Math.floor(int16Samples.length / chCount);
      if (frameCount <= 0) {
        return false;
      }

      const now = context.currentTime;

      if (Math.abs(browserInputGain.gain.value - browserSourceLevel) > 0.01) {
        browserInputGain.gain.setTargetAtTime(browserSourceLevel, now, 0.01);
      }

      browserPcmSources = browserPcmSources.filter(item => {
        if (item.endTime <= now - 0.05) {
          stopBrowserSourceItem(item);
          return false;
        }
        return true;
      });

      if (browserPcmActive && browserPcmNextTime > now + browserPcmMaxLead) {
        const kept = [];
        for (const item of browserPcmSources) {
          if (item.startTime > now + 0.15) {
            stopBrowserSourceItem(item);
          } else {
            kept.push(item);
          }
        }
        browserPcmSources = kept;
        browserPcmNextTime = now + browserPcmJitterTarget;
      }

      const note = $('#youtubeNote');
      if (note && note.textContent !== 'Audio browser aktif di Channel 3') {
        note.textContent = 'Audio browser aktif di Channel 3';
        note.style.color = '#c7fa54';
      }

      const targetRate = context.sampleRate;
      const rawChannels = [];
      for (let ch = 0; ch < chCount; ch++) {
        const raw = new Float32Array(frameCount);
        for (let i = 0; i < frameCount; i++) {
          const val = int16Samples[i * chCount + ch] || 0;
          raw[i] = Math.max(-1, Math.min(1, val / 32768));
        }
        rawChannels.push(resampleChannelLinear(raw, rate, targetRate));
      }

      const outFrames = rawChannels[0].length;
      const audioBuffer = context.createBuffer(chCount, outFrames, targetRate);
      for (let ch = 0; ch < chCount; ch++) {
        audioBuffer.getChannelData(ch).set(rawChannels[ch]);
      }

      const source = context.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(browserInputGain);

      let scheduledStart;
      if (!browserPcmActive || browserPcmNextTime < now + 0.02) {
        scheduledStart = now + browserPcmJitterTarget;
      } else {
        scheduledStart = browserPcmNextTime;
      }

      source.start(scheduledStart);
      const endTime = scheduledStart + audioBuffer.duration;
      browserPcmNextTime = endTime;
      browserPcmActive = true;

      const entry = { source, startTime: scheduledStart, endTime };
      browserPcmSources.push(entry);

      source.onended = () => {
        try {
          source.disconnect();
        } catch (_) {}
        browserPcmSources = browserPcmSources.filter(item => item.source !== source);
        if (browserPcmSources.length === 0 && context && context.currentTime >= browserPcmNextTime - 0.01) {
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
    browserPcmSources.forEach(stopBrowserSourceItem);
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
  // CHANNEL & MASTER METERS + CLIP LIGHTS + NOISE GATE + AUTO-DUCK
  // --------------------------------------------------

  const meterDisplayState = new Map();
  const clipHoldUntil = new Map();

  function analyzeMeter(analyser) {
    if (!analyser) return { level: 0, peak: 0 };

    const data = analyser.fftSize === meterScratchBuffer.length
      ? meterScratchBuffer
      : new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(data);

    let sum = 0;
    let peak = 0;
    for (let i = 0; i < data.length; i++) {
      const sample = data[i];
      const absSample = Math.abs(sample);
      if (absSample > peak) {
        peak = absSample;
      }
      sum += sample * sample;
    }

    const rms = Math.sqrt(sum / data.length);
    if (rms < 0.00004) return { level: 0, peak };

    const db = 20 * Math.log10(Math.min(1, rms));
    const normalized = Math.max(0, Math.min(1, (db + 60) / 60));

    return {
      level: (normalized ** 1.12) * 100,
      peak
    };
  }

  function updateNoiseGate(graph, dtSec) {
    if (!context || !graph?.gateGain || !graph?.gateAnalyser) return;

    const hasMic = graph.sources.some(item => item.kind === 'mic');
    if (!hasMic) {
      graph.gateOpen = false;
      graph.gateGain.gain.setTargetAtTime(0, context.currentTime, 0.01);
      return;
    }

    const data = graph.gateAnalyser.fftSize === gateScratchBuffer.length
      ? gateScratchBuffer
      : new Float32Array(graph.gateAnalyser.fftSize);
    graph.gateAnalyser.getFloatTimeDomainData(data);

    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      sum += data[i] * data[i];
    }
    const rms = Math.sqrt(sum / data.length);

    const openThreshold = 0.01;
    const closeThreshold = 0.005;
    const now = performance.now();

    if (rms >= openThreshold) {
      graph.gateOpen = true;
      graph.gateHoldUntil = now + 180;
    } else if (rms < closeThreshold && (graph.gateHoldUntil ?? 0) <= now) {
      graph.gateOpen = false;
    }

    const target = graph.gateOpen ? 1.0 : 0.0;
    const tc = graph.gateOpen ? 0.01 : 0.085;
    const current = graph.gateGain.gain.value;
    const alpha = 1 - Math.exp(-dtSec / tc);
    const next = current + (target - current) * alpha;

    graph.gateGain.gain.setTargetAtTime(next < 0.001 ? 0 : next, context.currentTime, 0.008);
  }

  function stepMeterBallistics(id, targetValue, dtSec) {
    const clampedTarget = Math.max(0, Math.min(100, Number(targetValue) || 0));
    const prev = meterDisplayState.get(id) ?? 0;

    let next;
    if (clampedTarget >= prev) {
      const attackAlpha = 1 - Math.exp(-dtSec / 0.018);
      next = prev + (clampedTarget - prev) * attackAlpha;
    } else {
      const releaseAlpha = 1 - Math.exp(-dtSec / 0.26);
      next = prev + (clampedTarget - prev) * releaseAlpha;
      if (next < 0.08) next = 0;
    }

    meterDisplayState.set(id, next);
    return next;
  }

  function meter(id, value, dtSec = 0.016) {
    const node = document.getElementById(id);
    if (!node) return 0;

    const smoothed = stepMeterBallistics(id, value, dtSec);
    node.style.height = `${smoothed.toFixed(2)}%`;
    return smoothed;
  }

  function setClipState(clipEl, key, isClippingNow, nowMs) {
    if (!clipEl) return;

    const holdMs = 220;
    if (isClippingNow) {
      clipHoldUntil.set(key, nowMs + holdMs);
    }

    const active = (clipHoldUntil.get(key) ?? 0) > nowMs;
    clipEl.classList.toggle('clipping', active);
  }

  function updateChannelSideClip(channelNumber, side, isClippingNow, nowMs) {
    const strip = $(`.channel-strip[data-channel="${channelNumber}"]`);
    if (!strip) return;

    const tracks = $$('.meter-track', strip);
    const track = side === 'L' ? tracks[0] : tracks[1];
    const clipEl = track ? $('.clip-light', track) : null;

    setClipState(clipEl, `ch-${channelNumber}-${side}`, isClippingNow, nowMs);
  }

  function updateDuckingEnvelope(micPeakLevel, dtSec) {
    if (!context) return;

    const activeVoice = micPeakLevel > 42;
    const targetDepth = activeVoice ? Math.min(0.32, ((micPeakLevel - 42) / 58) * 0.22 + 0.1) : 0;

    const tc = activeVoice ? 0.04 : 0.42;
    const alpha = 1 - Math.exp(-dtSec / tc);
    currentDuckDepth += (targetDepth - currentDuckDepth) * alpha;
    if (!activeVoice && currentDuckDepth < 0.002) {
      currentDuckDepth = 0;
    }

    const targetGain = Math.max(0.65, 1 - currentDuckDepth);

    for (const chNum of [3, 4]) {
      const ch = channels.get(chNum);
      const duckNode = ch?.inserts?.duckGain;
      if (!duckNode) continue;

      const enabled = Boolean(ch.inserts.state?.duck);
      const finalGain = enabled ? targetGain : 1.0;
      duckNode.gain.setTargetAtTime(finalGain, context.currentTime, 0.015);
    }
  }

  let meterAnimationRunning = false;
  let lastMeterFrameTime = 0;

  function animateMeters() {
    if (meterAnimationRunning) return;
    meterAnimationRunning = true;
    lastMeterFrameTime = performance.now();

    function frame(now) {
      if (!context || context.state === 'closed') {
        meterAnimationRunning = false;
        return;
      }

      const dtSec = Math.max(0.001, Math.min(0.05, (now - lastMeterFrameTime) / 1000));
      lastMeterFrameTime = now;

      let micMaxLevel = 0;

      for (const n of activeChannelIds) {
        const graph = channels.get(n);
        if (!graph) continue;

        if (micChannelIds.includes(n)) {
          updateNoiseGate(graph, dtSec);
        }

        const mL = analyzeMeter(graph.left);
        const mR = analyzeMeter(graph.right);

        if (micChannelIds.includes(n)) {
          micMaxLevel = Math.max(micMaxLevel, mL.level, mR.level);
        }

        const dispL = meter(`meter${n}L`, mL.level, dtSec);
        const dispR = meter(`meter${n}R`, mR.level, dtSec);

        updateChannelSideClip(n, 'L', mL.peak >= 0.985 || dispL >= 96, now);
        updateChannelSideClip(n, 'R', mR.peak >= 0.985 || dispR >= 96, now);
      }

      updateDuckingEnvelope(micMaxLevel, dtSec);

      const masterStatL = analyzeMeter(masterL);
      const masterStatR = analyzeMeter(masterR);

      const left = meter('masterMeterL', masterStatL.level, dtSec);
      const right = meter('masterMeterR', masterStatR.level, dtSec);

      meter('meter5L', masterStatL.level, dtSec);
      meter('meter5R', masterStatR.level, dtSec);

      const clipLActive = masterStatL.peak >= 0.985 || left >= 96;
      const clipRActive = masterStatR.peak >= 0.985 || right >= 96;

      setClipState($('#clipL'), 'master-L', clipLActive, now);
      setClipState($('#clipR'), 'master-R', clipRActive, now);
      updateChannelSideClip(5, 'L', clipLActive, now);
      updateChannelSideClip(5, 'R', clipRActive, now);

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
    if (!context) {
      startAudio().catch(() => {});
    } else if (context.state === 'suspended') {
      context.resume().then(() => updateEngine()).catch(() => {});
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
        if (graph?.inserts) {
          for (const insKey of Object.keys(graph.inserts.state)) {
            graph.inserts.state[insKey] = false;
            const slotBtn = $(`.insert-slot[data-channel="${n}"][data-insert="${insKey}"]`);
            if (slotBtn) slotBtn.classList.remove('active');
          }
          graph.inserts.rebuild();
        }
      }

      if ((n === 3 || n === 4) && graph?.inserts && defaults[n].inserts) {
        for (const [insKey, insVal] of Object.entries(defaults[n].inserts)) {
          graph.inserts.state[insKey] = insVal;
          const slotBtn = $(`.insert-slot[data-channel="${n}"][data-insert="${insKey}"]`);
          if (slotBtn) {
            slotBtn.classList.toggle('active', insVal);
          }
        }
        graph.inserts.rebuild();
      }
    }

    currentDuckDepth = 0;
    window.setBrowserSourceLevel(1.5);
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

    const ch = Number(input.dataset.channel);
    const fx = input.dataset.fx;
    applyEffect(input, defaults[ch]?.effects?.[fx] ?? 0);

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

  $$('.insert-slot').forEach(button => {
    button.addEventListener('click', async () => {
      if (!button.dataset.insert || !button.dataset.channel) return;

      if (!context) {
        await startAudio();
      }

      const n = Number(button.dataset.channel);
      const key = button.dataset.insert;
      const graph = channels.get(n);

      button.classList.toggle('active');
      const isActive = button.classList.contains('active');

      if (graph?.inserts && key in graph.inserts.state) {
        graph.inserts.state[key] = isActive;
        graph.inserts.rebuild();
      }
    });
  });

  $$('[data-action="mic"]').forEach(button => {
    button.addEventListener('click', () => {
      const ch = Number(button.dataset.channel);
      if (micChannelIds.includes(ch)) {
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

    for (const ch of micChannelIds) {
      disconnectChannelMic(ch);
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
