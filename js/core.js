// Pure logic shared by the UI and the tests. No DOM, no IndexedDB.

export const SLOTS = [
  "1maybevaluable",
  "2currency",
  "3uniques",
  "4maps",
  "5highmaps",
  "6veryvaluable",
  "7chancing",
];

export const SLOT_HINTS = {
  "1maybevaluable": "Maybe valuable",
  "2currency": "Currency",
  "3uniques": "Uniques",
  "4maps": "Maps",
  "5highmaps": "High tier maps",
  "6veryvaluable": "Very valuable",
  "7chancing": "Chancing bases",
};

export const AUDIO_EXTENSIONS = [".wav", ".mp3", ".ogg", ".flac", ".m4a"];
export const PRESETS_STORAGE_KEY = "jsfxile.presets.v1";
export const PRESET_FILE_FORMAT = "jsfxile-presets";

export function extOf(path) {
  const base = path.split("/").pop();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot).toLowerCase() : "";
}

export function baseName(path) {
  return path.split("/").pop();
}

export function isAudioFile(path) {
  return AUDIO_EXTENSIONS.includes(extOf(path));
}

function isJunkPath(path) {
  return path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."));
}

// Takes raw archive/folder paths and returns the usable audio paths plus the
// shared top folder (if every audio file sits under one), which makes a good pack name.
export function normalizeEntries(paths) {
  const audio = paths
    .map((p) => p.replace(/\\/g, "/").replace(/^\/+/, ""))
    .filter((p) => p && !p.endsWith("/") && !isJunkPath(p) && isAudioFile(p));

  // Strip every leading folder level that all files share.
  let depth = 0;
  const split = audio.map((p) => p.split("/"));
  while (
    split.length > 0 &&
    split.every((parts) => parts.length > depth + 1 && parts[depth] === split[0][depth])
  ) {
    depth += 1;
  }
  const topFolder = depth > 0 ? split[0][0] : null;

  const entries = audio.map((original, i) => ({
    original,
    path: split[i].slice(depth).join("/"),
  }));
  entries.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  return { entries, topFolder };
}

export function packNameFrom(fileName, topFolder) {
  if (topFolder) return topFolder.trim();
  return fileName.replace(/\.zip$/i, "").trim() || "Sound pack";
}

