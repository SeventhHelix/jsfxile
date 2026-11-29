import { unzip, zipSync } from "https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js";
import * as core from "./core.js?v=11";
import * as db from "./db.js?v=11";
import * as audio from "./audio.js?v=11";
import { icon, hydrateIcons } from "./icons.js?v=11";

const $ = (id) => document.getElementById(id);
const $$ = (sel) => [...document.querySelectorAll(sel)];
const UI_PACK_KEY = "jsfxile.ui.pack";
const FOLDER_KEY = "outputDir";
const GAME_PATH = "Documents\\My Games\\Path of Exile";

const MIME = { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4" };
const fsSupported = typeof window.showDirectoryPicker === "function";

const ui = {
  state: core.emptyState(),
  settings: core.defaultSettings(),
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
const fields = () => ui.settings.fields;
const fieldOf = (key) => fields().find((f) => f.key === key);
const slotLabel = (key) => (fieldOf(key) || { label: core.labelFor(key) }).label;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

let toastTimer = null;
// withUndo shows an Undo button that reverts the most recent checkpoint.
function toast(msg, isError = false, withUndo = false) {
  $("toastMsg").textContent = msg;
  $("toast").classList.toggle("error", isError);
  $("toastUndo").hidden = !withUndo;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), isError || withUndo ? 6000 : 3200);
}

// ---------- undo ----------
// Each checkpoint snapshots presets + settings before a change. `restore` handles
// anything outside those (sound pack data in IndexedDB).

const undoStack = [];

function checkpoint(label, restore = null) {
  undoStack.push({ label, state: JSON.stringify(ui.state), settings: JSON.stringify(ui.settings), restore });
  if (undoStack.length > 50) undoStack.shift();
}

async function undo() {
  const step = undoStack.pop();
  if (!step) return toast("Nothing to undo.");
  stopPlayback();
  ui.state = core.parseState(step.state);
  ui.settings = core.parseSettings(step.settings);
  ui.trimOpen = null;
  saveState();
  saveSettings();
  try {
    if (step.restore) await step.restore();
  } catch (err) {
    toast(`Couldn't fully undo: ${err.message || err}`, true);
  }
  renderPresets();
  if (!$("settings").hidden) renderSettings();
  await refreshPacks();
  toast(`Undone: ${step.label}`);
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
  try {
    const raw = localStorage.getItem(core.SETTINGS_STORAGE_KEY);
    ui.settings = raw ? core.parseSettings(raw) : core.defaultSettings();
  } catch {
    ui.settings = core.defaultSettings();
  }
}

