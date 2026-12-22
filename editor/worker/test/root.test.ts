// A game kept in a folder of its repository: one edition of a game sold as several apps
// (editions/a/content/, editions/a/data/, ...), named by `root` in GAMES. The paths in its
// editor.json and in its data files stay the game's own; the editor reads and writes them under the
// root and never touches anything outside it. The same edits on the same game kept at the
// repository's root (no root, today's layout) must give the same answers and the same files.

import assert from "node:assert/strict";
import { test } from "vitest";
import { handleApi } from "../src/app.ts";
import { editBranch } from "../src/edits.ts";
import { fakeAccess } from "./fake-access.ts";
import { type FakeCall, type FakeGitHub, fakeGitHub } from "./fake-github.ts";
import { encodeWav } from "../../src/app/audio/audio.ts";

/** The edit branch of the game these tests edit. */
const EDIT_BRANCH = editBranch("demo");

const ROOT = "editions/a";
const REPO = "owner/game";

const EDITOR = {
  title: "Demo Game",
  collections: [
    {
      id: "facts",
      title: "Факти",
      file: "data/facts.csv",
      key: "id",
      label: "question",
      fields: [
        { column: "id", title: "ID", type: "id" },
        {
          column: "region",
          title: "Регіон",
          type: "select",
          options_from: { file: "data/regions.csv", column: "region" },
        },
        { column: "question", title: "Питання", type: "text" },
        {
          column: "answer",
          title: "Картинка",
          type: "asset",
          registry: "data/assets.json",
          folder: "assets/quiz",
          accept: ["svg", "png"],
        },
      ],
    },
    {
      id: "voice",
      title: "Голос",
      file: "data/voice/lines.csv",
      key: "id",
      add: false,
      delete: false,
      fields: [
        { column: "id", title: "Код", type: "readonly" },
        { column: "text", title: "Текст", type: "longtext" },
        {
          type: "recording",
          registry: "data/assets.json",
          folder: "assets/voice",
          text_column: "text",
          stand_in: { folder: "assets/voice/tts", title: "TTS-голос" },
        },
      ],
    },
  ],
};
const REGISTRY =
  '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/flag.svg",\n\t\t"voice_bye": "res://assets/voice/tts/voice_bye.wav",\n' +
  '\t\t"voice_hello": "res://assets/voice/voice_hello.ogg"\n\t}\n}\n';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="4" height="1" fill="#2a6f97"/></svg>';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const OGG = new TextEncoder().encode("OggS\0old take");
const take = (seconds = 1) =>
  encodeWav(
    Float32Array.from({ length: 24000 * seconds }, (_, i) => 0.3 * Math.sin(i / 10)),
    24000,
  );

/** The game's files by their game paths, as editor.json and the registry name them. */
const GAME: Record<string, string | Uint8Array> = {
  "content/editor.json": JSON.stringify(EDITOR, null, "\t"),
  "data/facts.csv": "id,region,question,answer\nflag,north,Де прапор?,pic_flag\nsun,coast,Де сонце?,\n",
  "data/regions.csv": "region\nnorth\ncoast\n",
  "data/voice/lines.csv": "id,text\nvoice_hello,Привіт!\nvoice_bye,Бувай!\n",
  "data/assets.json": REGISTRY,
  "assets/quiz/flag.svg": SVG,
  "assets/voice/voice_hello.ogg": OGG,
  "assets/voice/tts/voice_bye.wav": take(),
};
/**
 * The rest of the repository: another edition, the files of the old layout at the same game paths
 * (a schema, tables and a registry that differ) and a picture only there. None is ever read or written.
 */
const OUTSIDE: Record<string, string | Uint8Array> = {
  "editions/b/content/editor.json": JSON.stringify({ ...EDITOR, title: "Another edition" }),
  "editions/b/data/facts.csv": "id,region,question,answer\nflag,south,Where is the flag?,\n",
  "content/editor.json": JSON.stringify({ ...EDITOR, title: "The old layout" }),
  "data/facts.csv": "id,region,question,answer\nflag,south,Where is the flag?,pic_flag\n",
  "data/regions.csv": "region\nsouth\n",
  "data/voice/lines.csv": "id,text\nvoice_hello,Hello!\n",
  "data/assets.json": '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/other.svg"\n\t}\n}\n',
  "assets/quiz/flag.svg": SVG.replace("#2a6f97", "#8a3ffc"),
  "assets/quiz/only_outside.svg": SVG,
  "assets/voice/voice_hello.ogg": new TextEncoder().encode("OggS\0outside"),
};

