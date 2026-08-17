// Apollo — Live Coach.
// Listens to the mic and gives real-time feedback on pitch, timing, and
// dynamics, then narrates teacher-style tips. Monophonic focus (single notes /
// scales / riffs / voice). Everything stays local — audio never leaves here.

(function () {
  const $ = (id) => document.getElementById(id);
  const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  let audioCtx = null;
  let analyser = null;
  let micStream = null;
  let buf = null;
  let running = false;
  let rafId = null;

  // metronome
  let metroEnabled = false;
  let tempo = 90;
  let nextBeatTime = 0;
  let metroTimer = null;
  let beatTimes = [];

  // onset / analysis buffers
  let prevLevel = 0;
  let lastOnset = 0;
  const recentCents = [];
  const recentOffsets = [];
  const recentLevels = [];
  let frame = 0;
  let coachTimer = null;
  let lastMsg = "";

  // ---- pitch detection (autocorrelation, ACF2+) ----
  function autoCorrelate(b, sr) {
    let SIZE = b.length, rms = 0;
    for (let i = 0; i < SIZE; i++) rms += b[i] * b[i];
    rms = Math.sqrt(rms / SIZE);
    if (rms < 0.01) return { freq: -1, rms };
    let r1 = 0, r2 = SIZE - 1;
    const thres = 0.2;
    for (let i = 0; i < SIZE / 2; i++) if (Math.abs(b[i]) < thres) { r1 = i; break; }
    for (let i = 1; i < SIZE / 2; i++) if (Math.abs(b[SIZE - i]) < thres) { r2 = SIZE - i; break; }
    const s = b.slice(r1, r2);
    SIZE = s.length;
    const c = new Array(SIZE).fill(0);
    for (let i = 0; i < SIZE; i++) for (let j = 0; j < SIZE - i; j++) c[i] += s[j] * s[j + i];
    let d = 0; while (c[d] > c[d + 1]) d++;
    let maxval = -1, maxpos = -1;
    for (let i = d; i < SIZE; i++) if (c[i] > maxval) { maxval = c[i]; maxpos = i; }
    let T0 = maxpos;
    const x1 = c[T0 - 1] || 0, x2 = c[T0] || 0, x3 = c[T0 + 1] || 0;
    const a = (x1 + x3 - 2 * x2) / 2, bb = (x3 - x1) / 2;
    if (a) T0 = T0 - bb / (2 * a);
    return { freq: sr / T0, rms };
  }

  function noteFromFreq(freq) {
    const midi = Math.round(12 * Math.log2(freq / 440) + 69);
    const ref = 440 * Math.pow(2, (midi - 69) / 12);
    const cents = Math.floor(1200 * Math.log2(freq / ref));
    return { name: NOTES[(midi % 12 + 12) % 12], octave: Math.floor(midi / 12) - 1, cents };
  }

  // ---- metronome ----
  function scheduleClick(time) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = 1100;
    o.connect(g); g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(0.4, time + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    o.start(time); o.stop(time + 0.06);
    beatTimes.push(time);
    if (beatTimes.length > 24) beatTimes.shift();
  }
  function metroScheduler() {
    if (!metroEnabled || !audioCtx) return;
    while (nextBeatTime < audioCtx.currentTime + 0.12) {
      scheduleClick(nextBeatTime);
      nextBeatTime += 60 / tempo;
    }
  }

  // ---- main analysis loop ----
  function loop() {
    if (!running) return;
    rafId = requestAnimationFrame(loop);
    frame++;

    analyser.getFloatTimeDomainData(buf);
    // level
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const level = Math.sqrt(sum / buf.length);
    updateLevel(level);

    // onset detection (rising edge above threshold)
    const onsetThresh = 0.04;
    const now = audioCtx.currentTime;
    if (level > onsetThresh && prevLevel <= onsetThresh && now - lastOnset > 0.12) {
      lastOnset = now;
      registerOnset(now);
    }
    prevLevel = level;

    // pitch — throttle to every 3rd frame (it's O(n^2))
    if (frame % 3 === 0) {
      const { freq } = autoCorrelate(buf, audioCtx.sampleRate);
      if (freq > 0 && freq < 2000) {
        const n = noteFromFreq(freq);
        updateTuner(n);
        recentCents.push(n.cents);
        if (recentCents.length > 40) recentCents.shift();
      } else {
        updateTuner(null);
      }
    }

    if (level > 0.01) { recentLevels.push(level); if (recentLevels.length > 120) recentLevels.shift(); }
  }

  function registerOnset(t) {
    if (!metroEnabled || beatTimes.length === 0) return;
    // nearest scheduled beat
    let nearest = beatTimes[0], best = Infinity;
    for (const bt of beatTimes) {
      const d = Math.abs(t - bt);
      if (d < best) { best = d; nearest = bt; }
    }
    const offsetMs = (t - nearest) * 1000; // + = late/drag, - = early/rush
    // ignore if closer to a non-scheduled midpoint (best > half beat)
    if (best > (60 / tempo) * 0.5) return;
    recentOffsets.push(offsetMs);
    if (recentOffsets.length > 16) recentOffsets.shift();
    updateTiming(offsetMs);
  }

  // ---- UI updates ----
  function updateLevel(level) {
    const pct = Math.min(100, level * 400);
    $("levelFill").style.width = pct + "%";
    $("levelRead").textContent =
      level < 0.01 ? "silent" : level < 0.05 ? "quiet" : level < 0.25 ? "good" : "loud";
  }
  function updateTuner(n) {
    if (!n) { $("centsRead").textContent = "no signal"; $("centsNeedle").style.left = "50%"; return; }
    $("noteName").textContent = n.name + n.octave;
    const clamped = Math.max(-50, Math.min(50, n.cents));
    $("centsNeedle").style.left = (50 + clamped) + "%";
    const inTune = Math.abs(n.cents) <= 5;
    $("centsNeedle").classList.toggle("in-tune", inTune);
    $("centsRead").textContent = inTune ? "in tune ✓" :
      (n.cents > 0 ? `+${n.cents}¢ sharp` : `${n.cents}¢ flat`);
  }
  function updateTiming(offsetMs) {
    const v = $("timingVerdict"), s = $("timingSub");
    const a = Math.abs(offsetMs);
    if (a <= 25) { v.textContent = "On time ✓"; v.className = "timing-verdict good"; }
    else if (offsetMs < 0) { v.textContent = "Rushing"; v.className = "timing-verdict warn"; }
    else { v.textContent = "Dragging"; v.className = "timing-verdict warn"; }
    s.textContent = `${offsetMs > 0 ? "+" : ""}${offsetMs.toFixed(0)} ms vs the click`;
  }

  // ---- the coaching brain ----
  function feed(msg, tone) {
    if (msg === lastMsg) return;
    lastMsg = msg;
    const el = document.createElement("div");
    el.className = "feed-msg" + (tone ? " " + tone : "");
    el.textContent = msg;
    const f = $("coachFeed");
    f.prepend(el);
    while (f.children.length > 12) f.removeChild(f.lastChild);
  }
  function avg(arr) { return arr.reduce((a, b) => a + b, 0) / (arr.length || 1); }
  function stdev(arr) { const m = avg(arr); return Math.sqrt(avg(arr.map((x) => (x - m) ** 2))); }

  function coachTick() {
    if (!running) return;
    // Not enough sound?
    if (recentLevels.length < 5) {
      feed("Play something — a scale or a riff — and I'll listen. 🎧", "muted");
      return;
    }
    // Timing feedback takes priority when the metronome is on.
    if (metroEnabled && recentOffsets.length >= 4) {
      const m = avg(recentOffsets), sd = stdev(recentOffsets);
      if (sd > 45) feed("Your timing is scattered — slow the tempo down and focus on locking each note to the click.", "warn");
      else if (m < -25) feed(`You're consistently ~${Math.abs(m).toFixed(0)} ms ahead. You're rushing — breathe and lay back into the beat.`, "warn");
      else if (m > 25) feed(`About ~${m.toFixed(0)} ms behind the click. You're dragging — lift the tempo a touch and stay on top.`, "warn");
      else feed("Timing's locked in — right on the click. Nice. 🔒", "good");
      return;
    }
    // Otherwise, pitch/tuning feedback.
    if (recentCents.length >= 6) {
      const m = avg(recentCents), sd = stdev(recentCents);
      if (sd > 25) feed("Your pitch is wobbling — hold each note steady and really listen to it settle.", "warn");
      else if (m > 12) feed("You're playing consistently sharp — ease off / tune down a hair.", "warn");
      else if (m < -12) feed("Running a bit flat — push the pitch up slightly (or tune up).", "warn");
      else feed("Intonation's clean — you're right in the pocket. 🎯", "good");
      return;
    }
    // Dynamics fallback.
    const lv = avg(recentLevels);
    if (lv < 0.03) feed("A little timid — commit and play out a bit more.", "muted");
    else feed("Sounding steady. Keep it going. 👍", "good");
  }

  // ---- start / stop ----
  async function start() {
    const deviceId = $("inputDevice").value;
    const audioConstraints = {
      echoCancellation: false, noiseSuppression: false, autoGainControl: false,
    };
    if (deviceId) audioConstraints.deviceId = { exact: deviceId };
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } catch (e) {
      $("micStatus").textContent = "input blocked";
      feed("I couldn't access that input. Check Windows privacy/mic permissions or pick another device.", "warn");
      return;
    }
    populateInputs(); // labels are available now that we have permission
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(micStream);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    buf = new Float32Array(analyser.fftSize);
    src.connect(analyser);

    running = true;
    $("micStatus").textContent = "listening…";
    $("micStatus").classList.add("live");
    $("micBtn").textContent = "■ Stop";
    nextBeatTime = audioCtx.currentTime + 0.1;
    if (metroEnabled) metroTimer = setInterval(metroScheduler, 25);
    coachTimer = setInterval(coachTick, 2200);
    loop();
    feed("Listening. Play a scale or a riff — I've got you. 🎧", "muted");
  }

  function stop() {
    running = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (coachTimer) clearInterval(coachTimer);
    if (metroTimer) clearInterval(metroTimer);
    metroTimer = null;
    if (micStream) micStream.getTracks().forEach((t) => t.stop());
    if (audioCtx) audioCtx.close();
    audioCtx = null; micStream = null; analyser = null;
    beatTimes = []; recentCents.length = 0; recentOffsets.length = 0; recentLevels.length = 0;
    $("micStatus").textContent = "mic off";
    $("micStatus").classList.remove("live");
    $("micBtn").textContent = "🎙 Start listening";
    $("noteName").textContent = "—";
    $("centsRead").textContent = "no signal";
    $("timingVerdict").textContent = "—";
  }

  // ---- input device selection (mics + plugged-in audio interfaces) ----
  async function populateInputs() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === "audioinput");
      const sel = $("inputDevice");
      const prev = sel.value;
      sel.innerHTML = `<option value="">Default input</option>` +
        inputs.map((d, i) =>
          `<option value="${d.deviceId}">${d.label || ("Input " + (i + 1))}</option>`).join("");
      if (prev && inputs.some((d) => d.deviceId === prev)) sel.value = prev;
    } catch { /* enumerate can fail before permission; ignore */ }
  }
  if (navigator.mediaDevices) {
    navigator.mediaDevices.addEventListener?.("devicechange", populateInputs);
    populateInputs(); // initial (labels may be blank until first permission grant)
  }

  // ---- controls ----
  $("micBtn").addEventListener("click", () => (running ? stop() : start()));
  $("inputDevice").addEventListener("change", () => { if (running) { stop(); start(); } });
  $("metroOn").addEventListener("change", (e) => {
    metroEnabled = e.target.checked;
    if (running && metroEnabled && !metroTimer) {
      nextBeatTime = audioCtx.currentTime + 0.1;
      metroTimer = setInterval(metroScheduler, 25);
    } else if (!metroEnabled && metroTimer) {
      clearInterval(metroTimer); metroTimer = null; beatTimes = [];
    }
  });
  $("metroTempo").addEventListener("input", (e) => {
    tempo = +e.target.value;
    $("metroVal").textContent = tempo;
  });

  // Called from a lesson drill's "Practice with Coach" button.
  function applyDrill({ title, drill, tempo: bpm }) {
    const banner = $("coachDrill");
    banner.style.display = "block";
    banner.innerHTML = `<div class="drill-now"><b>Now practicing:</b> ${title}</div>
      <div class="drill-text">${drill}</div>`;
    if (bpm) {
      tempo = bpm;
      $("metroTempo").value = bpm;
      $("metroVal").textContent = bpm;
      $("metroOn").checked = true;
      metroEnabled = true;
    }
    if (!running) {
      start();
    } else if (metroEnabled && !metroTimer) {
      nextBeatTime = audioCtx.currentTime + 0.1;
      metroTimer = setInterval(metroScheduler, 25);
    }
    feed(`Loaded drill: ${title}. ${bpm ? "Metronome set to " + bpm + " bpm. " : ""}Play when ready. 🎧`, "muted");
  }

  window.Coach = {
    stopIfRunning: () => { if (running) stop(); },
    applyDrill,
  };
})();
