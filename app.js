(() => {
  'use strict';
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const toast = $('#toast');
  const channels = new Map();
  const defaults = {
    1: { level: 78, effects: { echo: 12, reverb: 8, harm: 0, chorus: 0 } },
    2: { level: 78, effects: { echo: 12, reverb: 8, harm: 0, chorus: 0 } },
    3: { level: 78 }, 4: { level: 78 }, 5: { level: 82 }
  };
  let context = null, masterGain = null, masterL = null, masterR = null;
  let playerSource = null, playerUrl = null, tabStream = null, toastTimer = 0;

  function notify(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3400);
  }

  function gainFor(value) {
    const n = Number(value);
    if (n <= 0) return 0;
    const db = n <= 78 ? -60 + n / 78 * 60 : (n - 78) / 22 * 6;
    return 10 ** (db / 20);
  }

  function dbFor(value) {
    const n = Number(value);
    if (!n) return '-∞';
    return n <= 78 ? (-60 + n / 78 * 60).toFixed(1) : `+${((n - 78) / 22 * 6).toFixed(1)}`;
  }

  function setFader(number, value) {
    const strip = $(`.channel-strip[data-channel="${number}"]`);
    if (!strip) return;
    const cap = $('.fader-cap', strip);
    const faderInput = $('.channel-fader', strip);
    const dbOut = $('.fader-db', strip);

    if (cap) cap.style.setProperty('--fader', value);
    if (faderInput) faderInput.style.setProperty('--fader', value);
    if (dbOut) dbOut.textContent = `${dbFor(value)} dB`;
    if (number === 5) {
      const masterVal = $('#masterValue');
      if (masterVal) masterVal.innerHTML = `${dbFor(value)} <small>dB</small>`;
    }
  }

  function masterOutputGain() {
    if (!context || !masterGain) return;
    const strip = $('.channel-strip[data-channel="5"]');
    if (!strip) return;
    const muted = $('.mute-toggle', strip).classList.contains('active');
    const dimmed = $('.solo-toggle', strip).classList.contains('active');
    const level = Number($('.channel-fader[data-channel="5"]').value);
    masterGain.gain.setTargetAtTime(muted ? 0 : gainFor(level) * (dimmed ? 0.25 : 1), context.currentTime, 0.02);
  }

  function makeImpulse() {
    const length = Math.floor(context.sampleRate * 1.8);
    const buffer = context.createBuffer(2, length, context.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2.2;
    }
    return buffer;
  }

  function makeChannel(number) {
    const input = context.createGain();
    const sum = context.createGain();
    const panner = context.createStereoPanner();
    const splitter = context.createChannelSplitter(2);
    const left = context.createAnalyser(), right = context.createAnalyser();
    left.fftSize = right.fftSize = 512;
    left.smoothingTimeConstant = right.smoothingTimeConstant = 0.58;
    input.connect(sum);
    const graph = { input, sum, panner, left, right, sources: [], mute: false, solo: false, level: defaults[number].level, effects: {} };
    if (number <= 2) {
      const delay = context.createDelay(1.2), feedback = context.createGain(), echo = context.createGain();
      delay.delayTime.value = 0.24; feedback.gain.value = 0.27;
      input.connect(delay); delay.connect(feedback); feedback.connect(delay); delay.connect(echo); echo.connect(sum);
      const reverb = context.createConvolver(), reverbWet = context.createGain();
      reverb.buffer = makeImpulse(); input.connect(reverb); reverb.connect(reverbWet); reverbWet.connect(sum);
      const chorusDelay = context.createDelay(0.1), chorusWet = context.createGain();
      const lfo = context.createOscillator(), depth = context.createGain();
      chorusDelay.delayTime.value = 0.026; lfo.frequency.value = 0.75; depth.gain.value = 0.008;
      lfo.connect(depth); depth.connect(chorusDelay.delayTime); lfo.start();
      input.connect(chorusDelay); chorusDelay.connect(chorusWet); chorusWet.connect(sum);
      const shaper = context.createWaveShaper(), harmWet = context.createGain();
      const curve = new Float32Array(2048);
      for (let i = 0; i < curve.length; i++) { const x = i * 2 / (curve.length - 1) - 1; curve[i] = Math.tanh(x * 2.2); }
      shaper.curve = curve; shaper.oversample = '2x'; input.connect(shaper); shaper.connect(harmWet); harmWet.connect(sum);
      graph.effects = { echo, reverb: reverbWet, chorus: chorusWet, harm: harmWet };
    }
    sum.connect(panner); panner.connect(splitter); splitter.connect(left, 0); splitter.connect(right, 1); panner.connect(masterGain);
    return graph;
  }

  async function startAudio() {
    if (context && context.state !== 'closed') {
      await context.resume(); updateEngine(); return;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return notify('Browser ini belum mendukung Web Audio. Coba Chrome atau Edge terbaru.');
    try {
      context = new AudioContextClass({ latencyHint: 'interactive' });
      masterGain = context.createGain();
      const splitter = context.createChannelSplitter(2);
      masterL = context.createAnalyser(); masterR = context.createAnalyser();
      masterL.fftSize = masterR.fftSize = 512;
      masterL.smoothingTimeConstant = masterR.smoothingTimeConstant = 0.65;
      masterGain.connect(splitter); splitter.connect(masterL, 0); splitter.connect(masterR, 1); masterGain.connect(context.destination);
      for (let n = 1; n <= 4; n++) channels.set(n, makeChannel(n));
      channels.set(5, { level: defaults[5].level, mute: false, solo: false, sources: [] });

      const audioPlayerEl = $('#audioPlayer');
      if (audioPlayerEl) {
        playerSource = context.createMediaElementSource(audioPlayerEl);
        playerSource.connect(channels.get(4).input);
      }

      for (let n = 1; n <= 4; n++) {
        const graph = channels.get(n);
        const panInput = $(`[data-pan="${n}"]`);
        if (graph && panInput) graph.panner.pan.value = Number(panInput.value) / 100;
        if (graph) graph.sum.gain.value = gainFor(graph.level);
      }
      for (const input of $$('[data-fx]')) applyEffect(input);
      masterOutputGain();
      await context.resume(); updateEngine(); animateMeters();
      notify('Audio engine aktif. Hubungkan microphone untuk mulai.');
    } catch (error) {
      console.error(error); notify('Audio engine gagal dijalankan. Periksa dukungan browser.');
      if (context) context.close().catch(() => {}); context = null;
    }
  }

  function updateEngine() {
    const active = context?.state === 'running';
    const engineLight = $('#engineLight');
    const engineStatus = $('#engineStatus');
    const audioStart = $('#audioStart');
    const powerLabel = $('#powerLabel');

    if (engineLight) engineLight.classList.toggle('active', Boolean(active));
    if (engineStatus) engineStatus.textContent = active ? 'ENGINE ONLINE' : 'ENGINE OFFLINE';
    if (audioStart) audioStart.classList.toggle('running', Boolean(active));
    if (powerLabel) powerLabel.textContent = active ? 'AUDIO ACTIVE' : 'START AUDIO';
  }

  function applyLevel(number, value) {
    const graph = channels.get(number);
    if (graph) graph.level = Number(value);
    if (number === 5) masterOutputGain();
    else if (graph && context) refreshChannelGains();
    setFader(number, value);
  }

  function refreshChannelGains() {
    const soloActive = [1, 2, 3, 4].some(n => channels.get(n)?.solo);
    for (let n = 1; n <= 4; n++) {
      const graph = channels.get(n), strip = $(`.channel-strip[data-channel="${n}"]`);
      if (!graph || !strip) continue;
      const suppressed = soloActive && !graph.solo;
      const gain = graph.mute || suppressed ? 0 : gainFor(graph.level);
      graph.sum.gain.setTargetAtTime(gain, context.currentTime, 0.02);
      strip.classList.toggle('solo-suppressed', suppressed);
    }
  }

  function applyEffect(input) {
    const n = Number(input.dataset.channel), effect = input.dataset.fx, amount = Number(input.value);
    const parent = input.parentElement;
    if (!parent) return;
    const knob = $('.knob', parent), output = $('output', parent);
    if (knob) knob.style.setProperty('--knob-angle', `${-135 + amount * 2.7}deg`);
    if (output) output.textContent = `${String(amount).padStart(2, '0')}%`;
    const node = channels.get(n)?.effects[effect];
    if (node && context) node.gain.setTargetAtTime(amount / 100 * ({ echo: 0.48, reverb: 0.5, chorus: 0.48, harm: 0.55 })[effect], context.currentTime, 0.025);
  }

  async function connectMic(number) {
    if (!context) await startAudio();
    if (!context) return;
    if (!navigator.mediaDevices?.getUserMedia) return notify('Akses mic perlu HTTPS atau localhost.');
    const graph = channels.get(number), button = $(`.source-button[data-channel="${number}"]`), state = $(`#micState${number}`);
    if (!graph || !button) return;
    if (graph.sources.some(item => item.kind === 'mic')) return notify(`Mic sudah terhubung ke channel ${number}.`);
    button.disabled = true; if (state) state.textContent = 'Meminta izin mic…';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const source = context.createMediaStreamSource(stream); source.connect(graph.input);
      graph.sources.push({ source, stream, kind: 'mic' });
      const track = stream.getAudioTracks()[0];
      if (state) state.textContent = track?.label || 'Microphone connected';
      button.classList.add('connected');
      track?.addEventListener('ended', () => { if (state) state.textContent = 'Microphone disconnected'; button.classList.remove('connected'); });
      notify(`Microphone terhubung ke channel ${number}.`);
    } catch (error) {
      if (state) state.textContent = error.name === 'NotAllowedError' ? 'Permission denied' : 'No device connected';
      notify(error.name === 'NotAllowedError' ? 'Izin microphone ditolak di browser.' : 'Microphone tidak dapat diakses.');
    } finally { button.disabled = false; }
  }

  function meterValue(analyser) {
    if (!analyser) return 0;
    const data = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(data);
    let sum = 0; for (const sample of data) sum += sample * sample;
    const db = 20 * Math.log10(Math.max(Math.sqrt(sum / data.length), 0.00003)) + 60;
    return Math.max(0, Math.min(100, db * 1.65));
  }

  function meter(id, value) {
    const node = document.getElementById(id);
    if (node) node.style.height = `${Math.max(0, Math.min(100, value))}%`;
  }

  function animateMeters() {
    if (!context || context.state === 'closed') return;
    for (let n = 1; n <= 4; n++) {
      const graph = channels.get(n);
      if (graph) { meter(`meter${n}L`, meterValue(graph.left)); meter(`meter${n}R`, meterValue(graph.right)); }
    }
    const left = meterValue(masterL), right = meterValue(masterR);
    meter('meter5L', left); meter('meter5R', right); meter('masterMeterL', left); meter('masterMeterR', right);
    const clipL = $('#clipL'), clipR = $('#clipR');
    if (clipL) clipL.classList.toggle('clipping', left > 96);
    if (clipR) clipR.classList.toggle('clipping', right > 96);
    requestAnimationFrame(animateMeters);
  }

  function updatePan(input) {
    const n = Number(input.dataset.pan), value = Number(input.value), graph = channels.get(n);
    const outputEl = $('output', input.parentElement);
    if (outputEl) outputEl.textContent = value === 0 ? 'C' : value < 0 ? `L${Math.round(Math.abs(value) * 0.64)}` : `R${Math.round(value * 0.64)}`;
    if (graph && context) graph.panner.pan.setTargetAtTime(value / 100, context.currentTime, 0.015);
  }

  function youtubeId(value) {
    try {
      const url = new URL(value);
      if (url.hostname.includes('youtu.be')) return url.pathname.slice(1).split('/')[0];
      if (url.hostname.includes('youtube.com') || url.hostname.includes('youtube-nocookie.com')) {
        if (url.pathname === '/watch') return url.searchParams.get('v');
        return url.pathname.match(/^\/(?:embed|shorts|live)\/([^/?]+)/)?.[1] || null;
      }
    } catch (_) { }
    return null;
  }

  function loadYoutube() {
    const input = $('#youtubeUrl');
    const bgFrame = $('#bgYoutubeFrame');
    const note = $('#youtubeNote');
    if (!input || !bgFrame) return;

    const urlVal = input.value.trim();
    const id = youtubeId(urlVal);
    if (!id || !/^[\w-]{11}$/.test(id)) {
      notify('Masukkan link YouTube yang valid.');
      input.focus();
      return;
    }

    bgFrame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`;
    if (note) note.textContent = 'Video dimuat di latar belakang.';
    notify('Video YouTube latar belakang diperbarui.');
  }

  async function captureTab() {
    if (!context) await startAudio();
    if (!context) return;
    if (!navigator.mediaDevices?.getDisplayMedia) return notify('Tab audio capture tersedia di Chrome / Edge desktop.');
    try {
      if (tabStream) tabStream.getTracks().forEach(track => track.stop());
      tabStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, preferCurrentTab: true });
      if (!tabStream.getAudioTracks().length) {
        tabStream.getTracks().forEach(track => track.stop()); tabStream = null;
        return notify('Ulangi dan aktifkan “Share tab audio” saat memilih tab.');
      }
      const source = context.createMediaStreamSource(tabStream); source.connect(channels.get(3).input);
      channels.get(3).sources.push({ source, stream: tabStream, kind: 'tab' });
      const note = $('#youtubeNote');
      if (note) note.textContent = 'TAB AUDIO CONNECTED · audio YouTube aktif di mixer';
      notify('Tab audio tersambung ke channel YouTube.');
      tabStream.getVideoTracks().forEach(track => track.addEventListener('ended', () => {
        tabStream?.getAudioTracks().forEach(audio => audio.stop()); tabStream = null;
        if (note) note.textContent = 'Tab audio disconnected.';
      }));
    } catch (error) {
      notify(error.name === 'NotAllowedError' ? 'Berbagi tab dibatalkan.' : 'Tab audio gagal ditangkap. Coba Chrome atau Edge.');
    }
  }

  const timeText = seconds => Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '0:00';
  const player = $('#audioPlayer');

  function stopPlayer() {
    if (!player) return;
    player.pause(); player.currentTime = 0;
    const playPlayer = $('#playPlayer');
    const playerState = $('#playerState');
    if (playPlayer) playPlayer.textContent = '▶';
    if (playerState) playerState.textContent = 'PLAYER READY';
  }

  const audioStartBtn = $('#audioStart');
  if (audioStartBtn) audioStartBtn.addEventListener('click', startAudio);

  const helpBtn = $('#helpButton');
  if (helpBtn) helpBtn.addEventListener('click', () => {
    const helpDialog = $('#helpDialog');
    if (helpDialog) helpDialog.showModal();
  });

  const resetBtn = $('#resetButton');
  if (resetBtn) resetBtn.addEventListener('click', () => {
    for (let n = 1; n <= 5; n++) {
      const strip = $(`.channel-strip[data-channel="${n}"]`), fader = $(`.channel-fader[data-channel="${n}"]`);
      if (strip && fader) {
        fader.value = defaults[n].level; applyLevel(n, fader.value);
        strip.querySelectorAll('.mix-toggle').forEach(button => button.classList.remove('active'));
      }
      const pan = $(`[data-pan="${n}"]`); if (pan) { pan.value = 0; updatePan(pan); }
      const graph = channels.get(n); if (graph) { graph.mute = false; graph.solo = false; }
      if (n <= 2) for (const [effect, value] of Object.entries(defaults[n].effects)) {
        const control = $(`[data-fx="${effect}"][data-channel="${n}"]`);
        if (control) { control.value = value; applyEffect(control); }
      }
    }
    refreshChannelGains(); masterOutputGain(); notify('Semua level dan efek dikembalikan ke pengaturan awal.');
  });

  $$('.channel-fader').forEach(input => input.addEventListener('input', () => applyLevel(Number(input.dataset.channel), input.value)));
  $$('[data-pan]').forEach(input => input.addEventListener('input', () => updatePan(input)));
  $$('[data-fx]').forEach(input => input.addEventListener('input', () => applyEffect(input)));

  $$('.mix-toggle').forEach(button => button.addEventListener('click', () => {
    const n = Number(button.dataset.channel), graph = channels.get(n);
    button.classList.toggle('active');
    if (n === 5) masterOutputGain();
    else if (graph && button.dataset.toggle === 'mute') { graph.mute = button.classList.contains('active'); refreshChannelGains(); }
    else if (graph) { graph.solo = button.classList.contains('active'); refreshChannelGains(); }
  }));

  $$('[data-action="mic"]').forEach(button => button.addEventListener('click', () => connectMic(Number(button.dataset.channel))));

  const loadYoutubeBtn = $('#loadYoutube');
  if (loadYoutubeBtn) loadYoutubeBtn.addEventListener('click', loadYoutube);

  const youtubeUrlInput = $('#youtubeUrl');
  if (youtubeUrlInput) youtubeUrlInput.addEventListener('keydown', event => { if (event.key === 'Enter') loadYoutube(); });

  const captureTabBtn = $('#captureTab');
  if (captureTabBtn) captureTabBtn.addEventListener('click', captureTab);

  const audioFileEl = $('#audioFile');
  if (audioFileEl) {
    audioFileEl.addEventListener('change', event => {
      const file = event.target.files?.[0]; if (!file || !player) return;
      if (playerUrl) URL.revokeObjectURL(playerUrl);
      playerUrl = URL.createObjectURL(file); player.src = playerUrl; player.load();
      const fileNameEl = $('#fileName');
      const playerStateEl = $('#playerState');
      const playerProgressEl = $('#playerProgress');
      if (fileNameEl) fileNameEl.textContent = file.name;
      if (playerStateEl) playerStateEl.textContent = 'FILE LOADED';
      if (playerProgressEl) playerProgressEl.style.width = '0%';
      notify(`${file.name} berhasil dimuat ke player.`);
    });
  }

  const playPlayerBtn = $('#playPlayer');
  if (playPlayerBtn && player) {
    playPlayerBtn.addEventListener('click', async () => {
      if (!player.src) { notify('Pilih file audio terlebih dahulu.'); const audioFile = $('#audioFile'); if (audioFile) audioFile.click(); return; }
      if (!context) await startAudio();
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
      } catch (_) { notify('Audio tidak dapat diputar. Periksa format file.'); }
    });
  }

  const stopPlayerBtn = $('#stopPlayer');
  if (stopPlayerBtn) stopPlayerBtn.addEventListener('click', stopPlayer);

  if (player) {
    player.addEventListener('timeupdate', () => {
      const playerProgress = $('#playerProgress');
      const currentTime = $('#currentTime');
      if (playerProgress) playerProgress.style.width = `${player.duration ? player.currentTime / player.duration * 100 : 0}%`;
      if (currentTime) currentTime.textContent = timeText(player.currentTime);
    });
    player.addEventListener('loadedmetadata', () => {
      const durationEl = $('#duration');
      if (durationEl) durationEl.textContent = timeText(player.duration);
    });
    player.addEventListener('ended', () => {
      const playPlayer = $('#playPlayer');
      const playerState = $('#playerState');
      if (playPlayer) playPlayer.textContent = '▶';
      if (playerState) playerState.textContent = 'PLAYBACK COMPLETE';
    });
  }

  for (let n = 1; n <= 5; n++) {
    const faderInput = $(`.channel-fader[data-channel="${n}"]`);
    if (faderInput) setFader(n, faderInput.value);
  }
  $$('[data-fx]').forEach(applyEffect);

  // Pengatur Tinggi Konsol Mixer Dinamis (Tombol ▲ dan ▼)
  const consoleElement = $('.console');
  const expandBtn = $('#expandConsole');
  const shrinkBtn = $('#shrinkConsole');
  let currentScaleHeight = 100;

  if (expandBtn && shrinkBtn && consoleElement) {
    expandBtn.addEventListener('click', () => {
      if (currentScaleHeight < 120) {
        currentScaleHeight += 5;
        consoleElement.style.flex = '0 0 auto';
        consoleElement.style.height = `${currentScaleHeight}vh`;
        document.body.style.overflowY = 'auto';
      }
    });

    shrinkBtn.addEventListener('click', () => {
      if (currentScaleHeight > 65) {
        currentScaleHeight -= 5;
        consoleElement.style.flex = '0 0 auto';
        consoleElement.style.height = `${currentScaleHeight}vh`;
        if (currentScaleHeight <= 85) document.body.style.overflowY = 'hidden';
      }
    });
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') updateEngine(); });
  window.addEventListener('pagehide', () => {
    for (const graph of channels.values()) graph.sources?.forEach(item => item.stream.getTracks().forEach(track => track.stop()));
    if (tabStream) tabStream.getTracks().forEach(track => track.stop());
    if (playerUrl) URL.revokeObjectURL(playerUrl);
  });
})();
// Di dalam app.js (Logika penanganan Channel 3 / YouTube Capture)
const captureTabBtn = document.getElementById('captureTab');
const youtubeNote = document.getElementById('youtubeNote');

if (captureTabBtn) {
  captureTabBtn.addEventListener('click', async () => {
    try {
      // Meminta izin sistem untuk merekam audio tab/layar (Audio Routing Loopback)
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true
      });

      if (audioContext && audioContext.state === 'suspended') {
        await audioContext.resume();
      }

      // Membuat source node dari stream audio tangkapan layar/tab
      const sourceNode = audioContext.createMediaStreamSource(stream);
      
      // Hubungkan ke gain node / fader Channel 3 yang sudah ada di app.js Anda
      if (channels[3] && channels[3].gainNode) {
        sourceNode.connect(channels[3].gainNode);
        youtubeNote.textContent = "Audio YouTube berhasil terhubung ke Channel 3!";
        youtubeNote.style.color = "#00ffcc";
      }
    } catch (err) {
      console.error("Gagal melakukan capture audio:", err);
      youtubeNote.textContent = "Gagal menangkap audio. Pastikan izin audio dicentang.";
      youtubeNote.style.color = "#ff4444";
    }
  });
}
// Logika Pencarian YouTube langsung di Channel 3
const searchBtn = document.getElementById('searchYoutubeBtn');
const searchInput = document.getElementById('youtubeSearch');
const bgFrame = document.getElementById('bgYoutubeFrame');

if (searchBtn && searchInput && bgFrame) {
  searchBtn.addEventListener('click', () => {
    const query = searchInput.value.trim();
    if (query) {
      // Mengarahkan iframe latar belakang ke halaman hasil pencarian mobile YouTube
      bgFrame.src = `https://m.youtube.com/results?search_query=${encodeURIComponent(query)}`;
      const note = document.getElementById('youtubeNote');
      if (note) {
        note.textContent = `Menampilkan hasil pencarian: "${query}"`;
        note.style.color = "#00ffcc";
      }
    }
  });
}
