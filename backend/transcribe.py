"""
Apollo transcriber (Stage 2).

Usage:
    python transcribe.py <manifest.json>

Reads the manifest written by separate.py and turns each stem into notation the
Apollo UI can draw:

  * melodic stems (guitar, bass, piano, vocals, other) -> note events via
    Spotify's `basic-pitch` (start/end time + MIDI pitch + amplitude).
  * drums -> onset times via a lightweight numpy energy-flux detector (pitch
    detection is meaningless on a kit, so we transcribe *when* hits land).

For each stem we write `<stem>.notes.json` next to its .wav and add `notes`
(the json path) + `view` ("tab" | "roll" | "grid") to the stem in the manifest.

Progress is streamed to the Electron main process over stdout:
    APOLLO:<human-readable progress>
    APOLLO_NOTES:<absolute path to the updated manifest.json>
"""

import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

# Which notation view each stem gets. Guitar/bass read as tab; pitched melodic
# stems as a piano-roll; drums as a rhythm grid.
VIEW_FOR = {
    "guitar": "tab",
    "bass": "tab",
    "piano": "roll",
    "vocals": "roll",
    "other": "roll",
    "drums": "grid",
}

# Per-instrument pitch windows (Hz) to keep basic-pitch from hallucinating
# octave-off ghost notes. None = leave the model's full range.
FREQ_WINDOW = {
    "bass":   (30.0, 400.0),
    "guitar": (70.0, 1300.0),
    "piano":  (27.0, 4200.0),
    "vocals": (80.0, 1100.0),
    "other":  (50.0, 3000.0),
}


try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass


def emit(msg: str) -> None:
    print(f"APOLLO:{msg}", flush=True)


def load_mono(path: Path):
    """Return (samples float32 mono, sample_rate)."""
    data, sr = sf.read(str(path), always_2d=False)
    if data.ndim > 1:
        data = data.mean(axis=1)
    return data.astype(np.float32), int(sr)


def detect_onsets(path: Path):
    """Energy-flux onset detection for percussive stems. Returns (onsets, dur)."""
    data, sr = load_mono(path)
    dur = len(data) / sr if sr else 0.0
    if len(data) < sr // 10:
        return [], dur

    hop = 512
    win = 1024
    # RMS energy envelope over short frames.
    n_frames = 1 + max(0, (len(data) - win) // hop)
    env = np.empty(n_frames, dtype=np.float32)
    for i in range(n_frames):
        frame = data[i * hop: i * hop + win]
        env[i] = np.sqrt(np.mean(frame * frame) + 1e-12)

    # Positive spectral-flux-ish difference of the (smoothed) envelope.
    if len(env) < 3:
        return [], dur
    env = np.convolve(env, np.ones(3) / 3.0, mode="same")
    flux = np.diff(env, prepend=env[:1])
    flux[flux < 0] = 0.0

    thresh = flux.mean() + 1.4 * flux.std()
    min_gap = int(0.07 * sr / hop)  # ~70 ms between hits
    onsets = []
    last = -min_gap
    for i in range(1, len(flux) - 1):
        if (
            flux[i] > thresh
            and flux[i] >= flux[i - 1]
            and flux[i] >= flux[i + 1]
            and (i - last) >= min_gap
        ):
            onsets.append(round(i * hop / sr, 4))
            last = i
    return onsets, round(dur, 3)


def transcribe_pitched(path: Path, stem_name: str):
    """basic-pitch note events. Returns (notes, dur)."""
    from basic_pitch.inference import predict

    lo_hi = FREQ_WINDOW.get(stem_name, (None, None))
    kwargs = {}
    if lo_hi[0] is not None:
        kwargs["minimum_frequency"] = lo_hi[0]
    if lo_hi[1] is not None:
        kwargs["maximum_frequency"] = lo_hi[1]

    try:
        _model_out, _midi, note_events = predict(str(path), **kwargs)
    except TypeError:
        # Older/newer signature without the frequency kwargs — fall back plain.
        _model_out, _midi, note_events = predict(str(path))

    notes = []
    for ev in note_events:
        start, end, midi = float(ev[0]), float(ev[1]), int(ev[2])
        amp = float(ev[3]) if len(ev) > 3 else 1.0
        if end - start < 0.03 or amp < 0.10:
            continue
        notes.append({
            "s": round(start, 4),
            "e": round(end, 4),
            "midi": midi,
            "amp": round(min(1.0, amp), 3),
        })
    notes.sort(key=lambda n: n["s"])

    # Duration from the audio so the timeline matches the player.
    _data, sr = load_mono(path)
    dur = round(len(_data) / sr, 3) if sr else (notes[-1]["e"] if notes else 0.0)
    return notes, dur


def main() -> int:
    if len(sys.argv) < 2:
        emit("Bad arguments. Expected <manifest.json>.")
        return 2

    manifest_path = Path(sys.argv[1]).resolve()
    if not manifest_path.exists():
        emit(f"Manifest not found: {manifest_path}")
        return 2

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    stems = manifest.get("stems", [])
    if not stems:
        emit("Manifest has no stems.")
        return 2

    # Fail early with a friendly message if basic-pitch isn't installed, but
    # only if we actually need it (i.e. there are melodic stems).
    needs_bp = any(VIEW_FOR.get(s["name"], "roll") != "grid" for s in stems)
    if needs_bp:
        try:
            import basic_pitch  # noqa: F401
        except Exception:
            emit("basic-pitch is not installed. Run setup to enable notation.")
            return 3

    total = len(stems)
    for idx, stem in enumerate(stems, 1):
        name = stem["name"]
        wav = Path(stem["file"])
        view = VIEW_FOR.get(name, "roll")
        emit(f"Transcribing {stem.get('label', name)} ({idx}/{total})…")

        try:
            if view == "grid":
                onsets, dur = detect_onsets(wav)
                payload = {"kind": "grid", "instrument": name, "dur": dur, "onsets": onsets}
            else:
                notes, dur = transcribe_pitched(wav, name)
                payload = {"kind": view, "instrument": name, "dur": dur, "notes": notes}
        except Exception as e:  # keep going; a bad stem shouldn't sink the rest
            emit(f"Could not transcribe {name}: {e}")
            continue

        notes_path = wav.with_suffix(".notes.json")
        notes_path.write_text(json.dumps(payload), encoding="utf-8")
        stem["notes"] = str(notes_path)
        stem["view"] = view

    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    emit("Notation ready.")
    print(f"APOLLO_NOTES:{manifest_path}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
