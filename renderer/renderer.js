// Apollo renderer — the practice player.
// Loads one <audio> per stem, keeps them in sync, and gives you solo/mute/
// volume per stem, pitch-preserving slow-down, and an A/B loop.

const $ = (id) => document.getElementById(id);

// ---- Load / split flow ----------------------------------------------------
let picked = null;

$("pickBtn").addEventListener("click", async () => {
  const p = await window.apollo.pickMp3();
  if (!p) return;
  picked = p;
  $("pickedPath").textContent = p;
  $("splitBtn").disabled = false;
});

window.apollo.onProgress((msg) => { $("progress").textContent = msg; });

$("splitBtn").addEventListener("click", async () => {
  if (!picked) return;
  $("splitBtn").disabled = true;
  $("pickBtn").disabled = true;
  $("progress").textContent = "Warming up…";
  try {
    const manifest = await window.apollo.separate(picked, "htdemucs_6s");
    startPlayer(manifest);
  } catch (err) {
    $("progress").textContent = "⚠ " + (err && err.message ? err.message : err);
    $("splitBtn").disabled = false;
    $("pickBtn").disabled = false;
  }
});

$("newSongBtn").addEventListener("click", () => {
  teardownPlayer();
  $("player").classList.add("hidden");
  $("loadPane").classList.remove("hidden");
  $("progress").textContent = "";
  $("splitBtn").disabled = true;
  $("pickBtn").disabled = false;
  picked = null;
  $("pickedPath").textContent = "";
});

// ---- Player state ---------------------------------------------------------
let stems = [];        // { meta, audio, muted, soloed, volume }
let raf = null;
let duration = 0;
let loopA = null, loopB = null;
let tempo = 1.0;

function fileUrl(p) {
  return "file:///" + encodeURI(p.replace(/\\/g, "/")).replace(/#/g, "%23");
}
function fmt(t) {
  if (!isFinite(t)) return "0:00";
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}
const master = () => (stems[0] ? stems[0].audio : null);

function startPlayer(manifest) {
  teardownPlayer();
  $("nowTitle").textContent = manifest.title || "Untitled";
  $("nowSub").textContent = `${manifest.stems.length} stems · ${manifest.model}`;

  const container = $("stems");
  container.innerHTML = "";

  stems = manifest.stems.map((meta) => {
    const audio = new Audio();
    audio.src = fileUrl(meta.file);
    audio.preload = "auto";
    audio.preservesPitch = true;      // slow down without chipmunking
    audio.mozPreservesPitch = true;
    const state = { meta, audio, muted: false, soloed: false, volume: 1 };
    container.appendChild(renderStem(state));
    return state;
  });

  // Track duration once the first stem's metadata is known.
  master().addEventListener("loadedmetadata", () => {
    duration = master().duration || 0;
    $("dur").textContent = fmt(duration);
  }, { once: true });

  applyMix();
  $("loadPane").classList.add("hidden");
  $("player").classList.remove("hidden");
  $("playBtn").textContent = "▶";
  updateLoopLabel();
  raf = requestAnimationFrame(tick);
}

function renderStem(state) {
  const { meta } = state;
  const row = document.createElement("div");
  row.className = "stem";
  row.style.color = meta.color;
  row.innerHTML = `
    <div class="stem-name"><span class="dot" style="color:${meta.color}"></span>${meta.label}</div>
    <div class="stem-btns">
      <button class="sbtn btn-mute" title="Mute">M</button>
      <button class="sbtn btn-solo" title="Solo">S</button>
    </div>
    <input class="vol" type="range" min="0" max="100" value="100" title="Volume" />`;

  const mBtn = row.querySelector(".btn-mute");
  const sBtn = row.querySelector(".btn-solo");
  const vol = row.querySelector(".vol");

  mBtn.addEventListener("click", () => {
    state.muted = !state.muted;
    mBtn.classList.toggle("on-mute", state.muted);
    row.classList.toggle("muted", state.muted);
    applyMix();
  });
  sBtn.addEventListener("click", () => {
    state.soloed = !state.soloed;
    sBtn.classList.toggle("on-solo", state.soloed);
    row.classList.toggle("soloed", state.soloed);
    applyMix();
  });
  vol.addEventListener("input", () => {
    state.volume = vol.value / 100;
    applyMix();
  });
  return row;
}

// Recompute every stem's effective volume from mute/solo/volume state.
function applyMix() {
  const anySolo = stems.some((s) => s.soloed);
  for (const s of stems) {
    const audible = (anySolo ? s.soloed : true) && !s.muted;
    s.audio.volume = audible ? s.volume : 0;
  }
}

// ---- Transport ------------------------------------------------------------
$("playBtn").addEventListener("click", togglePlay);

function togglePlay() {
  const m = master();
  if (!m) return;
  if (m.paused) {
    syncAll(m.currentTime);
    stems.forEach((s) => s.audio.play());
    $("playBtn").textContent = "⏸";
  } else {
    stems.forEach((s) => s.audio.pause());
    $("playBtn").textContent = "▶";
  }
}

function syncAll(t) {
  stems.forEach((s) => { s.audio.currentTime = t; s.audio.playbackRate = tempo; });
}

$("seek").addEventListener("input", (e) => {
  if (!duration) return;
  const t = (e.target.value / 1000) * duration;
  syncAll(t);
  $("cur").textContent = fmt(t);
});

$("tempo").addEventListener("input", (e) => {
  tempo = e.target.value / 100;
  $("tempoVal").textContent = `${e.target.value}%`;
  stems.forEach((s) => { s.audio.playbackRate = tempo; });
});

// ---- A/B loop -------------------------------------------------------------
$("setA").addEventListener("click", () => {
  loopA = master() ? master().currentTime : 0;
  if (loopB !== null && loopB <= loopA) loopB = null;
  updateLoopLabel();
});
$("setB").addEventListener("click", () => {
  loopB = master() ? master().currentTime : 0;
  if (loopA !== null && loopB <= loopA) loopA = null;
  updateLoopLabel();
});
$("clearLoop").addEventListener("click", () => {
  loopA = loopB = null;
  updateLoopLabel();
});
function updateLoopLabel() {
  const on = loopA !== null && loopB !== null;
  $("loopLabel").textContent = on ? `Loop: ${fmt(loopA)}–${fmt(loopB)}` : "Loop: off";
  $("setA").classList.toggle("active", loopA !== null);
  $("setB").classList.toggle("active", loopB !== null);
}

// ---- Frame loop: UI, drift correction, looping ----------------------------
function tick() {
  const m = master();
  if (m) {
    const t = m.currentTime;
    if (duration) {
      $("seek").value = Math.min(1000, (t / duration) * 1000);
      $("cur").textContent = fmt(t);
    }
    // Loop back at B.
    if (loopA !== null && loopB !== null && t >= loopB) {
      syncAll(loopA);
    } else {
      // Keep the other stems locked to the master.
      for (let i = 1; i < stems.length; i++) {
        const a = stems[i].audio;
        if (Math.abs(a.currentTime - t) > 0.08) a.currentTime = t;
      }
    }
    if (m.ended) $("playBtn").textContent = "▶";
  }
  raf = requestAnimationFrame(tick);
}

function teardownPlayer() {
  if (raf) cancelAnimationFrame(raf);
  raf = null;
  stems.forEach((s) => { s.audio.pause(); s.audio.src = ""; });
  stems = [];
  duration = 0; loopA = loopB = null; tempo = 1.0;
  $("tempo").value = 100; $("tempoVal").textContent = "100%";
  $("seek").value = 0;
}
