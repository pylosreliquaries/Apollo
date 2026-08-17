"""
Apollo stem splitter.

Usage:
    python separate.py <input_audio> <output_root> [model]

Runs Demucs to split the input into stems, then writes a manifest.json the
Apollo UI loads. Communicates with the Electron main process over stdout using
simple prefixed lines:
    APOLLO:<human-readable progress>
    APOLLO_MANIFEST:<absolute path to manifest.json>

Default model is htdemucs_6s (6 stems: drums, bass, other, vocals, guitar,
piano) so we get guitar + piano for learning. Runs on CPU if no GPU is present.
"""

import json
import subprocess
import sys
from pathlib import Path

# Nice display names + card colors for the stems each model produces.
STEM_META = {
    "vocals": {"label": "Vocals", "color": "#e0568a"},
    "drums":  {"label": "Drums",  "color": "#e0a24a"},
    "bass":   {"label": "Bass",   "color": "#7f8ce0"},
    "guitar": {"label": "Guitar", "color": "#5ac8a0"},
    "piano":  {"label": "Piano",  "color": "#c88cf0"},
    "other":  {"label": "Other",  "color": "#9aa0a6"},
}


# Keep our stdout UTF-8 so progress lines never mojibake on Windows consoles.
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass


def emit(msg: str) -> None:
    print(f"APOLLO:{msg}", flush=True)


def main() -> int:
    if len(sys.argv) < 3:
        emit("Bad arguments. Expected <input> <output_root> [model].")
        return 2

    input_path = Path(sys.argv[1]).resolve()
    out_root = Path(sys.argv[2]).resolve()
    model = sys.argv[3] if len(sys.argv) > 3 else "htdemucs_6s"

    if not input_path.exists():
        emit(f"Input not found: {input_path}")
        return 2

    out_root.mkdir(parents=True, exist_ok=True)
    emit(f"Loading {model} - first run downloads the model (~a minute)...")

    # Invoke Demucs as a module so we don't depend on a console script on PATH.
    cmd = [
        sys.executable, "-m", "demucs",
        "-n", model,
        "-o", str(out_root),
        str(input_path),
    ]

    try:
        proc = subprocess.Popen(cmd, stderr=subprocess.STDOUT, stdout=subprocess.PIPE, text=True)
    except FileNotFoundError:
        emit("Demucs is not installed. Run setup first.")
        return 3

    # Relay Demucs output; forward any percentage we see as a heartbeat.
    for line in proc.stdout:
        line = line.rstrip()
        if not line:
            continue
        if "%" in line:
            emit(line.split("\r")[-1].strip()[:80])
    proc.wait()
    if proc.returncode != 0:
        emit("Demucs reported an error.")
        return proc.returncode

    # Demucs writes to <out_root>/<model>/<trackname>/<stem>.wav
    track = input_path.stem
    stem_dir = out_root / model / track
    if not stem_dir.is_dir():
        emit(f"Expected stems at {stem_dir}, but nothing was written.")
        return 4

    stems = []
    for wav in sorted(stem_dir.glob("*.wav")):
        key = wav.stem.lower()
        meta = STEM_META.get(key, {"label": key.title(), "color": "#9aa0a6"})
        stems.append({
            "name": key,
            "label": meta["label"],
            "color": meta["color"],
            "file": str(wav),
        })

    if not stems:
        emit("No stem files were produced.")
        return 4

    manifest = {
        "source": str(input_path),
        "title": track,
        "model": model,
        "stems": stems,
    }
    manifest_path = stem_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    emit(f"Done - {len(stems)} stems ready.")
    print(f"APOLLO_MANIFEST:{manifest_path}", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
