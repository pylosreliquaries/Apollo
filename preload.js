// Apollo — safe bridge between the sandboxed UI and the main process.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("apollo", {
  pickMp3: () => ipcRenderer.invoke("pick-mp3"),
  separate: (inputPath, model) => ipcRenderer.invoke("separate", inputPath, model),
  onProgress: (cb) => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on("separate-progress", handler);
    return () => ipcRenderer.removeListener("separate-progress", handler);
  },
  transcribe: (manifestPath) => ipcRenderer.invoke("transcribe", manifestPath),
  onTranscribeProgress: (cb) => {
    const handler = (_e, msg) => cb(msg);
    ipcRenderer.on("transcribe-progress", handler);
    return () => ipcRenderer.removeListener("transcribe-progress", handler);
  },
});
