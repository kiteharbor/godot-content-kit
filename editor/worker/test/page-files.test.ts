// The page's own files, checked as text: what the strict CSP in public/_headers lets through, and
// that the look comes from Workbench UI's tokens and unedited copies of the kit.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

const editor = join(import.meta.dirname, "..", "..");
const read = (...parts: string[]) => readFileSync(join(editor, ...parts), "utf8");

test("index.html has no inline script or style, and sets the theme before any style", () => {
  const html = read("src", "index.html");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/, "every script is a file");
  assert.doesNotMatch(html, /<style|\sstyle=|\son[a-z]+=/i, "no inline style or handler");
  assert.match(html, /<script src="theme\.js"><\/script>/);
  assert.match(html, /<base href="\/"\s*\/?>/, "the CSP allows base-uri 'self' for this");
});

test("the build adds no inline style: critical CSS is not inlined, components have no styles", () => {
  const angular = JSON.parse(read("angular.json"));
  const build = angular.projects["content-editor"].architect.build;
  assert.equal(build.configurations.production.optimization.styles.inlineCritical, false);
  assert.deepEqual(
    build.options.styles,
    ["src/styles/workbench.css", "src/styles.css"],
    "the kit first, then the editor's own",
  );
  const sources = readdirSync(join(editor, "src", "app"), { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".ts"),
  );
  for (const file of sources) {
    const text = read("src", "app", file);
    assert.doesNotMatch(
      text,
      /\bstyles?:\s*[[`'"]|styleUrls?:/,
      `${file} has component styles, which the CSP would block`,
    );
  }
  for (const file of readdirSync(join(editor, "src", "app"), { recursive: true, encoding: "utf8" }).filter((f) =>
    f.endsWith(".html"),
  )) {
    assert.doesNotMatch(
      read("src", "app", file),
      /\sstyle="/,
      `${file} has a style attribute, which the CSP would block`,
    );
  }
});

test("the editor's styles take every colour from the kit's tokens", () => {
  const css = read("src", "styles.css");
  const raw = [...css.matchAll(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi)].map((m) => m[0]);
  assert.deepEqual(raw, [], "styles.css has no colour of its own");
  for (const [, name] of css.matchAll(/var\(--([\w-]+)/g)) {
    assert.ok(
      name.startsWith("wb-") || css.includes(`--${name}:`),
      `--${name} is a kit token or defined in styles.css`,
    );
  }
});

test("the kit's files are unedited copies made by the script", () => {
  const copies = [
    "src/styles/workbench.css",
    ...readdirSync(join(editor, "src", "app", "shared", "wb")).map((f) => `src/app/shared/wb/${f}`),
  ];
  for (const file of copies) {
    assert.match(
      read(file),
      /^\/\* Workbench UI [\d.]+ \((?:[0-9a-f]+|unknown)\), copied by scripts\/update-workbench-ui\.ts/,
      `${file} carries the stamp`,
    );
  }
});
