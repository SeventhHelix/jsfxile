import { unzip, zipSync } from "https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js";
import * as core from "./core.js";
import * as db from "./db.js";
import * as audio from "./audio.js";

const { SLOTS } = core;
const $ = (id) => document.getElementById(id);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const UI_PACK_KEY = "jsfxile.ui.pack";
const FOLDER_KEY = "outputDir";
const GAME_PATH = "Documents\\My Games\\Path of Exile";

const MIME = { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4" };
const fsSupported = typeof window.showDirectoryPicker === "function";

const ui = {
  state: core.emptyState(),
  packs: [],
  pack: null,
  sounds: [],
  visible: [],
  selected: null,
  filter: "",
  pathCache: new Map(), // pack -> Set(paths)
  busy: false,
  trimOpen: null, // slot whose trim editor is open
  playing: null, // "lib:<path>" or "slot:<slot>"
  folder: null,
};

// ---------- helpers ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

const eq = () => el("span", { class: "eq", "aria-hidden": "true" }, el("i"), el("i"), el("i"));
const soundTitle = (path) => core.baseName(path).replace(/\.[^.]+$/, "");
const slotLabel = (slot) => core.SLOT_HINTS[slot];
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

let toastTimer = null;
function toast(msg, isError = false) {
  $("toastMsg").textContent = msg;
  $("toast").classList.toggle("error", isError);
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), isError ? 6000 : 3200);
}

function saveState() {
  try {
    localStorage.setItem(core.PRESETS_STORAGE_KEY, JSON.stringify(ui.state));
  } catch {
    toast("Couldn't save presets in this browser (storage blocked or full).", true);
  }
}

function loadState() {
  try {
    ui.state = core.parseState(localStorage.getItem(core.PRESETS_STORAGE_KEY));
  } catch {
    ui.state = core.emptyState();
  }
}

const currentPreset = () => (ui.state.current ? ui.state.presets[ui.state.current] : null);
const presetNames = () => Object.keys(ui.state.presets).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const blobFor = (path, data) => new Blob([data], { type: MIME[core.extOf(path)] || "application/octet-stream" });

async function packPaths(pack) {
  if (!ui.pathCache.has(pack)) {
    const exists = ui.packs.some((p) => p.name === pack);
    ui.pathCache.set(pack, new Set(exists ? await db.listSoundPaths(pack) : []));
  }
  return ui.pathCache.get(pack);
}

const refExists = async (ref) => (await packPaths(ref.pack)).has(ref.path);

// ---------- playback ----------

function markPlaying() {
  for (const li of $$("#soundList li[data-path]")) li.classList.toggle("playing", ui.playing === `lib:${li.dataset.path}`);
  for (const li of $$("#slotList .slot")) {
    const on = ui.playing === `slot:${li.dataset.slot}`;
    li.classList.toggle("playing", on);
    const btn = li.querySelector("[data-play]");
    if (btn) {
      btn.textContent = on ? "■" : "▶";
      btn.title = on ? "Stop" : "Play";
    }
  }
}

function stopPlayback() {
  audio.stop();
  ui.playing = null;
  markPlaying();
}

// The slot's sound as it will be exported: trimmed, loudness-matched, volume applied.
async function slotBuffer(preset, slot) {
  const ref = preset.slots[slot];
  const blob = await db.getSound(ref.pack, ref.path);
  if (!blob) throw new Error(`missing sound: ${core.baseName(ref.path)}`);
  const raw = await audio.decode(blob, core.refKey(ref));
  const trim = preset.trims[slot];
  const start = trim ? Math.min(trim.start, raw.duration) : 0;
  const end = trim && trim.end !== null ? Math.min(trim.end, raw.duration) : raw.duration;
  const gain = core.slotGain(preset, audio.measure(raw, start, end));
  return audio.render(raw, { start, end, gain });
}

async function playSlot(slot, restart = false) {
  const id = `slot:${slot}`;
  if (ui.playing === id && !restart) return stopPlayback();
  try {
    const buffer = await slotBuffer(currentPreset(), slot);
    ui.playing = id;
    markPlaying();
    await audio.playBuffer(buffer, () => {
      if (ui.playing === id) {
        ui.playing = null;
        markPlaying();
      }
    });
  } catch (err) {
    ui.playing = null;
    markPlaying();
    toast(`Couldn't play that slot: ${err.message || err}`, true);
  }
}

async function playRef(ref, id) {
  if (ui.playing === id) return stopPlayback();
  try {
    const blob = await db.getSound(ref.pack, ref.path);
    if (!blob) return toast("Sound is missing. Reassign it.", true);
    ui.playing = id;
    markPlaying();
    await audio.play(blob, () => {
      if (ui.playing === id) {
        ui.playing = null;
        markPlaying();
      }
    });
  } catch (err) {
    ui.playing = null;
    markPlaying();
    toast(`Couldn't play that sound: ${err.message || err}`, true);
  }
}

