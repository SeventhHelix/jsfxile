import { unzip, zipSync } from "https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js";
import * as core from "./core.js";
import * as db from "./db.js";
import * as audio from "./audio.js";

const { SLOTS } = core;
const $ = (id) => document.getElementById(id);
const UI_PACK_KEY = "jsfxile.ui.pack";
const FOLDER_KEY = "outputDir";

const MIME = { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".flac": "audio/flac", ".m4a": "audio/mp4" };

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
};

// ---------- helpers ----------

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c !== null && c !== undefined) node.append(c);
  return node;
}

let toastTimer = null;
function toast(msg, isError = false) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.toggle("error", isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 6000 : 3000);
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

function currentPreset() {
  return ui.state.current ? ui.state.presets[ui.state.current] : null;
}

function presetNames() {
  return Object.keys(ui.state.presets).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function blobFor(path, data) {
  return new Blob([data], { type: MIME[core.extOf(path)] || "application/octet-stream" });
}

async function packPaths(pack) {
  if (!ui.pathCache.has(pack)) {
    const exists = ui.packs.some((p) => p.name === pack);
    ui.pathCache.set(pack, new Set(exists ? await db.listSoundPaths(pack) : []));
  }
  return ui.pathCache.get(pack);
}

async function refExists(ref) {
  return (await packPaths(ref.pack)).has(ref.path);
}

async function playRef(ref) {
  try {
    const blob = await db.getSound(ref.pack, ref.path);
    if (!blob) return toast("That sound isn't in your library anymore.", true);
    await audio.play(blob);
  } catch (err) {
    toast(`Couldn't play that sound: ${err.message || err}`, true);
  }
}

// ---------- storage meter ----------

async function refreshStorage() {
  const box = $("storage");
  const total = ui.packs.reduce((n, p) => n + (p.size || 0), 0);
  let text = `${ui.packs.length} pack${ui.packs.length === 1 ? "" : "s"} · ${core.formatBytes(total)}`;
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      if (est.quota) text += ` of ~${core.formatBytes(est.quota)} available`;
    }
  } catch {
    /* estimate unsupported */
  }
  box.textContent = text;
}

async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {
    /* best effort */
  }
}

// ---------- presets ----------

function renderPresets() {
  const sel = $("presetSelect");
  sel.replaceChildren();
  const names = presetNames();
  if (names.length === 0) sel.append(el("option", { value: "" }, "No presets yet"));
  for (const n of names) sel.append(el("option", { value: n, selected: n === ui.state.current }, n));
  const has = !!currentPreset();
  for (const id of ["presetRename", "presetDuplicate", "presetDelete"]) $(id).disabled = !has;
  $("presetExport").disabled = names.length === 0;
  sel.disabled = names.length === 0;
}

function selectPreset(name) {
  ui.state.current = name && ui.state.presets[name] ? name : null;
  saveState();
  renderPresets();
  renderSlots();
}

function createPreset(name, slots = core.emptySlots()) {
  ui.state.presets[name] = { slots: { ...slots } };
  selectPreset(name);
}

function askNewPreset(defaultName = "") {
  const input = prompt("Preset name:", defaultName);
  if (input === null) return null;
  const res = core.validatePresetName(input, presetNames());
  if (!res.ok) {
    toast(res.error, true);
    return null;
  }
  return res.name;
}

function ensurePreset() {
  if (currentPreset()) return currentPreset();
  createPreset(core.uniqueName("My preset", presetNames()));
  toast(`Created preset "${ui.state.current}".`);
  return currentPreset();
}

