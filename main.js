// Apollo — Electron main process.
// Owns the window and the "split this MP3" pipeline: it shells out to the
// Python/Demucs backend, streams progress back to the UI, and hands back a
// manifest of stem files for the player to load.

const { app, BrowserWindow, ipcMain, dialog, session } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

let win;

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 820,
    minHeight: 560,
    backgroundColor: "#0b0a09",
    title: "Apollo",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  // Allow the mic for the Coach (local only; nothing leaves the machine).
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === "media" || permission === "audioCapture");
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// Where stems get written: <userData>/stems/<trackname>/
function stemsRoot() {
  const root = path.join(app.getPath("userData"), "stems");
  fs.mkdirSync(root, { recursive: true });
  return root;
}

// Resolve a python executable. A freshly-installed Python may not be on PATH
// yet (Windows needs a re-login), so we also scan the standard per-user and
// system install locations before falling back to the `py`/`python` names.
// Overridable via APOLLO_PYTHON.
function pythonCmd() {
  if (process.env.APOLLO_PYTHON && fs.existsSync(process.env.APOLLO_PYTHON)) {
    return process.env.APOLLO_PYTHON;
  }
  if (process.platform === "win32") {
    const roots = [
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Python"),
      "C:\\Program Files\\Python312",
      "C:\\Program Files\\Python311",
      "C:\\Program Files\\Python313",
    ];
    for (const root of roots) {
      // Direct python.exe (Program Files layout)…
      const direct = path.join(root, "python.exe");
      if (fs.existsSync(direct)) return direct;
      // …or a versioned subfolder (per-user layout: .../Python/Python312/python.exe)
      try {
        for (const sub of fs.readdirSync(root)) {
          const exe = path.join(root, sub, "python.exe");
          if (fs.existsSync(exe)) return exe;
        }
      } catch { /* root doesn't exist; keep looking */ }
    }
    return "py"; // last resort; works once PATH is refreshed
  }
  return "python3";
}

// Demucs shells out to the `ffmpeg` binary to decode mp3/m4a/etc. A fresh
// winget install of ffmpeg isn't on PATH until the user re-logs in, so find it
// under the WinGet packages folder and prepend it to the child's PATH.
function withFfmpegOnPath(env) {
  if (process.platform !== "win32") return env;
  const base = path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Packages");
  try {
    for (const pkg of fs.readdirSync(base)) {
      if (!/Gyan\.FFmpeg/i.test(pkg)) continue;
      const pkgDir = path.join(base, pkg);
      for (const build of fs.readdirSync(pkgDir)) {
        const bin = path.join(pkgDir, build, "bin");
        if (fs.existsSync(path.join(bin, "ffmpeg.exe"))) {
          env.PATH = bin + path.delimiter + (env.PATH || "");
          return env;
        }
      }
    }
  } catch { /* not found; rely on system PATH */ }
  return env;
}

ipcMain.handle("pick-mp3", async () => {
  const res = await dialog.showOpenDialog(win, {
    title: "Pick a song to learn",
    properties: ["openFile"],
    filters: [{ name: "Audio", extensions: ["mp3", "wav", "flac", "m4a", "ogg"] }],
  });
  return res.canceled ? null : res.filePaths[0];
});

// Run Demucs on an input file. Streams "apollo:" progress lines to the UI and
// resolves with the manifest object the player consumes.
ipcMain.handle("separate", async (_evt, inputPath, model) => {
  return new Promise((resolve, reject) => {
    if (!inputPath || !fs.existsSync(inputPath)) {
      return reject(new Error("Input file not found."));
    }
    const out = stemsRoot();
    const script = path.join(__dirname, "backend", "separate.py");
    const args = [script, inputPath, out, model || "htdemucs_6s"];

    const env = withFfmpegOnPath({ ...process.env });
    const py = spawn(pythonCmd(), args, { windowsHide: true, env });
    let manifestPath = null;
    let stderrTail = "";

    const send = (msg) => win && win.webContents.send("separate-progress", msg);

    py.stdout.on("data", (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (line.startsWith("APOLLO_MANIFEST:")) {
          manifestPath = line.slice("APOLLO_MANIFEST:".length).trim();
        } else if (line.startsWith("APOLLO:")) {
          send(line.slice("APOLLO:".length).trim());
        }
      }
    });

    py.stderr.on("data", (buf) => {
      const s = buf.toString();
      stderrTail = (stderrTail + s).slice(-4000);
      // Demucs draws its progress bar on stderr — surface a trimmed heartbeat.
      const m = s.match(/(\d+)%/);
      if (m) send(`Separating… ${m[1]}%`);
    });

    py.on("error", (err) => {
      if (err.code === "ENOENT") {
        reject(new Error("Python was not found. Run setup (install Python + Demucs) first."));
      } else {
        reject(err);
      }
    });

    py.on("close", (code) => {
      if (code === 0 && manifestPath && fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
          manifest._path = manifestPath;   // so we can transcribe it later
          resolve(manifest);
        } catch (e) {
          reject(new Error("Finished, but the stem manifest was unreadable."));
        }
      } else {
        reject(new Error(`Separation failed (exit ${code}).\n${stderrTail.slice(-600)}`));
      }
    });
  });
});

// Transcribe the stems in a manifest into notation (tabs / piano-roll / grid).
// Streams "transcribe-progress" lines and resolves with the updated manifest.
ipcMain.handle("transcribe", async (_evt, manifestPath) => {
  return new Promise((resolve, reject) => {
    if (!manifestPath || !fs.existsSync(manifestPath)) {
      return reject(new Error("Stem manifest not found — split a song first."));
    }
    const script = path.join(__dirname, "backend", "transcribe.py");
    const env = withFfmpegOnPath({ ...process.env });
    const py = spawn(pythonCmd(), [script, manifestPath], { windowsHide: true, env });
    let notesPath = null;
    let stderrTail = "";

    const send = (msg) => win && win.webContents.send("transcribe-progress", msg);

    py.stdout.on("data", (buf) => {
      for (const line of buf.toString().split(/\r?\n/)) {
        if (!line.trim()) continue;
        if (line.startsWith("APOLLO_NOTES:")) {
          notesPath = line.slice("APOLLO_NOTES:".length).trim();
        } else if (line.startsWith("APOLLO:")) {
          send(line.slice("APOLLO:".length).trim());
        }
      }
    });
    py.stderr.on("data", (buf) => { stderrTail = (stderrTail + buf.toString()).slice(-4000); });

    py.on("error", (err) => {
      reject(err.code === "ENOENT"
        ? new Error("Python was not found. Run setup first.")
        : err);
    });

    py.on("close", (code) => {
      if (code === 0 && notesPath && fs.existsSync(notesPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(notesPath, "utf8"));
          manifest._path = notesPath;
          // Inline each stem's notes so the sandboxed UI can read them without
          // hitting the CSP wall on file: fetches.
          for (const stem of manifest.stems || []) {
            if (stem.notes && fs.existsSync(stem.notes)) {
              try { stem.notesData = JSON.parse(fs.readFileSync(stem.notes, "utf8")); }
              catch { /* leave this stem without notation */ }
            }
          }
          resolve(manifest);
        } catch (e) {
          reject(new Error("Finished, but the notation manifest was unreadable."));
        }
      } else if (code === 3) {
        reject(new Error("basic-pitch isn't installed yet. Run setup.bat to enable notation."));
      } else {
        reject(new Error(`Transcription failed (exit ${code}).\n${stderrTail.slice(-600)}`));
      }
    });
  });
});