// ---------- overall state: steps, cue, stash header ----------

function renderChrome() {
  const preset = currentPreset();
  const filled = core.filledCount(preset);
  const step = ui.packs.length === 0 ? 1 : filled === 0 ? 2 : 3;
  for (const li of $$("#steps li")) {
    const n = Number(li.dataset.step);
    li.classList.toggle("now", n === step);
    li.classList.toggle("done", n < step);
    if (n === step) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  }

  const cue = $("cue");
  cue.replaceChildren();
  if (ui.selected) {
    cue.append(el("b", {}, soundTitle(ui.selected)), " → click a slot or press 1–7");
  } else if (ui.packs.length) {
    cue.append("Pick a sound, then click a slot.");
  } else {
  }
  document.body.classList.toggle("armed", !!ui.selected);

  const total = ui.packs.reduce((n, p) => n + (p.size || 0), 0);
  $("storage").textContent = ui.packs.length ? `${plural(ui.packs.length, "pack")} · ${core.formatBytes(total)}` : "";
  $("stashEmpty").hidden = ui.packs.length > 0;
  $("stashFull").hidden = ui.packs.length === 0;
}

// ---------- presets ----------

function renderPresets() {
  const sel = $("presetSelect");
  const names = presetNames();
  sel.replaceChildren(...names.map((n) => el("option", { value: n, selected: n === ui.state.current }, n)));
  sel.hidden = names.length === 0;
  const has = !!currentPreset();
  for (const id of ["presetRename", "presetDuplicate", "presetDelete", "presetExport"]) $(id).hidden = !has;
  $("presetExportAll").hidden = names.length < 2;
}

function selectPreset(name) {
  ui.state.current = name && ui.state.presets[name] ? name : null;
  saveState();
  renderPresets();
  renderSlots();
}

function createPreset(name, preset = core.emptyPreset()) {
  ui.state.presets[name] = core.clonePreset(preset);
  selectPreset(name);
}

function askPresetName(message, defaultName = "") {
  const input = prompt(message, defaultName);
  if (input === null) return null;
  const res = core.validatePresetName(input, presetNames());
  if (!res.ok) {
    toast(res.error, true);
    return null;
  }
  return res.name;
}

function ensurePreset() {
  if (!currentPreset()) createPreset(core.uniqueName("My preset", presetNames()));
  return currentPreset();
}

function wirePresets() {
  $("presetSelect").addEventListener("change", (e) => selectPreset(e.target.value));
  $("presetNew").addEventListener("click", () => {
    const name = askPresetName("Name your new preset:");
    if (name) createPreset(name);
  });
  $("presetRename").addEventListener("click", () => {
    const old = ui.state.current;
    if (!old) return;
    const input = prompt("Rename preset to:", old);
    if (input === null || input.trim() === old) return;
    const res = core.validatePresetName(input, presetNames());
    if (!res.ok) return toast(res.error, true);
    ui.state.presets[res.name] = ui.state.presets[old];
    delete ui.state.presets[old];
    selectPreset(res.name);
  });
  $("presetDuplicate").addEventListener("click", () => {
    const p = currentPreset();
    if (!p) return;
    const name = askPresetName("Name the copy:", core.uniqueName(`${ui.state.current} copy`, presetNames()));
    if (name) createPreset(name, p);
  });
  $("presetDelete").addEventListener("click", () => {
    const name = ui.state.current;
    if (!name || !confirm(`Delete preset "${name}"?`)) return;
    delete ui.state.presets[name];
    selectPreset(presetNames()[0] || null);
  });
  $("presetExport").addEventListener("click", () => exportPresets([ui.state.current]));
  $("presetExportAll").addEventListener("click", () => exportPresets(presetNames()));
  $("presetImport").addEventListener("click", () => $("presetImportInput").click());
  $("presetImportInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (/\.zip$/i.test(file.name)) return importZip(file);
    const { presets, error } = core.parseImportedPresets(await file.text());
    if (error) return toast(error, true);
    let last = null;
    for (const [name, p] of Object.entries(presets)) {
      last = core.uniqueName(name, presetNames());
      ui.state.presets[last] = p;
    }
    if (last) selectPreset(last);
    const n = Object.keys(presets).length;
    toast(n ? `Imported ${plural(n, "preset")}.` : "No presets in that file.");
  });
}

// ---------- slots ----------

let slotRenderToken = 0;