function wirePresetBar() {
  $("presetSelect").addEventListener("change", (e) => selectPreset(e.target.value));
  $("presetNew").addEventListener("click", () => {
    const name = askNewPreset();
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
    const name = askNewPreset(core.uniqueName(`${ui.state.current} copy`, presetNames()));
    if (name) createPreset(name, p.slots);
  });
  $("presetDelete").addEventListener("click", () => {
    const name = ui.state.current;
    if (!name || !confirm(`Delete preset "${name}"? Your sound packs are not affected.`)) return;
    delete ui.state.presets[name];
    selectPreset(presetNames()[0] || null);
  });
  $("presetExport").addEventListener("click", () => {
    const json = core.exportPresetsJson(ui.state.presets);
    downloadBlob(new Blob([json], { type: "application/json" }), "jsfxile-presets.json");
  });
  $("presetImport").addEventListener("click", () => $("presetImportInput").click());
  $("presetImportInput").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const { presets, error } = core.parseImportedPresets(await file.text());
    if (error) return toast(error, true);
    let added = 0;
    let last = null;
    for (const [name, p] of Object.entries(presets)) {
      const finalName = core.uniqueName(name, presetNames());
      ui.state.presets[finalName] = p;
      last = finalName;
      added += 1;
    }
    if (last) selectPreset(last);
    toast(added ? `Imported ${added} preset${added === 1 ? "" : "s"}. Add the same sound packs to hear them.` : "No presets in that file.");
  });
}

// ---------- slots ----------

let slotRenderToken = 0;

async function renderSlots() {
  const token = ++slotRenderToken;
  const list = $("slotList");
  const preset = currentPreset();
  const rows = await Promise.all(
    SLOTS.map(async (slot, i) => {
      const ref = preset ? preset.slots[slot] : null;
      const missing = ref ? !(await refExists(ref)) : false;
      return { slot, i, ref, missing };
    })
  );
  if (token !== slotRenderToken) return;
  list.replaceChildren(
    ...rows.map(({ slot, i, ref, missing }) => {
      const assigned = ref
        ? el(
            "div",
            { class: "assigned", title: `${ref.pack} / ${ref.path}` },
            el("span", { class: "file" }, core.baseName(ref.path) + (missing ? " (missing)" : "")),
            el("span", { class: "pack" }, ref.pack)
          )
        : el("div", { class: "assigned" }, el("span", { class: "none" }, "empty"));
      const li = el(
        "li",
        { class: `slot${ref ? " filled" : ""}${missing ? " missing" : ""}`, "data-slot": slot },
        el("span", { class: "chip", "aria-hidden": "true" }),
        el("div", { class: "slotname" }, slot, el("small", {}, `${i + 1} · ${core.SLOT_HINTS[slot]}`)),
        assigned,
        el(
          "div",
          { class: "btnrow" },
          el("button", { title: "Assign the selected sound", "aria-label": `Assign selected sound to ${slot}`, onclick: () => assignSelected(slot) }, "Assign"),
          el("button", { title: "Play", "aria-label": `Play ${slot}`, disabled: !ref || missing, onclick: () => ref && playRef(ref) }, "▶"),
          el("button", { title: "Clear", "aria-label": `Clear ${slot}`, disabled: !ref, onclick: () => clearSlotUi(slot) }, "✕")
        )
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
    })
  );
  const filled = core.filledCount(preset);
  $("progress").textContent = preset ? `${filled} / ${SLOTS.length} slots filled` : "Create or pick a preset";
  const canSave = !!preset && !ui.busy;
  $("saveFolder").disabled = !canSave;
  $("downloadZip").disabled = !canSave || filled === 0;
}

function assignRef(slot, ref) {
  const preset = ensurePreset();
  core.assignSlot(preset, slot, ref);
  saveState();
  renderSlots();
}

function assignSelected(slot) {
  if (!ui.selected || !ui.pack) return toast("Pick a sound from the library first.");
  assignRef(slot, { pack: ui.pack, path: ui.selected });
}

function clearSlotUi(slot) {
  const preset = currentPreset();
  if (!preset) return;
  core.clearSlot(preset, slot);
  saveState();
  renderSlots();
}

// ---------- library ----------

async function refreshPacks(selectName) {
  ui.packs = await db.listPacks();
  ui.pathCache.clear();
  let pick = selectName || ui.pack || localStorage.getItem(UI_PACK_KEY);
  if (!ui.packs.some((p) => p.name === pick)) pick = ui.packs[0] ? ui.packs[0].name : null;
  await selectPack(pick);
  refreshStorage();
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
  renderPackSelect();
  renderSounds();
  renderSlots();
}

function renderPackSelect() {
  const sel = $("packSelect");
  sel.replaceChildren();
  if (ui.packs.length === 0) sel.append(el("option", { value: "" }, "No sound packs yet"));
  for (const p of ui.packs) {
    sel.append(el("option", { value: p.name, selected: p.name === ui.pack }, `${p.name} (${p.count})`));
  }
  const has = !!ui.pack;
  sel.disabled = !has;
  $("packRename").disabled = !has;
  $("packDelete").disabled = !has;
}

function renderSounds() {
  const list = $("soundList");
  const q = ui.filter.trim().toLowerCase();
  ui.visible = q ? ui.sounds.filter((p) => p.toLowerCase().includes(q)) : ui.sounds;
  if (!ui.pack) {
    list.replaceChildren(
      el("li", { class: "empty" }, "Drop a sound pack zip anywhere on this page, or use Add zip / Add folder. Search above to find packs.")
    );
    return;
  }
  if (ui.visible.length === 0) {
    list.replaceChildren(el("li", { class: "empty" }, "No sounds match that filter."));
    return;
  }
  list.replaceChildren(
    ...ui.visible.map((path) => {
      const slash = path.lastIndexOf("/");
      const li = el(
        "li",
        { class: path === ui.selected ? "selected" : "", "data-path": path, draggable: "true", title: path },
        slash >= 0 ? el("span", { class: "dir" }, path.slice(0, slash + 1)) : null,
        el("span", {}, path.slice(slash + 1).replace(/\.[^.]+$/, "")),
        el("span", { class: "ext" }, core.extOf(path).slice(1))
      );
      li.addEventListener("click", () => selectSound(path, true));
      li.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("application/x-jsfxile-sound", JSON.stringify({ pack: ui.pack, path }));
        e.dataTransfer.effectAllowed = "copy";
      });
      return li;
    })
  );
}