/** The game's files under a folder of the repository. */
const under = (root: string, files: Record<string, string | Uint8Array>) =>
  Object.fromEntries(Object.entries(files).map(([path, value]) => [`${root}/${path}`, value]));

const access = await fakeAccess();
const TOKEN = await access.token("alice@example.test");

interface Answer {
  call: string;
  status: number;
  data: unknown;
}

/**
 * The same edits, on a repository with these files and these GAMES: reads, a row edit, a new row,
 * pictures, recordings (one over a stand-in), previews, both histories and both restores, a delete.
 * Every call must succeed; returns the answers and the fake GitHub.
 */
async function edits(
  files: Record<string, string | Uint8Array>,
  game: Record<string, string>,
): Promise<{ fake: FakeGitHub; answers: Answer[] }> {
  const fake = fakeGitHub({ repo: REPO, files });
  const env = {
    ...access.env,
    GITHUB_TOKEN: "test-token",
    AUTHOR_EMAIL: "editor@example.test",
    GAMES: JSON.stringify({ demo: { repo: REPO, ...game } }),
  };
  const answers: Answer[] = [];
  const say = async (
    method: string,
    path: string,
    { body, json }: { body?: BodyInit; json?: unknown } = {},
  ): Promise<any> => {
    const res = await handleApi(
      new Request(`https://editor.test/api/games/demo${path}`, {
        method,
        headers: { "Cf-Access-Jwt-Assertion": TOKEN, "X-Requested-With": "XMLHttpRequest" },
        body: json === undefined ? body : JSON.stringify(json),
      }),
      env,
      access.fetch(fake.fetch),
    );
    const type = res.headers.get("Content-Type") ?? "";
    const data = type.startsWith("application/json")
      ? ((await res.json()) as any)
      : new Uint8Array(await res.arrayBuffer());
    assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${JSON.stringify(data)}`);
    answers.push({ call: `${method} ${path}`, status: res.status, data });
    return data;
  };
  await say("GET", "");
  const facts = await say("GET", "/collections/facts");
  await say("GET", `/file?path=assets/quiz/flag.svg&ref=${facts.ref}`);
  await say("PUT", "/collections/facts/rows/sun", {
    json: {
      values: { question: "Де велике сонце?", region: "north" },
      original: { question: "Де сонце?", region: "coast" },
    },
  });
  await say("POST", "/collections/facts/rows", {
    json: { values: { id: "boat", region: "coast", question: "Де човен?" } },
  });
  const picture = await say("PUT", "/collections/facts/assets/answer/pic_sun?ext=svg&row=sun", { body: SVG });
  await say("GET", `/file?path=assets/quiz/pic_sun.svg&ref=${picture.ref}`);
  await say("PUT", "/collections/facts/assets/answer/pic_flag?ext=png", { body: PNG });
  await say("GET", "/collections/voice");
  await say("GET", "/file?path=assets/voice/tts/voice_bye.wav");
  await say("PUT", "/collections/voice/recordings/voice_hello", { body: take() });
  await say("PUT", "/collections/voice/recordings/voice_bye", { body: take(2) });
  const rows = await say("GET", "/collections/facts/rows/sun/history");
  await say("POST", "/collections/facts/rows/sun/restore", { json: { ref: rows.versions.at(-1).ref } });
  const takes = await say("GET", "/collections/voice/recordings/voice_hello/history");
  assert.equal(takes.versions[0].path, "assets/voice/voice_hello.ogg", "the take before the recording");
  await say("POST", "/collections/voice/recordings/voice_hello/restore", { json: { ref: takes.versions[0].ref } });
  await say("GET", "/collections/voice/recordings/voice_bye/history");
  await say("DELETE", "/collections/facts/rows/boat");
  await say("GET", "/collections/facts");
  await say("GET", "/collections/voice");
  return { fake, answers };
}

/** A call to GitHub with the root taken off the file paths it names. */
function unrooted(call: FakeCall): FakeCall {
  const url = new URL(`https://api.github.com${call.path}`);
  const contents = `/repos/${REPO}/contents/`;
  if (url.pathname.startsWith(contents)) {
    assert.ok(url.pathname.startsWith(`${contents}${ROOT}/`), `read outside the root: ${call.path}`);
    url.pathname = contents + url.pathname.slice(`${contents}${ROOT}/`.length);
  }
  if (url.pathname === `/repos/${REPO}/commits`) {
    const path = url.searchParams.get("path") ?? "";
    assert.ok(path.startsWith(`${ROOT}/`), `history outside the root: ${call.path}`);
    url.searchParams.set("path", path.slice(ROOT.length + 1));
  }
  let body = call.body;
  if (url.pathname === `/repos/${REPO}/git/trees`) {
    body = {
      ...body,
      tree: body.tree.map((entry: { path: string }) => {
        assert.ok(entry.path.startsWith(`${ROOT}/`), `written outside the root: ${entry.path}`);
        return { ...entry, path: entry.path.slice(ROOT.length + 1) };
      }),
    };
  }
  return { ...call, path: url.pathname + url.search, ...(body === undefined ? {} : { body }) };
}

/** The files on a branch, path -> bytes, sorted by path. */
function filesOn(fake: FakeGitHub, branch: string): [string, Uint8Array][] {
  return [...(fake.head(branch)?.files ?? new Map<string, Uint8Array>())].sort(([a], [b]) => a.localeCompare(b));
}

const bytesOf = (value: string | Uint8Array) => (typeof value === "string" ? new TextEncoder().encode(value) : value);

/** Each commit of the edit branch, by its message: the paths it added, changed or removed. */
function changesOnBranch(fake: FakeGitHub): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const base = fake.refs.get("main");
  for (let sha = fake.refs.get(EDIT_BRANCH); sha && sha !== base;) {
    const commit = fake.commits.get(sha)!;
    const before = fake.commits.get(commit.parents[0])?.files ?? new Map<string, Uint8Array>();
    const paths = new Set([...commit.files.keys(), ...before.keys()]);
    const changed = [...paths].filter((p) => {
      const [a, b] = [commit.files.get(p), before.get(p)];
      return !a || !b || a.length !== b.length || a.some((x, i) => x !== b[i]);
    });
    out.set(commit.message, changed.sort());
    sha = commit.parents[0];
  }
  return out;
}