function saveSettings() {
  try {
    localStorage.setItem(core.SETTINGS_STORAGE_KEY, JSON.stringify(ui.settings));
  } catch {
    toast("Couldn't save settings in this browser.", true);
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
      btn.replaceChildren(icon(on ? "stop" : "play"));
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
  const edit = core.getEdit(preset, slot);
  const start = Math.min(edit.start, raw.duration);
  const end = edit.end !== null ? Math.min(edit.end, raw.duration) : raw.duration;
  // Trim, then filter, then level: loudness matching measures the filtered sound,
  // and the slot's own gain sits on top of that.
  const cut = audio.render(raw, { start, end, gain: 1 });
  const filtered = await audio.applyFilters(cut, edit.lowCut || 0, edit.highCut || 0);
  const gain = core.slotGain(preset, audio.measure(filtered, 0, filtered.duration)) * core.dbToGain(edit.gain);
  return audio.render(filtered, { gain });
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
  const filled = core.filledCount(preset, fields());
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
    const n = Math.min(9, fields().length);
    cue.append(el("b", {}, soundTitle(ui.selected)), n ? ` → Assign on a slot, or press 1–${n}` : " → Assign on a slot");
  } else if (ui.packs.length) {
    cue.append("Pick a sound, then Assign it to a slot.");
  }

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

// ---------- in-page dialogs ----------
// Native confirm()/prompt() can be silenced by the browser ("don't allow this site to
// prompt"), which made Delete/Remove do nothing. These always show.

function ask(message, { input = null, buttons }) {
  const dlg = $("dlg");
  const field = $("dlgInput");
  $("dlgMsg").textContent = message;
  field.hidden = input === null;
  field.value = input ?? "";
  $("dlgBtns").replaceChildren(
    ...buttons.map((b) => el("button", { class: `btn${b.primary ? " primary" : ""}${b.danger ? " dangerbtn" : ""}`, value: b.value }, b.label))
  );
  dlg.returnValue = "";
  dlg.showModal();
  if (input !== null) {
    field.focus();
    field.select();
  } else {
    dlg.querySelector(".btn.primary")?.focus();
  }
  return new Promise((resolve) => {
    dlg.addEventListener("close", () => resolve({ value: dlg.returnValue || "cancel", text: field.value }), { once: true });
  });
}

async function confirmBox(message, okLabel = "OK", danger = false) {
  const r = await ask(message, { buttons: [{ label: okLabel, value: "ok", primary: true, danger }, { label: "Cancel", value: "cancel" }] });
  return r.value === "ok";
}

async function promptBox(message, value = "") {
  const r = await ask(message, { input: value, buttons: [{ label: "OK", value: "ok", primary: true }, { label: "Cancel", value: "cancel" }] });
  return r.value === "ok" ? r.text : null;
}

// "replace" | "keep" | "cancel"
async function replaceOrKeep(message) {
  const r = await ask(message, {
    buttons: [
      { label: "Replace", value: "replace", primary: true },
      { label: "Keep both", value: "keep" },
      { label: "Cancel", value: "cancel" },
    ],
  });
  return r.value;
}

async function askPresetName(message, defaultName = "") {
  const input = await promptBox(message, defaultName);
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
  $("presetNew").addEventListener("click", async () => {
    const name = await askPresetName("New preset name:");
    if (!name) return;
    checkpoint(`new preset "${name}"`);
    createPreset(name);
  });
  $("presetRename").addEventListener("click", async () => {
    const old = ui.state.current;
    if (!old) return;
    const input = await promptBox("Rename preset:", old);
    if (input === null || input.trim() === old) return;
    const res = core.validatePresetName(input, presetNames());
    if (!res.ok) return toast(res.error, true);
    checkpoint(`rename "${old}"`);
    ui.state.presets[res.name] = ui.state.presets[old];
    delete ui.state.presets[old];
    selectPreset(res.name);
  });
  $("presetDuplicate").addEventListener("click", async () => {
    const p = currentPreset();
    if (!p) return;
    const name = await askPresetName("Copy name:", core.uniqueName(`${ui.state.current} copy`, presetNames()));
    if (!name) return;
    checkpoint(`duplicate "${ui.state.current}"`);
    createPreset(name, p);
  });
  $("presetDelete").addEventListener("click", async () => {
    const name = ui.state.current;
    if (!name || !(await confirmBox(`Delete preset "${name}"?`, "Delete", true))) return;
    checkpoint(`delete "${name}"`);
    delete ui.state.presets[name];
    selectPreset(presetNames()[0] || null);
    toast(`Deleted "${name}".`, false, true);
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
    checkpoint(`import ${file.name}`);
    let last = null;
    for (const [name, p] of Object.entries(presets)) {
      last = core.uniqueName(name, presetNames());
      ui.state.presets[last] = p;
    }
    if (last) selectPreset(last);
    const n = Object.keys(presets).length;
    toast(n ? `Imported ${plural(n, "preset")}.` : "No presets in that file.", false, n > 0);
  });
}

// ---------- slots ----------

let slotRenderToken = 0;

async function renderSlots(dropped = null) {
  const token = ++slotRenderToken;
  const preset = currentPreset();
  const rows = await Promise.all(
    fields().map(async (field, i) => {
      const ref = preset ? preset.slots[field.key] || null : null;
      return { field, slot: field.key, i, ref, missing: ref ? !(await refExists(ref)) : false };
    })
  );
  if (token !== slotRenderToken) return;
  if (rows.length === 0) {
    $("slotList").replaceChildren(el("li", { class: "nofields" }, "No fields. Add some in ⚙."));
  } else {
    $("slotList").replaceChildren(...rows.map((row) => slotRow(row, dropped)));
  }
  markPlaying();
  renderChrome();
  renderSend();
  renderSimButtons();
}

function slotRow({ field, slot, i, ref, missing }, dropped) {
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
          el("span", { class: "from" }, ref.pack, trim ? el("span", { class: "trimmed" }, ` · ${fmtEdit(trim)}`) : null)
        )
      )
    : el("div", { class: "sound" }, el("span", { class: "silent" }, "Empty"));

  const acts = el("div", { class: "acts" });
  if (ui.selected && !(ref && ref.pack === ui.pack && ref.path === ui.selected)) {
    // Assigning is always a deliberate click on this button, never the row itself.
    acts.append(
      el("button", {
        class: "btn assign",
        title: `Use ${soundTitle(ui.selected)} for ${field.label}`,
        "aria-label": `Assign ${soundTitle(ui.selected)} to ${field.label}`,
        onclick: (e) => { e.stopPropagation(); assignSelected(slot); },
      }, "Assign")
    );
  }
  if (ref && !missing) {
    acts.append(el("button", { class: "btn", "data-play": "", "data-tone": "play", title: "Play", "aria-label": `Play ${slotLabel(slot)}`, onclick: (e) => { e.stopPropagation(); playSlot(slot); } }, icon("play")));
    acts.append(
      el("button", {
        class: `btn${ui.trimOpen === slot ? " on" : ""}`,
        "data-tone": "edit",
        title: "Edit: trim, filters, gain",
        "aria-label": `Edit ${slotLabel(slot)}`,
        "aria-expanded": ui.trimOpen === slot ? "true" : "false",
        onclick: (e) => {
          e.stopPropagation();
          ui.trimOpen = ui.trimOpen === slot ? null : slot;
          renderSlots();
        },
      }, icon("scissors"))
    );
  }
  if (ref) {
    acts.append(el("button", { class: "btn", "data-tone": "danger", title: "Clear", "aria-label": `Clear ${slotLabel(slot)}`, onclick: (e) => { e.stopPropagation(); clearSlotUi(slot); } }, icon("x")));
  }

  const li = el(
    "li",
    {
      class: `slot t${(i % 7) + 1}${ref ? " filled" : ""}${missing ? " missing" : ""}${dropped === slot ? " dropped" : ""}`,
      "data-slot": slot,
      tabindex: "0",
      title: ref ? `${ref.pack} / ${ref.path}` : "",
      onclick: () => ref && !missing && playSlot(slot),
      onkeydown: (e) => {
        if ((e.key === "Enter" || e.key === " ") && e.target === li && ref && !missing) {
          e.preventDefault();
          playSlot(slot);
        }
      },
    },
    i < 9 ? el("kbd", { class: "key", title: `Press ${i + 1} to assign the selected sound` }, String(i + 1)) : el("span", { class: "key blank" }),
    el("div", { class: "label" }, el("span", { class: "tier" }, field.label), el("span", { class: "code" }, core.fieldFile(field))),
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
const fmtHz = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${hz} Hz`);
const fmtDb = (db) => `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
function fmtEdit(t) {
  const parts = [];
  if (t.start > 0 || t.end !== null) parts.push(`${fmtSec(t.start)}–${t.end === null ? "end" : fmtSec(t.end)}`);
  if (t.lowCut) parts.push(`low cut ${fmtHz(t.lowCut)}`);
  if (t.highCut) parts.push(`high cut ${fmtHz(t.highCut)}`);
  if (t.gain) parts.push(fmtDb(t.gain));
  return parts.join(" · ");
}

// Inline editor: waveform with trim handles, then low cut / high cut / gain sliders.
// Changes save as you drag and the result plays on release. Double-click a slider to reset it.
function trimmer(slot) {
  const preset = currentPreset();
  const ref = preset.slots[slot];
  const box = el("div", { class: "trimmer", onclick: (e) => e.stopPropagation(), onkeydown: (e) => e.stopPropagation() });
  const canvas = el("canvas", { class: "wave", height: "56", "aria-hidden": "true" });
  const startIn = el("input", { type: "range", min: "0", step: "0.01", "aria-label": "Trim start (seconds)" });
  const endIn = el("input", { type: "range", min: "0", step: "0.01", "aria-label": "Trim end (seconds)" });
  const readout = el("span", { class: "readout" });
  const reset = el("button", { class: "btn icon", "data-tone": "edit", title: "Reset trim, filters and gain", "aria-label": "Reset all edits" }, icon("reset"));
  const done = el("button", { class: "btn quiet" }, "Done");

  const knob = (label, attrs) => {
    const input = el("input", { type: "range", ...attrs, "aria-label": label });
    const out = el("span", { class: "readout" });
    return { input, out, row: el("label", { class: "fxrow" }, el("span", { class: "fxname" }, label), input, out) };
  };
  const low = knob("Low cut", { min: "0", max: "100", step: "1" });
  const high = knob("High cut", { min: "0", max: "100", step: "1" });
  const gain = knob("Gain", { min: String(core.GAIN_RANGE[0]), max: String(core.GAIN_RANGE[1]), step: "0.5" });

  box.append(
    el("div", { class: "wavebox" }, canvas, startIn, endIn),
    el("div", { class: "trimbar" }, readout),
    el("div", { class: "fx" }, low.row, high.row, gain.row),
    el("div", { class: "trimbar" }, el("span", { class: "grow" }), reset, done)
  );

  (async () => {
    const blob = await db.getSound(ref.pack, ref.path);
    if (!blob) return;
    const raw = await audio.decode(blob, core.refKey(ref));
    const dur = raw.duration;
    const bars = audio.peaks(raw, 120);
    const max = Math.max(...bars, 0.0001);
    for (const input of [startIn, endIn]) input.max = dur.toFixed(2);
    const t = core.getEdit(preset, slot);
    startIn.value = t.start;
    endIn.value = t.end !== null ? t.end : dur;
    low.input.value = core.sliderFromLowCut(t.lowCut || 0);
    high.input.value = core.sliderFromHighCut(t.highCut || 0);
    gain.input.value = t.gain || 0;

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

    let gesture = true; // the initial sync below isn't a user change
    const update = () => {
      if (!gesture) {
        checkpoint(`edit ${slotLabel(slot)}`);
        gesture = true;
      }
      let s = Number(startIn.value);
      let e = Number(endIn.value);
      if (e - s < 0.02) {
        if (document.activeElement === startIn) s = Math.max(0, e - 0.02);
        else e = Math.min(dur, s + 0.02);
        startIn.value = s;
        endIn.value = e;
      }
      const lowCut = core.lowCutFromSlider(Number(low.input.value));
      const highCut = core.highCutFromSlider(Number(high.input.value));
      const db = Number(gain.input.value);
      readout.textContent = `${fmtSec(s)} – ${fmtSec(e)}  ·  ${fmtSec(e - s)}`;
      low.out.textContent = lowCut ? fmtHz(lowCut) : "Off";
      high.out.textContent = highCut ? fmtHz(highCut) : "Off";
      gain.out.textContent = fmtDb(db);
      low.row.classList.toggle("active", !!lowCut);
      high.row.classList.toggle("active", !!highCut);
      gain.row.classList.toggle("active", db !== 0);
      core.setEdit(preset, slot, { start: s, end: e >= dur - 0.005 ? null : e, lowCut, highCut, gain: db });
      draw();
    };
    const commit = () => {
      gesture = false;
      saveState();
      playSlot(slot, true);
    };
    for (const input of [startIn, endIn, low.input, high.input, gain.input]) {
      input.addEventListener("input", update);
      input.addEventListener("change", commit);
    }
    // Double-click a filter or gain slider to switch it back off.
    for (const [k, off] of [[low, 0], [high, 100], [gain, 0]]) {
      k.input.addEventListener("dblclick", () => {
        k.input.value = off;
        update();
        commit();
      });
    }
    reset.addEventListener("click", () => {
      startIn.value = 0;
      endIn.value = dur;
      low.input.value = 0;
      high.input.value = 100;
      gain.input.value = 0;
      update();
      gesture = false;
      saveState();
    });
    done.addEventListener("click", () => {
      ui.trimOpen = null;
      saveState();
      renderSlots();
    });
    update();
    gesture = false;
    requestAnimationFrame(draw);
  })().catch((err) => toast(`Couldn't load that sound: ${err.message || err}`, true));

  return box;
}

function assignRef(slot, ref) {
  checkpoint(`assign ${slotLabel(slot)}`);
  if (ui.trimOpen === slot) ui.trimOpen = null;
  core.assignSlot(ensurePreset(), slot, ref);
  saveState();
  renderSlots(slot);
  toast(`${slotLabel(slot)}: ${soundTitle(ref.path)}`, false, true);
}

function assignSelected(slot) {
  if (!ui.selected || !ui.pack) return toast("Pick a sound first.");
  assignRef(slot, { pack: ui.pack, path: ui.selected });
}

function clearSlotUi(slot) {
  const preset = currentPreset();
  if (!preset) return;
  if (ui.playing === `slot:${slot}`) stopPlayback();
  checkpoint(`clear ${slotLabel(slot)}`);
  core.clearSlot(preset, slot);
  saveState();
  renderSlots();
  toast(`Cleared ${slotLabel(slot)}.`, false, true);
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
    const input = await promptBox("Rename pack:", old);
    const name = input && input.trim();
    if (!name || name === old) return;
    if (ui.packs.some((p) => p.name === name)) return toast(`A pack named "${name}" already exists.`, true);
    checkpoint(`rename pack "${old}"`, () => db.renamePack(name, old));
    await db.renamePack(old, name);
    for (const p of Object.values(ui.state.presets)) {
      for (const s of Object.keys(p.slots)) if (p.slots[s].pack === old) p.slots[s] = { ...p.slots[s], pack: name };
    }
    saveState();
    await refreshPacks(name);
  });

  $("packDelete").addEventListener("click", async () => {
    const name = ui.pack;
    if (!name) return;
    const used = Object.values(ui.state.presets).filter((p) => Object.values(p.slots).some((r) => r.pack === name)).length;
    const note = used ? `\n\nUsed by ${plural(used, "preset")}.` : "";
    if (!(await confirmBox(`Remove "${name}"?${note}`, "Remove", true))) return;
    stopPlayback();
    // Keep the pack's files in memory so Undo can put them back.
    const files = await packFiles(name);
    checkpoint(`remove "${name}"`, () => db.savePack(name, files));
    await db.deletePack(name);
    await refreshPacks();
    toast(`Removed "${name}".`, false, true);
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

async function choosePackName(suggested) {
  const existing = ui.packs.map((p) => p.name);
  if (!existing.includes(suggested)) return { name: suggested, replace: false };
  const choice = await replaceOrKeep(`You already have a pack named "${suggested}".`);
  if (choice === "cancel") return null;
  if (choice === "replace") return { name: suggested, replace: true };
  return { name: core.uniqueName(suggested, existing), replace: false };
}

async function storePack(suggestedName, rawFiles) {
  const { entries } = core.normalizeEntries(rawFiles.map((f) => f.path));
  if (entries.length === 0) return toast(`No sound files in "${suggestedName}".`, true);
  const byOriginal = new Map(rawFiles.map((f) => [f.path.replace(/\\/g, "/").replace(/^\/+/, ""), f.blob]));
  const files = entries.map((e) => ({ path: e.path, blob: byOriginal.get(e.original) }));
  // Plain sound packs are named after the zip (or folder) they came from.
  const pick = await choosePackName(core.packNameFrom(suggestedName, null));
  if (!pick) return;
  const { name, replace } = pick;
  if (!replace) checkpoint(`add "${name}"`, () => db.deletePack(name));
  if (replace) await db.deletePack(name);
  await db.savePack(name, files);
  requestPersistence();
  await refreshPacks(name);
  toast(`Added "${name}" (${plural(files.length, "sound")}).`, false, !replace);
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
  const { presets, loose } = core.detectPresets([...blobs.keys()], markers, core.presetNameFrom(sourceName), fields().map((f) => f.key));
  if (presets.length) await storePresets(sourceName, presets, blobs);
  if (loose.length) await storePack(sourceName, loose.map((path) => ({ path, blob: blobs.get(path) })));
  if (!presets.length && !loose.length) toast(`No sounds in "${sourceName}".`, true);
}

async function packFiles(name) {
  const paths = await db.listSoundPaths(name);
  return Promise.all(paths.map(async (path) => ({ path, blob: await db.getSound(name, path) })));
}

// Each preset folder becomes its own stash pack and preset, both named after the folder.
async function storePresets(sourceName, found, blobs) {
  const single = found.length === 1;
  const names = [];
  for (const p of found) names.push(core.uniqueName(p.name, names));

  const packNames = ui.packs.map((p) => p.name);
  const clashes = names.filter((n) => ui.state.presets[n] || packNames.includes(n));
  let replace = false;
  if (clashes.length) {
    const shown = clashes.length > 6 ? `${clashes.slice(0, 6).join(", ")} and ${clashes.length - 6} more` : clashes.join(", ");
    const choice = await replaceOrKeep(`Already have: ${shown}`);
    if (choice === "cancel") return;
    replace = choice === "replace";
  }
  if (!replace) {
    const taken = [...presetNames(), ...packNames];
    names.forEach((n, i) => (names[i] = core.uniqueName(n, [...taken, ...names.slice(0, i)])));
  }

  // Undo removes the new packs and puts back any that were replaced.
  const replaced = [];
  if (replace) {
    for (const n of names) if (packNames.includes(n)) replaced.push({ name: n, files: await packFiles(n) });
  }
  const created = names.slice();
  checkpoint(`import ${sourceName}`, async () => {
    for (const n of created) await db.deletePack(n);
    for (const r of replaced) await db.savePack(r.name, r.files);
  });

  for (const [i, p] of found.entries()) {
    if (replace) await db.deletePack(names[i]);
    await db.savePack(names[i], p.files.map((full) => ({ path: core.baseName(full), blob: blobs.get(full) })));
  }

  const added = [];
  found.forEach((p, i) => {
    // Imported files are already final, so don't re-level or re-scale them.
    const preset = core.emptyPreset();
    preset.normalize = false;
    for (const [key, file] of Object.entries(p.slots)) {
      preset.slots[key] = { pack: names[i], path: core.baseName(file) };
      if (!fieldOf(key)) {
        // A shared preset can use sounds this filter setup doesn't have yet.
        ui.settings.fields.push({ key, label: core.labelFor(key), ext: core.extOf(file) === ".wav" ? ".wav" : ".mp3", weight: 10 });
        added.push(key);
      }
    }
    ui.state.presets[names[i]] = preset;
  });
  if (added.length) {
    saveSettings();
    renderSettings();
  }
  saveState();
  requestPersistence();
  await refreshPacks(names[0]);
  selectPreset(names[0]);
  const extra = added.length ? ` Added ${plural(added.length, "field")}.` : "";
  toast((single ? `Imported preset "${names[0]}".` : `Imported ${plural(names.length, "preset")}.`) + extra, false, true);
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
  const filled = core.filledCount(preset, fields());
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
  const buffer = await slotBuffer(preset, action.key);
  return action.format === ".wav" ? audio.encodeWav(buffer) : audio.encodeMp3(buffer);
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
      for (const action of core.planSave(preset, fields())) {
        if (action.kind === "delete") continue;
        try {
          const file = core.exportFileName(fieldOf(action.key));
          files[`${dir}/${file}`] = [new Uint8Array(await (await renderSlotAudio(action, preset)).arrayBuffer()), { level: 0 }];
        } catch (err) {
          lines.push([false, `${name} / ${slotLabel(action.key)}: ${err.message || err}`]);
        }
      }
      files[`${dir}/${core.MARKER_FILENAME}`] = new TextEncoder().encode(core.markerJson(preset, fields()));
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

async function subdir(dir, parts, create) {
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return dir;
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
    for (const action of core.planSave(preset, fields())) {
      const name = slotLabel(action.key);
      const parts = action.dest.split("/");
      const fileName = parts.pop();
      try {
        if (action.kind === "delete") {
          try {
            const parent = await subdir(dir, parts, false);
            await parent.removeEntry(fileName);
            lines.push([true, `${name}: removed`]);
          } catch (err) {
            if (err.name !== "NotFoundError" && err.name !== "TypeMismatchError") throw err;
          }
          continue;
        }
        const blob = await renderSlotAudio(action);
        const parent = await subdir(dir, parts, true);
        const w = await (await parent.getFileHandle(fileName, { create: true })).createWritable();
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
    for (const action of core.planSave(preset, fields())) {
      if (action.kind === "delete") continue;
      try {
        files[action.dest] = [new Uint8Array(await (await renderSlotAudio(action)).arrayBuffer()), { level: 0 }];
      } catch (err) {
        lines.push([false, `${slotLabel(action.key)}: ${err.message || err}`]);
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
    checkpoint("loudness");
    p.normalize = e.target.checked;
    saveState();
  });
  let volGesture = false;
  $("volume").addEventListener("input", (e) => {
    const p = currentPreset();
    if (!p) return;
    if (!volGesture) {
      checkpoint("volume");
      volGesture = true;
    }
    p.volume = Number(e.target.value) / 100;
    $("volumeOut").textContent = `${e.target.value}%`;
  });
  $("volume").addEventListener("change", () => {
    volGesture = false;
    saveState();
  });
  $("copyPath").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(GAME_PATH);
      toast("Copied.");
    } catch {
      toast("Couldn't copy.", true);
    }
  });
}

// ---------- settings: fields + simulation ----------

function renderSettings() {
  const rows = fields().map((f, i) =>
    el(
      "li",
      { class: `fieldrow t${(i % 7) + 1}` },
      el("input", { type: "text", value: f.label, "aria-label": "Field name", onchange: (e) => editField(f.key, { label: e.target.value }) }),
      el("input", { type: "text", value: core.fieldFile(f), class: "mono", "aria-label": "File name", onchange: (e) => editField(f.key, { file: e.target.value }) }),
      el("input", { type: "number", min: "0", max: "1000", value: String(f.weight), "aria-label": "Simulation weight", onchange: (e) => editField(f.key, { weight: e.target.value }) }),
      el("button", { class: "btn icon danger", "data-tone": "danger", title: "Remove field", "aria-label": `Remove ${f.label}`, onclick: () => removeField(f.key) }, icon("x"))
    )
  );
  $("fieldRows").replaceChildren(...rows);
  for (const input of $$("[data-sim]")) {
    const [group, end] = input.dataset.sim.split(".");
    input.value = ui.settings.sim[group][end];
  }
}

function fieldsChanged() {
  saveSettings();
  renderSettings();
  renderSlots();
}

function editField(key, change) {
  const f = fieldOf(key);
  if (!f) return;
  checkpoint(`edit ${f.label}`);
  if (change.label !== undefined) f.label = change.label.trim() || core.labelFor(key);
  if (change.weight !== undefined) f.weight = Math.max(0, Math.min(1000, Math.round(Number(change.weight)) || 0));
  if (change.file !== undefined) {
    const raw = change.file.trim();
    const ext = core.extOf(raw);
    const newKey = core.validKey(raw);
    if (!newKey) {
      toast("Use a file name like divine.mp3 or sounds/divine.wav.", true);
      return renderSettings();
    }
    if (newKey !== key && fieldOf(newKey)) {
      toast(`${newKey} is already a field.`, true);
      return renderSettings();
    }
    if (newKey !== key) {
      core.renameKey(ui.state.presets, key, newKey);
      saveState();
      f.key = newKey;
    }
    if (core.OUTPUT_EXTENSIONS.includes(ext)) f.ext = ext;
  }
  fieldsChanged();
}

function removeField(key) {
  checkpoint(`remove ${slotLabel(key)}`);
  const label = slotLabel(key);
  ui.settings.fields = fields().filter((f) => f.key !== key);
  if (ui.trimOpen === key) ui.trimOpen = null;
  fieldsChanged();
  toast(`Removed field ${label}.`, false, true);
}

function wireSettings() {
  $("settingsToggle").addEventListener("click", () => {
    const open = $("settings").hidden;
    $("settings").hidden = !open;
    $("settingsToggle").setAttribute("aria-expanded", String(open));
    $("settingsToggle").classList.toggle("on", open);
    if (open) renderSettings();
  });
  $("fieldAdd").addEventListener("click", () => {
    const keys = fields().map((f) => f.key);
    let n = fields().length + 1;
    while (keys.includes(`sound${n}`)) n += 1;
    checkpoint("add field");
    ui.settings.fields.push({ key: `sound${n}`, label: `Sound ${n}`, ext: ".mp3", weight: 10 });
    fieldsChanged();
    $("fieldRows").lastElementChild?.querySelector("input")?.select();
  });
  $("fieldReset").addEventListener("click", async () => {
    if (!(await confirmBox("Reset fields to the default 7? Assigned sounds are kept.", "Reset"))) return;
    checkpoint("reset fields");
    ui.settings.fields = core.defaultSettings().fields;
    fieldsChanged();
  });
  $("fieldFilter").addEventListener("click", () => $("filterInput").click());
  $("filterInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const next = core.fieldsFromFilter(await file.text(), fields());
    if (!next.length) return toast(`No CustomAlertSound lines in ${file.name}.`, true);
    if (!(await confirmBox(`Use the ${plural(next.length, "sound")} from ${file.name} as your fields? Assigned sounds are kept.`, "Use them"))) return;
    checkpoint(`load ${file.name}`);
    ui.settings.fields = next;
    fieldsChanged();
    toast(`${plural(next.length, "field")} from ${file.name}.`, false, true);
  });
  for (const input of $$("[data-sim]")) {
    input.addEventListener("change", () => {
      const [group, end] = input.dataset.sim.split(".");
      checkpoint("simulation settings");
      const sim = JSON.parse(JSON.stringify(ui.settings.sim));
      sim[group][end] = Number(input.value);
      ui.settings = core.parseSettings({ ...ui.settings, sim });
      saveSettings();
      renderSettings();
    });
  }
}

// ---------- loot simulation ----------

let simTimers = [];

function stopSim() {
  simTimers.forEach(clearTimeout);
  simTimers = [];
  audio.stopOverlays();
}

function flashSlot(key) {
  const li = $$("#slotList .slot").find((x) => x.dataset.slot === key);
  if (!li) return;
  li.classList.remove("dropped");
  void li.offsetWidth; // restart the animation
  li.classList.add("dropped");
}

function renderSimButtons() {
  const ready = core.filledCount(currentPreset(), fields()) > 0;
  $("simLoot").disabled = !ready;
  $("simValuable").disabled = !ready;
}

async function simulate(kind) {
  stopSim();
  stopPlayback();
  const preset = currentPreset();
  const { sim } = ui.settings;
  const keys = core.simulateDrops(fields(), preset, core.randInt(sim[kind].min, sim[kind].max));
  if (!keys.length) return toast("Assign sounds with a weight above 0 first.");
  const buffers = new Map();
  for (const key of new Set(keys)) {
    try {
      buffers.set(key, await slotBuffer(preset, key));
    } catch {
      /* missing sound: skip that drop */
    }
  }
  let t = 0;
  keys.forEach((key, i) => {
    if (i > 0) t += core.randInt(sim.delay.min, sim.delay.max);
    const buffer = buffers.get(key);
    if (!buffer) return;
    simTimers.push(
      setTimeout(() => {
        audio.playOverlay(buffer);
        flashSlot(key);
      }, t)
    );
  });
  const counts = {};
  for (const k of keys) counts[slotLabel(k)] = (counts[slotLabel(k)] || 0) + 1;
  toast(Object.entries(counts).map(([label, n]) => (n > 1 ? `${label} ×${n}` : label)).join(", "));
}

// ---------- global keys ----------

function wireGlobal() {
  document.addEventListener("keydown", (e) => {
    const typing = e.target.closest("input, select, textarea");
    if (!typing && (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !$("dlg").open) {
      e.preventDefault();
      undo();
      return;
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (/^[1-9]$/.test(e.key) && ui.selected && fields()[Number(e.key) - 1]) {
      e.preventDefault();
      assignSelected(fields()[Number(e.key) - 1].key);
    } else if (e.key === "Escape") {
      stopSim();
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
  hydrateIcons();
  wireSend();
  wireSettings();
  wireGlobal();
  $("toastUndo").addEventListener("click", () => {
    $("toast").hidden = true;
    undo();
  });
  $("simLoot").addEventListener("click", () => simulate("loot"));
  $("simValuable").addEventListener("click", () => simulate("valuable"));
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
