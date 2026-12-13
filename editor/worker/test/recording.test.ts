import assert from "node:assert/strict";
import { test } from "vitest";
import { handleApi } from "../src/app.ts";
import { checkRecording, wavInfo } from "../src/assets.ts";
import { describeCollection, openTable, parseEditorConfig, validateValues } from "../src/collections.ts";
import { editBranch } from "../src/edits.ts";
import { HttpError } from "../src/http.ts";
import { fakeAccess } from "./fake-access.ts";
import { fakeGitHub } from "./fake-github.ts";
// The page's own encoder and preparation, so these tests send exactly what the editor sends.
import { encodeWav, prepareTake } from "../../src/app/audio/audio.ts";

/** The edit branch of the game these tests edit. */
const EDIT_BRANCH = editBranch("demo");

const RECORDING = {
  type: "recording",
  title: "Запис",
  registry: "data/assets.json",
  folder: "assets/voice",
  text_column: "text",
  note_columns: ["how", "where"],
};
const EDITOR = {
  title: "Demo Game",
  collections: [
    {
      id: "voice",
      title: "Фрази для озвучки",
      file: "data/voice/lines.csv",
      key: "id",
      label: "text",
      add: false,
      delete: false,
      fields: [
        { column: "id", title: "Код", type: "readonly" },
        { column: "text", title: "Текст фрази", type: "longtext" },
        { column: "where", title: "Де звучить", type: "readonly" },
        { column: "how", title: "Як сказати", type: "text" },
        RECORDING,
      ],
    },
    {
      id: "facts",
      title: "Факти",
      file: "data/facts.csv",
      key: "id",
      fields: [
        { column: "id", title: "ID", type: "id" },
        { column: "question", title: "Питання", type: "text" },
      ],
    },
  ],
};
const LINES =
  "n,id,text,source,where,how\n" +
  "1,voice_hello,Привіт! Давай грати!,,Головний екран,Тепло\n" +
  '2,voice_bye,"Бувай, до зустрічі!",,Вихід з гри,Лагідно\n' +
  "3,Voice Odd,Дивний код,,Ніде,\n";
const REGISTRY =
  '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/flag.svg",\n\t\t"voice_hello": "res://assets/voice/voice_hello.ogg"\n\t}\n}\n';
const OGG = new TextEncoder().encode("OggS\0old take");

const access = await fakeAccess();
const TOKEN = await access.token("voice@example.test");
const ENV = {
  ...access.env,
  GITHUB_TOKEN: "test-token",
  GAMES: JSON.stringify({ demo: { repo: "owner/game" } }),
  EDITORS: JSON.stringify({ "voice@example.test": "Voice Actor" }),
};

/** A second of a quiet tone at `rate`, as the page would send it. */
const take = (rate = 24000, seconds = 1) =>
  encodeWav(
    Float32Array.from({ length: rate * seconds }, (_, i) => 0.3 * Math.sin(i / 10)),
    rate,
  );

