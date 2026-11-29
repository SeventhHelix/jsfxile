import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../js/core.js";

const F = core.DEFAULT_FIELDS;
const KEYS = F.map((f) => f.key);

test("default fields match the desktop app, with the sim weights", () => {
  assert.deepEqual(KEYS, ["1maybevaluable", "2currency", "3uniques", "4maps", "5highmaps", "6veryvaluable", "7chancing"]);
  assert.deepEqual(F.map((f) => f.weight), [20, 40, 10, 20, 15, 5, 10]);
  assert.ok(F.every((f) => f.ext === ".mp3"));
});

test("isAudioFile", () => {
  assert.ok(core.isAudioFile("a/b/Boom.WAV"));
  assert.ok(core.isAudioFile("x.mp3"));
  assert.ok(!core.isAudioFile("readme.txt"));
  assert.ok(!core.isAudioFile(".wav"));
});

test("normalizeEntries strips shared folders and junk", () => {
  const { entries, topFolder } = core.normalizeEntries([
    "SNES - Super Metroid/",
    "SNES - Super Metroid/10 Door.wav",
    "SNES - Super Metroid/2 Item.wav",
    "SNES - Super Metroid/notes.txt",
    "__MACOSX/SNES - Super Metroid/._2 Item.wav",
  ]);
  assert.equal(topFolder, "SNES - Super Metroid");
  assert.deepEqual(entries.map((e) => e.path), ["2 Item.wav", "10 Door.wav"]);
  const nested = core.normalizeEntries(["Pack/Inner/a.wav", "Pack/Inner/b.wav"]);
  assert.equal(nested.topFolder, "Pack");
  assert.deepEqual(nested.entries.map((e) => e.path), ["a.wav", "b.wav"]);
  assert.equal(core.normalizeEntries(["a.wav", "sub\\b.mp3"]).topFolder, null);
});

test("packNameFrom / presetNameFrom / uniqueName", () => {
  assert.equal(core.packNameFrom("393967.zip", "MGS sound effects"), "MGS sound effects");
  assert.equal(core.packNameFrom("393967.zip", null), "393967");
  assert.equal(core.presetNameFrom("jsfxile-FF7_1.zip"), "FF7_1");
  assert.equal(core.uniqueName("A", ["A", "A (2)"]), "A (3)");
});

test("validatePresetName", () => {
  assert.equal(core.validatePresetName("  FF7_1 ", []).name, "FF7_1");
  assert.equal(core.validatePresetName("", []).ok, false);
  assert.equal(core.validatePresetName("FF7_1", ["FF7_1"]).ok, false);
});

test("validKey", () => {
  assert.equal(core.validKey("sounds\\Divine.mp3"), "sounds/Divine");
  assert.equal(core.validKey(" 2currency "), "2currency");
  assert.equal(core.validKey("../x"), null);
  assert.equal(core.validKey("a:b"), null);
  assert.equal(core.validKey(""), null);
});

test("parseSettings fills defaults and clamps", () => {
  assert.deepEqual(core.parseSettings("junk"), core.defaultSettings());
  const s = core.parseSettings({
    fields: [{ key: "x", label: "", weight: -5, ext: ".ogg" }, { key: "x" }, { key: "../bad" }],
    sim: { loot: { min: 9, max: 3 }, delay: { min: -1, max: 99999 } },
  });
  assert.deepEqual(s.fields, [{ key: "x", label: "X", ext: ".mp3", weight: 0 }]);
  assert.deepEqual(s.sim.loot, { min: 3, max: 9 });
  assert.deepEqual(s.sim.delay, { min: 0, max: 5000 });
  assert.deepEqual(s.sim.valuable, core.DEFAULT_SIM.valuable);
});

