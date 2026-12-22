import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  blobName,
  criticalSinceFor,
  globToRegExp,
  liveReply,
  manifestBytes,
  sameFiles,
  selectFiles,
  sha256,
  signManifest,
  unchanged,
} from "../pack.mjs";

const CLI = fileURLToPath(new URL("../content-pack.mjs", import.meta.url));

function project(files) {
  const dir = mkdtempSync(join(tmpdir(), "content-pack-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), body);
  }
  return dir;
}

test("globs: * stays in a segment, ** crosses segments", () => {
  assert.ok(globToRegExp("data/*.csv").test("data/a.csv"));
  assert.ok(!globToRegExp("data/*.csv").test("data/x/a.csv"));
  assert.ok(globToRegExp("data/**/*.csv").test("data/a.csv"));
  assert.ok(globToRegExp("data/**/*.csv").test("data/x/y/a.csv"));
  assert.ok(globToRegExp("assets/quiz/**").test("assets/quiz/a/b.svg"));
  assert.ok(!globToRegExp("data/**/*.csv").test("datax/a.csv"));
});

test("selection skips hidden folders and Godot sidecars, applies exclude, sorts", () => {
  const dir = project({
    "data/b.csv": "b",
    "data/a.csv": "a",
    "data/a.csv.import": "x",
    "data/map.json": "{}",
    ".godot/data/c.csv": "c",
    "data/x.gd.uid": "u",
  });
  assert.deepEqual(selectFiles(dir, ["data/**"], ["data/map.json"]), ["data/a.csv", "data/b.csv"]);
});

test("manifest lists sorted paths with hash and size, and the signature verifies", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  const files = { "z.csv": Buffer.from("z"), "a/b.svg": Buffer.from("<svg/>") };
  const bytes = manifestBytes({ game: "demo", schema: 2, version: 100, commit: "abc" }, files);
  const manifest = JSON.parse(bytes.toString("utf8"));
  assert.equal(manifest.format, 1);
  assert.deepEqual(Object.keys(manifest.files), ["a/b.svg", "z.csv"]);
  assert.deepEqual(manifest.files["z.csv"], { sha256: sha256(Buffer.from("z")), size: 1 });
  const signature = Buffer.from(signManifest(bytes, privateKey), "base64");
  assert.ok(verify("sha256", bytes, publicKey, signature));
  assert.ok(!verify("sha256", Buffer.concat([bytes, Buffer.from(" ")]), publicKey, signature));
});

test("blob names keep the extension in lower case", () => {
  assert.equal(blobName("assets/A.PNG", "ff"), "ff.png");
  assert.equal(blobName("LICENSE", "ff"), "ff");
});

test("build writes the site, stamp writes the bundled version", () => {
  const dir = project({
    "content/content.json": JSON.stringify({ game: "demo", schema: 1, base_url: "https://x", include: ["data/**"] }),
    "data/facts.csv": "id,text\nflag,Прапор\n",
  });
  const out = join(dir, "site");
  execFileSync(process.execPath, [CLI, "build", "--project", dir, "--out", out, "--version", "42", "--commit", "abc"], {
    env: { ...process.env, CONTENT_SIGNING_KEY: "" },
    stdio: "pipe",
  });
  const manifest = JSON.parse(readFileSync(join(out, "demo", "schema-1", "manifest.json"), "utf8"));
  assert.equal(manifest.version, 42);
  const hash = manifest.files["data/facts.csv"].sha256;
  assert.equal(readFileSync(join(out, "demo", "files", `${hash}.csv`), "utf8"), "id,text\nflag,Прапор\n");
  // Cloudflare Pages takes one splat per rule.
  assert.equal(readFileSync(join(out, "_headers"), "utf8").split("\n")[0], "/:game/files/*");
  assert.ok(!existsSync(join(out, "demo", "schema-1", "manifest.json.sig")));
  assert.ok(!("critical_since" in manifest));

  const urgent = join(dir, "urgent");
  execFileSync(
    process.execPath,
    [CLI, "build", "--project", dir, "--out", urgent, "--version", "43", "--commit", "abc", "--critical", "true"],
    { env: { ...process.env, CONTENT_SIGNING_KEY: "" }, stdio: "pipe" },
  );
  const marked = JSON.parse(readFileSync(join(urgent, "demo", "schema-1", "manifest.json"), "utf8"));
  assert.equal(marked.critical_since, 43);
  assert.deepEqual(Object.keys(marked), ["format", "game", "schema", "version", "commit", "critical_since", "files"]);

  execFileSync(process.execPath, [CLI, "stamp", "--project", dir, "--version", "42", "--commit", "abc"], {
    stdio: "pipe",
  });
  assert.deepEqual(JSON.parse(readFileSync(join(dir, "content", "content_build.json"), "utf8")), {
    game: "demo",
    schema: 1,
    version: 42,
    commit: "abc",
    files: { "data/facts.csv": hash },
  });
});

test("a critical fix is carried forward until a newer one", () => {
  // v43 was critical; a routine v44 still says so, so a device on v42 waits for v44 too.
  assert.equal(criticalSinceFor(true, 43, { critical_since: 10 }), 43);
  assert.equal(criticalSinceFor(false, 44, { critical_since: 43 }), 43);
  assert.equal(criticalSinceFor(false, 44, {}), 0);
  assert.equal(criticalSinceFor(false, 44, null), 0);
  assert.equal(criticalSinceFor(false, 44, { critical_since: "43" }), 0);
  // Never above the pack's own version, after a rollback or a lower --version.
  assert.equal(criticalSinceFor(false, 44, { critical_since: 50 }), 44);
});

test("only a missing live pack means none; any other failure stops the build", () => {
  assert.equal(liveReply(200, "u"), true);
  assert.equal(liveReply(404, "u"), false);
  assert.throws(() => liveReply(503, "u"), /503/);
  assert.throws(() => liveReply(403, "u"), /403/);
});

test("a change of the critical mark is a change to publish", () => {
  const files = { "a.csv": Buffer.from("a") };
  const live = JSON.parse(manifestBytes({ game: "demo", schema: 1, version: 42, commit: "x" }, files));
  assert.ok(unchanged(live, files, 0));
  // The same files rebuilt with --critical true at a newer commit publish a critical pack.
  assert.ok(!unchanged(live, files, criticalSinceFor(true, 43, live)));
  const marked = JSON.parse(
    manifestBytes({ game: "demo", schema: 1, version: 43, commit: "y", criticalSince: 43 }, files),
  );
  // Carried forward, nothing changed: nothing to publish.
  assert.ok(unchanged(marked, files, criticalSinceFor(false, 44, marked)));
  assert.ok(!unchanged(marked, { "a.csv": Buffer.from("b") }, 43));
  assert.ok(!unchanged(null, files, 0));
});

test("a pack with the same files as the live one is the same", () => {
  const files = { "a.csv": Buffer.from("a"), "b.svg": Buffer.from("<svg/>") };
  const live = JSON.parse(manifestBytes({ game: "demo", schema: 1, version: 1, commit: "x" }, files)).files;
  assert.ok(sameFiles(live, files));
  assert.ok(!sameFiles(live, { ...files, "a.csv": Buffer.from("b") }));
  assert.ok(!sameFiles(live, { "a.csv": files["a.csv"] }));
  assert.ok(!sameFiles(undefined, files));
});
