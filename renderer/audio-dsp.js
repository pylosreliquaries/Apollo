// Apollo — shared audio DSP helpers (pitch detection + note math).
// Used by the Tuner and Jam (Coach has its own inlined copy).
window.DSP = (function () {
  const NOTES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

  // Autocorrelation pitch detector (ACF2+). Returns { freq, rms }; freq -1 if none.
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

  const freqOfMidi = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const midiFromFreq = (f) => Math.round(12 * Math.log2(f / 440) + 69);

  function noteFromFreq(freq) {
    const midi = midiFromFreq(freq);
    const ref = freqOfMidi(midi);
    const cents = Math.floor(1200 * Math.log2(freq / ref));
    return { name: NOTES[(midi % 12 + 12) % 12], octave: Math.floor(midi / 12) - 1, midi, cents, freq };
  }

  // "A#2" -> midi number
  function midiFromName(str) {
    const m = /^([A-G]#?)(-?\d)$/.exec(str);
    if (!m) return null;
    return (parseInt(m[2], 10) + 1) * 12 + NOTES.indexOf(m[1]);
  }

  return { NOTES, autoCorrelate, freqOfMidi, midiFromFreq, noteFromFreq, midiFromName };
})();
