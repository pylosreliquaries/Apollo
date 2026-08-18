// Apollo — Play-Along (Stage 3).
// A Guitar-Hero / Synthesia scrolling "highway": notes fall toward a hit line
// that represents *now* in the song. Because the animation clock is the audio's
// own currentTime (passed in each frame), it stays glued to playback — including
// slow-down and A/B loop — with no extra syncing.
//
//   tab  (guitar/bass)  -> one lane per string, gems carry fret numbers
//   roll (piano/vocals) -> a lane per pitch, falling onto a keyboard strip
//   grid (drums)        -> a single lane of falling hit bars
//
// window.PlayAlong.frame(now, playing) is called from renderer.js's rAF loop.

(function () {
  const LOOK = 2.0;          // seconds of song visible above the hit line
  const PAST = 0.18;         // seconds a note lingers after it's struck
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const BLACK = { 1: 1, 3: 1, 6: 1, 8: 1, 10: 1 };
  const TUNING = { guitar: [40, 45, 50, 55, 59, 64], bass: [28, 33, 38, 43] };

  const HIT = "#6ad48c", MISS = "#d6606e";   // scored-note colours (Stage 4)
  let cv = null, ctx = null, data = null, color = "#ffd469";
  let dpr = 1, W = 0, H = 0, hitY = 0;
  let lo = 55, hi = 67;      // pitch range for roll mode

  const fillFor = (st) => (st === true ? HIT : st === false ? MISS : color);

  function assignFret(midi, strings) {
    let best = null;
    for (let i = 0; i < strings.length; i++) {
      const f = midi - strings[i];
      if (f >= 0 && f <= 20 && (best === null || f < best.fret)) best = { str: i, fret: f };
    }
    if (best) return best;
    if (midi < strings[0]) return { str: 0, fret: 0 };
    const t = strings.length - 1;
    return { str: t, fret: Math.max(0, midi - strings[t]) };
  }

  function resize() {
    if (!cv) return;
    dpr = window.devicePixelRatio || 1;
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hitY = data && data.kind === "roll" ? H * 0.74 : H * 0.82;
  }

  function open(canvas, notesData, stemColor) {
    cv = canvas; ctx = cv.getContext("2d"); data = notesData; color = stemColor || "#ffd469";
    if (data.kind === "roll") {
      lo = 127; hi = 0;
      for (const n of data.notes || []) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
      if (!(data.notes || []).length) { lo = 55; hi = 67; }
      lo -= 1; hi += 1;
    }
    resize();
  }

  const yFor = (t, now) => hitY - ((t - now) / LOOK) * (hitY - 8);

  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // proximity glow: notes brighten as their head nears the hit line
  function nearGlow(headY) {
    const d = Math.abs(headY - hitY);
    return d < 26 ? 1 - d / 26 : 0;
  }

  function drawHitLine() {
    ctx.save();
    ctx.strokeStyle = color; ctx.globalAlpha = 0.9; ctx.lineWidth = 2;
    ctx.shadowColor = color; ctx.shadowBlur = 12;
    ctx.beginPath(); ctx.moveTo(0, hitY); ctx.lineTo(W, hitY); ctx.stroke();
    ctx.restore();
  }

  function flash(x, w) {
    ctx.save();
    ctx.globalAlpha = 0.5; ctx.fillStyle = "#fff";
    ctx.shadowColor = color; ctx.shadowBlur = 18;
    roundRect(x, hitY - 5, w, 10, 5); ctx.fill();
    ctx.restore();
  }

  function drawGem(x, w, top, bottom, label, headY, now, s, st) {
    const h = Math.max(9, bottom - top);
    const g = nearGlow(headY);
    const fill = fillFor(st);
    ctx.save();
    ctx.fillStyle = fill;
    ctx.globalAlpha = st === false ? 0.4 : 0.55 + 0.45 * g;
    if (g > 0.15 || st !== undefined) { ctx.shadowColor = fill; ctx.shadowBlur = 4 + 14 * g; }
    roundRect(x, top, w, h, 5); ctx.fill();
    ctx.restore();
    if (label !== null && h >= 12) {
      ctx.save();
      ctx.fillStyle = "#0b0a09"; ctx.font = "700 12px system-ui, sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(label, x + w / 2, bottom - 8);
      ctx.restore();
    }
    if (s >= now - 0.05 && s <= now + 0.02) flash(x - 2, w + 4);
  }

  function drawTab(now) {
    const strings = TUNING[data.instrument] || TUNING.guitar;
    const N = strings.length, laneW = W / N;
    // lanes
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.07)"; ctx.lineWidth = 1;
    for (let i = 1; i < N; i++) { ctx.beginPath(); ctx.moveTo(i * laneW, 0); ctx.lineTo(i * laneW, H); ctx.stroke(); }
    ctx.restore();
    drawHitLine();
    for (const n of data.notes || []) {
      if (n.s > now + LOOK || n.e < now - PAST) continue;
      const { str, fret } = assignFret(n.midi, strings);
      const cx = laneW * (str + 0.5), gw = Math.min(46, laneW * 0.72);
      const bottom = yFor(n.s, now), top = yFor(n.e, now);
      drawGem(cx - gw / 2, gw, top, bottom, String(fret), bottom, now, n.s, n.hit);
    }
  }

  function drawRoll(now) {
    const span = hi - lo + 1, noteW = W / span;
    // keyboard strip under the hit line
    ctx.save();
    for (let m = lo; m <= hi; m++) {
      const x = (m - lo) * noteW;
      ctx.fillStyle = BLACK[((m % 12) + 12) % 12] ? "#15110b" : "#241d13";
      ctx.fillRect(x, hitY, noteW - 0.5, H - hitY);
      if (m % 12 === 0) {
        ctx.fillStyle = "#6f6552"; ctx.font = "9px system-ui, sans-serif"; ctx.textAlign = "center";
        ctx.fillText("C" + (Math.floor(m / 12) - 1), x + noteW / 2, H - 4);
      }
    }
    ctx.restore();
    drawHitLine();
    for (const n of data.notes || []) {
      if (n.s > now + LOOK || n.e < now - PAST) continue;
      const x = (n.midi - lo) * noteW;
      const bottom = yFor(n.s, now), top = yFor(n.e, now);
      drawGem(x + 1, noteW - 2, top, Math.min(bottom, hitY), null, bottom, now, n.s, n.hit);
    }
  }

  function drawGrid(now) {
    const laneW = Math.min(W * 0.6, 320), x = (W - laneW) / 2;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.06)"; ctx.lineWidth = 1;
    ctx.strokeRect(x, 0, laneW, H);
    ctx.restore();
    drawHitLine();
    const onsets = data.onsets || [];
    for (let i = 0; i < onsets.length; i++) {
      const t = onsets[i];
      if (t > now + LOOK || t < now - PAST) continue;
      const y = yFor(t, now);
      const st = data._onset ? data._onset[i] : undefined;
      drawGem(x + 6, laneW - 12, y - 6, y + 6, null, y, now, t, st);
    }
  }

  function frame(now) {
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    // faint approach gradient so the hit zone reads as "the present"
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, "rgba(255,255,255,0)");
    grad.addColorStop(Math.min(0.99, hitY / H), "rgba(255,255,255,.03)");
    grad.addColorStop(1, "rgba(0,0,0,.18)");
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

    if (data.kind === "tab") drawTab(now);
    else if (data.kind === "grid") drawGrid(now);
    else drawRoll(now);
  }

  function close() {
    if (ctx && cv) ctx.clearRect(0, 0, cv.width, cv.height);
    cv = ctx = data = null;
  }

  window.PlayAlong = { open, frame, resize, close };
})();