test("parseFilterSounds reads CustomAlertSound lines", () => {
  const filter = [
    'Show # Divines',
    '    BaseType == "Divine Orb"',
    '    CustomAlertSound "6veryvaluable.mp3"',
    '    CustomAlertSoundOptional "sounds\\chaos.wav" 300',
    '    CustomAlertSound 2currency.mp3',
    '#   CustomAlertSound "commented.mp3"',
    '    CustomAlertSound "6veryvaluable.mp3"',
    '    CustomAlertSound "C:\\Users\\me\\Documents\\My Games\\Path of Exile\\abs.mp3"',
    '    PlayAlertSound 1 300',
    '    CustomAlertSound "notes.txt"',
  ].join("\r\n");
  assert.deepEqual(core.parseFilterSounds(filter), [
    { key: "6veryvaluable", ext: ".mp3" },
    { key: "sounds/chaos", ext: ".wav" },
    { key: "2currency", ext: ".mp3" },
    { key: "abs", ext: ".mp3" },
  ]);
});

test("fieldsFromFilter keeps existing labels and weights", () => {
  const fields = core.fieldsFromFilter('CustomAlertSound "2currency.mp3"\nCustomAlertSound "my_divine_drop.wav"', F);
  assert.deepEqual(fields, [
    { key: "2currency", label: "Currency", ext: ".mp3", weight: 40 },
    { key: "my_divine_drop", label: "My divine drop", ext: ".wav", weight: 10 },
  ]);
});

test("parseState keeps any valid key and drops junk", () => {
  assert.deepEqual(core.parseState("not json"), core.emptyState());
  const s = core.parseState(JSON.stringify({
    presets: { P: { slots: { "2currency": { pack: "X", path: "a.wav" }, "sounds/x": { pack: "X", path: "b.wav" }, "3uniques": "bad", "../no": { pack: "X", path: "c" } } } },
    current: "Missing",
  }));
  assert.equal(s.current, null);
  assert.deepEqual(Object.keys(s.presets.P.slots).sort(), ["2currency", "sounds/x"]);
});

test("assign, clear, trim, rename", () => {
  const p = core.emptyPreset();
  core.assignSlot(p, "4maps", { pack: "X", path: "y.wav" });
  core.setTrim(p, "4maps", 0.2, null);
  assert.equal(core.filledCount(p, F), 1);
  assert.deepEqual(p.trims["4maps"], { start: 0.2, end: null });
  core.assignSlot(p, "4maps", { pack: "X", path: "z.wav" });
  assert.equal(p.trims["4maps"], undefined);
  core.setTrim(p, "4maps", 0.1, 0.5);
  core.renameKey({ p }, "4maps", "maps");
  assert.deepEqual(p.slots.maps, { pack: "X", path: "z.wav" });
  assert.deepEqual(p.trims.maps, { start: 0.1, end: 0.5 });
  assert.equal(p.slots["4maps"], undefined);
  core.clearSlot(p, "maps");
  assert.equal(core.filledCount(p, F), 0);
  assert.throws(() => core.assignSlot(p, "../x", { pack: "X", path: "y" }));
});

test("planSave: copy matching format, render the rest, delete empties", () => {
  const fields = [...F, { key: "sounds/div", label: "Div", ext: ".wav", weight: 1 }];
  const p = core.emptyPreset();
  p.normalize = false;
  p.slots["1maybevaluable"] = { pack: "X", path: "a.MP3" };
  p.slots["2currency"] = { pack: "X", path: "b.wav" };
  p.slots["sounds/div"] = { pack: "X", path: "c.wav" };
  const plan = core.planSave(p, fields);
  assert.equal(plan.length, 8);
  assert.equal(plan[0].kind, "copy");
  assert.equal(plan[1].kind, "render");
  assert.equal(plan[1].dest, "2currency.mp3");
  assert.equal(plan[7].kind, "copy");
  assert.equal(plan[7].dest, "sounds/div.wav");
  assert.ok(plan.slice(2, 7).every((a) => a.kind === "delete"));
  core.setTrim(p, "1maybevaluable", 0.1, 0.5);
  assert.equal(core.planSave(p, F)[0].kind, "render");
  core.setTrim(p, "1maybevaluable", 0, null);
  p.volume = 0.8;
  assert.equal(core.planSave(p, F)[0].kind, "render");
  p.volume = 1;
  p.normalize = true;
  assert.equal(core.planSave(p, F)[0].kind, "render");
});

