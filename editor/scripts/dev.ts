// npm run dev: the API on http://localhost:8787 (worker/dev.ts, an in-memory GitHub loaded from a
// game folder) and the page on http://localhost:4200 (ng serve, which sends /api to the API, see
// proxy.conf.json). Arguments go to worker/dev.ts, for example: npm run dev -- --game ../../my-game.
// Ctrl+C, or either of them stopping, stops both.

import { type ChildProcess, spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const editor = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (args: string[], env: NodeJS.ProcessEnv = process.env): ChildProcess =>
  spawn(process.execPath, args, { cwd: editor, stdio: "inherit", env });

const children = [
  run([join(editor, "worker", "dev.ts"), ...process.argv.slice(2)]),
  // NG_CLI_ANALYTICS=false: the Angular CLI never asks about or sends usage data.
  run([join(editor, "node_modules", "@angular", "cli", "bin", "ng.js"), "serve"], {
    ...process.env,
    NG_CLI_ANALYTICS: "false",
  }),
];

let stopping = false;
function stop(code: number) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) if (child.exitCode === null) child.kill();
}
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
process.on("SIGINT", () => stop(0));
