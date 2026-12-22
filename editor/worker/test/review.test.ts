import assert from "node:assert/strict";
import { test } from "vitest";
import { handleApi } from "../src/app.ts";
import { describeCollection, parseEditorConfig } from "../src/collections.ts";
import { editBranch } from "../src/edits.ts";
import { HttpError } from "../src/http.ts";
import { MAX_BATCH, MAX_NOTE, pageChanges, readReviews, setReview, setReviews } from "../src/review.ts";
import { fakeAccess } from "./fake-access.ts";
import { fakeGitHub } from "./fake-github.ts";
import { encodeWav } from "../../src/app/audio/audio.ts";

/** The edit branch of the game these tests edit. */
const EDIT_BRANCH = editBranch("demo");

const REVIEW = { file: "voice-review/review.csv", folder: "voice-review" };
const RECORDING = {
  type: "recording",
  title: "Запис",
  registry: "data/assets.json",
  folder: "assets/voice",
  text_column: "text",
  note_columns: ["how"],
  stand_in: { folder: "assets/voice/tts", title: "TTS-голос", review: REVIEW },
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
    {
      id: "plain",
      title: "Без перевірки",
      file: "data/voice/lines.csv",
      key: "id",
      label: "text",
      add: false,
      delete: false,
      fields: [
        { column: "text", title: "Текст", type: "longtext" },
        { ...RECORDING, stand_in: { folder: "assets/voice/tts" } },
      ],
    },
  ],
};
const LINES = "n,id,text,how\n1,voice_hello,Привіт!,Тепло\n2,voice_bye,Бувай!,Лагідно\n";
const REGISTRY =
  '{\n\t"assets": {\n\t\t"voice_bye": "res://assets/voice/tts/voice_bye.ogg",\n\t\t"voice_hello": "res://assets/voice/tts/voice_hello.ogg"\n\t}\n}\n';
const HEADER = "id,verdict,note,reference,reply\n";
const take = (seconds = 1) =>
  encodeWav(
    Float32Array.from({ length: 24000 * seconds }, (_, i) => 0.3 * Math.sin(i / 7)),
    24000,
  );

const access = await fakeAccess();
const TOKEN = await access.token("admin@example.test");
const ENV = {
  ...access.env,
  GITHUB_TOKEN: "test-token",
  GAMES: JSON.stringify({ demo: { repo: "owner/game" } }),
  EDITORS: JSON.stringify({ "admin@example.test": "Carol" }),
};

function setup(files: Record<string, string> = {}) {
  const fake = fakeGitHub({
    files: {
      "content/editor.json": JSON.stringify(EDITOR),
      "data/voice/lines.csv": LINES,
      "data/assets.json": REGISTRY,
      "assets/voice/tts/voice_hello.ogg": "OggS\0first TTS take",
      "assets/voice/tts/voice_bye.ogg": "OggS\0bye",
      ...files,
    },
  });
  const call = async (method: string, path: string, body?: BodyInit, json?: unknown, collection = "voice") => {
    const res = await handleApi(
      new Request(
        `https://editor.test/api/games/demo${path.startsWith("/file") ? "" : `/collections/${collection}`}${path}`,
        {
          method,
          headers: { "Cf-Access-Jwt-Assertion": TOKEN, "X-Requested-With": "XMLHttpRequest" },
          body: json === undefined ? body : JSON.stringify(json),
        },
      ),
      ENV,
      access.fetch(fake.fetch),
    );
    const type = res.headers.get("Content-Type") ?? "";
    return {
      status: res.status,
      data: type.startsWith("application/json")
        ? ((await res.json()) as any)
        : (new Uint8Array(await res.arrayBuffer()) as any),
    };
  };
  return { fake, call, mark: (key: string, body: unknown) => call("PUT", `/reviews/${key}`, undefined, body) };
}