test("normalizeGain matches loudness but never clips", () => {
  assert.equal(core.normalizeGain({ rms: 0.075, peak: 0.2 }), 2);
  assert.equal(core.normalizeGain({ rms: 0.05, peak: 0.97 }), 1);
  assert.equal(core.normalizeGain({ rms: 0, peak: 0 }), 1);
  const p = core.emptyPreset();
  p.volume = 0.5;
  assert.equal(core.slotGain(p, { rms: 0.075, peak: 0.2 }), 1);
});

test("sanitizePreset defaults and bad trims", () => {
  const p = core.sanitizePreset({
    slots: { "4maps": { pack: "X", path: "a.wav" } },
    trims: { "4maps": { start: 2, end: 1 }, "5highmaps": { start: 1, end: null } },
    volume: 7,
  });
  assert.equal(p.normalize, true);
  assert.equal(p.volume, 1);
  assert.deepEqual(p.trims, {});
});

test("preset JSON export round-trips", () => {
  const presets = { A: core.emptyPreset() };
  presets.A.slots["3uniques"] = { pack: "P", path: "z.wav" };
  presets.A.trims["3uniques"] = { start: 0.25, end: 1 };
  presets.A.volume = 0.6;
  const back = core.parseImportedPresets(core.exportPresetsJson(presets));
  assert.equal(back.error, null);
  assert.deepEqual(back.presets, presets);
  assert.ok(core.parseImportedPresets("{}").error);
});

const SLOT_FILES = (dir) => KEYS.map((s) => `${dir}${s}.mp3`);

test("detectPresets: a dir of desktop preset folders", () => {
  const paths = ["presets/FF7_1/.jsfxile.json", ...SLOT_FILES("presets/FF7_1/"), "presets/MGS_1/.jsfxile.json", ...SLOT_FILES("presets/MGS_1/")];
  const { presets, loose } = core.detectPresets(paths);
  assert.deepEqual(presets.map((p) => p.name), ["FF7_1", "MGS_1"]);
  assert.equal(presets[0].slots["3uniques"], "presets/FF7_1/3uniques.mp3");
  assert.equal(loose.length, 0);
});

test("detectPresets: root preset uses the fallback name", () => {
  const { presets } = core.detectPresets(SLOT_FILES("").slice(0, 3), {}, "SMW_2");
  assert.equal(presets[0].name, "SMW_2");
  assert.equal(presets[0].slots["4maps"], undefined);
});

test("detectPresets: windows paths, marker fallback, loose sounds", () => {
  const paths = ["share\\A\\.jsfxile.json", "share\\A\\2CURRENCY.wav", "share\\A\\boom.wav", "pack/jump.wav", "pack/coin.wav", "__MACOSX/share/A/._2currency.wav"];
  const markers = { "share/A": { sources: { "7chancing": "F:\\sounds\\ff7\\boom.wav" } } };
  const { presets, loose } = core.detectPresets(paths, markers);
  assert.equal(presets[0].slots["2currency"], "share/A/2CURRENCY.wav");
  assert.equal(presets[0].slots["7chancing"], "share/A/boom.wav");
  assert.deepEqual(loose.sort(), ["pack/coin.wav", "pack/jump.wav"]);
});

test("detectPresets: marker keys for custom fields", () => {
  const markers = { X: { sources: { "sounds/divine": "divine.mp3", "2currency": "2currency.mp3" } } };
  const { presets } = core.detectPresets(["X/.jsfxile.json", "X/divine.mp3", "X/2currency.mp3"], markers);
  assert.deepEqual(presets[0].slots, { "sounds/divine": "X/divine.mp3", "2currency": "X/2currency.mp3" });
});

