import { test } from "node:test";
import assert from "node:assert/strict";
import * as core from "../js/core.js";

test("slots match the desktop app", () => {
  assert.deepEqual(core.SLOTS, [
    "1maybevaluable", "2currency", "3uniques", "4maps", "5highmaps", "6veryvaluable", "7chancing",
  ]);
});

test("isAudioFile", () => {
  assert.ok(core.isAudioFile("a/b/Boom.WAV"));
  assert.ok(core.isAudioFile("x.mp3"));
  assert.ok(!core.isAudioFile("readme.txt"));
  assert.ok(!core.isAudioFile(".wav"));
});

test("normalizeEntries strips a shared top folder and junk", () => {
  const { entries, topFolder } = core.normalizeEntries([
    "SNES - Super Metroid/",
    "SNES - Super Metroid/10 Door.wav",
    "SNES - Super Metroid/2 Item.wav",
    "SNES - Super Metroid/notes.txt",
    "__MACOSX/SNES - Super Metroid/._2 Item.wav",
  ]);
  assert.equal(topFolder, "SNES - Super Metroid");
  assert.deepEqual(entries.map((e) => e.path), ["2 Item.wav", "10 Door.wav"]);
  assert.equal(entries[0].original, "SNES - Super Metroid/2 Item.wav");
});

test("normalizeEntries strips nested shared folders, names pack after the outermost", () => {
  const { entries, topFolder } = core.normalizeEntries(["Pack/Inner/a.wav", "Pack/Inner/b.wav"]);
  assert.equal(topFolder, "Pack");
  assert.deepEqual(entries.map((e) => e.path), ["a.wav", "b.wav"]);
});

test("normalizeEntries keeps paths when there is no shared folder", () => {
  const { entries, topFolder } = core.normalizeEntries(["a.wav", "sub\\b.mp3"]);
  assert.equal(topFolder, null);
  assert.deepEqual(entries.map((e) => e.path), ["a.wav", "sub/b.mp3"]);
});

test("packNameFrom prefers the top folder", () => {
  assert.equal(core.packNameFrom("393967.zip", "MGS sound effects"), "MGS sound effects");
  assert.equal(core.packNameFrom("393967.zip", null), "393967");
});

test("uniqueName", () => {
  assert.equal(core.uniqueName("A", []), "A");
  assert.equal(core.uniqueName("A", ["A", "A (2)"]), "A (3)");
});

test("validatePresetName", () => {
  assert.equal(core.validatePresetName("  FF7_1 ", []).name, "FF7_1");
  assert.equal(core.validatePresetName("", []).ok, false);
  assert.equal(core.validatePresetName("FF7_1", ["FF7_1"]).ok, false);
});

test("parseState sanitizes junk", () => {
  assert.deepEqual(core.parseState("not json"), core.emptyState());
  assert.deepEqual(core.parseState(null), core.emptyState());
  const s = core.parseState(JSON.stringify({
    presets: { P: { slots: { "2currency": { pack: "X", path: "a.wav" }, "3uniques": "bad", bogus: {} } } },
    current: "Missing",
  }));
  assert.equal(s.current, null);
  assert.deepEqual(s.presets.P.slots["2currency"], { pack: "X", path: "a.wav" });
  assert.equal(s.presets.P.slots["3uniques"], null);
  assert.ok(!("bogus" in s.presets.P.slots));
});

test("assign/clear reject unknown slots", () => {
  const p = core.emptyPreset();
  core.assignSlot(p, "4maps", { pack: "X", path: "y.wav" });
  assert.equal(core.filledCount(p), 1);
  core.clearSlot(p, "4maps");
  assert.equal(core.filledCount(p), 0);
  assert.throws(() => core.assignSlot(p, "8nope", { pack: "X", path: "y" }));
});

test("planSave copies untouched mp3, renders others, deletes empty slots", () => {
  const p = core.emptyPreset();
  p.normalize = false;
  p.slots["1maybevaluable"] = { pack: "X", path: "a.MP3" };
  p.slots["2currency"] = { pack: "X", path: "b.wav" };
  const plan = core.planSave(p);
  assert.equal(plan.length, 7);
  assert.equal(plan[0].kind, "copy");
  assert.equal(plan[0].dest, "1maybevaluable.mp3");
  assert.equal(plan[1].kind, "render");
  assert.equal(plan[1].dest, "2currency.mp3");
  assert.ok(plan.slice(2).every((a) => a.kind === "delete"));
});

test("planSave renders mp3s when trimmed, normalized or volume changed", () => {
  const p = core.emptyPreset();
  p.normalize = false;
  p.slots["1maybevaluable"] = { pack: "X", path: "a.mp3" };
  core.setTrim(p, "1maybevaluable", 0.1, 0.5);
  assert.equal(core.planSave(p)[0].kind, "render");
  assert.deepEqual(core.planSave(p)[0].trim, { start: 0.1, end: 0.5 });
  core.setTrim(p, "1maybevaluable", 0, null);
  assert.equal(core.planSave(p)[0].kind, "copy");
  p.volume = 0.8;
  assert.equal(core.planSave(p)[0].kind, "render");
  p.volume = 1;
  p.normalize = true;
  assert.equal(core.planSave(p)[0].kind, "render");
});