function setup(files: Record<string, string | Uint8Array> = {}) {
  const fake = fakeGitHub({
    files: {
      "content/editor.json": JSON.stringify(EDITOR),
      "data/voice/lines.csv": LINES,
      "data/facts.csv": "id,question\nflag,Де прапор?\n",
      "data/assets.json": REGISTRY,
      "assets/voice/voice_hello.ogg": OGG,
      ...files,
    },
  });
  const call = async (
    method: string,
    path: string,
    body: BodyInit | undefined = undefined,
    json: unknown = undefined,
  ) => {
    const res = await handleApi(
      new Request(`https://editor.test${path}`, {
        method,
        headers: { "Cf-Access-Jwt-Assertion": TOKEN, "X-Requested-With": "XMLHttpRequest", "Accept-Language": "uk" },
        body: json === undefined ? body : JSON.stringify(json),
      }),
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
  return {
    fake,
    call,
    put: (key: string, body: BodyInit) => call("PUT", `/api/games/demo/collections/voice/recordings/${key}`, body),
  };
}

// The schema -------------------------------------------------------------------------------------
test("a recording field has no column, a default rate and the text and note columns", () => {
  const config = parseEditorConfig(JSON.stringify(EDITOR));
  const voice = config.collections[0];
  const field = voice.fields.find((f) => f.type === "recording");
  assert.deepEqual(field, {
    column: "",
    title: "Запис",
    type: "recording",
    registry: "data/assets.json",
    folder: "assets/voice",
    text_column: "text",
    note_columns: ["how", "where"],
    sample_rate: 24000,
  });
  const described = describeCollection(voice, {}).fields.at(-1);
  assert.deepEqual(described, {
    title: "Запис",
    type: "recording",
    registry: "data/assets.json",
    folder: "assets/voice",
    text_column: "text",
    note_columns: ["how", "where"],
    sample_rate: 24000,
  });
  const plain = parseEditorConfig(
    JSON.stringify({
      collections: [
        {
          id: "v",
          file: "v.csv",
          key: "id",
          fields: [{ type: "recording", registry: "r.json", folder: "a/", text_column: "text", sample_rate: 48000 }],
        },
      ],
    }),
  );
  assert.deepEqual(
    [
      plain.collections[0].fields[0].folder,
      plain.collections[0].fields[0].note_columns,
      plain.collections[0].fields[0].sample_rate,
    ],
    ["a", [], 48000],
  );
  assert.deepEqual(
    [plain.collections[0].fields[0].title, plain.collections[0].fields[0].i18n],
    ["Запис", { en: { title: "Recording" } }],
    "the kit's own name, in both languages",
  );
});

test("a recording's stand-in takes: their folder inside the recording's, their name in both languages", () => {
  const parse = (stand_in: unknown) =>
    parseEditorConfig(
      JSON.stringify({
        collections: [{ id: "v", file: "v.csv", key: "id", fields: [{ ...RECORDING, stand_in }] }],
      }),
    ).collections[0];
  const tts = parse({ folder: "assets/voice/tts/", title: "TTS-голос", i18n: { en: { title: "TTS voice" } } });
  const expected = { folder: "assets/voice/tts", title: "TTS-голос", i18n: { en: { title: "TTS voice" } } };
  assert.deepEqual(tts.fields[0].stand_in, expected);
  assert.deepEqual(
    (describeCollection(tts, {}).fields[0] as { stand_in?: unknown }).stand_in,
    expected,
    "the page learns it",
  );
  assert.deepEqual(parse({ folder: "assets/voice/tts" }).fields[0].stand_in, {
    folder: "assets/voice/tts",
    title: "Тимчасовий запис",
    i18n: { en: { title: "Stand-in" } },
  });
  assert.equal(
    "stand_in" in parseEditorConfig(JSON.stringify(EDITOR)).collections[0].fields.at(-1)!,
    false,
    "none, no key",
  );
  assert.throws(() => parse("assets/voice/tts"), /stand_in must be an object/);
  assert.throws(() => parse({}), /stand_in.folder must be a path/);
  assert.throws(() => parse({ folder: "assets/tts" }), /inside the recording's folder/);
  assert.throws(() => parse({ folder: "assets/voice" }), /inside the recording's folder/);
  assert.throws(() => parse({ folder: "assets/voice/tts", title: "" }), /title must be a non-empty string/);
  assert.throws(() => parse({ folder: "assets/voice/tts", i18n: { en: { name: "TTS" } } }), /only "title" and "hint"/);
});

test("a broken recording field is a clear schema error", () => {
  const bad =
    (extra: any, more: any[] = []) =>
    () =>
      parseEditorConfig(
        JSON.stringify({
          collections: [{ id: "v", file: "v.csv", key: "id", fields: [{ ...RECORDING, ...extra }, ...more] }],
        }),
      );
  assert.throws(bad({ column: "id" }), /has no "column"/);
  assert.throws(bad({ text_column: undefined }), /text_column/);
  assert.throws(bad({ note_columns: "how" }), /note_columns/);
  assert.throws(bad({ sample_rate: 44100.5 }), /sample_rate/);
  assert.throws(bad({ sample_rate: 96000 }), /sample_rate/);
  assert.throws(bad({ folder: "../x" }), /path inside the repository/);
  assert.throws(bad({}, [RECORDING]), /one recording field/);
});

test("the table must have the recording's text and note columns; row edits never touch it", () => {
  const voice = parseEditorConfig(JSON.stringify(EDITOR)).collections[0];
  const table = openTable(LINES, voice);
  assert.equal(table.find("voice_hello")?.how, "Тепло");
  const noNotes = {
    ...voice,
    fields: voice.fields.map((f) => (f.type === "recording" ? { ...f, note_columns: ["mood"] } : f)),
  };
  assert.throws(() => openTable(LINES, noNotes), /column "mood" is not in data\/voice\/lines\.csv/);
  assert.deepEqual(validateValues(voice, { how: "Пошепки", text: "Привіт!", "": "x" }, {}, table.find("voice_hello")), {
    text: "Привіт!",
    how: "Пошепки",
  });
});

test("the server reads WAV headers and refuses what the page would never send", () => {
  assert.deepEqual(checkRecording(take(), 24000), {
    format: 1,
    channels: 1,
    sampleRate: 24000,
    bits: 16,
    dataBytes: 48000,
  });
  const status = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      return (e as HttpError).status;
    }
    return 0;
  };
  assert.equal(
    status(() => checkRecording(take(48000), 24000)),
    422,
    "another rate",
  );
  const stereo = take();
  new DataView(stereo.buffer).setUint16(22, 2, true);
  assert.equal(
    status(() => checkRecording(stereo, 24000)),
    422,
    "two channels",
  );
  const float = take();
  new DataView(float.buffer).setUint16(20, 3, true);
  assert.equal(
    status(() => checkRecording(float, 24000)),
    422,
    "not PCM",
  );
  assert.equal(
    status(() => checkRecording(take().slice(0, 1000), 24000)),
    422,
    "cut short",
  );
  assert.equal(
    status(() => checkRecording(new Uint8Array(0), 24000)),
    400,
  );
  // Chunks before the data (LIST, fact) are skipped.
  const w = take();
  const list = new Uint8Array([..."LIST"].map((ch) => ch.charCodeAt(0)).concat([4, 0, 0, 0, 1, 2, 3, 4]));
  const withList = new Uint8Array(w.length + list.length);
  withList.set(w.subarray(0, 36));
  withList.set(list, 36);
  withList.set(w.subarray(36), 36 + list.length);
  assert.equal(wavInfo(withList)?.dataBytes, 48000);
});

// The API ----------------------------------------------------------------------------------------
test("the game and the collection tell the page about the recording", async () => {
  const { call } = setup();
  const game = await call("GET", "/api/games/demo");
  assert.deepEqual(game.data.collections, [
    { id: "voice", title: "Фрази для озвучки", recording: true },
    { id: "facts", title: "Факти" },
  ]);
  const voice = await call("GET", "/api/games/demo/collections/voice");
  assert.equal(voice.status, 200, JSON.stringify(voice.data));
  assert.deepEqual(voice.data.registries, {
    "data/assets.json": { pic_flag: "assets/quiz/flag.svg", voice_hello: "assets/voice/voice_hello.ogg" },
  });
  assert.equal(voice.data.collection.fields.at(-1).type, "recording");
  const preview = await call("GET", "/api/games/demo/file?path=assets/voice/voice_hello.ogg");
  assert.equal(preview.status, 200, "the recording folder previews");
});

test("a recording is saved as <folder>/<key>.wav with its registry line, in one commit", async () => {
  const { fake, put } = setup();
  const wav = take();
  const res = await put("voice_bye", wav);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.asset, { id: "voice_bye", path: "assets/voice/voice_bye.wav" });
  assert.equal(res.data.changed, true);
  assert.equal(res.data.edits.pending, true);
  const commit = fake.head(EDIT_BRANCH);
  assert.equal(commit?.message, "content(voice): recording for voice_bye");
  assert.equal(commit?.author?.name, "Voice Actor");
  assert.deepEqual(commit?.parents, [fake.refs.get("main")]);
  assert.deepEqual(commit?.files.get("assets/voice/voice_bye.wav"), wav);
  assert.equal(
    fake.read(EDIT_BRANCH, "data/assets.json"),
    REGISTRY.replace('\t\t"voice_hello"', '\t\t"voice_bye": "res://assets/voice/voice_bye.wav",\n\t\t"voice_hello"'),
  );
  assert.equal(fake.read(EDIT_BRANCH, "data/voice/lines.csv"), LINES, "the table is not touched");
});

test("a recording replaces the line's Ogg in the folder, then overwrites its own WAV", async () => {
  const { fake, put } = setup();
  const first = await put("voice_hello", take());
  assert.equal(first.data.asset.path, "assets/voice/voice_hello.wav");
  assert.equal(fake.read(EDIT_BRANCH, "assets/voice/voice_hello.ogg"), null, "the old file goes in the same commit");
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY.replace("voice_hello.ogg", "voice_hello.wav"));
  const second = take(24000, 2);
  const again = await put("voice_hello", second);
  assert.equal(again.data.asset.path, "assets/voice/voice_hello.wav");
  assert.deepEqual(fake.head(EDIT_BRANCH)?.files.get("assets/voice/voice_hello.wav"), second);
  assert.equal(
    fake.read(EDIT_BRANCH, "data/assets.json"),
    REGISTRY.replace("voice_hello.ogg", "voice_hello.wav"),
    "the registry stays",
  );
});

