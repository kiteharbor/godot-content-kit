// The list of changes waiting for approval, putting a row back as the game has it, and publishing
// (only for a person EDITORS lets): GET /changes, POST rows/:key/revert, POST /publish.

import assert from "node:assert/strict";
import { test } from "vitest";
import { handleApi } from "../src/app.ts";
import { personOf } from "../src/auth.ts";
import { collectionChanges, fileSaves, publishState, rowOfCommit, touches, touchId } from "../src/changes.ts";
import { parseEditorConfig } from "../src/collections.ts";
import { editBranch } from "../src/edits.ts";
import { HttpError } from "../src/http.ts";
import { fakeAccess } from "./fake-access.ts";
import { fakeGitHub } from "./fake-github.ts";
// The page's own encoder, so a take here is what the editor sends.
import { encodeWav } from "../../src/app/audio/audio.ts";

const EDIT_BRANCH = editBranch("demo");
const SHA = "0123456789abcdef0123456789abcdef01234567";

const EDITOR = {
  title: "Demo Game",
  collections: [
    {
      id: "facts",
      title: "Факти",
      i18n: { en: { title: "Facts" } },
      file: "data/facts.csv",
      key: "id",
      label: "question",
      fields: [
        { column: "id", title: "ID", type: "id" },
        { column: "region", title: "Регіон", type: "text" },
        { column: "question", title: "Питання", type: "text", i18n: { en: { title: "Question" } } },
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
      // Another table whose pictures are in the same registry.
      id: "words",
      title: "Слова",
      file: "data/words.csv",
      key: "id",
      label: "word",
      fields: [
        { column: "id", title: "ID", type: "id" },
        { column: "word", title: "Слово", type: "text" },
        {
          column: "picture",
          title: "Картинка",
          type: "asset",
          registry: "data/assets.json",
          folder: "assets/words",
          accept: ["svg"],
        },
      ],
    },
    {
      id: "voice",
      title: "Голос",
      file: "data/voice/lines.csv",
      key: "id",
      label: "text",
      add: false,
      delete: false,
      fields: [
        { column: "id", title: "Код", type: "readonly" },
        { column: "text", title: "Текст", type: "longtext" },
        {
          type: "recording",
          title: "Запис",
          registry: "data/assets.json",
          folder: "assets/voice",
          text_column: "text",
          stand_in: { folder: "assets/voice/tts", title: "TTS voice" },
        },
      ],
    },
  ],
};
const FACTS =
  "id,region,question,answer,note\n" +
  "flag,ukraine,Де прапор?,pic_flag,\n" +
  "sun,kyiv,Де соняшник?,,\n" +
  "borshch,ukraine,Де борщ?,,\n";
/** The game with one picture in two rows. */
const SHARED = FACTS.replace("sun,kyiv,Де соняшник?,,", "sun,kyiv,Де соняшник?,pic_flag,");
const WORDS = "id,word,picture\nflag,прапор,pic_flag\nkalyna,калина,\n";
const LINES = "id,text\nvoice_hello,Привіт!\nvoice_bye,Бувай!\n";
const REGISTRY =
  '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/flag.svg",\n\t\t"voice_hello": "res://assets/voice/tts/voice_hello.ogg"\n\t}\n}\n';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="4" height="1" fill="#0057b7"/></svg>';
const NEW_SVG = SVG.replace("#0057b7", "#ffd700");
const TTS = new TextEncoder().encode("OggS\0stand-in take");
const take = () =>
  encodeWav(
    Float32Array.from({ length: 24000 }, (_, i) => 0.3 * Math.sin(i / 10)),
    24000,
  );

// Alice and Bob edit; Carol, the owner, is the only one EDITORS lets publish.
const access = await fakeAccess();
const ENV = {
  ...access.env,
  GITHUB_TOKEN: "test-token",
  GAMES: JSON.stringify({ demo: { repo: "owner/game" } }),
  EDITORS: JSON.stringify({
    "alice@example.test": "Alice",
    "bob@example.test": "Bob",
    "carol@example.test": { name: "Carol", publish: true },
  }),
};

function setup(facts = FACTS) {
  const fake = fakeGitHub({
    files: {
      "content/editor.json": JSON.stringify(EDITOR),
      "data/facts.csv": facts,
      "data/voice/lines.csv": LINES,
      "data/words.csv": WORDS,
      "data/assets.json": REGISTRY,
      "assets/quiz/flag.svg": SVG,
      "assets/voice/tts/voice_hello.ogg": TTS,
    },
  });
  const tokens = new Map<string, string>();
  const call = async (
    who: string,
    method: string,
    path: string,
    { json, body }: { json?: unknown; body?: BodyInit } = {},
  ) => {
    const email = `${who}@example.test`;
    if (!tokens.has(email)) tokens.set(email, await access.token(email));
    const res = await handleApi(
      new Request(`https://editor.test/api${path}`, {
        method,
        headers: {
          "Cf-Access-Jwt-Assertion": tokens.get(email) as string,
          "X-Requested-With": "XMLHttpRequest",
          "Accept-Language": "uk",
        },
        body: json === undefined ? body : JSON.stringify(json),
      }),
      ENV,
      access.fetch(fake.fetch),
    );
    return { status: res.status, data: (await res.json()) as any };
  };
  const ok = async (who: string, method: string, path: string, init: { json?: unknown; body?: BodyInit } = {}) => {
    const res = await call(who, method, path, init);
    assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${JSON.stringify(res.data)}`);
    return res.data;
  };
  const changes = async (who = "alice") => await ok(who, "GET", "/games/demo/changes");
  const revert = (key: string, ref: string, collection = "facts") =>
    call("alice", "POST", `/games/demo/collections/${collection}/rows/${key}/revert`, { json: { ref } });
  return { fake, call, ok, changes, revert };
}

/** Two people's edits: a row changed by both with a new picture, a row added, a row deleted, a take, and two pushes from outside. */
async function edited() {
  const s = setup();
  const { fake, ok } = s;
  const main = fake.refs.get("main") as string;
  await ok("alice", "PUT", "/games/demo/collections/facts/rows/flag", {
    json: { values: { question: "Де наш прапор?" } },
  });
  await ok("bob", "PUT", "/games/demo/collections/facts/rows/flag", { json: { values: { region: "kyiv" } } });
  await ok("alice", "POST", "/games/demo/collections/facts/rows", {
    json: { values: { id: "kalyna", question: "Де калина?" } },
  });
  await ok("bob", "DELETE", "/games/demo/collections/facts/rows/sun");
  await ok("alice", "PUT", "/games/demo/collections/facts/assets/answer/pic_flag?ext=svg&row=flag", { body: NEW_SVG });
  await ok("alice", "PUT", "/games/demo/collections/voice/recordings/voice_hello", { body: take() });
  // A script pushes to the branch: a column no field shows, and a file of no table.
  fake.push(EDIT_BRANCH, {
    "data/facts.csv": (fake.read(EDIT_BRANCH, "data/facts.csv") as string).replace(
      "borshch,ukraine,Де борщ?,,",
      "borshch,ukraine,Де борщ?,,pushed",
    ),
  });
  fake.push(EDIT_BRANCH, { "notes/readme.txt": "a note" });
  return { ...s, main };
}

test("the editor's commits name their row; any other commit names none", () => {
  assert.deepEqual(rowOfCommit("content(facts): edit flag"), { collection: "facts", key: "flag" });
  assert.deepEqual(rowOfCommit("content(facts): add kalyna\n\nbody"), { collection: "facts", key: "kalyna" });
  assert.deepEqual(rowOfCommit("content(facts): delete sun"), { collection: "facts", key: "sun" });
  assert.deepEqual(rowOfCommit("content(facts): picture for flag"), { collection: "facts", key: "flag" });
  assert.deepEqual(rowOfCommit("content(voice): recording for voice_hello"), {
    collection: "voice",
    key: "voice_hello",
  });
  assert.deepEqual(rowOfCommit(`content(facts): restore flag as of ${SHA}`), { collection: "facts", key: "flag" });
  assert.deepEqual(rowOfCommit(`content(voice): restore recording for voice_hello as of ${SHA}`), {
    collection: "voice",
    key: "voice_hello",
  });
  for (const other of [
    "content(facts): picture pic_flag",
    "content(voice): check of the stand-in for voice_hello: ok",
    "content(voice): reference take for voice_hello",
    "fix: a typo",
    "direct push",
  ]) {
    assert.equal(rowOfCommit(other), null, other);
  }
});

test("who touched a row: each person once, oldest first, with the newest date", () => {
  const commit = (message: string, name: string, minute: number) => ({
    sha: `${minute}`,
    commit: { message, author: { name, date: new Date(Date.UTC(2026, 10, 11, 9, minute)).toISOString() } },
    parents: [],
  });
  const out = touches([
    commit("content(facts): picture for flag", "Alice", 3),
    commit("content(facts): edit flag", "Bob", 2),
    commit("content(facts): edit flag", "Alice", 1),
    commit("content(facts): edit sun", "Bob", 4),
    commit("direct push", "Bot", 5),
  ]);
  assert.deepEqual(out.get("facts\nflag"), { authors: ["Alice", "Bob"], date: "2026-11-11T09:03:00.000Z" });
  assert.deepEqual(out.get("facts\nsun"), { authors: ["Bob"], date: "2026-11-11T09:04:00.000Z" });
  assert.equal(out.size, 2);
});

test("a table that is the same on both sides lists nothing; a side that lacks the file counts as empty", () => {
  const [facts] = parseEditorConfig(JSON.stringify(EDITOR)).collections;
  const registries = {
    "data/assets.json": { before: { pic_flag: "assets/quiz/flag.svg" }, after: { pic_flag: "assets/quiz/flag.svg" } },
  };
  assert.deepEqual(
    collectionChanges(facts, { before: FACTS, after: FACTS }, registries, new Set(), new Map(), new Set()),
    [],
  );
  const added = collectionChanges(facts, { before: null, after: FACTS }, registries, new Set(), new Map(), new Set());
  assert.deepEqual(
    added.map((r) => [r.key, r.kind]),
    [
      ["flag", "added"],
      ["sun", "added"],
      ["borshch", "added"],
    ],
  );
  // The same asset ID and path with new bytes is a change of the row whose save brought the file;
  // another row that shows the same picture is not listed for it, and nor is any row when no save brought it.
  const newBytes = new Set(["assets/quiz/flag.svg"]);
  const brought = new Set([touchId("facts", "flag")]);
  const listed = collectionChanges(facts, { before: SHARED, after: SHARED }, registries, newBytes, new Map(), brought);
  assert.deepEqual(
    listed.map((r) => [r.key, r.kind, r.fields.map((f) => f.column)]),
    [["flag", "changed", ["answer"]]],
  );
  assert.deepEqual(
    collectionChanges(facts, { before: SHARED, after: SHARED }, registries, newBytes, new Map(), new Set()),
    [],
  );
  // A row that shows the picture and changed in a cell is listed for the cell alone.
  const edited = collectionChanges(
    facts,
    { before: SHARED, after: SHARED.replace("Де соняшник?", "Де жовтий соняшник?") },
    registries,
    newBytes,
    new Map(),
    brought,
  );
  assert.deepEqual(
    edited.map((r) => [r.key, r.fields.map((f) => f.column)]),
    [
      ["flag", ["answer"]],
      ["sun", ["question"]],
    ],
  );
  // A row that got another asset is a change of its own, whoever brought the file.
  const other = {
    "data/assets.json": {
      before: { pic_flag: "assets/quiz/flag.svg" },
      after: { pic_flag: "assets/quiz/flag.svg", pic_sun: "assets/quiz/sun.svg" },
    },
  };
  const [sun] = collectionChanges(
    facts,
    { before: FACTS, after: FACTS.replace("sun,kyiv,Де соняшник?,,", "sun,kyiv,Де соняшник?,pic_sun,") },
    other,
    new Set(),
    new Map(),
    new Set(),
  );
  assert.deepEqual([sun.key, sun.fields[0].files], ["sun", { before: null, after: "assets/quiz/sun.svg" }]);
});

test("the rows whose own save brought a picture or a sound", () => {
  const commit = (message: string) => ({ sha: "1", commit: { message }, parents: [] });
  const out = fileSaves(
    [
      "content(facts): picture for flag",
      "content(sounds): sound for bell",
      "content(facts): edit sun",
      "content(voice): recording for voice_hello",
      "content(facts): picture pic_x",
    ].map(commit),
  );
  assert.deepEqual([...out], [touchId("facts", "flag"), touchId("sounds", "bell")]);
});

test("a picture two rows show: putting one row back leaves the other row's new picture alone", async () => {
  const { fake, ok, changes, revert } = setup(SHARED);
  const main = fake.refs.get("main") as string;
  await ok("alice", "PUT", "/games/demo/collections/facts/assets/answer/pic_flag?ext=svg&row=flag", { body: NEW_SVG });
  await ok("bob", "PUT", "/games/demo/collections/facts/rows/sun", {
    json: { values: { question: "Де жовтий соняшник?" } },
  });
  const [facts] = (await changes()).collections;
  assert.deepEqual(
    facts.rows.map((r: any) => [r.key, r.authors, r.fields.map((f: any) => f.column)]),
    [
      ["flag", ["Alice"], ["answer"]],
      ["sun", ["Bob"], ["question"]],
    ],
  );

  // Bob's row goes back: its text only. The picture it shows is Alice's change, of her row.
  assert.equal((await revert("sun", main)).status, 200);
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/flag.svg"), NEW_SVG);
  assert.deepEqual(
    (await changes()).collections[0].rows.map((r: any) => r.key),
    ["flag"],
  );
  // Alice's row goes back: the picture with it.
  assert.equal((await revert("flag", main)).status, 200);
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/flag.svg"), SVG);
  assert.deepEqual((await changes()).collections, []);
});

test("what GitHub says about merging becomes ready, waiting or conflict", () => {
  assert.deepEqual(["clean", "unstable", "has_hooks"].map(publishState), ["ready", "ready", "ready"]);
  assert.deepEqual(["blocked", "behind", "unknown", undefined].map(publishState), [
    "waiting",
    "waiting",
    "waiting",
    "waiting",
  ]);
  assert.equal(publishState("dirty"), "conflict");
});

test("nothing waits: the list is empty at the game's commit", async () => {
  const { fake, changes } = setup();
  const main = fake.refs.get("main");
  assert.deepEqual(await changes(), {
    base: main,
    head: main,
    edits: { branch: EDIT_BRANCH, exists: false, pending: false, pr: null },
    collections: [],
    other: [],
    more: false,
  });
});

test("the list of changes: rows changed, added and deleted, their files on both sides, who and when", async () => {
  const { fake, changes, main } = await edited();
  const list = await changes();
  assert.deepEqual(
    [list.base, list.head, list.edits.pending, list.more],
    [main, fake.refs.get(EDIT_BRANCH), true, false],
  );
  assert.equal("publish" in list, false, "Alice may not publish, so she is told nothing about it");
  assert.deepEqual(list.other, ["notes/readme.txt"]);
  assert.deepEqual(
    list.collections.map((c: any) => [c.id, c.title, c.i18n?.en.title]),
    [
      ["facts", "Факти", "Facts"],
      ["voice", "Голос", undefined],
    ],
  );

  const [facts, voice] = list.collections;
  assert.deepEqual(
    facts.rows.map((r: any) => [r.key, r.kind, r.label, r.authors]),
    [
      ["flag", "changed", "Де наш прапор?", ["Alice", "Bob"]],
      ["borshch", "changed", "Де борщ?", []],
      ["kalyna", "added", "Де калина?", ["Alice"]],
      ["sun", "deleted", "Де соняшник?", ["Bob"]],
    ],
  );
  const [flag, borshch, kalyna, sun] = facts.rows;
  assert.deepEqual(flag.fields, [
    { column: "region", title: "Регіон", type: "text", before: "ukraine", after: "kyiv" },
    {
      column: "question",
      title: "Питання",
      i18n: { en: { title: "Question" } },
      type: "text",
      before: "Де прапор?",
      after: "Де наш прапор?",
    },
    // The same asset under the same path, with new bytes.
    {
      column: "answer",
      title: "Картинка",
      type: "asset",
      before: "pic_flag",
      after: "pic_flag",
      files: { before: "assets/quiz/flag.svg", after: "assets/quiz/flag.svg" },
    },
  ]);
  assert.match(flag.date, /^2026-11-07T09:\d\d:00\.000Z$/);
  assert.deepEqual(borshch.fields, [{ column: "note", title: "note", type: "text", before: "", after: "pushed" }]);
  assert.equal(borshch.date, null);
  assert.deepEqual(kalyna.fields, [
    {
      column: "question",
      title: "Питання",
      i18n: { en: { title: "Question" } },
      type: "text",
      before: null,
      after: "Де калина?",
    },
  ]);
  assert.deepEqual(
    sun.fields.map((f: any) => [f.column, f.before, f.after]),
    [
      ["region", "kyiv", null],
      ["question", "Де соняшник?", null],
    ],
  );

  assert.deepEqual(voice.rows, [
    {
      key: "voice_hello",
      kind: "changed",
      label: "Привіт!",
      authors: ["Alice"],
      date: voice.rows[0].date,
      fields: [
        {
          column: "",
          title: "Запис",
          type: "recording",
          before: null,
          after: null,
          files: { before: "assets/voice/tts/voice_hello.ogg", after: "assets/voice/voice_hello.wav" },
          takes: { before: "stand_in", after: "recorded" },
          stand_in: { title: "TTS voice" },
        },
      ],
    },
  ]);
});

test("the list counts from the commit the edits started from, whatever the game got since", async () => {
  const { fake, ok, changes } = setup();
  const start = fake.refs.get("main");
  await ok("alice", "PUT", "/games/demo/collections/facts/rows/flag", {
    json: { values: { question: "Де наш прапор?" } },
  });
  // The game moves on: a developer changes another row on main.
  fake.push("main", { "data/facts.csv": FACTS.replace("Де борщ?", "Де червоний борщ?") });
  const list = await changes();
  assert.equal(list.base, start);
  assert.deepEqual(
    list.collections.map((c: any) => c.rows.map((r: any) => r.key)),
    [["flag"]],
    "the developer's row is not one of the editor's changes",
  );
});

test("putting a changed row back: its cells and its picture as the game has them, in one commit", async () => {
  const { fake, changes, revert, main } = await edited();
  const res = await revert("flag", main);
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.row, {
    key: "flag",
    values: { id: "flag", region: "ukraine", question: "Де прапор?", answer: "pic_flag", note: "" },
  });
  assert.deepEqual([res.data.changed, res.data.edits.pending], [true, true]);
  const commit = fake.head(EDIT_BRANCH)!;
  assert.deepEqual([commit.message, commit.author?.name], [`content(facts): restore flag as of ${main}`, "Alice"]);
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/flag.svg"), SVG);
  assert.match(
    fake.read(EDIT_BRANCH, "data/assets.json") as string,
    /"pic_flag": "res:\/\/assets\/quiz\/flag\.svg"/,
    "the registry keeps the picture's line",
  );
  const [facts] = (await changes()).collections;
  assert.deepEqual(
    facts.rows.map((r: any) => r.key),
    ["borshch", "kalyna", "sun"],
  );
  // Once more: nothing left to put back.
  const again = await revert("flag", main);
  assert.deepEqual([again.status, again.data.changed], [200, false]);
});

test("putting back a row added since removes it with the picture it was given; a deleted row comes back where it stood", async () => {
  const { fake, ok, changes, revert, main } = await edited();
  await ok("alice", "PUT", "/games/demo/collections/facts/assets/answer/pic_kalyna?ext=svg&row=kalyna", {
    body: NEW_SVG,
  });
  assert.match(fake.read(EDIT_BRANCH, "data/assets.json") as string, /pic_kalyna/);

  const added = await revert("kalyna", main);
  assert.deepEqual([added.status, added.data.row], [200, null]);
  assert.equal(fake.head(EDIT_BRANCH)!.message, "content(facts): delete kalyna");
  assert.doesNotMatch(fake.read(EDIT_BRANCH, "data/facts.csv") as string, /kalyna/);
  assert.doesNotMatch(fake.read(EDIT_BRANCH, "data/assets.json") as string, /pic_kalyna/);
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/pic_kalyna.svg"), null);

  const deleted = await revert("sun", main);
  assert.deepEqual([deleted.status, deleted.data.row.values.question], [200, "Де соняшник?"]);
  assert.deepEqual(
    (fake.read(EDIT_BRANCH, "data/facts.csv") as string).split("\n").map((line) => line.split(",")[0]),
    ["id", "flag", "sun", "borshch", ""],
  );

  const pushed = await revert("borshch", main);
  assert.equal(pushed.status, 200);
  assert.equal((await revert("flag", main)).status, 200);
  assert.equal(fake.read(EDIT_BRANCH, "data/facts.csv"), FACTS, "the table is the game's again, byte for byte");
  assert.deepEqual(
    (await changes()).collections.map((c: any) => c.id),
    ["voice"],
  );
});

test("putting back a row added since keeps the picture it was given when a row of another table names it", async () => {
  const { fake, ok, revert, main } = await edited();
  await ok("alice", "PUT", "/games/demo/collections/facts/assets/answer/pic_kalyna?ext=svg&row=kalyna", {
    body: NEW_SVG,
  });
  // Meanwhile the word "калина" of another table got the same new picture.
  await ok("bob", "PUT", "/games/demo/collections/words/rows/kalyna", {
    json: { values: { picture: "pic_kalyna" } },
  });
  assert.equal((await revert("kalyna", main)).status, 200);
  assert.doesNotMatch(fake.read(EDIT_BRANCH, "data/facts.csv") as string, /kalyna/);
  assert.match(
    fake.read(EDIT_BRANCH, "data/assets.json") as string,
    /"pic_kalyna": "res:\/\/assets\/quiz\/pic_kalyna\.svg"/,
    "the word still shows it",
  );
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/pic_kalyna.svg"), NEW_SVG);
});

test("each game ID has a branch of its own, whatever characters it holds", () => {
  assert.equal(editBranch("demo"), "content/edits-demo");
  assert.equal(editBranch("my_game2"), "content/edits-my_game2");
  const odd = ["a.b", "a-b", "a b", "a/b", "a-2e-b", "ab"].map(editBranch);
  assert.equal(new Set(odd).size, odd.length, odd.join(" "));
  for (const branch of odd) assert.match(branch, /^content\/edits-[A-Za-z0-9_-]+$/);
});

test("putting back a line's take: the stand-in is the line's file again", async () => {
  const { fake, changes, revert, main } = await edited();
  assert.equal(fake.read(EDIT_BRANCH, "assets/voice/tts/voice_hello.ogg"), null, "the take replaced the stand-in");
  const res = await revert("voice_hello", main, "voice");
  assert.deepEqual([res.status, res.data.row.values.text], [200, "Привіт!"]);
  assert.deepEqual(fake.head(EDIT_BRANCH)!.files.get("assets/voice/tts/voice_hello.ogg"), TTS);
  assert.equal(fake.read(EDIT_BRANCH, "assets/voice/voice_hello.wav"), null);
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY);
  assert.deepEqual(
    (await changes()).collections.map((c: any) => c.id),
    ["facts"],
  );
});

test("putting back refuses a row neither side has, and a request that names no commit", async () => {
  const { call, revert, main } = await edited();
  const none = await revert("nope", main);
  assert.deepEqual([none.status, none.data.error], [404, "Такого рядка немає. Можливо, його вже видалили."]);
  for (const json of [{}, { ref: "main" }, { ref: 5 }]) {
    assert.equal(
      (await call("alice", "POST", "/games/demo/collections/facts/rows/flag/revert", { json })).status,
      400,
      JSON.stringify(json),
    );
  }
  assert.equal(
    (await call("alice", "POST", "/games/demo/collections/nope/rows/flag/revert", { json: { ref: main } })).status,
    404,
  );
});

test("putting back takes only the commit the edits started from: any other could read as a row that was never there", async () => {
  const { fake, call, revert, main } = await edited();
  const table = fake.read(EDIT_BRANCH, "data/facts.csv");
  // A commit that does not exist, and one that does but is not where the edits started.
  for (const ref of [SHA, fake.refs.get(EDIT_BRANCH) as string]) {
    const res = await revert("flag", ref);
    assert.deepEqual(
      [res.status, res.data.error],
      [409, "Список змін застарів. Оновіть його і спробуйте ще раз."],
      ref,
    );
  }
  assert.equal(fake.read(EDIT_BRANCH, "data/facts.csv"), table, "nothing written");
  // Once the edits are published, a list read before it is out of date too.
  await call("carol", "POST", "/games/demo/publish", { json: { head: fake.refs.get(EDIT_BRANCH) } });
  const late = await revert("flag", main);
  assert.deepEqual([late.status, late.data.error], [409, "Змін, що чекають на схвалення, немає."]);
});

test("putting back refuses a row someone saved again after the list was read, and tells a save what it stands on", async () => {
  const { fake, call, ok, changes, main } = await edited();
  const list = await changes();
  // Bob saves the flag once more; Alice's list does not show it.
  const saved = await ok("bob", "PUT", "/games/demo/collections/facts/rows/flag", {
    json: { values: { region: "lviv" } },
  });
  assert.equal(saved.parent, list.head, "a save says which commit it was made on");
  const revert = (key: string, head: string) =>
    call("alice", "POST", `/games/demo/collections/facts/rows/${key}/revert`, { json: { ref: main, head } });
  const unseen = await revert("flag", list.head);
  assert.deepEqual(
    [unseen.status, unseen.data.error],
    [409, "Цей рядок хтось змінив після того, як ви відкрили список змін. Оновіть список і подивіться ще раз."],
  );
  assert.match(fake.read(EDIT_BRANCH, "data/facts.csv") as string, /flag,lviv,Де наш прапор\?/, "nothing put back");
  // Another row of the same old list was not touched since: it goes back.
  assert.equal((await revert("kalyna", list.head)).status, 200);
  // A head the branch never had is an old list too; the list read again puts the flag back.
  assert.equal((await revert("flag", SHA)).status, 409);
  const again = await revert("flag", (await changes()).head);
  assert.deepEqual([again.status, again.data.row.values.region], [200, "ukraine"]);
});

test("only a person EDITORS lets may publish: nobody else is told about it or allowed to", async () => {
  const { fake, call, changes } = await edited();
  assert.deepEqual(personOf("carol@example.test", ENV), { name: "Carol", email: "carol@example.test", publish: true });
  assert.equal((await call("carol", "GET", "/me")).data.publish, true);
  for (const who of ["alice", "bob"]) {
    assert.equal("publish" in (await call(who, "GET", "/me")).data, false, who);
    assert.equal("publish" in (await changes(who)), false, who);
    const res = await call(who, "POST", "/games/demo/publish", { json: { head: fake.refs.get(EDIT_BRANCH) } });
    assert.deepEqual([res.status, res.data.error], [403, "Публікувати зміни може лише адміністратор."], who);
  }
  assert.deepEqual([fake.pulls[0].state, fake.pulls[0].merged], ["open", false]);
  assert.equal(fake.read("main", "data/facts.csv"), FACTS);
});

test("the owner publishes: the game takes every pending edit, and the next save starts anew", async () => {
  const { fake, call, ok, changes } = await edited();
  const head = fake.refs.get(EDIT_BRANCH) as string;
  assert.equal((await changes("carol")).publish, "ready");

  // The game's checks still run, or failed: GitHub refuses, and the owner is told to wait.
  fake.pulls[0].mergeable = "blocked";
  assert.equal((await changes("carol")).publish, "waiting");
  const early = await call("carol", "POST", "/games/demo/publish", { json: { head } });
  assert.deepEqual(
    [early.status, early.data.error],
    [
      409,
      "Гра ще не може прийняти ці зміни: її перевірки ще йдуть або не пройшли. Спробуйте за кілька хвилин. (GitHub: Pull Request is not mergeable)",
    ],
  );
  // A conflict is not something to wait out: the owner is told so.
  fake.pulls[0].mergeable = "dirty";
  assert.equal((await changes("carol")).publish, "conflict");
  const clash = await call("carol", "POST", "/games/demo/publish", { json: { head } });
  assert.deepEqual(
    [clash.status, clash.data.error],
    [
      409,
      "Ці зміни не сходяться з тим, що вже є в грі, тож опублікувати їх звідси не вийде. Потрібен розробник. (GitHub: Pull Request is not mergeable)",
    ],
  );
  fake.pulls[0].mergeable = "clean";

  // Not the commit the owner looked at: someone saved more meanwhile.
  await ok("bob", "PUT", "/games/demo/collections/facts/rows/borshch", {
    json: { values: { question: "Де смачний борщ?" } },
  });
  const stale = await call("carol", "POST", "/games/demo/publish", { json: { head } });
  assert.deepEqual(
    [stale.status, stale.data.error],
    [409, "Хтось щойно зберіг ще зміни. Перегляньте їх і опублікуйте ще раз."],
  );
  for (const json of [{}, { head: "main" }])
    assert.equal((await call("carol", "POST", "/games/demo/publish", { json })).status, 400);
  assert.equal(fake.pulls[0].state, "open");

  const edits = fake.read(EDIT_BRANCH, "data/facts.csv");
  const res = await call("carol", "POST", "/games/demo/publish", { json: { head: fake.refs.get(EDIT_BRANCH) } });
  assert.deepEqual(
    [res.status, res.data.published, res.data.edits.pending, res.data.ref],
    [200, true, false, fake.refs.get("main")],
  );
  assert.deepEqual([fake.pulls[0].state, fake.pulls[0].merged], ["closed", true]);
  assert.equal(fake.read("main", "data/facts.csv"), edits);
  // One squashed commit: the pull request's title, then each edit with its author, since the
  // commit itself has one.
  const squashed = fake.head("main")!;
  assert.equal(squashed.parents.length, 1);
  const message = squashed.message.split("\n");
  assert.equal(message[0], "content: edits from the editor (demo) (#1)");
  assert.ok(message.includes("- content(facts): edit borshch (Bob)"), squashed.message);
  assert.ok(message.includes("- content(facts): add kalyna (Alice)"), squashed.message);
  assert.deepEqual((await changes("carol")).collections, []);

  // Nothing waits now; the next save starts a new pull request from the game as it is.
  const none = await call("carol", "POST", "/games/demo/publish", { json: { head: fake.refs.get(EDIT_BRANCH) } });
  assert.deepEqual([none.status, none.data.error], [409, "Змін, що чекають на схвалення, немає."]);
  const next = await ok("alice", "PUT", "/games/demo/collections/facts/rows/flag", {
    json: { values: { region: "lviv" } },
  });
  assert.equal(next.edits.pr.number, 2);
  assert.deepEqual(fake.head(EDIT_BRANCH)!.parents, [fake.refs.get("main")]);
});

test("an EDITORS entry lets a person publish only with publish: true", () => {
  const EDITORS = {
    "carol@example.test": { name: "Carol", publish: true },
    "bob@example.org": { name: "Bob", games: ["second"], publish: false },
    "both@example.test": { games: ["second"], publish: true },
    "alice@example.test": "Alice",
  };
  assert.deepEqual(personOf("carol@example.test", { EDITORS }), {
    name: "Carol",
    email: "carol@example.test",
    publish: true,
  });
  assert.deepEqual(personOf("bob@example.org", { EDITORS }), {
    name: "Bob",
    email: "bob@example.org",
    games: ["second"],
  });
  assert.deepEqual(personOf("both@example.test", { EDITORS }), {
    name: "both",
    email: "both@example.test",
    games: ["second"],
    publish: true,
  });
  assert.equal("publish" in personOf("alice@example.test", { EDITORS }), false);
  assert.equal("publish" in personOf("guest@mail.test", { EDITORS }), false);
  const setUp = (e: unknown) =>
    e instanceof HttpError && e.status === 500 && e.words.en === "The editor is set up with an error: EDITORS.";
  for (const entry of [
    { name: "Carol", publish: "yes" },
    { publish: 1 },
    { name: "Carol", publish: true, owner: true },
    { name: "Carol", publishes: true },
    {},
  ]) {
    assert.throws(
      () => personOf("alice@example.test", { EDITORS: { ...EDITORS, "x@y.test": entry } }),
      setUp,
      JSON.stringify(entry),
    );
  }
});
