#!/usr/bin/env node
// Command line of the publisher.
//
//   node content-pack.mjs build --project <game dir> --out <site dir> [--live <base url>]
//                                [--version N] [--commit SHA] [--critical true]
//       Writes the site for the game's current schema (docs/format.md). --critical true marks
//       the pack as a fix a game may hold its start for: "critical_since" becomes its version,
//       and later packs carry it forward from the live one. Signs the manifest with
//       the PEM in the CONTENT_SIGNING_KEY environment variable; without it the pack is unsigned
//       and only a development build accepts it. With --live (the site as players see it now):
//       writes nothing when the files and "critical_since" are the same as the live pack's, and
//       carries the older schemas' packs forward, because a host like Cloudflare Pages replaces
//       the whole site.
//   node content-pack.mjs stamp --project <game dir> [--version N] [--commit SHA]
//       Writes content/content_build.json into the project (a build copy), so the game knows
//       which version and which file hashes it carries.
//   node content-pack.mjs keygen --out <dir>
//       Writes a new signing key pair: private.pem (a CI secret, never committed) and
//       public.pem (built into the game).
//
// --version defaults to the Unix time of the project's last commit, --commit to its short SHA.

import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  blobName,
  criticalSinceFor,
  headersFile,
  liveReply,
  manifestBytes,
  readConfig,
  selectFiles,
  sha256,
  signManifest,
  unchanged,
} from "./pack.mjs";

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function git(project, ...rest) {
  return execFileSync("git", ["-C", project, ...rest], { encoding: "utf8" }).trim();
}

function stampOf(project, opts) {
  const config = readConfig(project);
  const version = opts.version ? Number(opts.version) : Number(git(project, "log", "-1", "--format=%ct"));
  const commit = opts.commit ?? git(project, "rev-parse", "--short", "HEAD");
  if (!Number.isInteger(version) || version <= 0) throw new Error("version must be a positive integer");
  return { config, stamp: { game: config.game, schema: config.schema, version, commit } };
}

/** The live manifest of a schema with its signature, or null when there is none. */
async function liveManifest(base, game, schema) {
  const url = `${base.replace(/\/$/, "")}/${game}/schema-${schema}/manifest.json`;
  const reply = await fetch(url);
  if (!liveReply(reply.status, url)) return null;
  const bytes = Buffer.from(await reply.arrayBuffer());
  const signature = await fetch(`${url}.sig`);
  return {
    bytes,
    signature: liveReply(signature.status, `${url}.sig`) ? Buffer.from(await signature.arrayBuffer()) : null,
  };
}

/** Copies an older schema's live pack into the site, checking every body it downloads. */
async function carryForward(base, game, schema, out) {
  const live = await liveManifest(base, game, schema);
  if (!live) return;
  const dir = join(out, game, `schema-${schema}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "manifest.json"), live.bytes);
  if (live.signature) writeFileSync(join(dir, "manifest.json.sig"), live.signature);
  for (const [path, entry] of Object.entries(JSON.parse(live.bytes.toString("utf8")).files)) {
    const name = blobName(path, entry.sha256);
    const reply = await fetch(`${base.replace(/\/$/, "")}/${game}/files/${name}`);
    const body = Buffer.from(await reply.arrayBuffer());
    if (!reply.ok || sha256(body) !== entry.sha256) throw new Error(`Cannot carry ${path} of schema ${schema}`);
    writeFileSync(join(out, game, "files", name), body);
  }
  console.log(`Carried schema ${schema} forward.`);
}

async function build(opts) {
  const project = opts.project ?? ".";
  if (!opts.out) throw new Error("--out is required");
  const { config, stamp } = stampOf(project, opts);
  const paths = selectFiles(project, config.include, config.exclude);
  /** @type {Record<string, Buffer>} */
  const files = {};
  for (const path of paths) files[path] = readFileSync(join(project, path));
  const fetched = opts.live ? await liveManifest(opts.live, config.game, config.schema) : null;
  const live = fetched ? JSON.parse(fetched.bytes.toString("utf8")) : null;
  if (!opts.live && opts.critical !== "true") {
    console.warn("Without --live the live pack's critical mark cannot be carried forward.");
  }
  const criticalSince = criticalSinceFor(opts.critical === "true", stamp.version, live);
  if (unchanged(live, files, criticalSince)) {
    console.log(`${config.game} schema ${config.schema}: unchanged, nothing to publish.`);
    return;
  }
  if (live && !(stamp.version > live.version)) {
    throw new Error(`version ${stamp.version} is not above the live pack's ${live.version}: devices would ignore it`);
  }

  const filesDir = join(opts.out, config.game, "files");
  const schemaDir = join(opts.out, config.game, `schema-${config.schema}`);
  mkdirSync(filesDir, { recursive: true });
  mkdirSync(schemaDir, { recursive: true });
  for (const path of paths) copyFileSync(join(project, path), join(filesDir, blobName(path, sha256(files[path]))));

  const manifest = manifestBytes({ ...stamp, criticalSince }, files);
  writeFileSync(join(schemaDir, "manifest.json"), manifest);
  const key = process.env.CONTENT_SIGNING_KEY;
  if (key) writeFileSync(join(schemaDir, "manifest.json.sig"), signManifest(manifest, key) + "\n");
  else console.warn("CONTENT_SIGNING_KEY is not set: the pack is unsigned (development only).");
  writeFileSync(join(opts.out, "_headers"), headersFile());
  if (opts.live) {
    for (let schema = 1; schema < config.schema; schema++) {
      await carryForward(opts.live, config.game, schema, opts.out);
    }
  }
  console.log(
    `${config.game} schema ${config.schema} version ${stamp.version}: ${paths.length} files${key ? ", signed" : ""}${criticalSince > 0 ? `, critical since ${criticalSince}` : ""}.`,
  );
}

function stamp(opts) {
  const project = opts.project ?? ".";
  const { config, stamp } = stampOf(project, opts);
  // The hashes of the content inside the build: the client skips a pack's file it already has.
  stamp.files = {};
  for (const path of selectFiles(project, config.include, config.exclude)) {
    stamp.files[path] = sha256(readFileSync(join(project, path)));
  }
  writeFileSync(join(project, "content", "content_build.json"), JSON.stringify(stamp, null, 1) + "\n");
  console.log(`Stamped ${stamp.game} version ${stamp.version}.`);
}

function keygen(opts) {
  if (!opts.out) throw new Error("--out is required");
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 3072,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  mkdirSync(opts.out, { recursive: true });
  writeFileSync(join(opts.out, "private.pem"), privateKey, { mode: 0o600 });
  writeFileSync(join(opts.out, "public.pem"), publicKey);
  console.log(`Keys written to ${opts.out}. Keep private.pem out of every repository.`);
}

const opts = args(process.argv.slice(2));
const commands = { build, stamp, keygen };
const command = commands[opts._[0]];
if (!command) {
  console.error("Usage: content-pack.mjs build|stamp|keygen ... (see the top of this file)");
  process.exit(2);
}
try {
  await command(opts);
} catch (error) {
  console.error(String(error.message ?? error));
  process.exit(1);
}
