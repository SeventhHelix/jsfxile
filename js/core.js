// Pure logic shared by the UI and the tests. No DOM, no IndexedDB.

// ---------- fields (the alert sounds a filter plays) ----------
// A field's key is the sound's path in the game folder without its extension,
// e.g. "1maybevaluable" or "sounds/divine". The file written is key + ext.

export const DEFAULT_FIELDS = [
  { key: "1maybevaluable", label: "Maybe valuable", ext: ".mp3", weight: 20 },
  { key: "2currency", label: "Currency", ext: ".mp3", weight: 40 },
  { key: "3uniques", label: "Uniques", ext: ".mp3", weight: 10 },
  { key: "4maps", label: "Maps", ext: ".mp3", weight: 20 },
  { key: "5highmaps", label: "High tier maps", ext: ".mp3", weight: 15 },
  { key: "6veryvaluable", label: "Very valuable", ext: ".mp3", weight: 5 },
  { key: "7chancing", label: "Chancing bases", ext: ".mp3", weight: 10 },
];
export const OUTPUT_EXTENSIONS = [".mp3", ".wav"];
export const DEFAULT_SIM = { loot: { min: 2, max: 4 }, valuable: { min: 5, max: 8 }, delay: { min: 80, max: 400 } };

export const AUDIO_EXTENSIONS = [".wav", ".mp3", ".ogg", ".flac", ".m4a"];
export const PRESETS_STORAGE_KEY = "jsfxile.presets.v1";
export const SETTINGS_STORAGE_KEY = "jsfxile.settings.v1";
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

export function cleanPath(p) {
  return p.replace(/\\/g, "/").replace(/^\/+/, "");
}

function isJunkPath(path) {
  return path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."));
}

export const fieldFile = (f) => f.key + f.ext;