test("without a root, the editor works on the repository's root as before; an empty root is the same", async () => {
  const none = await edits(GAME, {});
  const empty = await edits(GAME, { root: "", config: "content/editor.json" });
  assert.deepEqual(empty.answers, none.answers);
  assert.deepEqual(empty.fake.calls, none.fake.calls, "the same calls to GitHub, path for path");
  const reads = none.fake.calls.filter((c) => c.path.includes("/contents/")).map((c) => c.path.split("?")[0]);
  assert.ok(reads.includes(`/repos/${REPO}/contents/content/editor.json`));
  assert.ok(reads.includes(`/repos/${REPO}/contents/data/facts.csv`));
  assert.ok(reads.every((p) => !p.includes("editions")));
});

test("with a root, every file the editor reads or writes is under it, and it answers as it does without one", async () => {
  const flat = await edits(GAME, {});
  const rooted = await edits(
    { ...under(ROOT, GAME), ...OUTSIDE },
    { config: `${ROOT}/content/editor.json`, root: ROOT },
  );

  // The same answers: the paths in them (tables, registries, uploads, takes) are the game's.
  assert.deepEqual(rooted.answers, flat.answers);
  const read = rooted.answers.find((a) => a.call === "GET /collections/facts")!.data as any;
  assert.deepEqual(
    read.rows.map((r: any) => r.values.question),
    ["Де прапор?", "Де сонце?"],
    "the edition's table, not the one outside",
  );
  assert.deepEqual(read.registries, {
    "data/assets.json": {
      pic_flag: "assets/quiz/flag.svg",
      voice_bye: "assets/voice/tts/voice_bye.wav",
      voice_hello: "assets/voice/voice_hello.ogg",
    },
  });
  assert.deepEqual(
    read.collection.fields.find((f: any) => f.column === "region").options,
    ["north", "coast"],
    "select options from the edition's table",
  );

  // The same calls to GitHub, but for the root in front of every file path, and none outside it
  // (unrooted checks each one): the schema, tables, registry, pictures, takes, histories, commits.
  assert.deepEqual(rooted.fake.calls.map(unrooted), flat.fake.calls);

  // The same files, under the root; the rest of the repository as it was, on both branches.
  for (const branch of ["main", EDIT_BRANCH]) {
    const expected = filesOn(flat.fake, branch).map(
      ([path, bytes]) => [`${ROOT}/${path}`, bytes] as [string, Uint8Array],
    );
    const outside = Object.entries(OUTSIDE).map(([path, value]) => [path, bytesOf(value)] as [string, Uint8Array]);
    assert.deepEqual(
      filesOn(rooted.fake, branch),
      [...expected, ...outside].sort(([a], [b]) => a.localeCompare(b)),
      branch,
    );
  }

  // Commit by commit: a row edit, an upload, a recording and the registry updates touch only the edition's files.
  const changes = changesOnBranch(rooted.fake);
  assert.deepEqual(changes.get("content(facts): edit sun"), [`${ROOT}/data/facts.csv`]);
  assert.deepEqual(changes.get("content(facts): add boat"), [`${ROOT}/data/facts.csv`]);
  assert.deepEqual(changes.get("content(facts): picture for sun"), [
    `${ROOT}/assets/quiz/pic_sun.svg`,
    `${ROOT}/data/assets.json`,
    `${ROOT}/data/facts.csv`,
  ]);
  assert.deepEqual(changes.get("content(facts): picture pic_flag"), [
    `${ROOT}/assets/quiz/flag.svg`,
    `${ROOT}/assets/quiz/pic_flag.png`,
    `${ROOT}/data/assets.json`,
  ]);
  assert.deepEqual(changes.get("content(voice): recording for voice_hello"), [
    `${ROOT}/assets/voice/voice_hello.ogg`,
    `${ROOT}/assets/voice/voice_hello.wav`,
    `${ROOT}/data/assets.json`,
  ]);
  assert.deepEqual(changes.get("content(voice): recording for voice_bye"), [
    `${ROOT}/assets/voice/tts/voice_bye.wav`,
    `${ROOT}/assets/voice/voice_bye.wav`,
    `${ROOT}/data/assets.json`,
  ]);
  assert.equal(changes.size, 9);
  for (const [message, paths] of changes)
    assert.ok(
      paths.every((p) => p.startsWith(`${ROOT}/`)),
      message,
    );

  // The registry under the root still holds game paths, as the game reads them.
  const registry = JSON.parse(rooted.fake.read(EDIT_BRANCH, `${ROOT}/data/assets.json`) as string);
  assert.deepEqual(registry.assets, {
    pic_flag: "res://assets/quiz/pic_flag.png",
    pic_sun: "res://assets/quiz/pic_sun.svg",
    voice_bye: "res://assets/voice/voice_bye.wav",
    voice_hello: "res://assets/voice/voice_hello.ogg",
  });
});

