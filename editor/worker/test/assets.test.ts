import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { checkAsset, planUpload, registryAssets, setRegistryEntry, svgProblem } from "../src/assets.ts";
import { HttpError } from "../src/http.ts";
import { gameFile } from "./demo-game.ts";

/** A real game's registry (examples/demo-game, or CONTENT_GAME). */
const realRegistry = gameFile("data/assets.json");

const REGISTRY =
  '{\n\t"about": "Logical asset ID to file.",\n\t"assets": {\n\t\t"pic_apple": "res://assets/quiz/apple.svg",\n\t\t"pic_ball": "res://assets/quiz/ball.svg",\n\t\t"pic_tulip": "res://assets/quiz/tulip.svg"\n\t}\n}\n';

/** Lines added by an edit, given that no line was removed. */
function addedLines(before: string, after: string) {
  const old = before.split("\n");
  return after.split("\n").filter((line) => !old.includes(line));
}

test("a new asset goes in sorted position; the rest keeps order and tabs", () => {
  const after = setRegistryEntry(REGISTRY, "pic_banana", "res://assets/quiz/pic_banana.png");
  assert.equal(
    after,
    REGISTRY.replace('\t\t"pic_tulip"', '\t\t"pic_banana": "res://assets/quiz/pic_banana.png",\n\t\t"pic_tulip"'),
  );
  const first = setRegistryEntry(REGISTRY, "icon_a", "res://a.svg");
  assert.ok(first.includes('\t"assets": {\n\t\t"icon_a": "res://a.svg",\n\t\t"pic_apple"'));
  const last = setRegistryEntry(REGISTRY, "zebra", "res://z.svg");
  assert.ok(last.endsWith('\t\t"pic_tulip": "res://assets/quiz/tulip.svg",\n\t\t"zebra": "res://z.svg"\n\t}\n}\n'));
  for (const text of [after, first, last]) assert.doesNotThrow(() => JSON.parse(text));
});

test("an existing asset keeps its place; an unchanged one changes nothing", () => {
  const after = setRegistryEntry(REGISTRY, "pic_ball", "res://assets/quiz/pic_ball.png");
  assert.equal(after, REGISTRY.replace("res://assets/quiz/ball.svg", "res://assets/quiz/pic_ball.png"));
  assert.equal(setRegistryEntry(REGISTRY, "pic_apple", "res://assets/quiz/apple.svg"), REGISTRY);
});

test("a missing registry or assets object is created", () => {
  const created = setRegistryEntry(null, "pic_a", "res://a.png");
  assert.equal(created, '{\n\t"assets": {\n\t\t"pic_a": "res://a.png"\n\t}\n}\n');
  const added = setRegistryEntry('{\n\t"about": "x"\n}\n', "pic_a", "res://a.png");
  assert.deepEqual(JSON.parse(added), { about: "x", assets: { pic_a: "res://a.png" } });
  assert.equal(added, '{\n\t"about": "x",\n\t"assets": {\n\t\t"pic_a": "res://a.png"\n\t}\n}\n');
  assert.deepEqual(registryAssets(created), { pic_a: "a.png" });
  assert.throws(() => setRegistryEntry("{oops", "a", "b"), HttpError);
});

test("a real registry gets exactly one new line", () => {
  const before = readFileSync(realRegistry, "utf8");
  const after = setRegistryEntry(before, "pic_banana", "res://assets/quiz/pic_banana.png");
  assert.deepEqual(addedLines(before, after), ['\t\t"pic_banana": "res://assets/quiz/pic_banana.png",']);
  assert.equal(after.split("\n").length, before.split("\n").length + 1);
  const keys = Object.keys(JSON.parse(after).assets);
  const before_ = keys.filter((k) => k !== "pic_banana" && k < "pic_banana").at(-1) ?? "";
  assert.equal(keys.indexOf("pic_banana"), keys.indexOf(before_) + 1, "in its place among the sorted IDs");
  const [someId, itsPath] = Object.entries(JSON.parse(before).assets as Record<string, string>)[0];
  assert.equal(setRegistryEntry(before, someId, itsPath), before, "the same line again changes nothing");
});

const SAFE =
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">' +
  '<defs><linearGradient id="g"/></defs><rect fill="url(#g)" width="10" height="10"/><use href="#g"/>' +
  '<image xlink:href="data:image/png;base64,iVBORw0KGgo="/><text>Слово "one"</text></svg>';

test("a plain SVG passes the check", () => {
  assert.equal(svgProblem(SAFE), null);
});

