import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { handleApi } from "../src/app.ts";
import { registryAssets, registryEntry } from "../src/assets.ts";
import { openTable, rowAt } from "../src/collections.ts";
import { findCsvRecord } from "../src/csv.ts";
import { editBranch, PR_TITLE } from "../src/edits.ts";
import { aboutRow, mergeCommits, type Step, takeIdentity, takeRestores, versionsOf } from "../src/history.ts";
import { fakeAccess } from "./fake-access.ts";
import { fakeGitHub } from "./fake-github.ts";
import { gameFile } from "./demo-game.ts";
import { encodeWav } from "../../src/app/audio/audio.ts";

/** The edit branch of the game these tests edit. */
const EDIT_BRANCH = editBranch("demo");

// Finding one row without parsing the table ----------------------------------------------------------
const TRICKY =
  "﻿n,id,text,note\r\n" +
  '1,a,"Вишиванку, хрестик за хрестиком.",\r\n' +
  '2,b,"two\r\nlines\nand ""quotes""",x\r\n' +
  ",,,\r\n" +
  '3,"c",quoted key,\r\n' +
  '4,d,"ends with a quote ""","not\nb,"\r\n' +
  '6,f,a "quote" inside a bare cell,"g\n7,g,not a row"\r\n' +
  '8,"say ""hi"", then go",a key with a quote and a comma,\r\n' +
  "5,e,no final line ending,";

test("one row is found by its key as the whole table would give it, in any quoting", () => {
  const table = openTable(TRICKY, { file: "t.csv", format: "csv", key: "id", fields: [] });
  for (const row of table.rows()) {
    assert.deepEqual(rowAt(TRICKY, { file: "t.csv", format: "csv", key: "id" }, row.key), row.values, row.key);
  }
  assert.equal(
    rowAt(TRICKY, { file: "t.csv", format: "csv", key: "id" }, "lines"),
    null,
    "a word inside a quoted cell is not a row",
  );
  assert.equal(
    rowAt(TRICKY, { file: "t.csv", format: "csv", key: "id" }, "g"),
    null,
    "a record inside a quoted cell is not a row",
  );
  assert.equal(rowAt(TRICKY, { file: "t.csv", format: "csv", key: "id" }, "zz"), null);
  assert.equal(findCsvRecord(TRICKY, "missing", "a"), null, "no such column");
  assert.throws(() => findCsvRecord('id,text\na,"open', "id", "zz"), /not closed/);
});

test("a JSON table's row is found too", () => {
  const json = '{\n\t"a": {"text": "one", "n": 2},\n\t"b": {"text": "two"}\n}\n';
  assert.deepEqual(rowAt(json, { file: "t.json", format: "json", key: "id" }, "a"), { id: "a", text: "one", n: "2" });
  assert.equal(rowAt(json, { file: "t.json", format: "json", key: "id" }, "c"), null);
});

const realLines = gameFile("data/voice/lines.csv");
test("every line of a real voice script is found as the table has it", () => {
  const text = new TextDecoder().decode(readFileSync(realLines));
  const c = { file: "data/voice/lines.csv", format: "csv" as const, key: "id" };
  const rows = openTable(text, { ...c, fields: [] }).rows();
  assert.ok(rows.length > 0);
  for (const row of rows) assert.deepEqual(rowAt(text, c, row.key), row.values, row.key);
});

// One registry entry -------------------------------------------------------------------------------
const TRICKY_REGISTRY =
  '{\n\t"about": "Not \\"sun\\": here, nor {\\"x\\"}",\n\t"other": {"sun": "res://other/sun.wav", "list": ["}", "\\\\"]},\n' +
  '\t"assets": {\n\t\t"flag": "res://assets/voice/flag.wav",\n\t\t"s\\u0075n": "res://assets/voice/sun.wav",\n\t\t"pie": "not a res path",\n' +
  '\t\t"flag": "res://assets/voice/flag2.wav"\n\t}\n}\n';