test("detectPresets: plain sound packs are not presets", () => {
  const { presets, loose } = core.detectPresets(["SNES/a.wav", "SNES/b.wav"]);
  assert.equal(presets.length, 0);
  assert.equal(loose.length, 2);
});

test("markerJson and exportFileName", () => {
  const fields = [F[1], { key: "sounds/div", label: "Div", ext: ".wav", weight: 1 }];
  const p = core.emptyPreset();
  p.slots["2currency"] = { pack: "X", path: "a.wav" };
  p.slots["sounds/div"] = { pack: "X", path: "b.wav" };
  const m = JSON.parse(core.markerJson(p, fields));
  assert.deepEqual(m.sources, { "2currency": "2currency.mp3", "sounds/div": "div.wav" });
});

test("simulateDrops follows weights and skips empty or zero-weight fields", () => {
  const p = core.emptyPreset();
  p.slots["2currency"] = { pack: "X", path: "a.wav" };
  p.slots["6veryvaluable"] = { pack: "X", path: "b.wav" };
  p.slots["7chancing"] = { pack: "X", path: "c.wav" };
  const fields = F.map((f) => (f.key === "7chancing" ? { ...f, weight: 0 } : f));
  let seed = 1;
  const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const drops = core.simulateDrops(fields, p, 4000, rng);
  const n = (k) => drops.filter((d) => d === k).length;
  assert.equal(n("7chancing"), 0);
  assert.ok(n("2currency") > n("6veryvaluable") * 5);
  assert.deepEqual(core.simulateDrops(F, core.emptyPreset(), 3), []);
  for (let i = 0; i < 200; i++) {
    const v = core.randInt(2, 4);
    assert.ok(v >= 2 && v <= 4);
  }
});

test("slot edits: gain and filters merge with trim and clamp", () => {
  const p = core.emptyPreset();
  core.assignSlot(p, "2currency", { pack: "X", path: "a.wav" });
  core.setTrim(p, "2currency", 0.1, 0.9);
  core.setEdit(p, "2currency", { gain: 3.04, highCut: 4000 });
  assert.deepEqual(p.trims["2currency"], { start: 0.1, end: 0.9, gain: 3, highCut: 4000 });
  core.setTrim(p, "2currency", 0, null);
  assert.deepEqual(p.trims["2currency"], { start: 0, end: null, gain: 3, highCut: 4000 });
  core.setEdit(p, "2currency", { gain: 99, lowCut: 5, highCut: 0 });
  assert.deepEqual(p.trims["2currency"], { start: 0, end: null, gain: 24, lowCut: 20 });
  core.setEdit(p, "2currency", { gain: 0, lowCut: 0 });
  assert.equal(p.trims["2currency"], undefined);
  // any edit means the file must be rendered, not copied
  p.normalize = false;
  p.slots["2currency"] = { pack: "X", path: "a.mp3" };
  assert.equal(core.planSave(p, F)[1].kind, "copy");
  core.setEdit(p, "2currency", { lowCut: 200 });
  assert.equal(core.planSave(p, F)[1].kind, "render");
});

test("filter sliders map to Hz on a log scale and back", () => {
  assert.equal(core.lowCutFromSlider(0), 0);
  assert.equal(core.lowCutFromSlider(100), 2000);
  assert.equal(core.lowCutFromSlider(50), 200);
  assert.equal(core.sliderFromLowCut(200), 50);
  assert.equal(core.highCutFromSlider(100), 0);
  assert.equal(core.highCutFromSlider(0), 500);
  assert.equal(core.sliderFromHighCut(0), 100);
  assert.equal(core.sliderFromHighCut(core.highCutFromSlider(40)), 40);
  assert.ok(Math.abs(core.dbToGain(6) - 1.995) < 0.01);
  assert.equal(core.dbToGain(0), 1);
});

test("spritersSearchUrl", () => {
  assert.equal(core.spritersSearchUrl("  metal gear  solid "), "https://sounds.spriters-resource.com/browse/games/?name=metal+gear+solid");
});
