# ☀ Apollo

Drop in a song, learn the instruments. Apollo splits any track into separate
instrument stems and gives you a practice player to solo, loop, and slow them
down (without the chipmunk pitch shift).

Named after the Greek god of music. Part of [Pylo's Reliquaries](https://pylosreliquaries.github.io).

## Status
**Stage 1 — The Splitter** ✅
- MP3 → 6 stems (vocals, drums, bass, guitar, piano, other) via **Demucs**
- Practice player: per-stem **mute / solo / volume**, **A/B loop**, **tempo 50–100%** with pitch preserved

**The Academy** ✅ (Learn tab)
- Composable roadmaps: pick an **instrument** + a **genre** → a beginner→mastery path
- Instruments and genres are data in `renderer/lessons.js` (`window.INSTRUMENTS`, `window.GENRES`) — add either as a single block
- Path = instrument foundations (levels 1–4) + genre specialization (5–6)

**Live Coach** ✅ (Coach tab)
- Listens to your mic and gives real-time feedback: **pitch/tuning** (live tuner), **timing** vs a built-in metronome (rushing/dragging in ms), and **dynamics**
- A rolling **coach feed** narrates teacher-style tips as you play
- Monophonic focus (single notes / scales / riffs / voice). All local — audio never leaves the machine. Code in `renderer/coach.js`

⏳ Next: Stage 2 (transcribe stems → tabs / piano-roll), Stage 3 (Synthesia play-along)

## Setup (one time)
Apollo has two parts: a Node/Electron UI and a Python (Demucs) backend.

1. **Install Node.js** (https://nodejs.org) — for the UI.
2. **Install Python 3** (https://www.python.org/downloads/, tick *Add to PATH*) — for splitting.
3. Double-click **`setup.bat`** — installs Demucs + PyTorch (big first download).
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
renderer/    the UI + practice player (index.html, renderer.js, styles.css)
main.js      Electron main; spawns the splitter, streams progress
preload.js   safe IPC bridge
backend/
  separate.py     runs Demucs, writes stems + manifest.json
  requirements.txt
```
Stems are written to Electron's userData folder, and the UI loads them from the
`manifest.json` the backend emits.
