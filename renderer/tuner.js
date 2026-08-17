// Apollo — Tuner. Instrument-aware: string instruments show their standard
// tuning to match string-by-string; others get a chromatic tuner + reference
// tones. Uses window.DSP for pitch. All local mic.

(function () {
  const $ = (id) => document.getElementById(id);
  const D = window.DSP;

  // Standard tunings (low → high). Instruments not listed use chromatic mode.
  const TUNINGS = {
    guitar: ["E2", "A2", "D3", "G3", "B3", "E4"],
    bass:   ["E1", "A1", "D2", "G2"],
    violin: ["G3", "D4", "A4", "E5"],
    ukulele:["G4", "C4", "E4", "A4"],
  };

  let ctx = null, analyser = null, stream = null, buf = null;
  let running = false, raf = null, curInst = null, built = false;
  let refCtx = null;

  function build() {
    if (built) return;
    $("tunerInstruments").innerHTML = Object.keys(window.INSTRUMENTS).map((k) => {
      const it = window.INSTRUMENTS[k];
      return `<button class="inst-btn" data-key="${k}" style="--c:${it.color}">
        <span class="inst-icon">${it.icon}</span><span class="inst-label">${it.label}</span></button>`;
    }).join("");
    $("tunerInstruments").querySelectorAll(".inst-btn").forEach((b) =>
      b.addEventListener("click", () => selectInst(b.dataset.key)));
    built = true;
    selectInst("guitar");
  }

  function selectInst(k) {
    curInst = k;
    document.querySelectorAll("#tunerInstruments .inst-btn").forEach((b) =>
      b.classList.toggle("active", b.dataset.key === k));
    renderTargets();
  }

  function renderTargets() {
    const t = $("tunerTargets");
    const strings = TUNINGS[curInst];
    if (strings) {
      t.innerHTML = `<div class="tuner-mode-label">Standard tuning — play each string and tune it to green.</div>
        <div class="string-row">` +
        strings.map((s) => `<button class="string-chip" data-note="${s}">
          <span class="s-note">${pretty(s)}</span><span class="s-play">▶</span></button>`).join("") + `</div>`;
    } else {
      t.innerHTML = `<div class="tuner-mode-label">Chromatic tuner — match any note. Tap a tone for a reference pitch:</div>
        <div class="string-row">` +
        D.NOTES.map((n) => `<button class="string-chip" data-note="${n}4">
          <span class="s-note">${n}</span></button>`).join("") + `</div>`;
    }
    t.querySelectorAll(".string-chip").forEach((c) =>
      c.addEventListener("click", () => playRef(D.midiFromName(c.dataset.note))));
    $("tunerNote").textContent = "—";
    $("tunerRead").textContent = "no signal";
    $("tunerNeedle").style.left = "50%";
  }

  const pretty = (s) => s.replace(/(-?\d)$/, "<sub>$1</sub>");

  function playRef(midi) {
    if (midi == null) return;
    refCtx = refCtx || new (window.AudioContext || window.webkitAudioContext)();
    const now = refCtx.currentTime;
    const o = refCtx.createOscillator(), g = refCtx.createGain();
    o.type = "triangle";
    o.frequency.value = D.freqOfMidi(midi);
    o.connect(g); g.connect(refCtx.destination);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.35, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
    o.start(now); o.stop(now + 1.35);
  }

  async function start() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      $("tunerStatus").textContent = "mic blocked";
      return;
    }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    buf = new Float32Array(analyser.fftSize);
    src.connect(analyser);
    running = true;
    $("tunerStatus").textContent = "listening…";
    $("tunerStatus").classList.add("live");
    $("tunerMicBtn").textContent = "■ Stop";
    loop();
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    ctx = analyser = stream = null;
    $("tunerStatus").textContent = "mic off";
    $("tunerStatus").classList.remove("live");
    $("tunerMicBtn").textContent = "🎙 Start tuning";
    document.querySelectorAll(".string-chip").forEach((c) => c.classList.remove("near", "tuned"));
  }

  let f2 = 0;
  function loop() {
    if (!running) return;
    raf = requestAnimationFrame(loop);
    if ((f2++ % 2) !== 0) return; // throttle
    analyser.getFloatTimeDomainData(buf);
    const { freq } = D.autoCorrelate(buf, ctx.sampleRate);
    if (freq <= 0 || freq > 2500) { $("tunerRead").textContent = "…"; return; }

    const strings = TUNINGS[curInst];
    let targetMidi;
    if (strings) {
      // nearest string target by frequency
      const detMidi = D.midiFromFreq(freq);
      let best = Infinity;
      for (const s of strings) {
        const m = D.midiFromName(s);
        if (Math.abs(m - detMidi) < best) { best = Math.abs(m - detMidi); targetMidi = m; }
      }
    } else {
      targetMidi = D.midiFromFreq(freq); // chromatic: nearest note
    }
    const cents = Math.floor(1200 * Math.log2(freq / D.freqOfMidi(targetMidi)));
    const name = D.NOTES[(targetMidi % 12 + 12) % 12];
    const octave = Math.floor(targetMidi / 12) - 1;
    $("tunerNote").textContent = name + octave;
    const clamped = Math.max(-50, Math.min(50, cents));
    $("tunerNeedle").style.left = (50 + clamped) + "%";
    const inTune = Math.abs(cents) <= 5;
    $("tunerNeedle").classList.toggle("in-tune", inTune);
    $("tunerRead").textContent = inTune ? "in tune ✓" : (cents > 0 ? `+${cents}¢ sharp` : `${cents}¢ flat`);

    // highlight the matching string chip
    document.querySelectorAll(".string-chip").forEach((c) => {
      const isTarget = D.midiFromName(c.dataset.note) === targetMidi;
      c.classList.toggle("near", isTarget);
      c.classList.toggle("tuned", isTarget && inTune);
    });
  }

  $("tunerMicBtn").addEventListener("click", () => (running ? stop() : start()));
  window.Tuner = { build, stopIfRunning: () => { if (running) stop(); } };
})();