export function uniqueName(name, existing) {
  const taken = new Set(existing);
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} (${n})`)) n += 1;
  return `${name} (${n})`;
}

export function emptySlots() {
  return Object.fromEntries(SLOTS.map((s) => [s, null]));
}

export function validatePresetName(name, existingNames) {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, error: "Preset name can't be empty." };
  if (trimmed.length > 60) return { ok: false, error: "Preset name is too long (60 characters max)." };
  if (existingNames.includes(trimmed)) return { ok: false, error: `A preset named "${trimmed}" already exists.` };
  return { ok: true, name: trimmed };
}

function sanitizeRef(ref) {
  if (!ref || typeof ref !== "object") return null;
  if (typeof ref.pack !== "string" || typeof ref.path !== "string") return null;
  return { pack: ref.pack, path: ref.path };
}

function sanitizeSlots(slots) {
  const out = emptySlots();
  if (slots && typeof slots === "object") {
    for (const s of SLOTS) out[s] = sanitizeRef(slots[s]);
  }
  return out;
}

function sanitizeTrim(t) {
  if (!t || typeof t !== "object") return null;
  const start = Number(t.start);
  const end = t.end === null || t.end === undefined ? null : Number(t.end);
  if (!Number.isFinite(start) || start < 0) return null;
  if (end !== null && (!Number.isFinite(end) || end <= start)) return null;
  if (start === 0 && end === null) return null;
  return { start, end };
}

export function emptyPreset() {
  return { slots: emptySlots(), trims: emptySlots(), normalize: true, volume: 1 };
}

export function sanitizePreset(p) {
  const out = emptyPreset();
  if (!p || typeof p !== "object") return out;
  out.slots = sanitizeSlots(p.slots);
  if (p.trims && typeof p.trims === "object") {
    for (const s of SLOTS) out.trims[s] = out.slots[s] ? sanitizeTrim(p.trims[s]) : null;
  }
  if (typeof p.normalize === "boolean") out.normalize = p.normalize;
  const v = Number(p.volume);
  if (p.volume !== undefined && Number.isFinite(v)) out.volume = Math.min(1, Math.max(0, v));
  return out;
}

export function clonePreset(p) {
  return sanitizePreset(JSON.parse(JSON.stringify(p)));
}

export function emptyState() {
  return { presets: {}, current: null };
}

// Parses whatever is in localStorage into a safe state object.
export function parseState(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return emptyState();
  }
  if (!data || typeof data !== "object" || !data.presets || typeof data.presets !== "object") {
    return emptyState();
  }
  const presets = {};
  for (const [name, p] of Object.entries(data.presets)) {
    if (typeof name === "string" && name.trim()) presets[name] = sanitizePreset(p);
  }
  const current = typeof data.current === "string" && presets[data.current] ? data.current : null;
  return { presets, current };
}

export function assignSlot(preset, slot, ref) {
  if (!SLOTS.includes(slot)) throw new Error(`Unknown slot: ${slot}`);
  preset.slots[slot] = sanitizeRef(ref);
  preset.trims[slot] = null;
}

export function clearSlot(preset, slot) {
  if (!SLOTS.includes(slot)) throw new Error(`Unknown slot: ${slot}`);
  preset.slots[slot] = null;
  preset.trims[slot] = null;
}

// end === null means "to the end of the sound".
export function setTrim(preset, slot, start, end) {
  if (!SLOTS.includes(slot)) throw new Error(`Unknown slot: ${slot}`);
  preset.trims[slot] = sanitizeTrim({ start, end });
}

// Loudness matching: bring a sound's RMS to a shared target without letting its peak clip.
export const TARGET_RMS = 0.15;
export const PEAK_CEILING = 0.97;

export function normalizeGain({ rms, peak }) {
  if (!(rms > 0) || !(peak > 0)) return 1;
  return Math.min(TARGET_RMS / rms, PEAK_CEILING / peak);
}

export function slotGain(preset, level) {
  return (preset.normalize ? normalizeGain(level) : 1) * preset.volume;
}

export function filledCount(preset) {
  return SLOTS.filter((s) => preset && preset.slots[s]).length;
}

export function refKey(ref) {
  return `${ref.pack}\u0000${ref.path}`;
}

// Mirrors the desktop app's save plan: delete the output file for any empty slot,
// copy an mp3 untouched when no trim/loudness/volume applies, render everything else.
export function planSave(preset) {
  const mixed = preset.normalize || preset.volume !== 1;
  return SLOTS.map((slot) => {
    const ref = preset.slots[slot];
    const dest = `${slot}.mp3`;
    if (!ref) return { slot, kind: "delete", dest };
    const untouched = !mixed && !preset.trims[slot] && extOf(ref.path) === ".mp3";
    return { slot, kind: untouched ? "copy" : "render", source: ref, trim: preset.trims[slot], dest };
  });
}

export function exportPresetsJson(presets) {
  return JSON.stringify({ format: PRESET_FILE_FORMAT, version: 1, presets }, null, 2);
}

// Returns {presets, error}. Accepts the export format above.
export function parseImportedPresets(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { presets: {}, error: "That file isn't valid JSON." };
  }
  if (!data || data.format !== PRESET_FILE_FORMAT || typeof data.presets !== "object") {
    return { presets: {}, error: "That file isn't a jSFXile preset export." };
  }
  return { presets: parseState({ presets: data.presets }).presets, error: null };
}

// ---------- shared preset folders (.jsfxile.json) ----------
// A preset folder holds a .jsfxile.json marker and/or files named after the slots
// (1maybevaluable.mp3 ... 7chancing.mp3). This is what the desktop app writes.

export const MARKER_FILENAME = ".jsfxile.json";

const SLOT_BY_STEM = Object.fromEntries(SLOTS.map((s) => [s.toLowerCase(), s]));

export function cleanPath(p) {
  return p.replace(/\\/g, "/").replace(/^\/+/, "");
}

function dirOf(path) {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function stemOf(path) {
  return baseName(path).replace(/\.[^.]+$/, "").toLowerCase();
}

export function isMarker(path) {
  return baseName(path).toLowerCase() === MARKER_FILENAME;
}

export function presetNameFrom(fileName) {
  return fileName.replace(/\.zip$/i, "").replace(/^jsfxile-/i, "").trim() || "Imported preset";
}

// paths: every file path in the import (audio and markers). markers: dir -> parsed marker JSON.
// Returns preset folders found and the audio files that belong to none of them.
export function detectPresets(paths, markers = {}, fallbackName = "Imported preset") {
  const files = paths.map(cleanPath).filter((p) => p && !isJunkPath(p.replace(/(^|\/)\.jsfxile\.json$/i, "$1x")));
  const byDir = new Map();
  for (const p of files) {
    const d = dirOf(p);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(p);
  }

  const presets = [];
  const used = new Set();
  for (const [dir, dirFiles] of byDir) {
    const audio = dirFiles.filter(isAudioFile);
    const hasMarker = dirFiles.some(isMarker);
    const slotFiles = audio.filter((p) => SLOT_BY_STEM[stemOf(p)]);
    if (!hasMarker && slotFiles.length === 0) continue;

    const slots = emptySlots();
    for (const slot of SLOTS) {
      const matches = slotFiles.filter((p) => SLOT_BY_STEM[stemOf(p)] === slot);
      const pick = matches.find((p) => extOf(p) === ".mp3") || matches[0];
      if (pick) {
        slots[slot] = pick;
        continue;
      }
      // Fall back to the source named in the marker, if that file is in this folder.
      const src = markers[dir] && markers[dir].sources && markers[dir].sources[slot];
      if (typeof src === "string") {
        const want = baseName(cleanPath(src)).toLowerCase();
        const found = audio.find((p) => baseName(p).toLowerCase() === want);
        if (found) slots[slot] = found;
      }
    }
    if (!SLOTS.some((s) => slots[s])) continue;
    for (const s of SLOTS) if (slots[s]) used.add(slots[s]);
    presets.push({ name: dir ? baseName(dir) : fallbackName, dir, slots, files: audio });
    for (const p of audio) used.add(p);
  }
  presets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const loose = files.filter((p) => isAudioFile(p) && !used.has(p));
  return { presets, loose };
}

// The marker written next to exported slot files. Same shape the desktop app reads.
export function markerJson(preset) {
  const sources = {};
  for (const s of SLOTS) sources[s] = preset.slots[s] ? `${s}.mp3` : null;
  return JSON.stringify({ sources }, null, 2);
}

export function spritersSearchUrl(query) {
  const q = (query || "").trim().replace(/\s+/g, " ");
  return `https://sounds.spriters-resource.com/browse/games/?name=${encodeURIComponent(q).replace(/%20/g, "+")}`;
}

export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "?";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
