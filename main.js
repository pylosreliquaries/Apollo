// Apollo — Electron main process.
// Owns the window and the "split this MP3" pipeline: it shells out to the
// Python/Demucs backend, streams progress back to the UI, and hands back a
// manifest of stem files for the player to load.

const { app, BrowserWindow, ipcMain, dialog } = require("electron");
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

// Resolve a python executable. Prefer the Windows launcher `py`, fall back to
// `python`. (Overridable via APOLLO_PYTHON for odd setups.)
function pythonCmd() {
  if (process.env.APOLLO_PYTHON) return process.env.APOLLO_PYTHON;
  return process.platform === "win32" ? "py" : "python3";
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

    const py = spawn(pythonCmd(), args, { windowsHide: true });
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