test("with a root, a preview never serves a file outside it, and the schema's path is the repository's", async () => {
  const fake = fakeGitHub({ repo: REPO, files: { ...under(ROOT, GAME), ...OUTSIDE } });
  const get = async (path: string, game: Record<string, string>) => {
    const env = { ...access.env, GITHUB_TOKEN: "test-token", GAMES: JSON.stringify({ demo: { repo: REPO, ...game } }) };
    const res = await handleApi(
      new Request(`https://editor.test/api/games/demo${path}`, {
        headers: { "Cf-Access-Jwt-Assertion": TOKEN, "Accept-Language": "en" },
      }),
      env,
      access.fetch(fake.fetch),
    );
    return {
      status: res.status,
      body: res.headers.get("Content-Type")?.startsWith("application/json")
        ? ((await res.json()) as any)
        : await res.text(),
    };
  };
  const edition = { config: `${ROOT}/content/editor.json`, root: ROOT };
  assert.equal(
    (await get("/file?path=assets/quiz/flag.svg", edition)).body,
    SVG,
    "the edition's picture, not the one at the same path outside",
  );
  assert.equal(
    (await get("/file?path=assets/quiz/only_outside.svg", edition)).status,
    404,
    "a file only outside the root is not there for the game",
  );
  assert.equal((await get("/file?path=assets/quiz/../../../data/facts.csv", edition)).status, 400);

  assert.equal((await get("", edition)).body.title, "Demo Game");
  assert.equal(
    (await get("", { config: "content/editor.json", root: ROOT })).body.title,
    "The old layout",
    "config is never put under the root",
  );
  const missing = await get("", { config: "editions/a/content/missing.json", root: ROOT });
  assert.deepEqual(
    [missing.status, missing.body.error],
    [404, "The game has no file editions/a/content/missing.json yet."],
  );
  const bad = await get("", { config: `${ROOT}/content/editor.json`, root: "../a" });
  assert.deepEqual([bad.status, bad.body.error], [500, "The editor is set up with an error: GAMES.demo.root."]);
});
