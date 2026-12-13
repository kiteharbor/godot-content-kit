// The page is static files served by Workers static assets; its headers come from public/_headers,
// which the Angular build copies next to the page.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const editor = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** The rules of a _headers file: URL pattern -> header name -> value. */
function parseHeaders(text: string): Map<string, Map<string, string>> {
  const rules = new Map<string, Map<string, string>>();
  let current: Map<string, string> | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      current = new Map();
      rules.set(line.trim(), current);
      continue;
    }
    const at = line.indexOf(":");
    assert.ok(current && at > 0, `a header line belongs to a URL pattern: ${line}`);
    current.set(line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim());
  }
  return rules;
}

const rules = parseHeaders(readFileSync(join(editor, "public", "_headers"), "utf8"));
const page = rules.get("/*") ?? new Map<string, string>();
const csp = page.get("content-security-policy") ?? "";

test("one rule gives every page path and file the headers", () => {
  assert.deepEqual([...rules.keys()], ["/*"]);
});

test("the CSP allows only the page's own scripts, styles and requests", () => {
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /style-src 'self';/);
  assert.match(csp, /img-src 'self' blob: data:/);
  assert.match(csp, /media-src 'self' blob: data:/);
  assert.match(csp, /connect-src 'self'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe|\*/);
});

test("the page is served with strict headers and the microphone for this page only", () => {
  assert.equal(page.get("x-frame-options"), "DENY");
  assert.equal(page.get("referrer-policy"), "no-referrer");
  assert.equal(page.get("x-content-type-options"), "nosniff");
  assert.equal(page.get("x-robots-tag"), "noindex");
  assert.equal(page.get("strict-transport-security"), "max-age=31536000");
  assert.equal(page.get("permissions-policy"), "camera=(), microphone=(self), geolocation=()");
});

test("the page and its files are revalidated on every use, so a deploy shows at once", () => {
  assert.equal(page.get("cache-control"), "no-cache");
});

test("no em dashes anywhere in the editor", () => {
  const skip = new Set(["node_modules", "dist", ".angular", ".wrangler"]);
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (skip.has(e.name) ? [] : walk(join(dir, e.name))) : [join(dir, e.name)],
    );
  for (const file of [...walk(editor), join(editor, "..", "docs", "editor.md")]) {
    assert.ok(!readFileSync(file, "utf8").includes(String.fromCharCode(0x2014)), file);
  }
});