test("one registry entry is read as the whole registry would give it", () => {
  const all = registryAssets(TRICKY_REGISTRY);
  for (const id of ["flag", "sun", "pie", "none", "about", "assets"])
    assert.equal(registryEntry(TRICKY_REGISTRY, id), all[id] ?? null, id);
  assert.equal(
    registryEntry(TRICKY_REGISTRY, "flag"),
    "assets/voice/flag2.wav",
    "the last of two, as JSON.parse keeps",
  );
  assert.equal(registryEntry(TRICKY_REGISTRY, "sun"), "assets/voice/sun.wav", "a key written with an escape");
  assert.equal(registryEntry(null, "flag"), null);
  assert.equal(registryEntry('{"about": "no assets"}', "flag"), null);
  assert.throws(() => registryEntry('{"assets": {"flag": "res://x', "flag"), /JSON/);
});

const realRegistry = gameFile("data/assets.json");
test("every entry of a real registry is read as the whole registry gives it", () => {
  const text = readFileSync(realRegistry, "utf8");
  const all = registryAssets(text);
  assert.ok(Object.keys(all).length > 0);
  for (const [id, path] of Object.entries(all)) assert.equal(registryEntry(text, id), path, id);
});

// Versions -----------------------------------------------------------------------------------------
test("a commit is about a row when the editor's message names it, or it is the editor's squashed pull request", () => {
  assert.ok(aboutRow("content(voice): edit voice_hello", "voice", "voice_hello"));
  assert.ok(aboutRow("content(voice): add voice_hello\n\nbody", "voice", "voice_hello"));
  assert.ok(aboutRow("content(voice): restore voice_hello as of 1234567", "voice", "voice_hello"));
  assert.ok(aboutRow("content(facts): picture for flag", "facts", "flag"));
  assert.ok(aboutRow(`${PR_TITLE} (#12)`, "voice", "anything"));
  assert.ok(!aboutRow("content(voice): edit voice_hello_2", "voice", "voice_hello"));
  assert.ok(!aboutRow("content(facts): edit voice_hello", "voice", "voice_hello"));
  assert.ok(!aboutRow("content(voice): restore recording for voice_hello as of 1234567", "voice", "voice_hello"));
  assert.ok(
    !aboutRow("content(voice): restore recording for voice_hello as of 1234567", "voice", "recording"),
    "a row named recording",
  );
  assert.ok(!aboutRow("feat(voice): new lines", "voice", "voice_hello"));
});

test("versions: equal neighbours are one, made by the oldest; the current state is left out and says who made it", () => {
  const step = (ref: string, same: string, date: string | null = `d${ref}`): Step<string> => ({
    ref,
    date,
    author: date && `a${ref}`,
    same,
    value: same,
  });
  const { current, versions } = versionsOf(
    [step("5", "C"), step("4", "C"), step("3", "B"), step("2", "A"), step("1", "A"), step("0", "C", null)],
    "C",
  );
  assert.deepEqual(current, { ref: "4", date: "d4", author: "a4" });
  assert.deepEqual(
    versions.map((v) => v.ref),
    ["3", "1"],
    "the oldest of each run, and never the current state again",
  );
  assert.deepEqual(versionsOf([step("2", "B")], "C").current, null, "someone else changed it since");
  const again = versionsOf([step("4", "A"), step("3", "B"), step("2", "A"), step("1", "B")], "C").versions;
  assert.deepEqual(
    again.map((v) => v.ref),
    ["4", "3"],
    "each state once, the newest time it was made",
  );
});

test("a take's identity: a watched file is told apart by the newest commit that wrote it", () => {
  const touches = new Map([["v/a.wav", new Set(["c3", "c1"])]]);
  const order = ["c3", "c2", "c1"];
  assert.equal(takeIdentity("v/a.wav", 0, order, touches), "v/a.wav@c3");
  assert.equal(takeIdentity("v/a.wav", 1, order, touches), "v/a.wav@c1");
  assert.equal(takeIdentity("v/a.wav", 3, order, touches), "v/a.wav@older");
  assert.equal(takeIdentity("v/tts/a.ogg", 0, order, touches), "v/tts/a.ogg");
  assert.equal(takeIdentity(null, 0, order, touches), "none");
});

