// The page's texts, checked as text: every Ukrainian word on the page goes through t() (or
// nameOf() for what editor.json names), so the English switch reaches it, and src/app/core/en.ts
// has English for every t() and nothing else.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { EN } from "../../src/app/core/en.ts";

const app = join(import.meta.dirname, "..", "..", "src", "app");
// The dictionary, the language names in the switch, test data and the Workbench UI kit's copies.
const SKIP = /(^|[\\/])(en|i18n|testing)\.ts$|\.spec\.ts$|[\\/]wb[\\/]/;
const files = readdirSync(app, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.(ts|html)$/.test(f) && !SKIP.test(f))
  .map((f) => ({ file: f, text: readFileSync(join(app, f), "utf8") }));

const KEY = /\bt\(\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
const CYRILLIC = /[\u0400-\u04FF]/;
const COMMENTS = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|[^:])\/\/[^\n]*/g;
const places = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

const used = new Map<string, string>();
for (const { file, text } of files) {
  for (const m of text.matchAll(KEY)) used.set(m[1].slice(1, -1), file);
}

test("no Ukrainian on the page outside t()", () => {
  for (const { file, text } of files) {
    const left = text.replace(KEY, "t(").replace(COMMENTS, "$1");
    const line = left.split("\n").find((l) => CYRILLIC.test(l));
    assert.equal(line, undefined, `${file}: Ukrainian outside t(): ${line?.trim()}`);
  }
});

test("every t() has English, with the same {places}", () => {
  assert.ok(used.size > 150, `found only ${used.size} texts; is the pattern still right?`);
  for (const [uk, file] of used) {
    const en = EN[uk];
    assert.ok(en, `${file}: no English for "${uk}"`);
    assert.deepEqual(places(en), places(uk), `"${uk}": the {places} differ`);
  }
});

test("the dictionary has nothing the page no longer says, and its English is English", () => {
  for (const [uk, en] of Object.entries(EN)) {
    assert.ok(used.has(uk), `en.ts: "${uk}" is used nowhere`);
    assert.doesNotMatch(en, CYRILLIC, `"${uk}": the English has Cyrillic`);
    assert.doesNotMatch(en, /\u2014/, `"${uk}": no long dash`);
  }
});