test("a recording takes the place of a stand-in take and removes its file", async () => {
  const { fake, put } = setup({
    "content/editor.json": JSON.stringify({
      ...EDITOR,
      collections: [
        {
          ...EDITOR.collections[0],
          fields: EDITOR.collections[0].fields.map((f) =>
            f === RECORDING ? { ...RECORDING, stand_in: { folder: "assets/voice/tts", title: "TTS-голос" } } : f,
          ),
        },
      ],
    }),
    "data/assets.json": REGISTRY.replace("assets/voice/voice_hello.ogg", "assets/voice/tts/voice_hello.wav"),
    "assets/voice/tts/voice_hello.wav": take(),
  });
  const wav = take(24000, 2);
  const res = await put("voice_hello", wav);
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(
    res.data.asset.path,
    "assets/voice/voice_hello.wav",
    "the person's take goes beside, never into the stand-in folder",
  );
  assert.deepEqual(fake.head(EDIT_BRANCH)?.files.get("assets/voice/voice_hello.wav"), wav);
  assert.equal(
    fake.read(EDIT_BRANCH, "assets/voice/tts/voice_hello.wav"),
    null,
    "the stand-in goes in the same commit",
  );
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY.replace("voice_hello.ogg", "voice_hello.wav"));
});

test("recordings are checked: format, size, row, key and collection", async () => {
  const { fake, put, call } = setup();
  const wrongRate = await put("voice_bye", take(48000));
  assert.equal(wrongRate.status, 422);
  assert.match(wrongRate.data.error, /моно, 16 біт, 24000 Гц/);
  assert.equal((await put("voice_bye", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).status, 422);
  assert.equal((await put("voice_bye", new Uint8Array(0))).status, 400);
  assert.equal((await put("voice_bye", new Uint8Array(5 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await put("voice_nobody", take())).status, 404, "no such row");
  assert.equal((await put("Voice%20Odd", take())).status, 400, "a key that cannot be a file name");
  assert.equal(
    (await call("PUT", "/api/games/demo/collections/facts/recordings/flag", take())).status,
    404,
    "no recording field",
  );
  assert.equal((await call("POST", "/api/games/demo/collections/voice/recordings/voice_bye", take())).status, 405);
  assert.equal(fake.refs.has(EDIT_BRANCH), false, "nothing was committed");
});

test("text edits and recordings of one line live side by side", async () => {
  const { fake, call, put } = setup();
  const edit = await call("PUT", "/api/games/demo/collections/voice/rows/voice_bye", undefined, {
    values: { how: "Сумно, але з усмішкою" },
    original: { how: "Лагідно" },
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.data));
  assert.equal((await put("voice_bye", take())).status, 200);
  assert.equal(fake.head(EDIT_BRANCH)?.message, "content(voice): recording for voice_bye");
  assert.match(
    fake.read(EDIT_BRANCH, "data/voice/lines.csv") as string,
    /2,voice_bye,"Бувай, до зустрічі!",,Вихід з гри,"Сумно, але з усмішкою"\n/,
  );
  assert.ok(fake.read(EDIT_BRANCH, "assets/voice/voice_bye.wav"));
});

test("the server reads what the page writes: a prepared take passes the recording check", () => {
  const rate = 48000;
  const voice = Float32Array.from({ length: rate * 2 }, (_, i) => {
    const t = i / rate;
    return t > 0.5 && t < 1.5 ? 0.3 * Math.sin(2 * Math.PI * 150 * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) : 0;
  });
  const take = prepareTake([voice], rate, 24000);
  const wav = encodeWav(take.samples, take.sampleRate);
  assert.deepEqual(wavInfo(wav), {
    format: 1,
    channels: 1,
    sampleRate: 24000,
    bits: 16,
    dataBytes: take.samples.length * 2,
  });
  assert.doesNotThrow(() => checkRecording(wav, 24000));
});