test("a take brought back is the take of the commit it names, however far back", () => {
  const W = "assets/voice/a.wav";
  const sha = (n: number) => String(n).repeat(40);
  // Newest first: 4 brings back 2's take, 3 is another take, 2 and 1 are takes.
  const order = [sha(4), sha(3), sha(2), sha(1)];
  const touches = new Map([[W, new Set(order)]]);
  const msg = (n: number, m: string) => ({ sha: sha(n), commit: { message: m, author: null }, parents: [] });
  const restores = takeRestores(
    [
      msg(4, `content(voice): restore recording for a as of ${sha(2)}`),
      msg(3, "content(voice): recording for a"),
      msg(5, `content(voice): restore recording for b as of ${sha(1)}`),
    ],
    "voice",
    "a",
  );
  assert.deepEqual([...restores], [[sha(4), sha(2)]], "only this line's restores");
  assert.equal(takeIdentity(W, 0, order, touches, restores), takeIdentity(W, 2, order, touches, restores));
  assert.notEqual(takeIdentity(W, 0, order, touches, restores), takeIdentity(W, 1, order, touches, restores));
  const far = new Map([[sha(4), sha(9)]]);
  assert.equal(
    takeIdentity(W, 0, order, touches, far),
    `${W}@${sha(9)}`,
    "a commit older than the list is named by itself",
  );
});

test("commit lists of two files merge newest first, each once", () => {
  const c = (sha: string, minute: number) => ({
    sha,
    commit: { message: "", author: { date: `2026-11-07T10:${String(minute).padStart(2, "0")}:00Z` } },
    parents: [],
  });
  assert.deepEqual(
    mergeCommits(
      [
        [c("b", 5), c("a", 1)],
        [c("c", 7), c("b", 5)],
      ],
      10,
    ).map((x) => x.sha),
    ["c", "b", "a"],
  );
  assert.deepEqual(
    mergeCommits([[c("b", 5), c("a", 1)]], 1).map((x) => x.sha),
    ["b"],
  );
});

// Through the API ------------------------------------------------------------------------------------
const RECORDING = {
  type: "recording",
  title: "Запис",
  registry: "data/assets.json",
  folder: "assets/voice",
  text_column: "text",
  note_columns: ["how"],
  stand_in: { folder: "assets/voice/tts", title: "TTS-голос" },
};
const EDITOR = {
  title: "Demo Game",
  collections: [
    {
      id: "voice",
      title: "Фрази",
      file: "data/voice/lines.csv",
      key: "id",
      label: "text",
      add: false,
      delete: false,
      fields: [
        { column: "id", title: "Код", type: "readonly" },
        { column: "text", title: "Текст", type: "longtext" },
        { column: "how", title: "Як сказати", type: "text" },
        RECORDING,
      ],
    },
  ],
};
const LINES = "n,id,text,how\n1,voice_hello,Привіт!,Тепло\n2,voice_bye,Бувай!,Лагідно\n";
const REGISTRY =
  '{\n\t"assets": {\n\t\t"voice_bye": "res://assets/voice/tts/voice_bye.ogg",\n\t\t"voice_hello": "res://assets/voice/tts/voice_hello.ogg"\n\t}\n}\n';
const TTS = new TextEncoder().encode("OggS\0the TTS voice");
const take = (seconds: number) =>
  encodeWav(
    Float32Array.from({ length: 24000 * seconds }, (_, i) => 0.3 * Math.sin(i / (5 + seconds))),
    24000,
  );

const access = await fakeAccess();
const TOKEN = await access.token("voice@example.test");
const ENV = {
  ...access.env,
  GITHUB_TOKEN: "test-token",
  GAMES: JSON.stringify({ demo: { repo: "owner/game" } }),
  EDITORS: JSON.stringify({ "voice@example.test": "Alice" }),
};

function setup() {
  const fake = fakeGitHub({
    files: {
      "content/editor.json": JSON.stringify(EDITOR),
      "data/voice/lines.csv": LINES,
      "data/assets.json": REGISTRY,
      "assets/voice/tts/voice_hello.ogg": TTS,
      "assets/voice/tts/voice_bye.ogg": TTS,
    },
  });
  const call = async (method: string, path: string, body?: BodyInit, json?: unknown) => {
    const res = await handleApi(
      new Request(`https://editor.test/api/games/demo/collections/voice${path}`, {
        method,
        headers: { "Cf-Access-Jwt-Assertion": TOKEN, "X-Requested-With": "XMLHttpRequest" },
        body: json === undefined ? body : JSON.stringify(json),
      }),
      ENV,
      access.fetch(fake.fetch),
    );
    return { status: res.status, data: (await res.json()) as any };
  };
  return {
    fake,
    call,
    edit: (key: string, values: Record<string, string>) => call("PUT", `/rows/${key}`, undefined, { values }),
    record: (key: string, wav: Uint8Array) => call("PUT", `/recordings/${key}`, wav as BodyInit),
  };
}