async function renderSlots(dropped = null) {
  const token = ++slotRenderToken;
  const preset = currentPreset();
  const rows = await Promise.all(
    SLOTS.map(async (slot, i) => {
      const ref = preset ? preset.slots[slot] : null;
      return { slot, i, ref, missing: ref ? !(await refExists(ref)) : false };
    })
  );
  if (token !== slotRenderToken) return;

  $("slotList").replaceChildren(...rows.map((row) => slotRow(row, dropped)));
  markPlaying();
  renderChrome();
  renderSend();
}

function slotRow({ slot, i, ref, missing }, dropped) {
  const preset = currentPreset();
  const trim = ref ? preset.trims[slot] : null;
  const sound = ref
    ? el(
        "div",
        { class: "sound" },
        eq(),
        el(
          "div",
          { style: "min-width:0" },
          el("span", { class: "file" }, soundTitle(ref.path) + (missing ? " (missing)" : "")),
          el("span", { class: "from" }, ref.pack, trim ? el("span", { class: "trimmed" }, ` · trimmed ${fmtTrim(trim)}`) : null)
        )
      )
    : el("div", { class: "sound" }, el("span", { class: "silent" }, "Empty"));
  sound.append(el("span", { class: "target" }, "Use here"));

  const acts = el("div", { class: "acts" });
  if (ref && !missing) {
    acts.append(el("button", { class: "btn", "data-play": "", title: "Play", "aria-label": `Play ${slotLabel(slot)}`, onclick: (e) => { e.stopPropagation(); playSlot(slot); } }, "▶"));
    acts.append(
      el("button", {
        class: `btn${ui.trimOpen === slot ? " on" : ""}`,
        title: "Trim",
        "aria-label": `Trim ${slotLabel(slot)}`,
        "aria-expanded": ui.trimOpen === slot ? "true" : "false",
        onclick: (e) => {
          e.stopPropagation();
          ui.trimOpen = ui.trimOpen === slot ? null : slot;
          renderSlots();
        },
      }, "✂")
    );
  }
  if (ref) {
    acts.append(el("button", { class: "btn", title: "Clear", "aria-label": `Clear ${slotLabel(slot)}`, onclick: (e) => { e.stopPropagation(); clearSlotUi(slot); } }, "✕"));
  }

  const li = el(
    "li",
    {
      class: `slot t${i + 1}${ref ? " filled" : ""}${missing ? " missing" : ""}${dropped === slot ? " dropped" : ""}`,
      "data-slot": slot,
      tabindex: "0",
      title: ui.selected ? `Use ${soundTitle(ui.selected)} for ${slotLabel(slot)}` : ref ? `${ref.pack} / ${ref.path}` : "",
      onclick: () => ui.selected && assignSelected(slot),
      onkeydown: (e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target === li && ui.selected) {
          e.preventDefault();
          assignSelected(slot);
        }
      },
    },
    el("kbd", { class: "key", title: `Press ${i + 1} to assign the selected sound` }, String(i + 1)),
    el("div", { class: "label" }, el("span", { class: "tier" }, slotLabel(slot)), el("span", { class: "code" }, `${slot}.mp3`)),
    sound,
    acts,
    ref && !missing && ui.trimOpen === slot ? trimmer(slot) : null
  );

  li.addEventListener("dragover", (e) => {
    if (e.dataTransfer.types.includes("application/x-jsfxile-sound")) {
      e.preventDefault();
      li.classList.add("dragover");
    }
  });
  li.addEventListener("dragleave", () => li.classList.remove("dragover"));
  li.addEventListener("drop", (e) => {
    const data = e.dataTransfer.getData("application/x-jsfxile-sound");
    li.classList.remove("dragover");
    if (!data) return;
    e.preventDefault();
    e.stopPropagation();
    assignRef(slot, JSON.parse(data));
  });
  return li;
}

const fmtSec = (s) => `${s.toFixed(2)}s`;
const fmtTrim = (t) => `${fmtSec(t.start)}–${t.end === null ? "end" : fmtSec(t.end)}`;