function selectSound(path, playIt) {
  ui.selected = path;
  for (const li of $("soundList").querySelectorAll("li[data-path]")) {
    const on = li.dataset.path === path;
    li.classList.toggle("selected", on);
    if (on) li.scrollIntoView({ block: "nearest" });
  }
  if (playIt) playRef({ pack: ui.pack, path });
}

function wireLibrary() {
  $("packSelect").addEventListener("change", (e) => selectPack(e.target.value));
  $("soundFilter").addEventListener("input", (e) => {
    ui.filter = e.target.value;
    renderSounds();
  });
  $("soundList").addEventListener("keydown", (e) => {
    if (!ui.visible.length) return;
    const idx = ui.visible.indexOf(ui.selected);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? Math.min(ui.visible.length - 1, idx + 1) : Math.max(0, idx - 1);
      selectSound(ui.visible[next], true);
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (ui.selected) playRef({ pack: ui.pack, path: ui.selected });
    } else if (/^[1-7]$/.test(e.key)) {
      e.preventDefault();
      const slot = SLOTS[Number(e.key) - 1];
      assignSelected(slot);
      if (ui.selected) toast(`Assigned to ${slot}`);
    }
  });

  $("packRename").addEventListener("click", async () => {
    const old = ui.pack;
    if (!old) return;
    const input = prompt("Rename sound pack to:", old);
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
    const used = Object.entries(ui.state.presets).filter(([, p]) => SLOTS.some((s) => p.slots[s] && p.slots[s].pack === name));
    const note = used.length ? `\n\n${used.length} preset(s) use sounds from it. Those slots will show as missing until you add the pack again.` : "";
    if (!confirm(`Remove "${name}" from this browser?${note}`)) return;
    await db.deletePack(name);
    await refreshPacks();
    toast(`Removed "${name}".`);
  });

  $("addZip").addEventListener("click", () => $("zipInput").click());
  $("addFolder").addEventListener("click", () => $("folderInput").click());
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

  $("findForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $("findInput").value.trim();
    const url = q ? core.spritersSearchUrl(q) : "https://sounds.spriters-resource.com/";
    window.open(url, "_blank", "noopener");
  });
}

