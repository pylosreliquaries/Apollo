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
window.apollo.onTranscribeProgress((msg) => { $("transcribeStatus").textContent = msg; });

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
let stems = [];        // { meta, audio, muted, soloed, volume, notesData, view, row, notesBtn }
let raf = null;
let duration = 0;
let loopA = null, loopB = null;
let tempo = 1.0;
let curManifest = null;      // the loaded manifest (carries _path for transcription)
let activeNotesStem = null;  // the stem whose notation is on screen
let transcribing = false;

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
  curManifest = manifest;
  $("nowTitle").textContent = manifest.title || "Untitled";
  $("nowSub").textContent = `${manifest.stems.length} stems · ${manifest.model}`;
  // Reset the notation UI for the new song.
  $("transcribeBtn").textContent = "♪ Transcribe to notation";
  $("transcribeBtn").disabled = false;
  $("transcribeStatus").textContent = "";
  closeNotation();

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
      <button class="sbtn btn-notes" title="Show notation" disabled>♪</button>
    </div>
    <input class="vol" type="range" min="0" max="100" value="100" title="Volume" />`;

  const mBtn = row.querySelector(".btn-mute");
  const sBtn = row.querySelector(".btn-solo");
  const nBtn = row.querySelector(".btn-notes");
  const vol = row.querySelector(".vol");
  state.row = row;
  state.notesBtn = nBtn;
  state.muteBtn = mBtn;

  nBtn.addEventListener("click", () => {
    if (!state.notesData) return;
    if (activeNotesStem === state) closeNotation();
    else openNotation(state);
  });

  mBtn.addEventListener("click", () => {
    setStemMuted(state, !state.muted);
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

// Set a stem's mute state and keep its row buttons in sync (shared by the mute
// button and by scoring, which mutes the stem you're being graded on).
function setStemMuted(state, val) {
  state.muted = val;
  if (state.muteBtn) state.muteBtn.classList.toggle("on-mute", val);
  if (state.row) state.row.classList.toggle("muted", val);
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
    if (activeNotesStem) {
      if (notationMode === "playalong") {
        window.PlayAlong.frame(t);
        if (window.Scoring.isActive()) window.Scoring.update(t);
      } else {
        window.Notation.tick(t);
      }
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
  closeNotation();
  stems.forEach((s) => { s.audio.pause(); s.audio.src = ""; });
  stems = [];
  duration = 0; loopA = loopB = null; tempo = 1.0;
  $("tempo").value = 100; $("tempoVal").textContent = "100%";
  $("seek").value = 0;
}

// ---- Notation (Stage 2) ---------------------------------------------------
const VIEW_LABEL = { tab: "Tab", roll: "Piano roll", grid: "Rhythm" };

$("transcribeBtn").addEventListener("click", async () => {
  if (!curManifest || !curManifest._path || transcribing) return;
  transcribing = true;
  $("transcribeBtn").disabled = true;
  $("transcribeStatus").textContent = "Analyzing stems… the first run downloads the model.";
  try {
    const m = await window.apollo.transcribe(curManifest._path);
    for (const rs of m.stems || []) {
      const st = stems.find((s) => s.meta.name === rs.name);
      if (st && rs.notesData) {
        st.notesData = rs.notesData;
        st.view = rs.view;
        if (st.notesBtn) { st.notesBtn.disabled = false; st.notesBtn.classList.add("ready"); }
      }
    }
    curManifest = m;
    const n = stems.filter((s) => s.notesData).length;
    $("transcribeStatus").textContent = n
      ? `Notation ready for ${n} stem${n > 1 ? "s" : ""} — tap ♪ on a stem.`
      : "No notation was produced.";
    $("transcribeBtn").textContent = "♪ Re-transcribe";
  } catch (err) {
    $("transcribeStatus").textContent = "⚠ " + (err && err.message ? err.message : err);
  } finally {
    transcribing = false;
    $("transcribeBtn").disabled = false;
  }
});

let notationMode = "timeline";   // "timeline" | "playalong" — sticky across stems
let countingIn = false;
let scoringStem = null;          // the stem currently being graded
let scorePrevMuted = false;      // its mute state before scoring muted it

function openNotation(state) {
  stopScoring();                 // don't carry a grading session onto a new stem
  activeNotesStem = state;
  stems.forEach((s) => s.row && s.row.classList.toggle("showing-notes", s === state));
  $("notationPanel").classList.remove("hidden");
  const d = state.notesData;
  $("notationTitle").textContent = `${state.meta.label} · ${VIEW_LABEL[state.view] || "Notes"}`;
  const count = d.kind === "grid" ? (d.onsets || []).length : (d.notes || []).length;
  $("notationHint").textContent = d.kind === "grid" ? `${count} hits` : `${count} notes`;
  applyNotationMode();
}

// Show whichever view (static timeline vs falling highway) is selected for the
// currently-open stem.
function applyNotationMode() {
  if (!activeNotesStem) return;
  const play = notationMode === "playalong";
  $("modeTimeline").classList.toggle("active", !play);
  $("modePlayalong").classList.toggle("active", play);
  $("notation").classList.toggle("hidden", play);
  $("highwayWrap").classList.toggle("hidden", !play);
  $("countInBtn").style.display = play ? "" : "none";
  $("scoreBtn").style.display = play ? "" : "none";
  if (!play) stopScoring();      // leaving the highway ends any grading session
  if (play) window.PlayAlong.open($("highway"), activeNotesStem.notesData, activeNotesStem.meta.color);
  else window.Notation.open($("notation"), activeNotesStem.notesData, activeNotesStem.meta.color);
}

async function startScoring(state) {
  scoringStem = state;
  scorePrevMuted = state.muted;
  setStemMuted(state, true);     // hear the band, not the recorded part — mic hears you
  applyMix();
  $("scoreBtn").classList.add("on");
  $("scoreBtn").textContent = "■ Stop scoring";
  $("scoreHud").classList.remove("hidden");
  $("scoreHint").classList.remove("hidden");
  const ok = await window.Scoring.start(state.notesData);
  if (!ok) stopScoring();        // mic unavailable
}

function stopScoring() {
  if (!scoringStem) return;
  if (window.Scoring) window.Scoring.stop();
  setStemMuted(scoringStem, scorePrevMuted);
  applyMix();
  scoringStem = null;
  $("scoreBtn").classList.remove("on");
  $("scoreBtn").textContent = "🎙 Score my playing";
  $("scoreHud").classList.add("hidden");
  $("scoreHint").classList.add("hidden");
}

$("scoreBtn").addEventListener("click", () => {
  if (!activeNotesStem) return;
  if (scoringStem) stopScoring();
  else startScoring(activeNotesStem);
});

function closeNotation() {
  stopScoring();
  activeNotesStem = null;
  stems.forEach((s) => s.row && s.row.classList.remove("showing-notes"));
  if (window.Notation) window.Notation.clear();
  if (window.PlayAlong) window.PlayAlong.close();
  $("highwayWrap").classList.add("hidden");
  $("countInBtn").style.display = "none";
  $("countIn").classList.add("hidden");
  countingIn = false;
  $("notationPanel").classList.add("hidden");
}

$("modeTimeline").addEventListener("click", () => { notationMode = "timeline"; applyNotationMode(); });
$("modePlayalong").addEventListener("click", () => { notationMode = "playalong"; applyNotationMode(); });
window.addEventListener("resize", () => {
  if (activeNotesStem && notationMode === "playalong") window.PlayAlong.resize();
});

// 3-2-1 visual count-in (tempo-agnostic), then play from the current position.
$("countInBtn").addEventListener("click", () => {
  const m = master();
  if (!m || countingIn) return;
  stems.forEach((s) => s.audio.pause());
  $("playBtn").textContent = "▶";
  countingIn = true;
  const overlay = $("countIn");
  overlay.classList.remove("hidden");
  let n = 3;
  overlay.textContent = n;
  overlay.classList.add("pulse");
  const iv = setInterval(() => {
    n -= 1;
    overlay.classList.remove("pulse"); void overlay.offsetWidth; overlay.classList.add("pulse");
    if (n > 0) overlay.textContent = n;
    else if (n === 0) overlay.textContent = "GO";
    else {
      clearInterval(iv);
      overlay.classList.add("hidden");
      overlay.classList.remove("pulse");
      countingIn = false;
      syncAll(m.currentTime);
      stems.forEach((s) => s.audio.play());
      $("playBtn").textContent = "⏸";
    }
  }, 600);
});

// ===========================================================================
// The Academy — beginner → death metal roadmaps (data in lessons.js).
// ===========================================================================
$("navPlay").addEventListener("click", () => showView("play"));
$("navLearn").addEventListener("click", () => showView("learn"));
$("navCoach").addEventListener("click", () => showView("coach"));
$("navTuner").addEventListener("click", () => showView("tuner"));
$("navJam").addEventListener("click", () => showView("jam"));

function showView(which) {
  const views = { play: "playView", learn: "learnView", coach: "coachView", tuner: "tunerView", jam: "jamView" };
  const navs = { play: "navPlay", learn: "navLearn", coach: "navCoach", tuner: "navTuner", jam: "navJam" };
  for (const [key, id] of Object.entries(views)) $(id).classList.toggle("hidden", key !== which);
  for (const [key, id] of Object.entries(navs)) $(id).classList.toggle("active", key === which);

  if (which === "learn" && !learnBuilt) buildAcademy();
  if (which === "tuner" && window.Tuner) window.Tuner.build();
  if (which === "jam" && window.Band) window.Band.build();

  // release any audio owned by the views we're leaving
  if (which !== "coach" && window.Coach) window.Coach.stopIfRunning();
  if (which !== "tuner" && window.Tuner) window.Tuner.stopIfRunning();
  if (which !== "jam" && window.Band) window.Band.stopIfRunning();
}

let learnBuilt = false;
let curInst = null;
let curGenre = null;

function buildAcademy() {
  const ip = $("instrumentPicker");
  const gp = $("genrePicker");

  ip.innerHTML = Object.keys(window.INSTRUMENTS).map((k) => {
    const it = window.INSTRUMENTS[k];
    return `<button class="inst-btn" data-key="${k}" style="--c:${it.color}">
      <span class="inst-icon">${it.icon}</span><span class="inst-label">${it.label}</span></button>`;
  }).join("");

  gp.innerHTML = Object.keys(window.GENRES).map((k) => {
    const g = window.GENRES[k];
    return `<button class="genre-btn" data-key="${k}">
      <span class="inst-icon">${g.icon}</span><span class="inst-label">${g.label}</span></button>`;
  }).join("");

  ip.querySelectorAll(".inst-btn").forEach((b) =>
    b.addEventListener("click", () => { curInst = b.dataset.key; markActive(); renderPath(); }));
  gp.querySelectorAll(".genre-btn").forEach((b) =>
    b.addEventListener("click", () => { curGenre = b.dataset.key; markActive(); renderPath(); }));

  curInst = Object.keys(window.INSTRUMENTS)[0];
  curGenre = window.GENRES.metal ? "metal" : Object.keys(window.GENRES)[0];
  learnBuilt = true;
  markActive();
  renderPath();
}

function markActive() {
  document.querySelectorAll(".inst-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.key === curInst));
  document.querySelectorAll(".genre-btn").forEach((b) =>
    b.classList.toggle("active", b.dataset.key === curGenre));
}

// Stitch instrument foundations (levels 1-4) + genre specialization (5-6).
function renderPath() {
  const inst = window.INSTRUMENTS[curInst];
  const genre = window.GENRES[curGenre];
  const combined = [
    ...inst.foundations.map((t, i) => ({ ...t, level: i + 1, kind: "foundation" })),
    ...genre.tiers.map((t, i) => ({ ...t, level: inst.foundations.length + 1 + i, kind: "genre" })),
  ];

  const tiersHtml = combined.map((t, i) => {
    const skills = t.skills.map((s) => `<li>${s}</li>`).join("");
    const open = i === 0 ? " open" : "";
    const isPeak = i === combined.length - 1;
    const tag = t.kind === "genre" ? `<span class="tier-tag">${genre.label}</span>` : "";
    return `
      <div class="tier${open}" style="--c:${inst.color}">
        <div class="tier-head">
          <div class="tier-badge">${t.level}</div>
          <div class="tier-heading">
            <div class="tier-name">${t.name} ${tag}${isPeak ? ` <span class="skull">${genre.icon}</span>` : ""}</div>
            <div class="tier-goal">${t.goal}</div>
          </div>
          <div class="tier-caret">▾</div>
        </div>
        <div class="tier-body">
          <div class="tier-section-label">Key skills</div>
          <ul class="tier-skills">${skills}</ul>
          <div class="tier-drill"><b>Drill:</b> ${t.drill}</div>
          <button class="drill-btn" data-idx="${i}">🎙 Practice with Coach</button>
        </div>
      </div>`;
  }).join("");

  $("roadmap").innerHTML = `
    <div class="inst-intro" style="--c:${inst.color}">
      <div class="inst-intro-top"><span class="inst-icon big">${inst.icon}</span>
        <div><div class="inst-title">${genre.label} ${inst.label} <span class="peak-emoji">${genre.icon}</span></div>
        <div class="inst-blurb">Beginner → ${genre.label.toLowerCase()} mastery. ${genre.blurb}</div></div></div>
      <div class="inst-gear"><b>Gear:</b> ${inst.gear}</div>
    </div>
    <div class="tiers">${tiersHtml}</div>`;

  $("roadmap").querySelectorAll(".tier-head").forEach((head) => {
    head.addEventListener("click", () => head.parentElement.classList.toggle("open"));
  });

  // "Practice with Coach" — jump to Coach, set tempo from the drill text, listen.
  $("roadmap").querySelectorAll(".drill-btn").forEach((b) => {
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      const t = combined[+b.dataset.idx];
      const m = /(\d{2,3})\s*bpm/i.exec(t.drill);
      const bpm = m ? +m[1] : null;
      showView("coach");
      window.Coach.applyDrill({
        title: `${genre.label} ${inst.label} · ${t.name}`,
        drill: t.drill,
        tempo: bpm,
      });
    });
  });
}
