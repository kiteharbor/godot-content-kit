// Try the editor's API without Cloudflare or GitHub: serves it on http://localhost:8787 against an
// in-memory GitHub loaded from a game folder. Edits stay in memory and vanish when it stops. The
// page is the Angular dev server, which sends /api to this server (proxy.conf.json); npm run dev
// starts both. Node runs this file as it is (it strips the types). Usage, from editor/:
//   node worker/dev.ts [--game <folder>] [--root <folder in it>] [--schema <editor.json>] [--port <port>] [--email <email>] [--editors <json>]
// The folder defaults to examples/demo-game in this repository. --root names the folder of
// the repository that holds the game's files, as `root` in GAMES does (an edition: --root
// editions/a); the schema is then <root>/content/editor.json. --schema replaces the game's
// editor.json in memory (to try a field type without touching the game). Without any schema,
// every CSV under the root becomes an edit-only collection. Cloudflare Access is played in memory
// too: every request arrives signed in as --email (default dev@localhost.test). --editors replaces
// EDITORS, to try a person limited to some games: --email bob@example.test --editors
// '{"bob@example.test": {"name": "Bob", "games": ["other"]}}' shows no game. One request can be
// another person's: curl -H "X-Dev-Email: alice@example.test" saves as her, to try two people at once.

import { serve } from "@hono/node-server";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./src/app.ts";
import { editBranch } from "./src/edits.ts";
import { MEDIA } from "./src/assets.ts";
import { type CsvDoc, parseCsv } from "./src/csv.ts";
import { fakeAccess } from "./test/fake-access.ts";
import { fakeGitHub } from "./test/fake-github.ts";

/** Where the Angular dev server shows the page (ng serve's default port). */
const PAGE = "http://localhost:4200";

const here = dirname(fileURLToPath(import.meta.url));
const option = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const gameDir = resolve(option("--game") ?? join(here, "..", "..", "examples", "demo-game"));
const root = (option("--root") ?? "").replaceAll("\\", "/").replace(/\/+$/, "");
/** A game path's place in the repository: under the root, when there is one. */
const inRoot = (path: string) => (root ? `${root}/${path}` : path);
const port = Number(option("--port") ?? 8787);
if (!existsSync(gameDir)) {
  console.error(`No game folder at ${gameDir}. Pass --game <folder>.`);
  process.exit(1);
}

// Data and media files of the game, as the repository would hold them.
const KEEP = new Set(["csv", "json", ...Object.keys(MEDIA)]);
const SKIP = new Set(["node_modules", "addons", "build"]);
const files: Record<string, Uint8Array> = {};
(function walk(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith(".") && !SKIP.has(entry.name)) walk(full);
    } else if (KEEP.has(entry.name.split(".").pop()?.toLowerCase() ?? "") && statSync(full).size <= 5 * 1024 * 1024) {
      files[relative(gameDir, full).split(sep).join("/")] = new Uint8Array(readFileSync(full));
    }
  }
})(gameDir);

const config = inRoot("content/editor.json");
const schema = option("--schema");
if (schema) {
  files[config] = new Uint8Array(readFileSync(resolve(schema)));
  console.log(`Schema from ${resolve(schema)} (in memory only).`);
}

const text = (path: string) => new TextDecoder().decode(files[path]);
const gameId: string = (() => {
  try {
    const game: unknown = JSON.parse(text(inRoot("content/content.json"))).game;
    if (typeof game === "string" && game) return game;
  } catch {
    // No content.json, or a broken one: the folder names the game.
  }
  return basename(gameDir)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-");
})();

// Without a schema: every CSV under the root is a collection whose first column is the key, read-only.
if (!files[config]) {
  const editions = Object.keys(files)
    .filter((p) => /^editions\/[^/]+\/content\/editor\.json$/.test(p))
    .map((p) => p.split("/").slice(0, 2).join("/"));
  if (!root && editions.length)
    console.log(`The game keeps its files in edition folders: pass --root ${editions.join(" or --root ")}.`);
  const inside = root ? `${root}/` : "";
  // Two paths can make one ID ("a b.csv" and "a-b.csv"), and a repeated ID breaks the whole schema.
  const used = new Set<string>();
  const unique = (slug: string): string => {
    let id = slug;
    for (let n = 2; used.has(id); n++) id = `${slug}-${n}`;
    used.add(id);
    return id;
  };
  const collections = Object.keys(files)
    .filter((p) => p.endsWith(".csv") && p.startsWith(inside))
    .sort()
    .flatMap((path) => {
      const file = path.slice(inside.length);
      let doc: CsvDoc;
      try {
        doc = parseCsv(text(path));
      } catch {
        return [];
      }
      const [key, ...rest] = doc.header.cells;
      const long = (i: number) => doc.rows.some((r) => /\n/.test(r.cells[i] ?? "") || (r.cells[i] ?? "").length > 80);
      return [
        {
          id: unique(
            file
              .replace(/\.csv$/, "")
              .replace(/[^a-z0-9_-]+/gi, "-")
              .toLowerCase(),
          ),
          title: file,
          file,
          key,
          label: rest[0] ?? key,
          add: false,
          delete: false,
          fields: [
            { column: key, title: key, type: "readonly" },
            ...rest.map((column, i) => ({ column, title: column, type: long(i + 1) ? "longtext" : "text" })),
          ],
        },
      ];
    });
  files[config] = new TextEncoder().encode(JSON.stringify({ title: basename(gameDir), collections }, null, "\t"));
  console.log(`No ${config} in ${gameDir}: made one from ${collections.length} CSV files (edit only).`);
}

const repo = `local/${gameId}`;
const fake = fakeGitHub({ repo, files });
const access = await fakeAccess();
const email = (option("--email") ?? "dev@localhost.test").toLowerCase();
const env = {
  ...access.env,
  GITHUB_TOKEN: "test-token",
  GAMES: JSON.stringify({ [gameId]: { repo, base: "main", ...(root ? { config, root } : {}) } }),
  EDITORS: option("--editors") ?? JSON.stringify({ "dev@localhost.test": { name: "Dev", publish: true } }),
};
const app = createApp(access.fetch(fake.fetch));

serve(
  {
    hostname: "127.0.0.1",
    port,
    // Node's own Request and Response stay in place: the in-memory GitHub builds real ones.
    overrideGlobalObjects: false,
    fetch: async (request) => {
      // What Access does in front of the deployed editor: the signed-in email in a signed token.
      // A new Request from the parts: the server's own request object is not one Node's Request copies.
      const headers = new Headers(request.headers);
      // A request may name another person (X-Dev-Email), to try two people saving into one game.
      headers.set(
        "Cf-Access-Jwt-Assertion",
        await access.token((request.headers.get("X-Dev-Email") ?? email).toLowerCase()),
      );
      const body = request.method === "GET" || request.method === "HEAD" ? undefined : request.body;
      const init = { method: request.method, headers, body, duplex: "half" } as RequestInit;
      const response = await app.fetch(new Request(request.url, init), env);
      if (request.method !== "GET" && request.method !== "HEAD") {
        const { pathname, search } = new URL(request.url);
        console.log(
          `${request.method} ${pathname}${search} -> ${response.status}  ${fake.head(editBranch(gameId))?.message ?? ""}`,
        );
      }
      return response;
    },
  },
  () => {
    console.log(
      `Game "${gameId}" from ${gameDir}${root ? `, root ${root}` : ""}: ${Object.keys(files).length} files in memory.`,
    );
    console.log(`API on http://localhost:${port}/api/, signed in as ${email}`);
    console.log(`Open ${PAGE}/`);
  },
);