// Inline trim editor: waveform with two handles. Changes save as you drag and preview on release.
function trimmer(slot) {
  const preset = currentPreset();
  const ref = preset.slots[slot];
  const box = el("div", { class: "trimmer", onclick: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() });
  const canvas = el("canvas", { class: "wave", height: "56", "aria-hidden": "true" });
  const startIn = el("input", { type: "range", min: "0", step: "0.01", "aria-label": "Trim start (seconds)" });
  const endIn = el("input", { type: "range", min: "0", step: "0.01", "aria-label": "Trim end (seconds)" });
  const readout = el("span", { class: "readout" });
  const reset = el("button", { class: "btn quiet" }, "Reset");
  const done = el("button", { class: "btn quiet" }, "Done");
  box.append(
    el("div", { class: "wavebox" }, canvas, startIn, endIn),
    el("div", { class: "trimbar" }, readout, el("span", { class: "grow" }), reset, done)
  );

  (async () => {
    const blob = await db.getSound(ref.pack, ref.path);
    if (!blob) return;
    const raw = await audio.decode(blob, core.refKey(ref));
    const dur = raw.duration;
    const bars = audio.peaks(raw, 120);
    const max = Math.max(...bars, 0.0001);
    for (const input of [startIn, endIn]) input.max = dur.toFixed(2);
    const t = preset.trims[slot];
    startIn.value = t ? t.start : 0;
    endIn.value = t && t.end !== null ? t.end : dur;

    const draw = () => {
      const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
      const h = (canvas.height = 56 * devicePixelRatio);
      const g = canvas.getContext("2d");
      const tierColor = getComputedStyle(box).getPropertyValue("--tier").trim() || "#c8a25a";
      const s = Number(startIn.value) / dur;
      const e = Number(endIn.value) / dur;
      const bw = w / bars.length;
      g.clearRect(0, 0, w, h);
      bars.forEach((v, idx) => {
        const x = idx * bw;
        const pos = (idx + 0.5) / bars.length;
        const bh = Math.max(2 * devicePixelRatio, (v / max) * (h - 4));
        g.globalAlpha = pos >= s && pos <= e ? 1 : 0.22;
        g.fillStyle = tierColor;
        g.fillRect(x + bw * 0.15, (h - bh) / 2, bw * 0.7, bh);
      });
      g.globalAlpha = 1;
    };

    const update = () => {
      let s = Number(startIn.value);
      let e = Number(endIn.value);
      if (e - s < 0.02) {
        if (document.activeElement === startIn) s = Math.max(0, e - 0.02);
        else e = Math.min(dur, s + 0.02);
        startIn.value = s;
        endIn.value = e;
      }
      readout.textContent = `${fmtSec(s)} – ${fmtSec(e)}  ·  ${fmtSec(e - s)}`;
      core.setTrim(preset, slot, s, e >= dur - 0.005 ? null : e);
      draw();
    };
    const commit = () => {
      saveState();
      playSlot(slot, true);
    };
    for (const input of [startIn, endIn]) {
      input.addEventListener("input", update);
      input.addEventListener("change", commit);
    }
    reset.addEventListener("click", () => {
      startIn.value = 0;
      endIn.value = dur;
      update();
      saveState();
    });
    done.addEventListener("click", () => {
      ui.trimOpen = null;
      saveState();
      renderSlots();
    });
    update();
    requestAnimationFrame(draw);
  })().catch((err) => toast(`Couldn't load that sound: ${err.message || err}`, true));

  return box;
}

function assignRef(slot, ref) {
  if (ui.trimOpen === slot) ui.trimOpen = null;
  core.assignSlot(ensurePreset(), slot, ref);
  saveState();
  renderSlots(slot);
  toast(`${slotLabel(slot)}: ${soundTitle(ref.path)}`);
}

function assignSelected(slot) {
  if (!ui.selected || !ui.pack) return toast("Pick a sound first.");
  assignRef(slot, { pack: ui.pack, path: ui.selected });
}

function clearSlotUi(slot) {
  const preset = currentPreset();
  if (!preset) return;
  if (ui.playing === `slot:${slot}`) stopPlayback();
  core.clearSlot(preset, slot);
  saveState();
  renderSlots();
}

// ---------- stash ----------

async function refreshPacks(selectName) {
  ui.packs = await db.listPacks();
  ui.pathCache.clear();
  let pick = selectName || ui.pack || localStorage.getItem(UI_PACK_KEY);
  if (!ui.packs.some((p) => p.name === pick)) pick = ui.packs[0] ? ui.packs[0].name : null;
  await selectPack(pick);
}

async function selectPack(name) {
  ui.pack = name;
  ui.selected = null;
  try {
    if (name) localStorage.setItem(UI_PACK_KEY, name);
  } catch {
    /* ignore */
  }
  ui.sounds = name ? [...(await packPaths(name))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) : [];
  $("packSelect").replaceChildren(
    ...ui.packs.map((p) => el("option", { value: p.name, selected: p.name === ui.pack }, `${p.name}  (${p.count})`))
  );
  renderSounds();
  renderSlots();
}

