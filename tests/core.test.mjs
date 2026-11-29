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
  const p = { slots: core.emptySlots() };
  core.assignSlot(p, "4maps", { pack: "X", path: "y.wav" });
  assert.equal(core.filledCount(p), 1);
  core.clearSlot(p, "4maps");
  assert.equal(core.filledCount(p), 0);
  assert.throws(() => core.assignSlot(p, "8nope", { pack: "X", path: "y" }));
});

test("planSave copies mp3, converts others, deletes empty slots", () => {
  const p = { slots: core.emptySlots() };
  p.slots["1maybevaluable"] = { pack: "X", path: "a.MP3" };
  p.slots["2currency"] = { pack: "X", path: "b.wav" };
  const plan = core.planSave(p);
  assert.equal(plan.length, 7);
  assert.deepEqual(plan[0], { slot: "1maybevaluable", kind: "copy", source: p.slots["1maybevaluable"], dest: "1maybevaluable.mp3" });
  assert.equal(plan[1].kind, "convert");
  assert.equal(plan[1].dest, "2currency.mp3");
  assert.ok(plan.slice(2).every((a) => a.kind === "delete"));
});

test("preset export round-trips through import", () => {
  const presets = { A: { slots: { ...core.emptySlots(), "3uniques": { pack: "P", path: "z.wav" } } } };
  const back = core.parseImportedPresets(core.exportPresetsJson(presets));
  assert.equal(back.error, null);
  assert.deepEqual(back.presets, presets);
  assert.ok(core.parseImportedPresets("{}").error);
  assert.ok(core.parseImportedPresets("nope").error);
});

test("spritersSearchUrl", () => {
  assert.equal(
    core.spritersSearchUrl("  metal gear  solid "),
    "https://sounds.spriters-resource.com/browse/games/?name=metal+gear+solid"
  );
  assert.ok(core.spritersSearchUrl("a&b").endsWith("?name=a%26b"));
});