export function labelFor(key) {
  const known = DEFAULT_FIELDS.find((f) => f.key === key);
  if (known) return known.label;
  const words = baseName(key).replace(/^\d+[\s_-]*/, "").replace(/[_-]+/g, " ").trim() || baseName(key);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function validKey(key) {
  if (typeof key !== "string") return null;
  const k = cleanPath(key.trim()).replace(/\.(mp3|wav)$/i, "");
  if (!k || k.length > 120 || k.split("/").some((part) => !part || part === "." || part === "..")) return null;
  if (/[:*?"<>|]/.test(k)) return null;
  return k;
}

const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

function sanitizeRange(r, dflt, lo, hi) {
  const min = clampInt(r && r.min, lo, hi, dflt.min);
  const max = clampInt(r && r.max, lo, hi, dflt.max);
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

export function sanitizeFields(list) {
  if (!Array.isArray(list)) return DEFAULT_FIELDS.map((f) => ({ ...f }));
  const out = [];
  for (const f of list) {
    const key = validKey(f && f.key);
    if (!key || out.some((o) => o.key === key)) continue;
    out.push({
      key,
      label: typeof f.label === "string" && f.label.trim() ? f.label.trim().slice(0, 60) : labelFor(key),
      ext: OUTPUT_EXTENSIONS.includes(f.ext) ? f.ext : ".mp3",
      weight: clampInt(f.weight, 0, 1000, 10),
    });
  }
  return out;
}

export function defaultSettings() {
  return { fields: DEFAULT_FIELDS.map((f) => ({ ...f })), sim: JSON.parse(JSON.stringify(DEFAULT_SIM)) };
}

export function parseSettings(raw) {
  let data;
  try {
    data = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    return defaultSettings();
  }
  if (!data || typeof data !== "object") return defaultSettings();
  const sim = data.sim || {};
  return {
    fields: sanitizeFields(data.fields),
    sim: {
      loot: sanitizeRange(sim.loot, DEFAULT_SIM.loot, 1, 50),
      valuable: sanitizeRange(sim.valuable, DEFAULT_SIM.valuable, 1, 50),
      delay: sanitizeRange(sim.delay, DEFAULT_SIM.delay, 0, 5000),
    },
  };
}

// Sound paths referenced by a PoE item filter (CustomAlertSound / CustomAlertSoundOptional).
export function parseFilterSounds(text) {
  const found = [];
  const re = /CustomAlertSound(?:Optional)?\s+(?:"([^"]+)"|(\S+))/gi;
  for (const line of String(text).split(/\r?\n/)) {
    const code = line.replace(/#.*$/, "");
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(code))) {
      let p = cleanPath(m[1] || m[2]);
      if (/^[a-z]:\//i.test((m[1] || m[2]).replace(/\\/g, "/"))) p = baseName(p); // absolute path: keep the name
      const ext = extOf(p);
      if (!OUTPUT_EXTENSIONS.includes(ext)) continue;
      const key = validKey(p.slice(0, -ext.length));
      if (key && !found.some((f) => f.key === key)) found.push({ key, ext });
    }
  }
  return found;
}

// Field list for a filter's sounds, keeping labels and weights of fields that already exist.
export function fieldsFromFilter(text, existing = []) {
  return parseFilterSounds(text).map(({ key, ext }) => {
    const old = existing.find((f) => f.key === key);
    return old ? { ...old, ext } : { key, label: labelFor(key), ext, weight: 10 };
  });
}

// ---------- sound packs ----------

// Takes raw archive/folder paths and returns the usable audio paths plus the
// shared top folder (if every audio file sits under one), which makes a good pack name.
export function normalizeEntries(paths) {
  const audio = paths
    .map(cleanPath)
    .filter((p) => p && !p.endsWith("/") && !isJunkPath(p) && isAudioFile(p));

  // Strip every leading folder level that all files share.
  let depth = 0;
  const split = audio.map((p) => p.split("/"));
  while (split.length > 0 && split.every((parts) => parts.length > depth + 1 && parts[depth] === split[0][depth])) {
    depth += 1;
  }
  const topFolder = depth > 0 ? split[0][0] : null;

  const entries = audio.map((original, i) => ({ original, path: split[i].slice(depth).join("/") }));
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

// ---------- presets ----------
// A preset maps field keys to sounds: slots[key] = {pack, path}. Keys for fields
// that aren't in the current field list are kept, so switching filters loses nothing.

export function validatePresetName(name, existingNames) {
  const trimmed = (name || "").trim();
  if (!trimmed) return { ok: false, error: "Name can't be empty." };
  if (trimmed.length > 60) return { ok: false, error: "Name is too long." };
  if (existingNames.includes(trimmed)) return { ok: false, error: `"${trimmed}" already exists.` };
  return { ok: true, name: trimmed };
}

function sanitizeRef(ref) {
  if (!ref || typeof ref !== "object") return null;
  if (typeof ref.pack !== "string" || typeof ref.path !== "string") return null;
  return { pack: ref.pack, path: ref.path };
}

// A slot's edit: trim range plus optional gain (dB), low cut and high cut (Hz, 0 = off).
// Stored under preset.trims for compatibility with older saves.
export const GAIN_RANGE = [-24, 24];
export const LOW_CUT_RANGE = [20, 2000];
export const HIGH_CUT_RANGE = [500, 20000];

function sanitizeTrim(t) {
  if (!t || typeof t !== "object") return null;
  let start = Number(t.start ?? 0);
  let end = t.end === null || t.end === undefined ? null : Number(t.end);
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (end !== null && (!Number.isFinite(end) || end <= start)) {
    start = 0;
    end = null;
  }
  const gain = Math.max(GAIN_RANGE[0], Math.min(GAIN_RANGE[1], Number(t.gain) || 0));
  const hz = (v, [lo, hi]) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(Math.max(lo, Math.min(hi, n))) : 0;
  };
  const lowCut = hz(t.lowCut, LOW_CUT_RANGE);
  const highCut = hz(t.highCut, HIGH_CUT_RANGE);
  if (start === 0 && end === null && !gain && !lowCut && !highCut) return null;
  const out = { start, end };
  if (gain) out.gain = Math.round(gain * 10) / 10;
  if (lowCut) out.lowCut = lowCut;
  if (highCut) out.highCut = highCut;
  return out;
}

export const dbToGain = (db) => Math.pow(10, (db || 0) / 20);

// Slider position (0..100) <-> cutoff in Hz, on a log scale. Low cut: 0 = off.
// High cut: 100 = off.
export function lowCutFromSlider(v) {
  return v <= 0 ? 0 : Math.round(LOW_CUT_RANGE[0] * Math.pow(LOW_CUT_RANGE[1] / LOW_CUT_RANGE[0], v / 100));
}
export function sliderFromLowCut(hz) {
  return hz ? Math.round((100 * Math.log(hz / LOW_CUT_RANGE[0])) / Math.log(LOW_CUT_RANGE[1] / LOW_CUT_RANGE[0])) : 0;
}
export function highCutFromSlider(v) {
  return v >= 100 ? 0 : Math.round(HIGH_CUT_RANGE[0] * Math.pow(HIGH_CUT_RANGE[1] / HIGH_CUT_RANGE[0], v / 100));
}
export function sliderFromHighCut(hz) {
  return hz ? Math.round((100 * Math.log(hz / HIGH_CUT_RANGE[0])) / Math.log(HIGH_CUT_RANGE[1] / HIGH_CUT_RANGE[0])) : 100;
}

export function getEdit(preset, key) {
  return preset.trims[key] || { start: 0, end: null };
}

export function emptyPreset() {
  return { slots: {}, trims: {}, normalize: true, volume: 1 };
}

export function sanitizePreset(p) {
  const out = emptyPreset();
  if (!p || typeof p !== "object") return out;
  if (p.slots && typeof p.slots === "object") {
    for (const [k, ref] of Object.entries(p.slots)) {
      const key = validKey(k);
      const r = sanitizeRef(ref);
      if (key && r) out.slots[key] = r;
    }
  }
  if (p.trims && typeof p.trims === "object") {
    for (const [k, t] of Object.entries(p.trims)) {
      const trim = out.slots[k] ? sanitizeTrim(t) : null;
      if (trim) out.trims[k] = trim;
    }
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
  if (!data || typeof data !== "object" || !data.presets || typeof data.presets !== "object") return emptyState();
  const presets = {};
  for (const [name, p] of Object.entries(data.presets)) {
    if (typeof name === "string" && name.trim()) presets[name] = sanitizePreset(p);
  }
  const current = typeof data.current === "string" && presets[data.current] ? data.current : null;
  return { presets, current };
}

function needKey(key) {
  if (!validKey(key)) throw new Error(`Bad field: ${key}`);
}

export function assignSlot(preset, key, ref) {
  needKey(key);
  const r = sanitizeRef(ref);
  if (r) preset.slots[key] = r;
  else delete preset.slots[key];
  delete preset.trims[key];
}

export function clearSlot(preset, key) {
  needKey(key);
  delete preset.slots[key];
  delete preset.trims[key];
}

// Merges a change into a slot's edit. end === null means "to the end of the sound".
export function setEdit(preset, key, patch) {
  needKey(key);
  const t = sanitizeTrim({ ...getEdit(preset, key), ...patch });
  if (t) preset.trims[key] = t;
  else delete preset.trims[key];
}

export function setTrim(preset, key, start, end) {
  setEdit(preset, key, { start, end });
}

// Moves a field's sound to a new key in every preset (used when a field is renamed).
export function renameKey(presets, oldKey, newKey) {
  for (const p of Object.values(presets)) {
    if (p.slots[oldKey]) p.slots[newKey] = p.slots[oldKey];
    if (p.trims[oldKey]) p.trims[newKey] = p.trims[oldKey];
    delete p.slots[oldKey];
    delete p.trims[oldKey];
  }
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

export function filledCount(preset, fields) {
  return preset ? fields.filter((f) => preset.slots[f.key]).length : 0;
}

export function refKey(ref) {
  return `${ref.pack}\u0000${ref.path}`;
}

// Mirrors the desktop app's save plan: delete the file for any empty field, copy a
// source untouched when its format matches and no trim/loudness/volume applies,
// render everything else.
export function planSave(preset, fields) {
  const mixed = preset.normalize || preset.volume !== 1;
  return fields.map((f) => {
    const ref = preset.slots[f.key];
    const dest = fieldFile(f);
    if (!ref) return { key: f.key, kind: "delete", dest };
    const untouched = !mixed && !preset.trims[f.key] && extOf(ref.path) === f.ext;
    return { key: f.key, kind: untouched ? "copy" : "render", source: ref, trim: preset.trims[f.key] || null, format: f.ext, dest };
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
    return { presets: {}, error: "Not valid JSON." };
  }
  if (!data || data.format !== PRESET_FILE_FORMAT || typeof data.presets !== "object") {
    return { presets: {}, error: "Not a jSFXile preset file." };
  }
  return { presets: parseState({ presets: data.presets }).presets, error: null };
}

// ---------- shared preset folders (.jsfxile.json) ----------
// A preset folder holds a .jsfxile.json marker ({"sources": {key: file}}) and/or
// files named after fields (1maybevaluable.mp3 ...). The desktop app writes this.

export const MARKER_FILENAME = ".jsfxile.json";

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

// paths: every file in the import (audio and markers). markers: dir -> parsed marker JSON.
// fieldKeys: keys of the current fields. Returns preset folders (slots keyed by field key)
// and the audio files that belong to none of them.
export function detectPresets(paths, markers = {}, fallbackName = "Imported preset", fieldKeys = DEFAULT_FIELDS.map((f) => f.key)) {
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
    const marker = markers[dir] && typeof markers[dir].sources === "object" && markers[dir].sources ? markers[dir].sources : null;
    const hasMarker = dirFiles.some(isMarker);

    // Which keys a file stem can stand for: marker keys first, then current fields.
    const keyByStem = new Map();
    const markerKeys = marker ? Object.keys(marker).map(validKey).filter(Boolean) : [];
    for (const k of [...markerKeys, ...fieldKeys]) {
      const stem = baseName(k).toLowerCase();
      if (!keyByStem.has(stem)) keyByStem.set(stem, k);
    }
    const keyFiles = audio.filter((p) => keyByStem.has(stemOf(p)));
    if (!hasMarker && keyFiles.length === 0) continue;

    const slots = {};
    for (const p of keyFiles) {
      const key = keyByStem.get(stemOf(p));
      if (!slots[key] || extOf(p) === ".mp3") slots[key] = p;
    }
    // Fall back to the source file named in the marker, if it's in this folder.
    for (const k of markerKeys) {
      if (slots[k] || typeof marker[k] !== "string") continue;
      const want = baseName(cleanPath(marker[k])).toLowerCase();
      const found = audio.find((p) => baseName(p).toLowerCase() === want);
      if (found) slots[k] = found;
    }
    if (Object.keys(slots).length === 0) continue;
    presets.push({ name: dir ? baseName(dir) : fallbackName, dir, slots, files: audio });
    for (const p of audio) used.add(p);
  }
  presets.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const loose = files.filter((p) => isAudioFile(p) && !used.has(p));
  return { presets, loose };
}

// Export layout inside a preset folder: one file per filled field, named after the key's
// last segment, plus a marker mapping each key to its file.
export function exportFileName(f) {
  return baseName(f.key) + f.ext;
}

export function markerJson(preset, fields) {
  const sources = {};
  for (const f of fields) sources[f.key] = preset.slots[f.key] ? exportFileName(f) : null;
  return JSON.stringify({ sources }, null, 2);
}

// ---------- loot simulation ----------

export function randInt(min, max, rng = Math.random) {
  return min + Math.floor(rng() * (max - min + 1));
}

// Picks `count` field keys at random, weighted, from fields that have a sound.
export function simulateDrops(fields, preset, count, rng = Math.random) {
  const pool = fields.filter((f) => preset && preset.slots[f.key] && f.weight > 0);
  const total = pool.reduce((n, f) => n + f.weight, 0);
  if (!total) return [];
  const out = [];
  for (let i = 0; i < count; i++) {
    let r = rng() * total;
    const hit = pool.find((f) => (r -= f.weight) < 0) || pool[pool.length - 1];
    out.push(hit.key);
  }
  return out;
}

// ---------- misc ----------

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
