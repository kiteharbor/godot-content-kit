// Builds a content pack (docs/format.md) from a game project: the pure parts, kept apart from
// the command line so tests can call them.

import { createHash, createPrivateKey, sign } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

export const FORMAT = 1;

/** @typedef {{game: string, schema: number, base_url: string, public_key?: string, include: string[], exclude?: string[]}} GameConfig */
/** @typedef {{sha256: string, size: number}} FileEntry */

/** Reads and checks `content/content.json` of a game project. */
export function readConfig(projectDir) {
  /** @type {GameConfig} */
  const config = JSON.parse(readFileSync(join(projectDir, "content", "content.json"), "utf8"));
  if (!/^[a-z0-9-]+$/.test(config.game ?? "")) throw new Error("content.json: game must match [a-z0-9-]+");
  if (!Number.isInteger(config.schema) || config.schema < 1)
    throw new Error("content.json: schema must be a positive integer");
  if (!Array.isArray(config.include) || config.include.length === 0) throw new Error("content.json: include is empty");
  return config;
}

/** Turns a glob (`*` within a segment, `**` across segments) into a RegExp for `/` paths. */
export function globToRegExp(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // `**/` matches zero or more whole segments; a trailing `**` matches the rest.
      if (glob[i + 2] === "/") {
        out += "(?:.*/)?";
        i += 2;
      } else {
        out += ".*";
        i += 1;
      }
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

/** Every file under `projectDir` matching `include` and none of `exclude`, as sorted `/` paths. */
export function selectFiles(projectDir, include, exclude = []) {
  const yes = include.map(globToRegExp);
  const no = exclude.map(globToRegExp);
  const found = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const path = relative(projectDir, full).split(sep).join("/");
      // Godot's import sidecars never ship as content.
      if (path.endsWith(".import") || path.endsWith(".uid")) continue;
      if (yes.some((r) => r.test(path)) && !no.some((r) => r.test(path))) found.push(path);
    }
  };
  walk(projectDir);
  return found.sort();
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** The name a file body has on the host: its hash plus its extension in lower case. */
export function blobName(path, hash) {
  return hash + extname(path).toLowerCase();
}

/**
 * The manifest's exact bytes for a pack. `files` maps paths to their bytes. `criticalSince`
 * above 0 adds the optional `critical_since` (docs/format.md); without it there is no such key.
 */
export function manifestBytes({ game, schema, version, commit, criticalSince = 0 }, files) {
  /** @type {Record<string, FileEntry>} */
  const entries = {};
  for (const path of Object.keys(files).sort()) {
    entries[path] = { sha256: sha256(files[path]), size: files[path].length };
  }
  const flag = criticalSince > 0 ? { critical_since: criticalSince } : {};
  const manifest = { format: FORMAT, game, schema, version, commit, ...flag, files: entries };
  return Buffer.from(JSON.stringify(manifest, null, 1) + "\n", "utf8");
}

/**
 * The pack's `critical_since`: its own version when published with --critical true, else the
 * live pack's, carried forward, so a device that missed the critical pack still waits for the
 * next one, which brings the same fix. 0 when no pack was ever critical.
 */
export function criticalSinceFor(critical, version, live) {
  if (critical) return version;
  const carried = live?.critical_since;
  // Never above the pack's own version: a device would then wait on every start.
  return Number.isInteger(carried) && carried > 0 ? Math.min(carried, version) : 0;
}

/**
 * Reads the status of a live file: true when it is there, false when the host has none (404, the
 * first publish of a schema). Any other answer throws, so a passing outage fails the build rather
 * than publishing without the live pack's critical mark or dropping an older schema's pack.
 */
export function liveReply(status, url) {
  if (status >= 200 && status < 300) return true;
  if (status === 404) return false;
  throw new Error(`${url} answered ${status}; try the build again`);
}

/** True when the live manifest has these files and the same `critical_since`: nothing to publish. */
export function unchanged(live, files, criticalSince) {
  if (!live) return false;
  const liveSince = Number.isInteger(live.critical_since) ? live.critical_since : 0;
  return liveSince === criticalSince && sameFiles(live.files, files);
}

/** True when a manifest's `files` lists exactly these paths with these bytes. */
export function sameFiles(entries, files) {
  const paths = Object.keys(files);
  if (Object.keys(entries ?? {}).length !== paths.length) return false;
  return paths.every(
    (path) => entries[path]?.sha256 === sha256(files[path]) && entries[path]?.size === files[path].length,
  );
}

/** Base64 RSA-SHA256 (PKCS#1 v1.5) signature of the manifest bytes. */
export function signManifest(bytes, privateKeyPem) {
  return sign("sha256", bytes, createPrivateKey(privateKeyPem)).toString("base64");
}

/**
 * Cache rules for Cloudflare Pages: file bodies for good. Pages allows one splat per rule, and
 * its default for everything else (revalidate on every request) suits the manifest.
 */
export function headersFile() {
  return ["/:game/files/*", "  Cache-Control: public, max-age=31536000, immutable", ""].join("\n");
}
