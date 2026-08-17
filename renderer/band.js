// Apollo — Jam. A generative Web Audio band.
//  • "Follow me": listens to your playing, locks the band to your tempo & root.
//  • "Join the band": plays a groove/progression in a chosen style/key/tempo.
// Drums, bass and chords are synthesized. All local.

(function () {
  const $ = (id) => document.getElementById(id);
  const D = window.DSP;

  const QUAL = { maj: [0, 4, 7], min: [0, 3, 7], dom7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10] };
  const ALL16 = Array.from({ length: 16 }, (_, i) => i);

  // 16-step (16th-note) patterns per bar. prog = one chord [rootOffset, quality] per bar.
  const STYLES = {
    rock:  { tempo: 110, swing: 0,   kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14],
             prog: [[0, "maj"], [5, "maj"], [7, "maj"], [5, "maj"]] },
    pop:   { tempo: 100, swing: 0,   kick: [0, 6, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14],
             prog: [[0, "maj"], [7, "maj"], [9, "min"], [5, "maj"]] },
    funk:  { tempo: 102, swing: 0.12, kick: [0, 3, 6, 10], snare: [4, 12], hat: ALL16,
             prog: [[0, "min7"]] },
    blues: { tempo: 92,  swing: 0.33, kick: [0, 8], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14],
             prog: [[0,"dom7"],[0,"dom7"],[0,"dom7"],[0,"dom7"],[5,"dom7"],[5,"dom7"],
                    [0,"dom7"],[0,"dom7"],[7,"dom7"],[5,"dom7"],[0,"dom7"],[7,"dom7"]] },
    jazz:  { tempo: 130, swing: 0.33, kick: [0], snare: [4, 12], hat: [2, 6, 10, 14],
             prog: [[2, "min7"], [7, "dom7"], [0, "maj7"], [9, "min7"]] },
    latin: { tempo: 118, swing: 0,   kick: [0, 6, 8, 14], snare: [3, 10], hat: [0, 2, 4, 6, 8, 10, 12, 14],
             prog: [[0, "min7"], [5, "min7"], [7, "dom7"], [0, "min7"]] },
    metal: { tempo: 160, swing: 0,   kick: ALL16, snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14],
             prog: [[0, "min"], [8, "maj"], [10, "maj"], [0, "min"]] },
  };

  let ctx = null, running = false, timer = null;
  let tempo = 110, styleKey = "rock", keyRoot = 0, mode = "me"; // "me" | "band"
  let step = 0, bar = 0, nextTime = 0;
  let noiseBuf = null;
  const mute = { drums: false, bass: false, chords: false };

  // follow-me analysis
  let stream = null, analyser = null, abuf = null, raf = null, detectTimer = null;
  let prevLevel = 0, lastOnset = 0;
  let onsets = [], pitchClasses = [];

  // ---- synth voices ----
  function ensureNoise() {
    if (noiseBuf) return;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  function kick(t) {
    if (mute.drums) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    g.gain.setValueAtTime(0.9, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(g); g.connect(ctx.destination);
    o.start(t); o.stop(t + 0.2);
  }
  function snare(t) {
    if (mute.drums) return;
    ensureNoise();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1500;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
    n.connect(hp); hp.connect(g); g.connect(ctx.destination);
    n.start(t); n.stop(t + 0.16);
  }
  function hat(t) {
    if (mute.drums) return;
    ensureNoise();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 7000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    n.connect(hp); hp.connect(g); g.connect(ctx.destination);
    n.start(t); n.stop(t + 0.05);
  }
  function bassNote(t, midi, dur) {
    if (mute.bass) return;
    const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = "sawtooth"; o.frequency.value = D.freqOfMidi(midi);
    lp.type = "lowpass"; lp.frequency.value = 500;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(lp); lp.connect(g); g.connect(ctx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function chordStab(t, midis, dur) {
    if (mute.chords) return;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    g.connect(ctx.destination);
    for (const m of midis) {
      const o = ctx.createOscillator();
      o.type = "triangle"; o.frequency.value = D.freqOfMidi(m);
      o.connect(g); o.start(t); o.stop(t + dur + 0.02);
    }
  }

  function chordForBar(b) {
    const prog = STYLES[styleKey].prog;
    const [off, qual] = prog[b % prog.length];
    const rootPc = (keyRoot + off) % 12;
    return { rootPc, qual };
  }

  // ---- scheduler ----
  function scheduleStep(stepIdx, t) {
    const st = STYLES[styleKey];
    if (st.kick.includes(stepIdx)) kick(t);
    if (st.snare.includes(stepIdx)) snare(t);
    if (st.hat.includes(stepIdx)) hat(t);

    const stepDur = (60 / tempo) / 4;
    const { rootPc, qual } = chordForBar(bar);

    // bass on every quarter note (steps 0,4,8,12)
    if (stepIdx % 4 === 0) {
      const fifth = stepIdx % 8 === 4; // alternate root / fifth
      const midi = 36 + rootPc + (fifth ? 7 : 0);
      bassNote(t, midi, stepDur * 3.5);
    }
    // chord stabs on beats 1 and 3
    if (stepIdx === 0 || stepIdx === 8) {
      const midis = QUAL[qual].map((iv) => 60 + rootPc + iv);
      chordStab(t, midis, stepDur * 6);
    }
  }

  function scheduler() {
    if (!running) return;
    const stepDur = (60 / tempo) / 4;
    while (nextTime < ctx.currentTime + 0.12) {
      const swing = STYLES[styleKey].swing;
      const swungOffset = (step % 2 === 1) ? swing * stepDur : 0;
      scheduleStep(step, nextTime + swungOffset);
      nextTime += stepDur;
      step++;
      if (step >= 16) { step = 0; bar++; }
    }
  }

  // ---- follow-me: derive tempo + root from the mic ----
  async function startMic() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch { return false; }
    const src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
    abuf = new Float32Array(analyser.fftSize);
    src.connect(analyser);
    micLoop();
    detectTimer = setInterval(analyze, 1500);
    return true;
  }
  let mf = 0;
  function micLoop() {
    if (!running || !analyser) return;
    raf = requestAnimationFrame(micLoop);
    analyser.getFloatTimeDomainData(abuf);
    let sum = 0; for (let i = 0; i < abuf.length; i++) sum += abuf[i] * abuf[i];
    const level = Math.sqrt(sum / abuf.length);
    const now = ctx.currentTime;
    if (level > 0.04 && prevLevel <= 0.04 && now - lastOnset > 0.1) {
      lastOnset = now; onsets.push(now); if (onsets.length > 12) onsets.shift();
    }
    prevLevel = level;
    if ((mf++ % 3) === 0) {
      const { freq } = D.autoCorrelate(abuf, ctx.sampleRate);
      if (freq > 0 && freq < 2000) {
        pitchClasses.push(D.midiFromFreq(freq) % 12);
        if (pitchClasses.length > 60) pitchClasses.shift();
      }
    }
  }
  function analyze() {
    // tempo from median inter-onset interval
    if (onsets.length >= 4) {
      const diffs = [];
      for (let i = 1; i < onsets.length; i++) diffs.push(onsets[i] - onsets[i - 1]);
      diffs.sort((a, b) => a - b);
      let med = diffs[Math.floor(diffs.length / 2)];
      let bpm = 60 / med;
      while (bpm > 200) bpm /= 2;
      while (bpm < 55) bpm *= 2;
      tempo = Math.round(tempo * 0.5 + bpm * 0.5); // smooth
    }
    // root from most common pitch class
    if (pitchClasses.length >= 8) {
      const counts = new Array(12).fill(0);
      pitchClasses.forEach((pc) => counts[((pc % 12) + 12) % 12]++);
      keyRoot = counts.indexOf(Math.max(...counts));
    }
    reflectDetect();
  }
  function reflectDetect() {
    $("jamTempoVal").textContent = tempo;
    $("jamTempo").value = Math.max(50, Math.min(200, tempo));
    if (mode === "me") {
      $("jamDetect").innerHTML =
        `<span class="detect-tag">detected tempo <b>${tempo} bpm</b></span>
         <span class="detect-tag">root <b>${D.NOTES[keyRoot]}</b></span>`;
    }
  }

  // ---- start / stop ----
  async function start() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    running = true;
    step = 0; bar = 0; nextTime = ctx.currentTime + 0.15;
    onsets = []; pitchClasses = [];
    $("jamBtn").textContent = "■ Stop the band";
    $("jamStatus").textContent = "playing…"; $("jamStatus").classList.add("live");
    if (mode === "me") {
      const ok = await startMic();
      $("jamDetect").innerHTML = ok
        ? `<span class="detect-tag">listening — start playing and I'll lock in…</span>`
        : `<span class="detect-tag warn">mic unavailable — switch to “I join the band”.</span>`;
    } else {
      $("jamDetect").innerHTML = `<span class="detect-tag">${STYLES[styleKey].tempo ? "" : ""}groove in ${D.NOTES[keyRoot]} · ${styleKey}</span>`;
    }
    timer = setInterval(scheduler, 25);
  }
  function stop() {
    running = false;
    if (timer) clearInterval(timer); timer = null;
    if (raf) cancelAnimationFrame(raf);
    if (detectTimer) clearInterval(detectTimer); detectTimer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    ctx = stream = analyser = null; noiseBuf = null;
    $("jamBtn").textContent = "▶ Start the band";
    $("jamStatus").textContent = "stopped"; $("jamStatus").classList.remove("live");
  }

  // ---- controls ----
  function setMode(m) {
    mode = m;
    $("jamFollowMe").classList.toggle("active", m === "me");
    $("jamFollowBand").classList.toggle("active", m === "band");
    // in follow-me, tempo is auto; in join-band, you set it
    $("jamTempo").disabled = (m === "me");
    $("jamDetect").innerHTML = m === "me"
      ? `<span class="detect-tag">the band will follow your tempo &amp; root</span>`
      : `<span class="detect-tag">set style, key &amp; tempo, then play along</span>`;
    if (running) { stop(); }
  }
  $("jamFollowMe").addEventListener("click", () => setMode("me"));
  $("jamFollowBand").addEventListener("click", () => setMode("band"));
  $("jamStyle").addEventListener("change", (e) => {
    styleKey = e.target.value;
    if (mode === "band") { tempo = STYLES[styleKey].tempo; $("jamTempo").value = tempo; $("jamTempoVal").textContent = tempo; }
  });
  $("jamTempo").addEventListener("input", (e) => { tempo = +e.target.value; $("jamTempoVal").textContent = tempo; });
  $("jamKey").addEventListener("change", (e) => { keyRoot = +e.target.value; });
  $("muteDrums").addEventListener("change", (e) => (mute.drums = e.target.checked));
  $("muteBass").addEventListener("change", (e) => (mute.bass = e.target.checked));
  $("muteChords").addEventListener("change", (e) => (mute.chords = e.target.checked));
  $("jamBtn").addEventListener("click", () => (running ? stop() : start()));

  function build() {
    // populate key dropdown once
    if ($("jamKey").children.length === 0) {
      $("jamKey").innerHTML = D.NOTES.map((n, i) => `<option value="${i}">${n}</option>`).join("");
    }
    setMode("me");
  }

  window.Band = { build, stopIfRunning: () => { if (running) stop(); } };
})();