function renderSounds() {
  const list = $("soundList");
  const q = ui.filter.trim().toLowerCase();
  ui.visible = q ? ui.sounds.filter((p) => p.toLowerCase().includes(q)) : ui.sounds;
  if (ui.visible.length === 0) {
    list.replaceChildren(el("li", { class: "none" }, q ? "Nothing in this pack matches that." : "This pack has no sounds."));
    return;
  }
  list.replaceChildren(
    ...ui.visible.map((path) => {
      const slash = path.lastIndexOf("/");
      const li = el(
        "li",
        { class: path === ui.selected ? "selected" : "", "data-path": path, draggable: "true", title: path },
        eq(),
        el("span", {}, slash >= 0 ? el("span", { class: "dir" }, path.slice(0, slash + 1)) : null, soundTitle(path)),
        el("span", { class: "ext" }, core.extOf(path).slice(1))
      );
      li.addEventListener("click", () => selectSound(path, true));
      li.addEventListener("dragstart", (e) => {
        selectSound(path, false);
        e.dataTransfer.setData("application/x-jsfxile-sound", JSON.stringify({ pack: ui.pack, path }));
        e.dataTransfer.effectAllowed = "copy";
      });
      return li;
    })
  );
  markPlaying();
}

function selectSound(path, playIt) {
  const changed = ui.selected !== path;
  ui.selected = path;
  for (const li of $$("#soundList li[data-path]")) {
    const on = li.dataset.path === path;
    li.classList.toggle("selected", on);
    if (on) li.scrollIntoView({ block: "nearest" });
  }
  if (playIt) playRef({ pack: ui.pack, path }, `lib:${path}`);
  if (changed) renderSlots();
}

function openSearch(form) {
  const q = form.querySelector("input").value.trim();
  window.open(q ? core.spritersSearchUrl(q) : "https://sounds.spriters-resource.com/", "_blank", "noopener");
}

function wireStash() {
  $("packSelect").addEventListener("change", (e) => selectPack(e.target.value));
  $("soundFilter").addEventListener("input", (e) => {
    ui.filter = e.target.value;
    renderSounds();
  });
  $("soundList").addEventListener("keydown", (e) => {
    if (!ui.visible.length || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    const idx = ui.visible.indexOf(ui.selected);
    const next = e.key === "ArrowDown" ? Math.min(ui.visible.length - 1, idx + 1) : Math.max(0, idx - 1);
    selectSound(ui.visible[next], true);
  });

  for (const b of $$('[data-act="addZip"]')) b.addEventListener("click", () => $("zipInput").click());
  for (const b of $$('[data-act="addFolder"]')) b.addEventListener("click", () => $("folderInput").click());
  for (const f of [$("findForm"), $("findFormEmpty")]) {
    f.addEventListener("submit", (e) => {
      e.preventDefault();
      openSearch(f);
    });
  }

  $("packRename").addEventListener("click", async () => {
    const old = ui.pack;
    if (!old) return;
    const input = prompt("Rename this pack to:", old);
    const name = input && input.trim();
    if (!name || name === old) return;
    if (ui.packs.some((p) => p.name === name)) return toast(`A pack named "${name}" already exists.`, true);
    await db.renamePack(old, name);
    for (const p of Object.values(ui.state.presets)) {
      for (const s of SLOTS) if (p.slots[s] && p.slots[s].pack === old) p.slots[s] = { ...p.slots[s], pack: name };
    }
    saveState();
    await refreshPacks(name);
  });

  $("packDelete").addEventListener("click", async () => {
    const name = ui.pack;
    if (!name) return;
    const used = Object.values(ui.state.presets).filter((p) => SLOTS.some((s) => p.slots[s] && p.slots[s].pack === name)).length;
    const note = used ? `\n\nUsed by ${plural(used, "preset")}.` : "";
    if (!confirm(`Remove "${name}"?${note}`)) return;
    stopPlayback();
    await db.deletePack(name);
    await refreshPacks();
    toast(`Removed "${name}".`);
  });

  $("zipInput").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    for (const f of files) await importZip(f);
  });
  $("folderInput").addEventListener("change", async (e) => {
    const files = [...e.target.files].map((f) => ({ path: f.webkitRelativePath || f.name, file: f }));
    e.target.value = "";
    await importFileList(files, "Folder");
  });
}

// ---------- importing ----------

function unzipAsync(bytes) {
  return new Promise((resolve, reject) => {
    unzip(bytes, { filter: (f) => core.isAudioFile(f.name) || core.isMarker(f.name) }, (err, out) => (err ? reject(err) : resolve(out)));
  });
}

function choosePackName(suggested) {
  const existing = ui.packs.map((p) => p.name);
  if (!existing.includes(suggested)) return { name: suggested, replace: false };
  if (confirm(`You already have a pack named "${suggested}".\n\nOK = replace it\nCancel = keep both`)) {
    return { name: suggested, replace: true };
  }
  return { name: core.uniqueName(suggested, existing), replace: false };
}

