# ☀ Apollo

Drop in a song, learn the instruments. Apollo splits any track into separate
instrument stems and gives you a practice player to solo, loop, and slow them
down (without the chipmunk pitch shift).

Named after the Greek god of music. Part of [Pylo's Reliquaries](https://pylosreliquaries.github.io).

## Status
**Stage 1 — The Splitter** ✅
- MP3 → 6 stems (vocals, drums, bass, guitar, piano, other) via **Demucs**
- Practice player: per-stem **mute / solo / volume**, **A/B loop**, **tempo 50–100%** with pitch preserved

**Stage 2 — The Transcriber** ✅
- Hit **♪ Transcribe** in the player to turn each stem into notation:
  **guitar/bass → tab**, **piano/vocals/other → piano-roll**, **drums → rhythm grid**
- Tap **♪** on a stem to open its notation on a scrolling timeline with a **playhead synced to playback** (works with slow-down & A/B loop)
- Pitched notes come from Spotify's **basic-pitch** run through **ONNX** (no TensorFlow needed); drums use an onset detector. `backend/transcribe.py`, `renderer/notation.js`

**Stage 3 — Play-Along** ✅
- Flip the notation panel to **Play-along** for a Guitar-Hero / Synthesia scrolling **highway**: notes fall toward a hit line that is *now* in the song
- **tab** stems fall down one lane per string (with fret numbers), **piano/vocals** fall onto a **keyboard strip** (Synthesia-style), **drums** fall as hit bars
- The highway clock **is** the audio's own time, so it stays locked through **slow-down** and **A/B loop**; a **▶ From here** button runs a 3-2-1 count-in
- Canvas-rendered at 60fps. `renderer/playalong.js`

**Stage 4 — Scoring** ✅
- On the play-along highway, hit **🎙 Score my playing**: Apollo mutes the stem you're practicing (so the band plays but your part doesn't) and grades you via the mic
- Pitched stems are judged **note-by-note by pitch-class** (octave-tolerant); drums by **onset timing**. Notes light **green** (nailed) or **red** (missed) as they cross the hit line
- Live **accuracy % + combo** HUD. Best with headphones. `renderer/scoring.js`

**The Academy** ✅ (Learn tab)
- Composable roadmaps: pick an **instrument** + a **genre** → a beginner→mastery path
- Instruments and genres are data in `renderer/lessons.js` (`window.INSTRUMENTS`, `window.GENRES`) — add either as a single block
- Path = instrument foundations (levels 1–4) + genre specialization (5–6)

**Live Coach** ✅ (Coach tab)
- Listens to your mic and gives real-time feedback: **pitch/tuning** (live tuner), **timing** vs a built-in metronome (rushing/dragging in ms), and **dynamics**
- A rolling **coach feed** narrates teacher-style tips as you play
- **Drill integration**: every Academy drill has a "🎙 Practice with Coach" button that sets the tempo and starts listening
- **Input picker**: plug an instrument into a USB audio interface and select it as the input
- Monophonic focus. All local. Code in `renderer/coach.js`

**Tuner** ✅ (Tuner tab)
- Instrument-aware: string instruments (guitar/bass/violin/uke) show standard tuning to match string-by-string; others get a chromatic tuner + reference tones. `renderer/tuner.js`

**Jam** ✅ (Jam tab)
- A generative Web Audio band (synth drums/bass/chords) with 7 styles + key/tempo
- **Follow me**: locks the band to your tempo & root note in real time
- **Join the band**: plays a groove/progression you jam over. `renderer/band.js`

🎉 The full four-stage vision is playable: **split → transcribe → play along → get scored.**
⏳ Ideas beyond: per-song progress tracking, export tabs, publish as a relic.

## Setup (one time)
Apollo has two parts: a Node/Electron UI and a Python (Demucs) backend.

1. **Install Node.js** (https://nodejs.org) — for the UI.
2. **Install Python 3** (https://www.python.org/downloads/, tick *Add to PATH*) — for splitting.
3. Double-click **`setup.bat`** — installs Demucs + PyTorch (big first download),
   then the notation engine (basic-pitch via ONNX + librosa).
4. *(Optional but recommended)* install **ffmpeg** so more audio formats decode cleanly.

## Run
Double-click **`Apollo.bat`** (installs the UI on first launch), or:

```powershell
npm install
npm start
```

Pick a song → **Split it** → the player opens with your stems. First split also
downloads the Demucs model (~a minute); after that it's CPU-only separation
(a few minutes/song without a GPU).

## How it fits together
```
renderer/    the UI: player (renderer.js), notation.js (timeline), playalong.js (highway), scoring.js (mic grading), + styles.css
main.js      Electron main; spawns the splitter, streams progress
preload.js   safe IPC bridge
backend/
  separate.py      runs Demucs, writes stems + manifest.json
  transcribe.py    runs basic-pitch (ONNX) + drum onset detection → notes.json
  requirements.txt            (splitter deps)
  requirements-notation.txt   (transcription deps)
```
Stems are written to Electron's userData folder, and the UI loads them from the
`manifest.json` the backend emits.
