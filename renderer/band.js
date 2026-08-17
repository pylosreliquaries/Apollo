// Apollo — Jam. A generative Web Audio band.
//  • "Follow me": listens to your playing, locks the band to your tempo & root.
//  • "Join the band": plays a groove/progression in a chosen style/key/tempo.
// Each style has its OWN sound (distortion, voicing, drum feel), not just a
// different pattern. All local.

(function () {
  const $ = (id) => document.getElementById(id);
  const D = window.DSP;

  const QUAL = { maj: [0, 4, 7], min: [0, 3, 7], dom7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10] };
  const ALL16 = Array.from({ length: 16 }, (_, i) => i);
  const E8 = [0, 2, 4, 6, 8, 10, 12, 14];

  // Per-style: drum pattern (16th grid), swing, chord voice + where chords hit,
  // distortion amounts, and default tempo. `chord`: power|pad|stab|jazz.
  const STYLES = {
    rock:  { tempo: 120, swing: 0,    kick: [0, 8], snare: [4, 12], hat: E8,
             chord: "power", chordHits: [0, 4, 8, 12], dist: 0.28, bassDist: 0.18, kickPunch: 0.14,
             prog: [[0, "maj"], [5, "maj"], [7, "maj"], [5, "maj"]] },
    pop:   { tempo: 104, swing: 0,    kick: [0, 6, 8], snare: [4, 12], hat: E8,
             chord: "pad", chordHits: [0, 8], dist: 0, bassDist: 0, kickPunch: 0.16,
             prog: [[0, "maj"], [7, "maj"], [9, "min"], [5, "maj"]] },
    funk:  { tempo: 100, swing: 0.12, kick: [0, 3, 6, 10], snare: [4, 12], hat: ALL16,
             chord: "stab", chordHits: [2, 6, 10, 14], dist: 0.1, bassDist: 0.1, kickPunch: 0.11,
             prog: [[0, "min7"]] },
    blues: { tempo: 92,  swing: 0.34, kick: [0, 8], snare: [4, 12], hat: E8,
             chord: "stab", chordHits: [0, 8], dist: 0.18, bassDist: 0.12, kickPunch: 0.15,
             prog: [[0,"dom7"],[0,"dom7"],[0,"dom7"],[0,"dom7"],[5,"dom7"],[5,"dom7"],
                    [0,"dom7"],[0,"dom7"],[7,"dom7"],[5,"dom7"],[0,"dom7"],[7,"dom7"]] },
    jazz:  { tempo: 132, swing: 0.34, kick: [0], snare: [4, 12], hat: [2, 6, 10, 14],
             chord: "jazz", chordHits: [0, 6, 11], dist: 0, bassDist: 0, kickPunch: 0.18,
             prog: [[2, "min7"], [7, "dom7"], [0, "maj7"], [9, "min7"]] },
    latin: { tempo: 116, swing: 0,    kick: [0, 6, 8, 14], snare: [3, 10], hat: E8,
             chord: "stab", chordHits: [0, 3, 6, 10], dist: 0, bassDist: 0, kickPunch: 0.13,
             prog: [[0, "min7"], [5, "min7"], [7, "dom7"], [0, "min7"]] },
    metal: { tempo: 168, swing: 0,    kick: ALL16, snare: [4, 12], hat: E8,
             chord: "power", chordHits: E8, dist: 0.75, bassDist: 0.5, kickPunch: 0.08,
             prog: [[0, "min"], [8, "maj"], [10, "maj"], [0, "min"]] },
  };

  // scales for the on-screen "what to play" guide (intervals from root)
  const SCALES = {
    minpent:  [0, 3, 5, 7, 10],
    majpent:  [0, 2, 4, 7, 9],
    blues:    [0, 3, 5, 6, 7, 10],
    natmin:   [0, 2, 3, 5, 7, 8, 10],
    dorian:   [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    harmmin:  [0, 2, 3, 5, 7, 8, 11],
  };

  let ctx = null, master = null, running = false, timer = null;
  let tempo = 120, styleKey = "rock", keyRoot = 0, mode = "me", scaleKey = "minpent";
  let step = 0, bar = 0, nextTime = 0;
  let noiseBuf = null;
  const mute = { drums: false, bass: false, chords: false };
  const curveCache = {};

  // Rocksmith-style dynamics: the band's energy follows how hard/busy you play.
  let intensity = 0.5, tier = 1;

  // follow-me analysis
  let stream = null, analyser = null, abuf = null, raf = null, detectTimer = null;
  let prevLevel = 0, lastOnset = 0, onsets = [], pitchClasses = [];

  // ---- helpers ----
  function distCurve(amount) {
    if (curveCache[amount]) return curveCache[amount];
    const k = amount * 100, n = 8192, c = new Float32Array(n), deg = Math.PI / 180;
    for (let i = 0; i < n; i++) { const x = (i * 2) / n - 1; c[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x)); }
    curveCache[amount] = c;
    return c;
  }
  const out = () => master || ctx.destination; // all voices bus through master
  function ensureNoise() {
    if (noiseBuf) return;
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }

  // ---- energy / scale guide ----
  // The on-screen scale tells you what notes are safe to play over the band.
  function renderScale() {
    const el = $("jamScaleNotes");
    if (!el) return;
    const ivs = SCALES[scaleKey] || SCALES.minpent;
    el.textContent = ivs.map((iv) => D.NOTES[(keyRoot + iv) % 12]).join("  ");
  }
  // Rocksmith idea: the harder/busier you play, the bigger the band gets.
  // tier 0 = laid back, 1 = the groove, 2 = full send.
  function setIntensity(v) {
    intensity = Math.max(0, Math.min(1, v));
    tier = intensity < 0.34 ? 0 : intensity < 0.68 ? 1 : 2;
    const fill = $("jamIntensity");
    if (fill) fill.style.width = Math.round(intensity * 100) + "%";
  }
  // hat density scales with energy so the kit opens up when you dig in
  function hatsFor(st) {
    if (mute.drums) return [];
    if (tier <= 0) return [0, 4, 8, 12];
    if (tier >= 2) return ALL16;
    return st.hat;
  }
  const energyGain = () => 0.82 + tier * 0.17; // 0.82 / 0.99 / 1.16 by tier

  // ---- drum voices ----
  function kick(t, punch) {
    if (mute.drums) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(180, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.07);
    g.gain.setValueAtTime(1.0, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (punch || 0.14));
    o.connect(g); g.connect(out());
    o.start(t); o.stop(t + (punch || 0.14) + 0.02);
  }
  function snare(t) {
    if (mute.drums) return;
    ensureNoise();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.6, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    n.connect(hp); hp.connect(g); g.connect(out());
    n.start(t); n.stop(t + 0.15);
  }
  function hat(t) {
    if (mute.drums) return;
    ensureNoise();
    const n = ctx.createBufferSource(); n.buffer = noiseBuf;
    const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 8000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
    n.connect(hp); hp.connect(g); g.connect(out());
    n.start(t); n.stop(t + 0.04);
  }

  // ---- pitched voices ----
  function bassNote(t, midi, dur, dist) {
    if (mute.bass) return;
    const o = ctx.createOscillator(), g = ctx.createGain(), lp = ctx.createBiquadFilter();
    o.type = "sawtooth"; o.frequency.value = D.freqOfMidi(midi);
    lp.type = "lowpass"; lp.frequency.value = dist ? 900 : 500;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.45, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(lp); lp.connect(g);
    if (dist) { const ws = ctx.createWaveShaper(); ws.curve = distCurve(dist); const pg = ctx.createGain(); pg.gain.value = 0.5; g.connect(ws); ws.connect(pg); pg.connect(out()); }
    else g.connect(out());
    o.start(t); o.stop(t + dur + 0.02);
  }
  function chordVoice(t, midis, dur, st) {
    if (mute.chords) return;
    const g = ctx.createGain();
    const peak = st.chord === "pad" ? 0.10 : st.chord === "power" ? 0.20 : 0.15;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    if (st.dist) {
      const ws = ctx.createWaveShaper(); ws.curve = distCurve(st.dist); ws.oversample = "2x";
      const pg = ctx.createGain(); pg.gain.value = 0.45;
      g.connect(ws); ws.connect(pg); pg.connect(out());
    } else g.connect(out());
    const type = st.chord === "pad" ? "triangle" : st.chord === "jazz" ? "sine" : "sawtooth";
    for (const m of midis) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = D.freqOfMidi(m);
      o.connect(g); o.start(t); o.stop(t + dur + 0.02);
    }
  }

  function chordForBar(b) {
    const prog = STYLES[styleKey].prog;
    const [off, qual] = prog[b % prog.length];
    return { rootPc: (keyRoot + off) % 12, qual };
  }
  function chordMidis(rootPc, qual, st) {
    if (st.chord === "power") { const base = 40 + rootPc; return [base, base + 7, base + 12]; } // root-5-octave
    return QUAL[qual].map((iv) => 60 + rootPc + iv);
  }

  // ---- scheduler ----
  function scheduleStep(stepIdx, t) {
    const st = STYLES[styleKey];
    if (st.kick.includes(stepIdx)) kick(t, st.kickPunch);
    if (st.snare.includes(stepIdx)) snare(t);
    if (hatsFor(st).includes(stepIdx)) hat(t);
    // full send: ghost-snare backbeat lead-in for extra push
    if (tier >= 2 && (stepIdx === 7 || stepIdx === 15)) snare(t);

    const stepDur = (60 / tempo) / 4;
    const { rootPc, qual } = chordForBar(bar);

    // bass on quarter notes, alternating root / fifth
    if (stepIdx % 4 === 0) {
      const fifth = stepIdx % 8 === 4;
      bassNote(t, 36 + rootPc + (fifth ? 7 : 0), stepDur * 3.5, st.bassDist);
    }
    // chords per the style's hit pattern
    if (st.chordHits.includes(stepIdx)) {
      const chuggy = st.chord === "power" && st.chordHits.length > 3;
      const dur = st.chord === "pad" ? stepDur * 6 : chuggy ? stepDur * 1.3 : stepDur * 3;
      chordVoice(t, chordMidis(rootPc, qual, st), dur, st);
    }
  }

  function scheduler() {
    if (!running) return;
    const st = STYLES[styleKey];
    const stepDur = (60 / tempo) / 4;
    if (master) master.gain.setTargetAtTime(energyGain(), ctx.currentTime, 0.2);
    while (nextTime < ctx.currentTime + 0.12) {
      const swungOffset = (step % 2 === 1) ? st.swing * stepDur : 0;
      scheduleStep(step, nextTime + swungOffset);
      nextTime += stepDur;
      step++;
      if (step >= 16) { step = 0; bar++; }
    }
  }

  // ---- follow-me detection ----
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
    // energy follows loudness: dig in and the band grows; back off and it settles
    const target = Math.min(1, level * 6);
    setIntensity(intensity + (target - intensity) * (target > intensity ? 0.06 : 0.02));
    if ((mf++ % 3) === 0) {
      const { freq } = D.autoCorrelate(abuf, ctx.sampleRate);
      if (freq > 0 && freq < 2000) { pitchClasses.push(D.midiFromFreq(freq) % 12); if (pitchClasses.length > 60) pitchClasses.shift(); }
    }
  }
  function analyze() {
    if (onsets.length >= 4) {
      const diffs = [];
      for (let i = 1; i < onsets.length; i++) diffs.push(onsets[i] - onsets[i - 1]);
      diffs.sort((a, b) => a - b);
      let bpm = 60 / diffs[Math.floor(diffs.length / 2)];
      while (bpm > 200) bpm /= 2;
      while (bpm < 55) bpm *= 2;
      tempo = Math.round(tempo * 0.5 + bpm * 0.5);
    }
    if (pitchClasses.length >= 8) {
      const counts = new Array(12).fill(0);
      pitchClasses.forEach((pc) => counts[((pc % 12) + 12) % 12]++);
      keyRoot = counts.indexOf(Math.max(...counts));
      renderScale();
    }
    reflectDetect();
  }
  function reflectDetect() {
    $("jamTempoVal").textContent = tempo;
    $("jamTempo").value = Math.max(50, Math.min(200, tempo));
    if (mode === "me")
      $("jamDetect").innerHTML =
        `<span class="detect-tag">detected tempo <b>${tempo} bpm</b></span>
         <span class="detect-tag">root <b>${D.NOTES[keyRoot]}</b></span>
         <span class="detect-tag">${styleKey}</span>`;
  }

  // ---- start / stop ----
  async function start() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = energyGain(); master.connect(ctx.destination);
    running = true;
    tempo = STYLES[styleKey].tempo;          // seed with the style's tempo
    $("jamTempo").value = Math.min(200, tempo); $("jamTempoVal").textContent = tempo;
    step = 0; bar = 0; nextTime = ctx.currentTime + 0.15;
    onsets = []; pitchClasses = [];
    // "join the band" has no mic → hold a steady mid-energy groove
    setIntensity(mode === "me" ? 0.35 : 0.5);
    $("jamBtn").textContent = "■ Stop the band";
    $("jamStatus").textContent = "playing…"; $("jamStatus").classList.add("live");
    if (mode === "me") {
      const ok = await startMic();
      $("jamDetect").innerHTML = ok
        ? `<span class="detect-tag">listening — play a few notes and I'll lock to your tempo &amp; key…</span>`
        : `<span class="detect-tag warn">mic unavailable — use “I join the band”.</span>`;
    } else {
      $("jamDetect").innerHTML = `<span class="detect-tag">${styleKey} in ${D.NOTES[keyRoot]} · ${tempo} bpm — play along!</span>`;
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
    ctx = master = stream = analyser = null; noiseBuf = null;
    $("jamBtn").textContent = "▶ Start the band";
    $("jamStatus").textContent = "stopped"; $("jamStatus").classList.remove("live");
  }

  // ---- controls ----
  function setMode(m) {
    mode = m;
    $("jamFollowMe").classList.toggle("active", m === "me");
    $("jamFollowBand").classList.toggle("active", m === "band");
    $("jamTempo").disabled = (m === "me");
    $("jamDetect").innerHTML = m === "me"
      ? `<span class="detect-tag">the band will follow your tempo &amp; root</span>`
      : `<span class="detect-tag">set style, key &amp; tempo, then play along</span>`;
    if (running) stop();
  }
  $("jamFollowMe").addEventListener("click", () => setMode("me"));
  $("jamFollowBand").addEventListener("click", () => setMode("band"));
  $("jamStyle").addEventListener("change", (e) => {
    styleKey = e.target.value;
    tempo = STYLES[styleKey].tempo;
    $("jamTempo").value = Math.min(200, tempo); $("jamTempoVal").textContent = tempo;
  });
  $("jamTempo").addEventListener("input", (e) => { tempo = +e.target.value; $("jamTempoVal").textContent = tempo; });
  $("jamKey").addEventListener("change", (e) => { keyRoot = +e.target.value; renderScale(); });
  if ($("jamScale")) $("jamScale").addEventListener("change", (e) => { scaleKey = e.target.value; renderScale(); });
  $("muteDrums").addEventListener("change", (e) => (mute.drums = e.target.checked));
  $("muteBass").addEventListener("change", (e) => (mute.bass = e.target.checked));
  $("muteChords").addEventListener("change", (e) => (mute.chords = e.target.checked));
  $("jamBtn").addEventListener("click", () => (running ? stop() : start()));

  function build() {
    if ($("jamKey").children.length === 0)
      $("jamKey").innerHTML = D.NOTES.map((n, i) => `<option value="${i}">${n}</option>`).join("");
    renderScale();
    setMode("me");
  }

  window.Band = { build, stopIfRunning: () => { if (running) stop(); } };
})();