// The schema -------------------------------------------------------------------------------------
test("a stand-in may name a check: a CSV file and a folder outside the recording's", () => {
  const parse = (review: unknown) =>
    parseEditorConfig(
      JSON.stringify({
        collections: [
          {
            id: "v",
            file: "v.csv",
            key: "id",
            fields: [{ ...RECORDING, stand_in: { folder: "assets/voice/tts", review } }],
          },
        ],
      }),
    ).collections[0];
  const c = parse({ file: "voice-review/review.csv", folder: "voice-review/" });
  assert.deepEqual(c.fields[0].stand_in?.review, REVIEW);
  assert.deepEqual((describeCollection(c, {}).fields[0] as any).stand_in.review, REVIEW, "the page learns it");
  assert.equal("review" in parse(undefined).fields[0].stand_in!, false, "none, no key");
  assert.throws(() => parse("voice-review"), /review must be an object/);
  assert.throws(() => parse({ file: "voice-review/review.json", folder: "voice-review" }), /must be a \.csv file/);
  assert.throws(() => parse({ file: "r.csv", folder: "assets/voice/checks" }), /outside the recording's folder/);
  assert.throws(() => parse({ file: "r.csv", folder: "assets" }), /outside the recording's folder/);
  assert.throws(() => parse({ file: "r.csv", folder: "../x" }), /path inside the repository/);
});

// The file ---------------------------------------------------------------------------------------
test("the check file: rows added, changed and removed, every other record keeps its bytes", () => {
  const file = "voice-review/review.csv";
  const made = setReview(null, file, "voice_hello", { verdict: "ok" });
  assert.equal(made.text, `${HEADER}voice_hello,ok,,,\n`, "a missing file starts with the header");
  assert.deepEqual(made.review, { verdict: "ok", note: "", reference: "", reply: "" });

  // A record in its own quoting style stays as it is while another row changes.
  const odd = `${HEADER}"voice_bye","remade","наголос: бУвай","","Переробив, послухайте"\nvoice_hello,ok,,,\n`;
  const wrong = setReview(odd, file, "voice_hello", {
    verdict: "wrong",
    note: 'Каже "Прівіт", а треба, як у тексті\nі тепліше',
  });
  assert.equal(
    wrong.text,
    `${HEADER}"voice_bye","remade","наголос: бУвай","","Переробив, послухайте"\nvoice_hello,wrong,"Каже ""Прівіт"", а треба, як у тексті\nі тепліше",,\n`,
  );
  assert.deepEqual(readReviews(wrong.text, file), {
    voice_bye: { verdict: "remade", note: "наголос: бУвай", reference: "", reply: "Переробив, послухайте" },
    voice_hello: { verdict: "wrong", note: 'Каже "Прівіт", а треба, як у тексті\nі тепліше', reference: "", reply: "" },
  });
  assert.equal(
    setReview(odd, file, "voice_bye", { verdict: "remade" }).text,
    odd,
    "nothing changes, nothing is rewritten",
  );
  const cleared = setReview(wrong.text, file, "voice_hello", { verdict: "", note: "" });
  assert.equal(
    cleared.text,
    `${HEADER}"voice_bye","remade","наголос: бУвай","","Переробив, послухайте"\n`,
    "a row with nothing left goes",
  );
  assert.equal(cleared.review, null);
  assert.equal(setReview(null, file, "voice_hello", { verdict: "" }).review, null);

  // An older file with fewer columns gets the rest in its header; its rows read as before.
  const old = "id,verdict\nvoice_bye,ok\n";
  assert.equal(
    setReview(old, file, "voice_hello", { note: "тихо" }).text,
    `${HEADER}voice_bye,ok\nvoice_hello,,тихо,,\n`,
  );
  assert.deepEqual(readReviews(old, file), { voice_bye: { verdict: "ok", note: "", reference: "", reply: "" } });
  assert.deepEqual(readReviews(null, file), {});
  assert.throws(() => readReviews("line,verdict\n", file), /no column "id"/);
  assert.throws(() => readReviews('id,note\nx,"open\n', file), /не вдалося прочитати: a quoted field/);
});

test("many lines' checks in one pass: a later change of a line wins, and no change keeps the bytes", () => {
  const file = "voice-review/review.csv";
  const text = `${HEADER}voice_a,"ok",,,\n`;
  const same = setReviews(text, file, [
    ["voice_a", { verdict: "ok" }],
    ["voice_b", { verdict: "" }],
  ]);
  assert.equal(same.text, text, "a quoted cell stays quoted when nothing changes");
  assert.deepEqual(same.reviews, { voice_a: { verdict: "ok", note: "", reference: "", reply: "" }, voice_b: null });
  const out = setReviews(text, file, [
    ["voice_b", { verdict: "ok" }],
    ["voice_a", { verdict: "" }],
    ["voice_b", { verdict: "wrong", note: "Ні" }],
  ]);
  assert.equal(out.text, `${HEADER}voice_b,wrong,Ні,,\n`);
  assert.deepEqual(out.reviews.voice_b, { verdict: "wrong", note: "Ні", reference: "", reply: "" });
  assert.equal(out.reviews.voice_a, null);
  assert.equal(setReviews(null, file, [["voice_a", { verdict: "ok" }]]).text, `${HEADER}voice_a,ok,,,\n`);
});

test("the page may set a verdict of right, wrong or none and a note; never the maker's own", () => {
  assert.deepEqual(pageChanges({ verdict: "wrong", note: "  наголос\r\nне той  " }), {
    verdict: "wrong",
    note: "наголос\nне той",
  });
  assert.deepEqual(pageChanges({ verdict: "" }), { verdict: "" });
  const status = (body: Record<string, unknown>) => {
    try {
      pageChanges(body);
    } catch (e) {
      return (e as HttpError).status;
    }
    return 0;
  };
  assert.equal(status({ verdict: "remade" }), 400, "only the maker of the stand-ins says it was made again");
  assert.equal(status({ reply: "Готово" }), 400);
  assert.equal(status({ verdict: 1 }), 400);
  assert.equal(status({ note: ["x"] }), 400);
  assert.equal(status({ note: "x".repeat(MAX_NOTE + 1) }), 400);
});

// Through the API ------------------------------------------------------------------------------------
test("marks go to the check file in one commit each and come back with the table", async () => {
  const { fake, call, mark } = setup();
  const before = await call("GET", "");
  assert.equal(before.status, 200, JSON.stringify(before.data));
  assert.deepEqual(before.data.reviews, {}, "no file yet: nothing checked");

  const ok = await mark("voice_bye", { verdict: "ok" });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.deepEqual(ok.data.review, { verdict: "ok", note: "", reference: "", reply: "" });
  assert.equal(ok.data.changed, true);
  assert.equal(fake.head(EDIT_BRANCH)!.message, "content(voice): check of the stand-in for voice_bye: ok");
  assert.equal(fake.head(EDIT_BRANCH)!.author?.name, "Carol");

  assert.equal((await mark("voice_hello", { verdict: "wrong" })).status, 200);
  const note = await mark("voice_hello", { note: "Наголос: привІт" });
  assert.deepEqual(note.data.review, { verdict: "wrong", note: "Наголос: привІт", reference: "", reply: "" });
  assert.equal(fake.head(EDIT_BRANCH)!.message, "content(voice): check of the stand-in for voice_hello: note");
  assert.equal(
    fake.read(EDIT_BRANCH, "voice-review/review.csv"),
    `${HEADER}voice_bye,ok,,,\nvoice_hello,wrong,Наголос: привІт,,\n`,
  );
  assert.equal(fake.read(EDIT_BRANCH, "data/voice/lines.csv"), LINES, "the game's table is untouched");
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY);

  const again = await mark("voice_bye", { verdict: "ok" });
  assert.equal(again.data.changed, false, "the same mark again makes no commit");
  const after = await call("GET", "");
  assert.deepEqual(after.data.reviews.voice_hello, {
    verdict: "wrong",
    note: "Наголос: привІт",
    reference: "",
    reply: "",
  });
  assert.deepEqual(Object.keys(after.data.reviews), ["voice_bye", "voice_hello"]);
});

test("marks of many lines go in one commit; a line whose row is gone is named and left out", async () => {
  const { fake, call } = setup({ "voice-review/review.csv": `${HEADER}voice_bye,wrong,Швидко,,\n` });
  const batch = (lines: unknown) => call("PUT", "/reviews", undefined, { lines });
  const res = await batch({
    voice_hello: { verdict: "ok" },
    voice_bye: { verdict: "ok", note: "" },
    voice_gone: { verdict: "wrong" },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.reviews, {
    voice_hello: { verdict: "ok", note: "", reference: "", reply: "" },
    voice_bye: { verdict: "ok", note: "", reference: "", reply: "" },
  });
  assert.deepEqual(res.data.missing, ["voice_gone"]);
  assert.equal(res.data.changed, true);
  const head = fake.head(EDIT_BRANCH)!;
  assert.equal(head.message, "content(voice): check of the stand-in for 2 lines: 2 ok\n\nvoice_hello\nvoice_bye");
  assert.equal(head.author?.name, "Carol");
  assert.equal(fake.read(EDIT_BRANCH, "voice-review/review.csv"), `${HEADER}voice_bye,ok,,,\nvoice_hello,ok,,,\n`);

  const again = await batch({ voice_hello: { verdict: "ok" } });
  assert.equal(again.data.changed, false, "nothing new: no commit");
  assert.equal(fake.head(EDIT_BRANCH)!.message, head.message);
  const after = await call("GET", "");
  assert.deepEqual(after.data.reviews.voice_bye, { verdict: "ok", note: "", reference: "", reply: "" });
});

test("a line of a batch the API cannot take is refused alone, with the reason; the others are written", async () => {
  const { fake, call } = setup();
  const batch = (lines: unknown) => call("PUT", "/reviews", undefined, { lines });
  const res = await batch({
    voice_hello: { verdict: "remade" },
    voice_bye: { verdict: "ok" },
    "Bad Key": { verdict: "ok" },
    voice_long: { note: "x".repeat(MAX_NOTE + 1) },
    voice_odd: "ok",
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(Object.keys(res.data.refused).sort(), ["Bad Key", "voice_hello", "voice_long", "voice_odd"]);
  assert.match(res.data.refused.voice_long, /too long/, "the reason in the page's language");
  assert.deepEqual(res.data.reviews, { voice_bye: { verdict: "ok", note: "", reference: "", reply: "" } });
  assert.equal(fake.head(EDIT_BRANCH)!.message, "content(voice): check of the stand-in for 1 line: 1 ok\n\nvoice_bye");

  const none = await batch({ voice_hello: { verdict: "remade" } });
  assert.equal(none.status, 200);
  assert.equal(none.data.changed, false, "nothing to write: no commit");
  assert.deepEqual(Object.keys(none.data.refused), ["voice_hello"]);
});

test("a batch of marks is refused whole when it is malformed, too big or for a table with no check", async () => {
  const { call } = setup();
  const batch = (body: unknown, collection = "voice") => call("PUT", "/reviews", undefined, body, collection);
  assert.equal((await batch({})).status, 400);
  assert.equal((await batch({ lines: {} })).status, 400);
  assert.equal((await batch({ lines: ["voice_hello"] })).status, 400);
  const many = Object.fromEntries(Array.from({ length: MAX_BATCH + 1 }, (_, i) => [`voice_${i}`, { verdict: "ok" }]));
  assert.equal((await batch({ lines: many })).status, 413);
  assert.equal((await batch({ lines: { voice_hello: { verdict: "ok" } } }, "plain")).status, 404);
});

test("a mark needs a row of the table and a table whose stand-ins are checked", async () => {
  const { call, mark } = setup();
  assert.equal((await mark("voice_nope", { verdict: "ok" })).status, 404);
  assert.equal((await mark("Bad Key", { verdict: "ok" })).status, 400);
  assert.equal((await mark("voice_hello", { verdict: "remade" })).status, 400);
  assert.equal((await mark("voice_hello", {})).status, 400);
  assert.equal((await call("PUT", "/reviews/voice_hello", undefined, { verdict: "ok" }, "plain")).status, 404);
  const plain = await call("GET", "", undefined, undefined, "plain");
  assert.equal("reviews" in plain.data, false, "a table without a check sends none");
});

test("a check file that cannot be read leaves the table open and says why; marks are refused", async () => {
  const { fake, call, mark } = setup({
    "voice-review/review.csv": 'id,verdict,note,reference,reply\nvoice_hello,wrong,"open\n',
  });
  const res = await call("GET", "");
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.rows.length, 2, "the lines are still there to record and edit");
  assert.deepEqual(res.data.reviews, {});
  assert.match(
    res.data.reviews_error,
    /The check file voice-review\/review\.csv could not be read/,
    "in the page's language, English unless asked",
  );
  assert.equal((await mark("voice_bye", { verdict: "ok" })).status, 500, "a mark would rewrite a file it cannot read");
  assert.equal(fake.head(EDIT_BRANCH), undefined, "nothing written");
});

test("a reference take goes to the check's folder, never the game's; the line counts as wrong", async () => {
  const { fake, call } = setup({ "voice-review/review.csv": `${HEADER}voice_hello,ok,,,\n` });
  const wav = take();
  const res = await call("PUT", "/reviews/voice_hello/reference", wav as BodyInit);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.review, {
    verdict: "wrong",
    note: "",
    reference: "voice-review/voice_hello.wav",
    reply: "",
  });
  assert.equal(fake.head(EDIT_BRANCH)!.message, "content(voice): reference take for voice_hello");
  assert.deepEqual(fake.head(EDIT_BRANCH)!.files.get("voice-review/voice_hello.wav"), wav);
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY, "the registry never names it");
  assert.equal(
    fake.read(EDIT_BRANCH, "assets/voice/tts/voice_hello.ogg"),
    "OggS\0first TTS take",
    "the TTS take still plays",
  );

  // The page plays it back through the file call.
  const file = await call("GET", `/file?path=${encodeURIComponent("voice-review/voice_hello.wav")}`);
  assert.equal(file.status, 200);
  assert.deepEqual(file.data, wav);
  assert.equal(
    (await call("GET", `/file?path=${encodeURIComponent("voice-review/review.csv")}`)).status,
    403,
    "not a sound",
  );

  assert.equal(
    (await call("PUT", "/reviews/voice_hello/reference", encodeWav(new Float32Array(48000), 48000) as BodyInit)).status,
    422,
    "the field's rate only",
  );
  const gone = await call("DELETE", "/reviews/voice_hello/reference");
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  assert.deepEqual(gone.data.review, { verdict: "wrong", note: "", reference: "", reply: "" }, "the mark stays");
  assert.equal(fake.read(EDIT_BRANCH, "voice-review/voice_hello.wav"), null);
  assert.equal(fake.head(EDIT_BRANCH)!.message, "content(voice): remove the reference take for voice_hello");
  assert.equal((await call("DELETE", "/reviews/voice_hello/reference")).data.changed, false, "nothing left to remove");
});

test("a stand-in made again over its own file: each earlier take is a version to hear and bring back", async () => {
  const { fake, call } = setup();
  fake.push(
    "main",
    { "assets/voice/tts/voice_hello.ogg": "OggS\0second TTS take" },
    "feat(voice): the TTS voice again with stress marks",
  );
  fake.push("main", { "assets/voice/tts/voice_bye.ogg": "OggS\0bye again" }, "another line only");
  fake.push(
    "main",
    { "assets/voice/tts/voice_hello.ogg": "OggS\0third TTS take" },
    "feat(voice): the TTS voice with context",
  );

  const history = await call("GET", "/recordings/voice_hello/history");
  assert.equal(history.status, 200, JSON.stringify(history.data));
  assert.equal(history.data.now.state, "stand_in");
  assert.deepEqual(
    history.data.versions.map((v: any) => [v.path, v.state]),
    [
      ["assets/voice/tts/voice_hello.ogg", "stand_in"],
      ["assets/voice/tts/voice_hello.ogg", "stand_in"],
    ],
    "the second and the first take, newest first; the other line's commit is not one",
  );
  const text = (ref: string) =>
    new TextDecoder().decode(fake.commits.get(ref)!.files.get("assets/voice/tts/voice_hello.ogg"));
  assert.deepEqual(
    history.data.versions.map((v: any) => text(v.ref)),
    ["OggS\0second TTS take", "OggS\0first TTS take"],
  );

  // The first take comes back over the same path, the registry as it was.
  const back = await call("POST", "/recordings/voice_hello/restore", undefined, { ref: history.data.versions[1].ref });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.equal(fake.read(EDIT_BRANCH, "assets/voice/tts/voice_hello.ogg"), "OggS\0first TTS take");
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY);
  const after = await call("GET", "/recordings/voice_hello/history");
  assert.deepEqual(
    after.data.versions.map((v: any) => text(v.ref)),
    ["OggS\0third TTS take", "OggS\0second TTS take"],
    "the take it replaced is a version now",
  );
});