test("a row's history lists its earlier texts, newest first, and a restore brings one back as a new commit", async () => {
  const { fake, call, edit } = setup();
  assert.equal((await edit("voice_hello", { text: "Привіт, друже" })).status, 200);
  assert.equal(
    (await edit("voice_bye", { text: "Па-па!" })).status,
    200,
    "another row's edit is not in this row's history",
  );
  assert.equal((await edit("voice_hello", { text: "Привіт, друже!", how: "Весело" })).status, 200);

  const history = await call("GET", "/rows/voice_hello/history");
  assert.equal(history.status, 200, JSON.stringify(history.data));
  assert.equal(history.data.made.author, "Alice", "the current text says who made it");
  assert.deepEqual(
    history.data.versions.map((v: any) => v.values),
    [
      { text: "Привіт, друже", how: "Тепло" },
      { text: "Привіт!", how: "Тепло" },
    ],
    "only the columns a restore writes, never the read-only ID",
  );
  assert.equal(history.data.versions[0].author, "Alice");
  assert.equal(history.data.versions[1].date, null, "the text before the editor's first change: no date");
  assert.equal(history.data.more, false);

  const restored = await call("POST", "/rows/voice_hello/restore", undefined, { ref: history.data.versions[1].ref });
  assert.equal(restored.status, 200, JSON.stringify(restored.data));
  assert.deepEqual(restored.data.row.values, { n: "1", id: "voice_hello", text: "Привіт!", how: "Тепло" });
  assert.equal(restored.data.changed, true);
  assert.match(fake.head(EDIT_BRANCH)!.message, /^content\(voice\): restore voice_hello as of [0-9a-f]{40}$/);
  assert.equal(
    fake.read(EDIT_BRANCH, "data/voice/lines.csv"),
    LINES.replace("Бувай!", "Па-па!"),
    "the other row keeps its edit",
  );

  const after = await call("GET", "/rows/voice_hello/history");
  assert.deepEqual(
    after.data.versions.map((v: any) => v.values.text),
    ["Привіт, друже!", "Привіт, друже"],
    "the restore can be undone the same way",
  );
  const again = await call("POST", "/rows/voice_hello/restore", undefined, { ref: history.data.versions[1].ref });
  assert.equal(again.data.changed, false, "bringing back what is there already makes no commit");
});

test("a restore needs a commit SHA and a row that exists in that version", async () => {
  const { call } = setup();
  assert.equal((await call("POST", "/rows/voice_hello/restore", undefined, { ref: "main" })).status, 400);
  assert.equal((await call("POST", "/recordings/voice_hello/restore", undefined, {})).status, 400);
  assert.equal((await call("GET", "/rows/nope/history")).status, 404);
  assert.equal((await call("GET", "/recordings/Bad Key/history")).status, 400);
});

