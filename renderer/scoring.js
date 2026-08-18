// Apollo — Play-Along scoring (Stage 4).
// Listens to the mic while the highway plays and grades what you play against
// the falling notes. Pitched stems are judged by pitch-class inside each note's
// window; drums by whether you hit near each onset. Results are written back
// onto the shared notesData (n.hit / data._onset[i]) so playalong.js can colour
// the notes green/red, and a small HUD shows accuracy + combo.
//
// Best with headphones: renderer mutes the stem you're practising so the band
// still plays, but the mic mostly hears *you*.

(function () {
  const $ = (id) => document.getElementById(id);
  const D = window.DSP;
  const PRE = 0.15, POST = 0.12;     // judging window around a note (seconds)
  const ONSET_TOL = 0.16;            // drum hit tolerance (seconds)

  let active = false, data = null, kind = null;
  let ctx = null, analyser = null, stream = null, buf = null, raf = null;
  let curMidi = null, curLevel = 0;
  let prevLevel = 0, micOnset = false;   // latch: mic detected a hit since last consume

  let hits = 0, judged = 0, combo = 0, best = 0;

  const pc = (m) => ((m % 12) + 12) % 12;

  async function start(notesData) {
    data = notesData; kind = data.kind;
    resetStatuses();
    hits = judged = combo = best = 0;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch {
      setHud("mic blocked", true);
      return false;
    }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const src = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
    buf = new Float32Array(analyser.fftSize);
    src.connect(analyser);
    active = true;
    micLoop();
    refreshHud();
    return true;
  }

  let mf = 0;
  function micLoop() {
    if (!active) return;
    raf = requestAnimationFrame(micLoop);
    analyser.getFloatTimeDomainData(buf);
    let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const level = Math.sqrt(sum / buf.length);
    curLevel = level;
    // onset (rising edge) — latched for the judge to consume
    if (level > 0.045 && prevLevel <= 0.045) micOnset = true;
    prevLevel = level;
    // pitch (throttled; O(n^2))
    if ((mf++ % 3) === 0) {
      if (level > 0.02) {
        const { freq } = D.autoCorrelate(buf, ctx.sampleRate);
        curMidi = (freq > 0 && freq < 2000) ? D.midiFromFreq(freq) : null;
      } else {
        curMidi = null;
      }
    }
  }

  // Called every frame from renderer.js with the song's current playback time.
  function update(now) {
    if (!active || !data) return;
    if (kind === "grid") judgeGrid(now);
    else judgePitched(now);
    // consume the onset latch each frame so it only counts once
    micOnset = false;
  }

  function judgePitched(now) {
    for (const n of data.notes || []) {
      // re-arm notes that are back in the future (e.g. after an A/B loop)
      if (now < n.s - PRE) { if (n.hit !== undefined) { n.hit = undefined; } continue; }
      if (n.hit !== undefined) continue;               // already judged this pass
      const inWindow = now >= n.s - PRE && now <= n.e + POST;
      if (inWindow) {
        if (curMidi !== null && pc(curMidi) === pc(n.midi)) {
          n.hit = true; hits++; judged++; combo++; best = Math.max(best, combo); refreshHud();
        }
      } else if (now > n.e + POST) {
        n.hit = false; judged++; combo = 0; refreshHud();
      }
    }
  }

  function judgeGrid(now) {
    const on = data.onsets || [];
    if (!data._onset) data._onset = {};
    for (let i = 0; i < on.length; i++) {
      const t = on[i];
      if (now < t - ONSET_TOL) { if (data._onset[i] !== undefined) data._onset[i] = undefined; continue; }
      if (data._onset[i] !== undefined) continue;
      if (now <= t + ONSET_TOL) {
        if (micOnset) { data._onset[i] = true; hits++; judged++; combo++; best = Math.max(best, combo); refreshHud(); }
      } else {
        data._onset[i] = false; judged++; combo = 0; refreshHud();
      }
    }
  }

  function resetStatuses() {
    if (!data) return;
    for (const n of data.notes || []) n.hit = undefined;
    data._onset = {};
  }

  function setHud(text, warn) {
    const el = $("scoreAcc"); if (!el) return;
    el.textContent = text; el.classList.toggle("warn", !!warn);
  }
  function refreshHud() {
    const acc = judged ? Math.round((hits / judged) * 100) : 100;
    setHud(acc + "%", judged >= 4 && acc < 60);
    if ($("scoreCombo")) $("scoreCombo").textContent = combo > 1 ? "🔥 " + combo : "—";
    if ($("scoreCount")) $("scoreCount").textContent = `${hits}/${judged}`;
  }

  function stop() {
    active = false;
    if (raf) cancelAnimationFrame(raf); raf = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close();
    resetStatuses();
    ctx = analyser = stream = buf = null; curMidi = null;
    data = kind = null;
  }

  window.Scoring = { start, update, stop, isActive: () => active };
})();
