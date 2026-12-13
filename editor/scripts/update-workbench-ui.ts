// Copies Workbench UI, the look shared by our tools, into the page: its
// stylesheet into src/styles/ and the browser modules the page uses, with their types, into
// src/app/shared/wb/. Never edit those copies: change the kit, then run this again.
//   node scripts/update-workbench-ui.ts [--from <workbench-ui folder>]
// The folder defaults to WORKBENCH_UI or ../workbench-ui next to content-kit. The kit's version and
// commit go into the first line of every copy.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const editor = join(dirname(fileURLToPath(import.meta.url)), "..");
const at = process.argv.indexOf("--from");
const from = resolve(
  at > 0 ? process.argv[at + 1] : (process.env["WORKBENCH_UI"] ?? join(editor, "..", "..", "workbench-ui")),
);
if (!existsSync(join(from, "dist", "workbench.css"))) {
  console.error(`No Workbench UI at ${from}. Pass --from <folder>.`);
  process.exit(1);
}

/** Copy in the page -> the kit's built file. */
const FILES: Record<string, string> = {
  "src/styles/workbench.css": "dist/workbench.css",
  "src/app/shared/wb/dialog.js": "dist/js/dialog.js",
  "src/app/shared/wb/dialog.d.ts": "dist/js/dialog.d.ts",
  "src/app/shared/wb/navigation.js": "dist/js/navigation.js",
  "src/app/shared/wb/navigation.d.ts": "dist/js/navigation.d.ts",
  "src/app/shared/wb/toast.js": "dist/js/toast.js",
  "src/app/shared/wb/toast.d.ts": "dist/js/toast.d.ts",
};

const version = JSON.parse(readFileSync(join(from, "package.json"), "utf8")).version as string;
let commit = "unknown";
try {
  commit = execFileSync("git", ["-C", from, "rev-parse", "--short=12", "HEAD"], { encoding: "utf8" }).trim();
} catch {
  // not a git checkout: the version alone says what was copied
}
const stamp = `/* Workbench UI ${version} (${commit}), copied by scripts/update-workbench-ui.ts: change the kit, not this copy. */\n`;

for (const [to, source] of Object.entries(FILES)) {
  const text = readFileSync(join(from, source), "utf8").replace(/\r\n/g, "\n");
  mkdirSync(dirname(join(editor, to)), { recursive: true });
  writeFileSync(join(editor, to), stamp + text);
}
console.log(`Copied Workbench UI ${version} (${commit}) into the page.`);