// ---------- importing ----------

function unzipAsync(bytes) {
  return new Promise((resolve, reject) => {
    unzip(bytes, { filter: (f) => core.isAudioFile(f.name) }, (err, out) => (err ? reject(err) : resolve(out)));
  });
}

async function choosePackName(suggested) {
  const existing = ui.packs.map((p) => p.name);
  if (!existing.includes(suggested)) return { name: suggested, replace: false };
  if (confirm(`You already have a pack named "${suggested}".\n\nOK = replace it\nCancel = keep both`)) {
    return { name: suggested, replace: true };
  }
  return { name: core.uniqueName(suggested, existing), replace: false };
}

async function storePack(suggestedName, rawFiles) {
  // rawFiles: [{path, blob}] with original paths
  const { entries, topFolder } = core.normalizeEntries(rawFiles.map((f) => f.path));
  if (entries.length === 0) {
    toast(`No sound files found in "${suggestedName}".`, true);
    return;
  }
  const byOriginal = new Map(rawFiles.map((f) => [f.path.replace(/\\/g, "/").replace(/^\/+/, ""), f.blob]));
  const files = entries.map((e) => ({ path: e.path, blob: byOriginal.get(e.original) }));
  const { name, replace } = await choosePackName(core.packNameFrom(suggestedName, topFolder));
  if (replace) await db.deletePack(name);
  await db.savePack(name, files);
  await requestPersistence();
  await refreshPacks(name);
  toast(`Added "${name}" with ${files.length} sound${files.length === 1 ? "" : "s"}.`);
}

async function withBusy(label, fn) {
  setBusy(true, label);
  try {
    await fn();
  } catch (err) {
    console.error(err);
    toast(err && err.name === "QuotaExceededError" ? "Browser storage is full. Remove a pack and try again." : `Something went wrong: ${err.message || err}`, true);
  } finally {
    setBusy(false);
  }
}

function setBusy(on, label) {
  ui.busy = on;
  document.body.style.cursor = on ? "progress" : "";
  if (on && label) toast(label);
  renderSlots();
}

async function importZip(file) {
  await withBusy(`Reading ${file.name}…`, async () => {
    const out = await unzipAsync(new Uint8Array(await file.arrayBuffer()));
    const raw = Object.entries(out).map(([path, data]) => ({ path, blob: blobFor(path, data) }));
    await storePack(file.name, raw);
  });
}

// files: [{path, file}]
async function importFileList(files, fallbackName) {
  const audioFiles = files.filter((f) => core.isAudioFile(f.path));
  if (audioFiles.length === 0) return toast("No sound files found there.", true);
  await withBusy("Adding sounds…", async () => {
    await storePack(fallbackName, audioFiles.map((f) => ({ path: f.path, blob: blobFor(f.path, f.file) })));
  });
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
      else if (file && core.isAudioFile(file.name)) loose.push({ path: file.name, file });
    });
    for (const z of zips) await importZip(z);
    for (const dir of folders) await importFileList(await readEntryFiles(dir), dir.name);
    if (loose.length) await importFileList(loose, "Dropped sounds");
    if (!zips.length && !folders.length && !loose.length) toast("Drop .zip files, folders, or .wav/.mp3 files.", true);
  });
}

// ---------- saving ----------

function logLines(lines) {
  $("log").replaceChildren(...lines.map(([ok, text]) => el("li", { class: ok ? "ok" : "fail" }, `${ok ? "✓" : "✗"} ${text}`)));
}

async function renderSlotAudio(action) {
  const blob = await db.getSound(action.source.pack, action.source.path);
  if (!blob) throw new Error(`missing sound: ${core.baseName(action.source.path)}`);
  return action.kind === "copy" ? blob : audio.toMp3(blob);
}