test("reassigning or clearing a slot drops its trim", () => {
  const p = core.emptyPreset();
  core.assignSlot(p, "3uniques", { pack: "X", path: "a.wav" });
  core.setTrim(p, "3uniques", 0.2, null);
  assert.deepEqual(p.trims["3uniques"], { start: 0.2, end: null });
  core.assignSlot(p, "3uniques", { pack: "X", path: "b.wav" });
  assert.equal(p.trims["3uniques"], null);
});

test("normalizeGain matches loudness but never clips", () => {
  assert.equal(core.normalizeGain({ rms: 0.075, peak: 0.2 }), 2);
  assert.equal(core.normalizeGain({ rms: 0.05, peak: 0.97 }), 1);
  assert.equal(core.normalizeGain({ rms: 0, peak: 0 }), 1);
  const p = core.emptyPreset();
  p.volume = 0.5;
  assert.equal(core.slotGain(p, { rms: 0.075, peak: 0.2 }), 1);
  p.normalize = false;
  assert.equal(core.slotGain(p, { rms: 0.075, peak: 0.2 }), 0.5);
});

test("sanitizePreset fills defaults and rejects bad trims", () => {
  const old = core.sanitizePreset({ slots: { "4maps": { pack: "X", path: "a.wav" } } });
  assert.equal(old.normalize, true);
  assert.equal(old.volume, 1);
  const bad = core.sanitizePreset({
    slots: { "4maps": { pack: "X", path: "a.wav" } },
    trims: { "4maps": { start: 2, end: 1 }, "5highmaps": { start: 1, end: null } },
    volume: 7,
  });
  assert.equal(bad.trims["4maps"], null);
  assert.equal(bad.trims["5highmaps"], null);
  assert.equal(bad.volume, 1);
});

test("preset export round-trips through import", () => {
  const presets = { A: core.emptyPreset() };
  presets.A.slots["3uniques"] = { pack: "P", path: "z.wav" };
  presets.A.trims["3uniques"] = { start: 0.25, end: 1 };
  presets.A.volume = 0.6;
  const back = core.parseImportedPresets(core.exportPresetsJson(presets));
  assert.equal(back.error, null);
  assert.deepEqual(back.presets, presets);
  assert.ok(core.parseImportedPresets("{}").error);
  assert.ok(core.parseImportedPresets("nope").error);
});

const SLOT_FILES = (dir) => core.SLOTS.map((s) => `${dir}${s}.mp3`);

test("detectPresets: a dir of desktop preset folders", () => {
  const paths = [
    "presets/FF7_1/.jsfxile.json", ...SLOT_FILES("presets/FF7_1/"),
    "presets/MGS_1/.jsfxile.json", ...SLOT_FILES("presets/MGS_1/"),
  ];
  const { presets, loose } = core.detectPresets(paths);
  assert.deepEqual(presets.map((p) => p.name), ["FF7_1", "MGS_1"]);
  assert.equal(presets[0].slots["3uniques"], "presets/FF7_1/3uniques.mp3");
  assert.equal(loose.length, 0);
});

test("detectPresets: one preset folder at the root uses the fallback name", () => {
  const { presets } = core.detectPresets(SLOT_FILES("").slice(0, 3), {}, "SMW_2");
  assert.equal(presets.length, 1);
  assert.equal(presets[0].name, "SMW_2");
  assert.equal(presets[0].slots["4maps"], null);
  assert.equal(presets[0].slots["1maybevaluable"], "1maybevaluable.mp3");
});

test("detectPresets: windows paths, wav slots, marker source fallback, loose sounds", () => {
  const paths = [
    "share\\A\\.jsfxile.json", "share\\A\\2CURRENCY.wav", "share\\A\\boom.wav",
    "pack/jump.wav", "pack/coin.wav", "__MACOSX/share/A/._2currency.wav",
  ];
  const markers = { "share/A": { sources: { "7chancing": "F:\\sounds\\ff7\\boom.wav" } } };
  const { presets, loose } = core.detectPresets(paths, markers);
  assert.equal(presets.length, 1);
  assert.equal(presets[0].slots["2currency"], "share/A/2CURRENCY.wav");
  assert.equal(presets[0].slots["7chancing"], "share/A/boom.wav");
  assert.deepEqual(loose.sort(), ["pack/coin.wav", "pack/jump.wav"]);
});

test("detectPresets: plain sound packs are not presets", () => {
  const { presets, loose } = core.detectPresets(["SNES/a.wav", "SNES/b.wav"]);
  assert.equal(presets.length, 0);
  assert.equal(loose.length, 2);
});

test("presetNameFrom strips the export prefix", () => {
  assert.equal(core.presetNameFrom("jsfxile-FF7_1.zip"), "FF7_1");
  assert.equal(core.presetNameFrom("MyShare.ZIP"), "MyShare");
});

test("markerJson matches the desktop format", () => {
  const p = core.emptyPreset();
  p.slots["2currency"] = { pack: "X", path: "a.wav" };
  const m = JSON.parse(core.markerJson(p));
  assert.equal(m.sources["2currency"], "2currency.mp3");
  assert.equal(m.sources["1maybevaluable"], null);
});

test("spritersSearchUrl", () => {
  assert.equal(
    core.spritersSearchUrl("  metal gear  solid "),
    "https://sounds.spriters-resource.com/browse/games/?name=metal+gear+solid"
  );
  assert.ok(core.spritersSearchUrl("a&b").endsWith("?name=a%26b"));
});
