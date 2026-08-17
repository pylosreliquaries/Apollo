// Apollo — Notation (Stage 2).
// Draws the transcribed notes for one stem on a horizontal, scrolling timeline:
//   • tab  — guitar/bass, fret numbers on strings
//   • roll — piano/vocals/other, a piano-roll of note blocks
//   • grid — drums, rhythm ticks
// A playhead tracks playback (driven by renderer.js's frame loop).

(function () {
  const PPS = 90;            // pixels per second of audio
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  // Standard tunings, low string -> high string (MIDI of the open string).
  const TUNING = {
    guitar: [40, 45, 50, 55, 59, 64],   // E2 A2 D3 G3 B3 E4
    bass:   [28, 33, 38, 43],           // E1 A1 D2 G2
  };

  let host = null;          // outer container element
  let canvas = null;        // scrolling inner canvas (width = dur * PPS)
  let playhead = null;
  let dur = 0;

  const px = (sec) => Math.round(sec * PPS);
  function el(cls, css) {
    const d = document.createElement("div");
    if (cls) d.className = cls;
    if (css) Object.assign(d.style, css);
    return d;
  }

  // Pick the string + fret that plays `midi` with the lowest fret (favours
  // open / low positions — good enough for a learning read-out).
  function assignFret(midi, strings) {
    let best = null;
    for (let i = 0; i < strings.length; i++) {
      const fret = midi - strings[i];
      if (fret >= 0 && fret <= 20 && (best === null || fret < best.fret)) best = { str: i, fret };
    }
    if (best) return best;
    if (midi < strings[0]) return { str: 0, fret: 0 };
    const top = strings.length - 1;
    return { str: top, fret: Math.max(0, midi - strings[top]) };
  }

  function renderTab(data, color) {
    const strings = TUNING[data.instrument] || TUNING.guitar;
    const rowH = 22, padTop = 14;
    const height = padTop * 2 + (strings.length - 1) * rowH;
    canvas.style.height = height + "px";

    // String lines (top line = highest string, as in real tab).
    for (let i = 0; i < strings.length; i++) {
      const y = padTop + i * rowH;
      canvas.appendChild(el("nt-string", { top: y + "px" }));
    }
    for (const n of data.notes || []) {
      const { str, fret } = assignFret(n.midi, strings);
      const lineFromTop = strings.length - 1 - str;   // flip: high string on top
      const tag = el("nt-fret", {
        left: px(n.s) + "px",
        top: padTop + lineFromTop * rowH + "px",
        color: color,
        borderColor: color,
      });
      tag.textContent = fret;
      canvas.appendChild(tag);
    }
  }

  function renderRoll(data, color) {
    const notes = data.notes || [];
    let lo = 127, hi = 0;
    for (const n of notes) { if (n.midi < lo) lo = n.midi; if (n.midi > hi) hi = n.midi; }
    if (notes.length === 0) { lo = 55; hi = 67; }
    lo -= 1; hi += 1;
    const rows = hi - lo + 1;
    const rowH = Math.max(5, Math.min(11, Math.floor(320 / rows)));
    const height = rows * rowH;
    canvas.style.height = height + "px";

    // Faint lane lines on every C so the octave is readable.
    for (let m = lo; m <= hi; m++) {
      if (m % 12 === 0) {
        const y = (hi - m) * rowH;
        const lane = el("nt-octave", { top: y + "px", height: rowH + "px" });
        const lbl = el("nt-octave-lbl"); lbl.textContent = "C" + (Math.floor(m / 12) - 1);
        lane.appendChild(lbl);
        canvas.appendChild(lane);
      }
    }
    for (const n of notes) {
      const block = el("nt-note", {
        left: px(n.s) + "px",
        top: (hi - n.midi) * rowH + "px",
        width: Math.max(3, px(n.e - n.s)) + "px",
        height: (rowH - 1) + "px",
        background: color,
        opacity: (0.45 + 0.55 * (n.amp || 0.6)).toFixed(2),
      });
      block.title = NOTE_NAMES[((n.midi % 12) + 12) % 12] + (Math.floor(n.midi / 12) - 1);
      canvas.appendChild(block);
    }
  }

  function renderGrid(data, color) {
    const height = 70;
    canvas.style.height = height + "px";
    canvas.appendChild(el("nt-grid-line", {}));
    for (const t of data.onsets || []) {
      const tick = el("nt-hit", { left: px(t) + "px", background: color });
      canvas.appendChild(tick);
    }
  }

  function open(container, data, color) {
    host = container;
    host.innerHTML = "";
    host.classList.remove("hidden");
    dur = data.dur || 0;

    canvas = el("nt-canvas", { width: Math.max(px(dur), 200) + "px" });
    playhead = el("nt-playhead", { left: "0px" });
    canvas.appendChild(playhead);

    if (data.kind === "tab") renderTab(data, color);
    else if (data.kind === "grid") renderGrid(data, color);
    else renderRoll(data, color);

    host.appendChild(canvas);
    host.scrollLeft = 0;
  }

  // Move the playhead and keep it in view as playback advances.
  function tick(t) {
    if (!playhead || !host) return;
    const x = px(t);
    playhead.style.left = x + "px";
    const view = host.clientWidth;
    const target = x - view * 0.33;
    if (Math.abs(host.scrollLeft - target) > 4) host.scrollLeft = Math.max(0, target);
  }

  function clear() {
    if (host) { host.innerHTML = ""; host.classList.add("hidden"); }
    host = canvas = playhead = null; dur = 0;
  }

  window.Notation = { open, tick, clear };
})();