test("an SVG with scripts, handlers, HTML or outside links is refused", () => {
  const cases = {
    "<script>alert(1)</script>": "скрипт",
    "<svg:script>alert(1)</svg:script>": "скрипт",
    '<rect onclick="alert(1)"/>': "обробник подій",
    '<rect title="a>b" onload="x()"/>': "обробник подій",
    "<foreignObject><div/></foreignObject>": "foreignObject",
    '<a href="https://example.com"><rect/></a>': "назовні",
    '<image xlink:href="photo.png"/>': "назовні",
    '<a href="&#106;avascript:alert(1)"/>': "назовні",
    '<animate values="&#x6A;avascript:alert(1)"/>': "javascript",
    '<set attributeName="href" to="x"/>': "анімацію",
    '<rect style="fill: url(https://evil.example/x.svg)"/>': "назовні",
    "<style>@import url(x.css);</style>": "зовнішні стилі",
    '<rect style="fill: \\75 rl(https://evil.example/x.svg)"/>': "назовні",
    "<style>rect { fill: u\\rl(https://evil.example/x.svg) }</style>": "назовні",
  };
  for (const [inner, what] of Object.entries(cases)) {
    const problem = svgProblem(`<svg viewBox="0 0 1 1">${inner}</svg>`);
    assert.ok(problem?.uk.includes(what), `${inner} -> ${problem?.uk}`);
    assert.ok(problem?.en, `${inner} has no English reason`);
  }
  assert.ok(svgProblem('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>'));
  assert.deepEqual(svgProblem("<html></html>"), { uk: "це не SVG", en: "not an SVG" });
});

test("file bytes must match the extension", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const ogg = new TextEncoder().encode("OggS\0\0");
  assert.doesNotThrow(() => checkAsset("png", png));
  assert.doesNotThrow(() => checkAsset("ogg", ogg));
  assert.doesNotThrow(() => checkAsset("svg", new TextEncoder().encode(SAFE)));
  const status = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return (e as HttpError).status;
    }
    return 0;
  };
  assert.equal(
    status(() => checkAsset("png", ogg)),
    422,
  );
  assert.equal(
    status(() => checkAsset("svg", new TextEncoder().encode('<svg onload="x()"/>'))),
    422,
  );
  assert.equal(
    status(() => checkAsset("png", new Uint8Array(0))),
    400,
  );
  assert.equal(
    status(() => checkAsset("png", new Uint8Array(5 * 1024 * 1024 + 1))),
    413,
  );
});

test("an upload overwrites, moves or adds a file, never outside the folder", () => {
  const assets = {
    pic_a: "assets/quiz/a.svg",
    pic_b: "assets/quiz/b.svg",
    pic_b2: "assets/quiz/b.svg",
    pic_h: "assets/home/h.svg",
  };
  const plan = (id: string, ext: string) => planUpload(assets, id, "assets/quiz", ext);
  assert.deepEqual(plan("pic_a", "svg"), { path: "assets/quiz/a.svg", remove: null }, "same extension: overwrite");
  assert.deepEqual(
    plan("pic_a", "png"),
    { path: "assets/quiz/pic_a.png", remove: "assets/quiz/a.svg" },
    "new extension: move",
  );
  assert.deepEqual(plan("pic_b", "png"), { path: "assets/quiz/pic_b.png", remove: null }, "shared file stays");
  assert.deepEqual(plan("pic_h", "svg"), { path: "assets/quiz/pic_h.svg", remove: null }, "outside the folder stays");
  assert.deepEqual(plan("pic_new", "webp"), { path: "assets/quiz/pic_new.webp", remove: null });
  assert.deepEqual(
    planUpload({ pic_x: "assets/quizzes/x.svg" }, "pic_x", "assets/quiz", "svg"),
    { path: "assets/quiz/pic_x.svg", remove: null },
    "a folder with the same prefix is another folder",
  );
});

test("a recording takes the place of a stand-in's file, never writes into it", () => {
  const assets = {
    v_tts: "assets/voice/tts/v_tts.wav",
    v_ogg: "assets/voice/tts/v_ogg.ogg",
    v_own: "assets/voice/v_own.wav",
    v_ttsx: "assets/voice/ttsx/v_ttsx.wav",
  };
  const plan = (id: string) => planUpload(assets, id, "assets/voice", "wav", "assets/voice/tts");
  assert.deepEqual(
    plan("v_tts"),
    { path: "assets/voice/v_tts.wav", remove: "assets/voice/tts/v_tts.wav" },
    "same extension: still moved out",
  );
  assert.deepEqual(plan("v_ogg"), { path: "assets/voice/v_ogg.wav", remove: "assets/voice/tts/v_ogg.ogg" });
  assert.deepEqual(
    plan("v_own"),
    { path: "assets/voice/v_own.wav", remove: null },
    "a person's own take is overwritten",
  );
  assert.deepEqual(
    plan("v_ttsx"),
    { path: "assets/voice/ttsx/v_ttsx.wav", remove: null },
    "a folder with the same prefix is no stand-in",
  );
  assert.deepEqual(
    planUpload(assets, "v_tts", "assets/voice", "wav"),
    { path: "assets/voice/tts/v_tts.wav", remove: null },
    "no stand-in: as before",
  );
});