async function storePack(suggestedName, rawFiles) {
  const { entries, topFolder } = core.normalizeEntries(rawFiles.map((f) => f.path));
  if (entries.length === 0) return toast(`No sound files in "${suggestedName}".`, true);
  const byOriginal = new Map(rawFiles.map((f) => [f.path.replace(/\\/g, "/").replace(/^\/+/, ""), f.blob]));
  const files = entries.map((e) => ({ path: e.path, blob: byOriginal.get(e.original) }));
  const { name, replace } = choosePackName(core.packNameFrom(suggestedName, topFolder));
  if (replace) await db.deletePack(name);
  await db.savePack(name, files);
  requestPersistence();
  await refreshPacks(name);
  toast(`Added "${name}" (${plural(files.length, "sound")}).`);
}

// Any import (zip, folder, dropped files) lands here. Preset folders (.jsfxile.json or
// slot-named files) become presets; any other audio becomes a sound pack.
async function importFiles(sourceName, raw) {
  const blobs = new Map(raw.map((f) => [core.cleanPath(f.path), f.blob]));
  const markers = {};
  for (const [path, blob] of blobs) {
    if (!core.isMarker(path)) continue;
    try {
      markers[path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ""] = JSON.parse(await blob.text());
    } catch {
      /* unreadable marker: slot-named files still work */
    }
  }
  const { presets, loose } = core.detectPresets([...blobs.keys()], markers, core.presetNameFrom(sourceName));
  if (presets.length) await storePresets(sourceName, presets, blobs);
  if (loose.length) await storePack(sourceName, loose.map((path) => ({ path, blob: blobs.get(path) })));
  if (!presets.length && !loose.length) toast(`No sounds in "${sourceName}".`, true);
}

async function storePresets(sourceName, found, blobs) {
  const single = found.length === 1;
  let packName = single ? found[0].name : core.presetNameFrom(sourceName);
  const names = [];
  for (const p of found) names.push(core.uniqueName(p.name, names));

  const clashes = names.filter((n) => ui.state.presets[n]);
  const packClash = ui.packs.some((p) => p.name === packName);
  let replace = false;
  if (clashes.length || packClash) {
    const list = [...new Set([...clashes, ...(packClash ? [packName] : [])])].join(", ");
    replace = confirm(`Already have: ${list}\n\nOK = replace\nCancel = keep both`);
  }
  if (replace) {
    if (packClash) await db.deletePack(packName);
  } else {
    packName = core.uniqueName(packName, ui.packs.map((p) => p.name));
    names.forEach((n, i) => (names[i] = core.uniqueName(n, [...presetNames(), ...names.slice(0, i)])));
  }

  const files = [];
  const pathFor = (presetIdx, full) => (single ? core.baseName(full) : `${names[presetIdx]}/${core.baseName(full)}`);
  found.forEach((p, i) => {
    for (const full of p.files) files.push({ path: pathFor(i, full), blob: blobs.get(full) });
  });
  await db.savePack(packName, files);

  found.forEach((p, i) => {
    // Imported files are already final, so don't re-level or re-scale them.
    const preset = core.emptyPreset();
    preset.normalize = false;
    for (const s of SLOTS) if (p.slots[s]) preset.slots[s] = { pack: packName, path: pathFor(i, p.slots[s]) };
    ui.state.presets[names[i]] = preset;
  });
  saveState();
  requestPersistence();
  await refreshPacks(packName);
  selectPreset(names[0]);
  toast(single ? `Imported preset "${names[0]}".` : `Imported ${plural(names.length, "preset")}.`);
}

async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* best effort */
  }
}

async function withBusy(label, fn) {
  ui.busy = true;
  document.body.style.cursor = "progress";
  if (label) toast(label);
  renderSend();
  try {
    await fn();
  } catch (err) {
    console.error(err);
    toast(err && err.name === "QuotaExceededError" ? "Browser storage is full. Remove a pack and try again." : `Something went wrong: ${err.message || err}`, true);
  } finally {
    ui.busy = false;
    document.body.style.cursor = "";
    renderSend();
  }
}

async function importZip(file) {
  await withBusy(`Opening ${file.name}…`, async () => {
    const out = await unzipAsync(new Uint8Array(await file.arrayBuffer()));
    await importFiles(file.name, Object.entries(out).map(([path, data]) => ({ path, blob: blobFor(path, data) })));
  });
}

// files: [{path, file}]
async function importFileList(files, fallbackName) {
  const keep = files.filter((f) => core.isAudioFile(f.path) || core.isMarker(f.path));
  if (!keep.some((f) => core.isAudioFile(f.path))) return toast("No sounds found.", true);
  const root = keep[0].path.includes("/") ? keep[0].path.split("/")[0] : fallbackName;
  await withBusy("Adding…", () => importFiles(root, keep.map((f) => ({ path: f.path, blob: blobFor(f.path, f.file) }))));
}