test("a line's takes: each saved take, then the TTS voice it replaced; any of them comes back as it was", async () => {
  const { fake, call, record } = setup();
  const first = take(1);
  const second = take(2);
  assert.equal((await record("voice_hello", first)).status, 200);
  assert.equal((await record("voice_bye", first)).status, 200, "another line's take is not in this line's history");
  assert.equal((await record("voice_hello", second)).status, 200);

  const history = await call("GET", "/recordings/voice_hello/history");
  assert.equal(history.status, 200, JSON.stringify(history.data));
  assert.deepEqual(history.data.now, {
    path: "assets/voice/voice_hello.wav",
    state: "recorded",
    made: { ref: fake.refs.get(EDIT_BRANCH), date: history.data.now.made.date, author: "Alice" },
  });
  assert.deepEqual(
    history.data.versions.map((v: any) => [v.path, v.state, v.author]),
    [
      ["assets/voice/voice_hello.wav", "recorded", "Alice"],
      ["assets/voice/tts/voice_hello.ogg", "stand_in", null],
    ],
  );
  // Each version is heard at its own commit, through the file call.
  const firstAt = fake.commits.get(history.data.versions[0].ref)!.files.get("assets/voice/voice_hello.wav");
  assert.deepEqual(firstAt, first);

  // Back to the TTS voice: its file and registry line return, the person's take goes, in one commit.
  const tts = await call("POST", "/recordings/voice_hello/restore", undefined, { ref: history.data.versions[1].ref });
  assert.equal(tts.status, 200, JSON.stringify(tts.data));
  assert.deepEqual(tts.data.asset, { id: "voice_hello", path: "assets/voice/tts/voice_hello.ogg" });
  assert.match(
    fake.head(EDIT_BRANCH)!.message,
    /^content\(voice\): restore recording for voice_hello as of [0-9a-f]{40}$/,
  );
  assert.deepEqual(fake.head(EDIT_BRANCH)!.files.get("assets/voice/tts/voice_hello.ogg"), TTS);
  assert.equal(fake.read(EDIT_BRANCH, "assets/voice/voice_hello.wav"), null);
  assert.equal(
    fake.read(EDIT_BRANCH, "data/assets.json"),
    REGISTRY.replace("tts/voice_bye.ogg", "voice_bye.wav"),
    "the other line keeps its take",
  );

  // Now the TTS voice plays: both takes are earlier versions; the first comes back byte for byte.
  const later = await call("GET", "/recordings/voice_hello/history");
  assert.equal(later.data.now.state, "stand_in");
  assert.deepEqual(
    later.data.versions.map((v: any) => v.state),
    ["recorded", "recorded"],
  );
  const blobsBefore = fake.calls.filter((c) => c.path.endsWith("/git/blobs")).length;
  const back = await call("POST", "/recordings/voice_hello/restore", undefined, { ref: later.data.versions[1].ref });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.deepEqual(fake.head(EDIT_BRANCH)!.files.get("assets/voice/voice_hello.wav"), first);
  assert.equal(
    fake.read(EDIT_BRANCH, "assets/voice/tts/voice_hello.ogg"),
    null,
    "the TTS voice goes again, as a recording removes it",
  );
  assert.equal(
    fake.calls.filter((c) => c.path.endsWith("/git/blobs")).length,
    blobsBefore,
    "the old take's blob is reused, nothing is sent again",
  );
  const same = await call("POST", "/recordings/voice_hello/restore", undefined, { ref: later.data.versions[1].ref });
  assert.equal(same.data.changed, false);

  // The take brought back is the one playing now, so the list no longer offers it: the second take
  // and the TTS voice are the earlier versions.
  const after = await call("GET", "/recordings/voice_hello/history");
  assert.equal(after.data.now.state, "recorded");
  assert.deepEqual(
    after.data.versions.map((v: any) => v.state),
    ["stand_in", "recorded"],
    "the TTS voice once, though it played twice",
  );
  const secondAt = fake.commits.get(after.data.versions[1].ref)!.files.get("assets/voice/voice_hello.wav");
  assert.deepEqual(secondAt, second, "the other version is the second take");
});

test("a line that had no take at all can go back to none", async () => {
  const { fake, call, record } = setup();
  fake.push(
    "main",
    { "data/assets.json": REGISTRY.replace(',\n\t\t"voice_hello": "res://assets/voice/tts/voice_hello.ogg"', "") },
    "no TTS voice for hello",
  );
  assert.equal((await record("voice_hello", take(1))).status, 200);
  const history = await call("GET", "/recordings/voice_hello/history");
  assert.deepEqual(
    history.data.versions.map((v: any) => [v.path, v.state]),
    [[null, "missing"]],
  );
  const res = await call("POST", "/recordings/voice_hello/restore", undefined, { ref: history.data.versions[0].ref });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.asset.path, null);
  assert.equal(
    fake.read(EDIT_BRANCH, "data/assets.json"),
    REGISTRY.replace(',\n\t\t"voice_hello": "res://assets/voice/tts/voice_hello.ogg"', ""),
  );
  assert.equal(fake.read(EDIT_BRANCH, "assets/voice/voice_hello.wav"), null);
});