const fsSupported = typeof window.showDirectoryPicker === "function";

async function getFolder(forcePick) {
  let handle = forcePick ? null : await db.kvGet(FOLDER_KEY).catch(() => null);
  if (handle) {
    const perm = await handle.requestPermission({ mode: "readwrite" });
    if (perm !== "granted") handle = null;
  }
  if (!handle) {
    handle = await window.showDirectoryPicker({ id: "poe-sounds", mode: "readwrite", startIn: "documents" });
    await db.kvSet(FOLDER_KEY, handle);
  }
  renderFolderHint(handle);
  return handle;
}

function renderFolderHint(handle) {
  if (!fsSupported) {
    $("folderHint").textContent = "This browser can't write to folders. Use Download zip and extract it into your game folder (Chrome and Edge can save directly).";
    $("saveFolder").hidden = true;
    return;
  }
  $("changeFolder").hidden = !handle;
  $("folderHint").textContent = handle ? `Saving to folder: ${handle.name}` : "The first save asks you to pick your Path of Exile folder.";
}

async function saveToFolder(forcePick = false) {
  const preset = currentPreset();
  if (!preset) return;
  let dir;
  try {
    dir = await getFolder(forcePick);
  } catch (err) {
    if (err && err.name === "AbortError") return;
    return toast(`Couldn't open that folder: ${err.message || err}`, true);
  }
  await withBusy(`Saving "${ui.state.current}"…`, async () => {
    const lines = [];
    for (const action of core.planSave(preset)) {
      try {
        if (action.kind === "delete") {
          try {
            await dir.removeEntry(action.dest);
            lines.push([true, `${action.slot}: removed old file`]);
          } catch (err) {
            if (err.name !== "NotFoundError") throw err;
          }
          continue;
        }
        const blob = await renderSlotAudio(action);
        const fh = await dir.getFileHandle(action.dest, { create: true });
        const w = await fh.createWritable();
        await w.write(blob);
        await w.close();
        lines.push([true, `${action.slot}: saved`]);
      } catch (err) {
        lines.push([false, `${action.slot}: ${err.message || err}`]);
      }
    }
    logLines(lines.length ? lines : [[true, "Nothing to save"]]);
    const failed = lines.filter(([ok]) => !ok).length;
    toast(failed ? `Saved with ${failed} problem${failed === 1 ? "" : "s"}. See the list under Save.` : `Saved to ${dir.name}.`, failed > 0);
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
        const blob = await renderSlotAudio(action);
        files[action.dest] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
        lines.push([true, `${action.slot}: added`]);
      } catch (err) {
        lines.push([false, `${action.slot}: ${err.message || err}`]);
      }
    }
    logLines(lines);
    if (Object.keys(files).length === 0) return toast("No sounds could be exported.", true);
    const safe = ui.state.current.replace(/[^\w.-]+/g, "_");
    downloadBlob(new Blob([zipSync(files)], { type: "application/zip" }), `jsfxile-${safe}.zip`);
    toast(`Downloaded jsfxile-${safe}.zip. Extract it into your Path of Exile folder.`);
  });
}

function wireSave() {
  $("saveFolder").addEventListener("click", () => saveToFolder(false));
  $("changeFolder").addEventListener("click", () => saveToFolder(true));
  $("downloadZip").addEventListener("click", downloadZip);
}

// ---------- boot ----------

async function boot() {
  loadState();
  if (!currentPreset() && presetNames().length) ui.state.current = presetNames()[0];
  wirePresetBar();
  wireLibrary();
  wireDrop();
  wireSave();
  renderPresets();
  renderFolderHint(fsSupported ? await db.kvGet(FOLDER_KEY).catch(() => null) : null);
  try {
    await refreshPacks();
  } catch (err) {
    console.error(err);
    toast("This browser blocked storage (private window?). Sound packs can't be saved here.", true);
    renderSounds();
    renderSlots();
  }
}

boot();