function readEntryFiles(entry, prefix = "") {
  return new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((file) => resolve([{ path: prefix + entry.name, file }]), () => resolve([]));
      return;
    }
    const reader = entry.createReader();
    const all = [];
    const readBatch = () =>
      reader.readEntries(async (batch) => {
        if (batch.length === 0) {
          const nested = await Promise.all(all.map((child) => readEntryFiles(child, `${prefix}${entry.name}/`)));
          resolve(nested.flat());
          return;
        }
        all.push(...batch);
        readBatch();
      }, () => resolve([]));
    readBatch();
  });
}

function wireDrop() {
  const veil = $("dropVeil");
  let depth = 0;
  const isFileDrag = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
  window.addEventListener("dragenter", (e) => {
    if (!isFileDrag(e)) return;
    depth += 1;
    veil.hidden = false;
  });
  window.addEventListener("dragleave", (e) => {
    if (!isFileDrag(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) veil.hidden = true;
  });
  window.addEventListener("dragover", (e) => {
    if (isFileDrag(e)) e.preventDefault();
  });
  window.addEventListener("drop", async (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    depth = 0;
    veil.hidden = true;
    const items = [...e.dataTransfer.items].filter((i) => i.kind === "file");
    const entries = items.map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
    const plainFiles = [...e.dataTransfer.files];
    const zips = [];
    const loose = [];
    const folders = [];
    entries.forEach((entry, idx) => {
      const file = plainFiles[idx];
      if (entry && entry.isDirectory) folders.push(entry);
      else if (file && /\.zip$/i.test(file.name)) zips.push(file);
      else if (file && (core.isAudioFile(file.name) || core.isMarker(file.name))) loose.push({ path: file.name, file });
    });
    for (const z of zips) await importZip(z);
    for (const dir of folders) await importFileList(await readEntryFiles(dir), dir.name);
    if (loose.length) await importFileList(loose, "Dropped sounds");
    if (!zips.length && !folders.length && !loose.length) toast("Drop zips, folders or sound files.", true);
  });
}

// ---------- sending to the game ----------

function renderSend() {
  const preset = currentPreset();
  const filled = core.filledCount(preset);
  const ready = filled > 0 && !ui.busy;
  const save = $("saveFolder");
  const zip = $("downloadZip");
  save.hidden = !fsSupported;
  zip.classList.toggle("primary", !fsSupported);
  save.disabled = !ready;
  zip.disabled = !ready;
  $("normalize").checked = preset ? preset.normalize : true;
  $("volume").value = Math.round((preset ? preset.volume : 1) * 100);
  $("volumeOut").textContent = `${$("volume").value}%`;
  $("mix").hidden = filled === 0;

  let note;
  if (filled === 0) note = "Assign a sound first.";
  else if (fsSupported && ui.folder) note = `Saves to “${ui.folder.name}”.`;
  else if (fsSupported) note = "Pick your game folder on first save.";
  else note = "Extract into your game folder.";
  $("sendNote").textContent = note;
}

function logLines(lines) {
  $("log").replaceChildren(...lines.map(([ok, text]) => el("li", { class: ok ? "ok" : "fail" }, `${ok ? "✓" : "✗"} ${text}`)));
}

async function renderSlotAudio(action, preset = currentPreset()) {
  if (action.kind === "copy") {
    const blob = await db.getSound(action.source.pack, action.source.path);
    if (!blob) throw new Error(`missing sound: ${core.baseName(action.source.path)}`);
    return blob;
  }
  return audio.encodeMp3(await slotBuffer(preset, action.slot));
}

// Shareable zip: one folder per preset with its slot mp3s and a .jsfxile.json,
// the same layout the desktop app uses. Importing it here recreates the presets.
async function exportPresets(names) {
  names = names.filter((n) => ui.state.presets[n]);
  if (!names.length) return;
  await withBusy("Building zip…", async () => {
    const files = {};
    const lines = [];
    for (const name of names) {
      const preset = ui.state.presets[name];
      const dir = name.replace(/[\\/:*?"<>|]+/g, "_");
      for (const action of core.planSave(preset)) {
        if (action.kind === "delete") continue;
        try {
          files[`${dir}/${action.dest}`] = [new Uint8Array(await (await renderSlotAudio(action, preset)).arrayBuffer()), { level: 0 }];
        } catch (err) {
          lines.push([false, `${name} / ${slotLabel(action.slot)}: ${err.message || err}`]);
        }
      }
      files[`${dir}/${core.MARKER_FILENAME}`] = new TextEncoder().encode(core.markerJson(preset));
    }
    logLines(lines);
    const zipName = names.length === 1 ? `${names[0].replace(/[^\w.-]+/g, "_")}.zip` : "jsfxile-presets.zip";
    downloadBlob(new Blob([zipSync(files)], { type: "application/zip" }), zipName);
    toast(`Downloaded ${zipName}.`);
  });
}

async function getFolder() {
  let handle = ui.folder;
  if (handle && (await handle.requestPermission({ mode: "readwrite" })) !== "granted") handle = null;
  if (!handle) {
    handle = await window.showDirectoryPicker({ id: "poe-sounds", mode: "readwrite", startIn: "documents" });
    await db.kvSet(FOLDER_KEY, handle);
  }
  ui.folder = handle;
  return handle;
}

async function saveToFolder() {
  const preset = currentPreset();
  if (!preset) return;
  let dir;
  try {
    dir = await getFolder();
  } catch (err) {
    if (err && err.name === "AbortError") return;
    return toast(`Couldn't open that folder: ${err.message || err}`, true);
  }
  await withBusy(`Saving "${ui.state.current}"…`, async () => {
    const lines = [];
    let written = 0;
    for (const action of core.planSave(preset)) {
      const name = slotLabel(action.slot);
      try {
        if (action.kind === "delete") {
          try {
            await dir.removeEntry(action.dest);
            lines.push([true, `${name}: removed`]);
          } catch (err) {
            if (err.name !== "NotFoundError") throw err;
          }
          continue;
        }
        const blob = await renderSlotAudio(action);
        const w = await (await dir.getFileHandle(action.dest, { create: true })).createWritable();
        await w.write(blob);
        await w.close();
        written += 1;
        lines.push([true, `${name}: saved`]);
      } catch (err) {
        lines.push([false, `${name}: ${err.message || err}`]);
      }
    }
    logLines(lines);
    const failed = lines.filter(([ok]) => !ok).length;
    toast(failed ? `${written} saved, ${failed} failed.` : `Saved ${plural(written, "sound")}.`, failed > 0);
  });
}

async function downloadZip() {
  const preset = currentPreset();
  if (!preset) return;
  await withBusy("Building zip…", async () => {
    const files = {};
    const lines = [];
    for (const action of core.planSave(preset)) {
      if (action.kind === "delete") continue;
      try {
        files[action.dest] = [new Uint8Array(await (await renderSlotAudio(action)).arrayBuffer()), { level: 0 }];
      } catch (err) {
        lines.push([false, `${slotLabel(action.slot)}: ${err.message || err}`]);
      }
    }
    logLines(lines);
    if (Object.keys(files).length === 0) return toast("No sounds could be exported.", true);
    const safe = ui.state.current.replace(/[^\w.-]+/g, "_");
    downloadBlob(new Blob([zipSync(files)], { type: "application/zip" }), `jsfxile-${safe}.zip`);
    toast(`Downloaded jsfxile-${safe}.zip.`);
  });
}

function wireSend() {
  $("saveFolder").addEventListener("click", saveToFolder);
  $("downloadZip").addEventListener("click", downloadZip);
  $("gamePath").textContent = GAME_PATH;
  $("normalize").addEventListener("change", (e) => {
    const p = currentPreset();
    if (!p) return;
    p.normalize = e.target.checked;
    saveState();
  });
  $("volume").addEventListener("input", (e) => {
    const p = currentPreset();
    if (!p) return;
    p.volume = Number(e.target.value) / 100;
    $("volumeOut").textContent = `${e.target.value}%`;
  });
  $("volume").addEventListener("change", saveState);
  $("copyPath").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(GAME_PATH);
      toast("Copied.");
    } catch {
      toast("Couldn't copy.", true);
    }
  });
}

// ---------- global keys ----------

function wireGlobal() {
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest("input, select, textarea");
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-7]$/.test(e.key) && ui.selected) {
      e.preventDefault();
      assignSelected(SLOTS[Number(e.key) - 1]);
    } else if (e.key === "Escape") {
      stopPlayback();
    } else if (e.key === " " && e.target.closest("#soundList") && ui.selected) {
      e.preventDefault();
      playRef({ pack: ui.pack, path: ui.selected }, `lib:${ui.selected}`);
    }
  });
}

// ---------- boot ----------

async function boot() {
  loadState();
  if (!currentPreset() && presetNames().length) ui.state.current = presetNames()[0];
  wirePresets();
  wireStash();
  wireDrop();
  wireSend();
  wireGlobal();
  renderPresets();
  if (fsSupported) ui.folder = await db.kvGet(FOLDER_KEY).catch(() => null);
  try {
    await refreshPacks();
  } catch (err) {
    console.error(err);
    toast("This browser blocked storage (private window?). Sound packs can't be saved here.", true);
    renderChrome();
    renderSlots();
  }
}

boot();
