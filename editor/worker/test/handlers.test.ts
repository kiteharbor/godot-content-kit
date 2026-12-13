import assert from "node:assert/strict";
import { test } from "vitest";
import { handleApi } from "../src/app.ts";
import { editBranch, PR_TITLE, prTitle } from "../src/edits.ts";
import { DEFAULT_AUTHOR_EMAIL } from "../src/handlers.ts";
import { fakeAccess } from "./fake-access.ts";
import { fakeGitHub } from "./fake-github.ts";

/** The edit branch of the game these tests edit. */
const EDIT_BRANCH = editBranch("demo");

// Cloudflare Access in front of the API: Alice signs in with her email; EDITORS names her.
const access = await fakeAccess();
const TOKEN = await access.token("alice@example.test");
const ENV = {
  ...access.env,
  EDITORS: JSON.stringify({ "alice@example.test": "Alice Editor" }),
  GITHUB_TOKEN: "test-token",
  AUTHOR_EMAIL: "editor@example.test",
  GAMES: JSON.stringify({ demo: { repo: "owner/game", base: "main" }, other: { repo: "owner/other" } }),
};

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
        {
          column: "region",
          title: "Регіон",
          type: "select",
          options_from: { file: "data/regions.csv", column: "region" },
        },
        { column: "question", title: "Питання", type: "text", i18n: { en: { title: "Question" } } },
        { column: "fact", title: "Факт", type: "longtext" },
        {
          column: "answer",
          title: "Картинка",
          type: "asset",
          registry: "data/assets.json",
          folder: "assets/quiz",
          accept: ["svg", "png"],
        },
        {
          column: "status",
          title: "Статус",
          type: "select",
          options: ["draft", "reviewed"],
          i18n: { en: { title: "Status" } },
        },
      ],
    },
    {
      id: "voice",
      title: "Голос",
      file: "data/voice.csv",
      key: "id",
      delete: false,
      fields: [
        { column: "id", title: "ID", type: "readonly" },
        { column: "text", title: "Текст", type: "text" },
      ],
    },
  ],
};
const FACTS =
  "id,region,question,fact,answer,source,status\n" +
  'flag,ukraine,Де прапор?,"Синя і жовта смуги, як небо і поле.",pic_flag,https://example.org,draft\n' +
  "sun,kyiv,Де соняшник?,Він повертається за сонцем.,,,draft\n";
const REGISTRY = '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/flag.svg"\n\t}\n}\n';
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="4" height="1" fill="#0057b7"/></svg>';

function setup() {
  const fake = fakeGitHub({
    files: {
      "content/editor.json": JSON.stringify(EDITOR, null, "\t"),
      "data/facts.csv": FACTS,
      "data/regions.csv": "region,city\nukraine,\nkyiv,CITY_KYIV\n",
      "data/voice.csv": "id,text\nvoice_hello,Привіт!\n",
      "data/assets.json": REGISTRY,
      "assets/quiz/flag.svg": SVG,
      "secret/notes.png": Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    },
  });
  // The tests read the API's Ukrainian words, as the page asks for them while it shows Ukrainian.
  const call = async (
    method: string,
    path: string,
    {
      body,
      token = TOKEN,
      raw,
      lang = "uk",
      page = true,
    }: { body?: unknown; token?: string | null; raw?: BodyInit; lang?: string; page?: boolean } = {},
  ) => {
    const headers: Record<string, string> = token ? { "Cf-Access-Jwt-Assertion": token } : {};
    if (lang) headers["Accept-Language"] = lang;
    if (page) headers["X-Requested-With"] = "XMLHttpRequest";
    const init = { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) };
    const res = await handleApi(new Request(`https://editor.test${path}`, init), ENV, access.fetch(fake.fetch));
    const type = res.headers.get("Content-Type") ?? "";
    return {
      status: res.status,
      headers: res.headers,
      data: type.startsWith("application/json")
        ? ((await res.json()) as any)
        : (new Uint8Array(await res.arrayBuffer()) as any),
    };
  };
  return { fake, call };
}

test("me, game and collection reads", async () => {
  const { fake, call } = setup();
  const me = await call("GET", "/api/me");
  assert.deepEqual(me.data, { name: "Alice Editor", email: "alice@example.test", games: ["demo", "other"] });
  assert.equal(me.headers.get("Cache-Control"), "no-store");

  const game = await call("GET", "/api/games/demo");
  assert.equal(game.status, 200);
  assert.deepEqual(game.data, {
    game: "demo",
    title: "Demo Game",
    collections: [
      { id: "facts", title: "Факти", i18n: { en: { title: "Facts" } } },
      { id: "voice", title: "Голос" },
    ],
    ref: fake.refs.get("main"),
    edits: { branch: EDIT_BRANCH, exists: false, pending: false, pr: null },
  });

  const facts = await call("GET", "/api/games/demo/collections/facts");
  assert.equal(facts.status, 200);
  assert.equal(facts.data.source, "main");
  assert.deepEqual(facts.data.columns, ["id", "region", "question", "fact", "answer", "source", "status"]);
  assert.deepEqual(
    facts.data.rows.map((r: any) => r.key),
    ["flag", "sun"],
  );
  assert.equal(facts.data.rows[0].values.fact, "Синя і жовта смуги, як небо і поле.");
  const fields = Object.fromEntries(facts.data.collection.fields.map((f: any) => [f.column, f]));
  assert.deepEqual(fields.region.options, ["ukraine", "kyiv"]);
  assert.deepEqual(fields.answer.accept, ["svg", "png"]);
  assert.deepEqual(facts.data.registries, { "data/assets.json": { pic_flag: "assets/quiz/flag.svg" } });
  assert.deepEqual([facts.data.collection.canAdd, facts.data.collection.canDelete], [true, true]);
  assert.deepEqual(facts.data.collection.i18n, { en: { title: "Facts" } });
  assert.deepEqual(fields.question.i18n, { en: { title: "Question" } });
  assert.equal("i18n" in fields.fact, false);
});

test("the sign-in and the game are checked", async () => {
  const { call } = setup();
  assert.equal((await call("GET", "/api/me", { token: null })).status, 401);
  const wrong = await call("GET", "/api/me", { token: "x.y.z" });
  assert.equal(wrong.status, 401);
  assert.match(wrong.data.error, /увійдіть/i);
  assert.equal((await call("GET", "/api/games/nope")).status, 404);
  assert.equal((await call("GET", "/api/games/demo/collections/nope")).status, 404);
  assert.equal((await call("GET", "/api/nothing")).status, 404);
  assert.equal((await call("POST", "/api/me")).status, 405);
});

test("a change from anywhere but the editor's page is refused: the Access cookie alone is not enough", async () => {
  const { fake, call } = setup();
  const tries = [
    await call("POST", "/api/games/demo/collections/facts/rows", { raw: '{"values":{"id":"csrf"}}', page: false }),
    await call("PUT", "/api/games/demo/collections/facts/rows/flag", {
      body: { values: { status: "reviewed" } },
      page: false,
    }),
    await call("DELETE", "/api/games/demo/collections/facts/rows/flag", { page: false }),
  ];
  assert.deepEqual(
    tries.map((r) => r.status),
    [403, 403, 403],
  );
  assert.match(tries[0]!.data.error, /сторінки редактора/);
  assert.ok(!fake.head(EDIT_BRANCH), "nothing written");
  assert.equal((await call("GET", "/api/games/demo", { page: false })).status, 200, "reads need no header");
});

test("a full edit: PUT row -> commit on the branch -> pull request ensured", async () => {
  const { fake, call } = setup();
  const res = await call("PUT", "/api/games/demo/collections/facts/rows/sun", {
    body: {
      values: { question: "Де великий соняшник?", id: "hacked", status: "reviewed" },
      original: { question: "Де соняшник?", status: "draft" },
    },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.changed, true);
  assert.deepEqual(res.data.row.values, {
    id: "sun",
    region: "kyiv",
    question: "Де великий соняшник?",
    fact: "Він повертається за сонцем.",
    answer: "",
    source: "",
    status: "reviewed",
  });
  assert.deepEqual(res.data.edits, {
    branch: EDIT_BRANCH,
    exists: true,
    pending: true,
    pr: { number: 1, url: "https://github.com/owner/game/pull/1" },
  });

  const commit = fake.head(EDIT_BRANCH);
  assert.equal(commit?.message, "content(facts): edit sun");
  assert.deepEqual(commit?.author, { name: "Alice Editor", email: "editor@example.test" });
  assert.equal(res.data.ref, fake.refs.get(EDIT_BRANCH));
  assert.equal(
    fake.read(EDIT_BRANCH, "data/facts.csv"),
    FACTS.replace(
      "sun,kyiv,Де соняшник?,Він повертається за сонцем.,,,draft",
      "sun,kyiv,Де великий соняшник?,Він повертається за сонцем.,,,reviewed",
    ),
  );
  assert.equal(fake.read("main", "data/facts.csv"), FACTS);
  assert.deepEqual(
    [fake.pulls.length, fake.pulls[0].title, fake.pulls[0].head, fake.pulls[0].base],
    [1, prTitle("demo"), EDIT_BRANCH, "main"],
  );

  // Reads now show the pending edit, and the next save reuses the pull request.
  const after = await call("GET", "/api/games/demo/collections/facts");
  assert.equal(after.data.source, EDIT_BRANCH);
  assert.equal(after.data.rows[1].values.question, "Де великий соняшник?");
  assert.equal(
    (await call("PUT", "/api/games/demo/collections/facts/rows/flag", { body: { values: { status: "reviewed" } } }))
      .status,
    200,
  );
  assert.equal(fake.pulls.length, 1);
  assert.equal(fake.head(EDIT_BRANCH)?.message, "content(facts): edit flag");
});

test("an edit that changes nothing makes no commit", async () => {
  const { fake, call } = setup();
  const res = await call("PUT", "/api/games/demo/collections/facts/rows/flag", {
    body: { values: { question: "Де прапор?" } },
  });
  assert.deepEqual([res.status, res.data.changed], [200, false]);
  assert.equal(fake.refs.has(EDIT_BRANCH), false);
});

test("a stale edit to a field someone changed is refused with 409", async () => {
  const { call } = setup();
  await call("PUT", "/api/games/demo/collections/facts/rows/sun", { body: { values: { question: "Перша правка" } } });
  const res = await call("PUT", "/api/games/demo/collections/facts/rows/sun", {
    body: { values: { question: "Друга правка" }, original: { question: "Де соняшник?" } },
  });
  assert.equal(res.status, 409);
  assert.match(res.data.error, /хтось інший/);
});

test("bad values get a 400 with the field's title", async () => {
  const { fake, call } = setup();
  const res = await call("PUT", "/api/games/demo/collections/facts/rows/flag", {
    body: { values: { status: "published" } },
  });
  assert.equal(res.status, 400);
  assert.match(res.data.error, /«Статус»/);
  assert.equal(
    (await call("PUT", "/api/games/demo/collections/facts/rows/nope", { body: { values: { question: "x" } } })).status,
    404,
  );
  assert.equal(fake.refs.has(EDIT_BRANCH), false);
});

test("the page gets its messages in the language it speaks: English unless it asks for Ukrainian", async () => {
  const { call } = setup();
  const bad = await call("PUT", "/api/games/demo/collections/facts/rows/flag", {
    body: { values: { status: "published" } },
    lang: "en",
  });
  assert.equal(bad.data.error, '"Status": pick a value from the list.', "the field's English title");
  const noTitle = await call("PUT", "/api/games/demo/collections/facts/rows/flag", {
    body: { values: { fact: "a" } },
    lang: "en-GB,en;q=0.9",
  });
  assert.equal(noTitle.status, 200);
  assert.equal(
    (await call("GET", "/api/games/demo/collections/nope", { lang: "en" })).data.error,
    "There is no such table.",
  );
  assert.equal((await call("GET", "/api/nothing", { lang: "en" })).data.error, "There is no such address.");
  assert.equal((await call("POST", "/api/me", { lang: "en" })).data.error, "This request is not supported here.");
  assert.match((await call("GET", "/api/me", { token: "x.y.z", lang: "en" })).data.error, /sign in again/);
  assert.equal((await call("GET", "/api/nothing", { lang: "uk" })).data.error, "Такої адреси немає.");
  assert.equal((await call("GET", "/api/nothing", { lang: "uk-UA,uk;q=0.9" })).data.error, "Такої адреси немає.");
  assert.equal(
    (await call("GET", "/api/nothing", { lang: "" })).data.error,
    "There is no such address.",
    "nothing asked: English",
  );
  assert.equal(
    (await call("GET", "/api/nothing", { lang: "de-DE,uk;q=0.5" })).data.error,
    "There is no such address.",
    "only a first Ukrainian choice counts",
  );
});

test("a select keeps the row's current value even when it is not among the options", async () => {
  const { fake, call } = setup();
  fake.push("main", { "data/facts.csv": FACTS.replace("sun,kyiv,", "sun,crimea,") });
  const res = await call("PUT", "/api/games/demo/collections/facts/rows/sun", {
    body: { values: { region: "crimea", question: "Де соняшник?!" } },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.row.values.region, "crimea");
  const bad = await call("PUT", "/api/games/demo/collections/facts/rows/sun", {
    body: { values: { region: "atlantis" } },
  });
  assert.equal(bad.status, 400);
});

test("add a row, refuse a duplicate or a bad ID, then delete it", async () => {
  const { fake, call } = setup();
  const added = await call("POST", "/api/games/demo/collections/facts/rows", {
    body: { values: { id: "borshch", region: "ukraine", question: "Де борщ?", status: "draft" } },
  });
  assert.equal(added.status, 201, JSON.stringify(added.data));
  assert.equal(fake.head(EDIT_BRANCH)?.message, "content(facts): add borshch");
  assert.ok(
    fake
      .read(EDIT_BRANCH, "data/facts.csv")
      ?.endsWith("sun,kyiv,Де соняшник?,Він повертається за сонцем.,,,draft\nborshch,ukraine,Де борщ?,,,,draft\n"),
  );

  const dup = await call("POST", "/api/games/demo/collections/facts/rows", { body: { values: { id: "flag" } } });
  assert.equal(dup.status, 409);
  assert.match(dup.data.error, /вже є/);
  assert.equal(
    (await call("POST", "/api/games/demo/collections/facts/rows", { body: { values: { id: "Борщ" } } })).status,
    400,
  );

  const deleted = await call("DELETE", "/api/games/demo/collections/facts/rows/flag");
  assert.equal(deleted.status, 200);
  assert.equal(fake.head(EDIT_BRANCH)?.message, "content(facts): delete flag");
  assert.equal(
    fake.read(EDIT_BRANCH, "data/facts.csv"),
    "id,region,question,fact,answer,source,status\nsun,kyiv,Де соняшник?,Він повертається за сонцем.,,,draft\nborshch,ukraine,Де борщ?,,,,draft\n",
  );
  assert.equal(fake.pulls.length, 1);
});

test("collections can forbid adding and deleting", async () => {
  const { call } = setup();
  const voice = await call("GET", "/api/games/demo/collections/voice");
  assert.deepEqual([voice.data.collection.canAdd, voice.data.collection.canDelete], [false, false]);
  assert.equal(
    (await call("POST", "/api/games/demo/collections/voice/rows", { body: { values: { id: "x" } } })).status,
    403,
  );
  assert.equal((await call("DELETE", "/api/games/demo/collections/voice/rows/voice_hello")).status, 403);
  const edit = await call("PUT", "/api/games/demo/collections/voice/rows/voice_hello", {
    body: { values: { id: "x", text: "Привіт, друже!" } },
  });
  assert.equal(edit.status, 200);
  assert.deepEqual(
    edit.data.row.values,
    { id: "voice_hello", text: "Привіт, друже!" },
    "a readonly column is never written",
  );
});

test("upload a picture: file, registry line and row in one commit", async () => {
  const { fake, call } = setup();
  const res = await call("PUT", "/api/games/demo/collections/facts/assets/answer/pic_sun?ext=svg&row=sun", {
    raw: SVG,
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.asset, { id: "pic_sun", path: "assets/quiz/pic_sun.svg" });
  assert.equal(res.data.row.values.answer, "pic_sun");
  const commit = fake.head(EDIT_BRANCH);
  assert.equal(commit?.message, "content(facts): picture for sun");
  assert.deepEqual(commit?.parents, [fake.refs.get("main")], "one commit");
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/pic_sun.svg"), SVG);
  assert.equal(
    fake.read(EDIT_BRANCH, "data/assets.json"),
    '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/flag.svg",\n\t\t"pic_sun": "res://assets/quiz/pic_sun.svg"\n\t}\n}\n',
  );
  assert.match(
    fake.read(EDIT_BRANCH, "data/facts.csv") as string,
    /\nsun,kyiv,Де соняшник\?,Він повертається за сонцем\.,pic_sun,,draft\n/,
  );

  // The new file previews from the edit branch.
  const preview = await call("GET", `/api/games/demo/file?path=assets/quiz/pic_sun.svg&ref=${res.data.ref}`);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get("Content-Type"), "image/svg+xml");
  assert.match(preview.headers.get("Content-Security-Policy") as string, /sandbox/);
  assert.equal(new TextDecoder().decode(preview.data), SVG);
});

test("uploads are checked: type, content, size, ID", async () => {
  const { fake, call } = setup();
  const put = (q: string, raw: BodyInit) =>
    call("PUT", `/api/games/demo/collections/facts/assets/answer/${q}`, { raw });
  assert.equal((await put("pic_x?ext=exe", "MZ")).status, 415);
  assert.equal((await put("pic_x?ext=png", SVG)).status, 422);
  const unsafe = await put("pic_x?ext=svg", '<svg onload="alert(1)"/>');
  assert.equal(unsafe.status, 422);
  assert.match(unsafe.data.error, /обробник подій/);
  assert.equal((await put("pic_x?ext=png", new Uint8Array(5 * 1024 * 1024 + 1))).status, 413);
  assert.equal((await put("Pic%20X?ext=svg", SVG)).status, 400);
  assert.equal(
    (await call("PUT", "/api/games/demo/collections/facts/assets/question/pic_x?ext=svg", { raw: SVG })).status,
    404,
  );
  assert.equal(fake.refs.has(EDIT_BRANCH), false);
});

test("file previews only for asset folders and registry entries", async () => {
  const { call } = setup();
  const ok = await call("GET", "/api/games/demo/file?path=assets/quiz/flag.svg");
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Cache-Control"), "no-store");
  assert.equal((await call("GET", "/api/games/demo/file?path=secret/notes.png")).status, 403);
  assert.equal((await call("GET", "/api/games/demo/file?path=data/facts.csv")).status, 403);
  assert.equal((await call("GET", "/api/games/demo/file?path=../etc/passwd.png")).status, 400);
  assert.equal((await call("GET", "/api/games/demo/file?path=assets/quiz/none.svg")).status, 404);
});

test("the author email falls back to the default when AUTHOR_EMAIL is unset", async () => {
  const { fake } = setup();
  const env = { ...ENV, AUTHOR_EMAIL: undefined };
  const res = await handleApi(
    new Request("https://editor.test/api/games/demo/collections/facts/rows/flag", {
      method: "PUT",
      headers: { "Cf-Access-Jwt-Assertion": TOKEN, "X-Requested-With": "XMLHttpRequest" },
      body: JSON.stringify({ values: { status: "reviewed" } }),
    }),
    env,
    access.fetch(fake.fetch),
  );
  assert.equal(res.status, 200);
  assert.equal(fake.head(EDIT_BRANCH)?.author?.email, DEFAULT_AUTHOR_EMAIL);
});

test("replacing a picture with the same extension overwrites its file in the folder", async () => {
  const { fake, call } = setup();
  const res = await call("PUT", "/api/games/demo/collections/facts/assets/answer/pic_flag?ext=svg&row=flag", {
    raw: SVG.replace("#0057b7", "#ffd700"),
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.asset, { id: "pic_flag", path: "assets/quiz/flag.svg" });
  assert.match(fake.read(EDIT_BRANCH, "assets/quiz/flag.svg") as string, /#ffd700/);
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/pic_flag.svg"), null);
  assert.equal(fake.read(EDIT_BRANCH, "data/assets.json"), REGISTRY, "the registry is unchanged");
});

test("replacing a picture with another extension repoints the registry and removes the old file", async () => {
  const { fake, call } = setup();
  const res = await call("PUT", "/api/games/demo/collections/facts/assets/answer/pic_flag?ext=png", { raw: PNG });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.asset.path, "assets/quiz/pic_flag.png");
  assert.equal(fake.read(EDIT_BRANCH, "assets/quiz/flag.svg"), null, "the old file is gone in the same commit");
  assert.ok(fake.head(EDIT_BRANCH)?.files.has("assets/quiz/pic_flag.png"));
  assert.equal(
    fake.read(EDIT_BRANCH, "data/assets.json"),
    REGISTRY.replace("res://assets/quiz/flag.svg", "res://assets/quiz/pic_flag.png"),
  );
  assert.equal(fake.head(EDIT_BRANCH)?.message, "content(facts): picture pic_flag");
});

test("a replaced file that another ID uses, or that is outside the folder, is kept", async () => {
  const { fake, call } = setup();
  const assets = {
    pic_flag: "res://assets/quiz/flag.svg",
    pic_flag_copy: "res://assets/quiz/flag.svg",
    pic_home: "res://assets/home/home.svg",
  };
  fake.push("main", { "data/assets.json": `${JSON.stringify({ assets }, null, "\t")}\n`, "assets/home/home.svg": SVG });
  assert.equal(
    (await call("PUT", "/api/games/demo/collections/facts/assets/answer/pic_flag?ext=png", { raw: PNG })).status,
    200,
  );
  assert.ok(fake.read(EDIT_BRANCH, "assets/quiz/flag.svg"), "still used by pic_flag_copy");
  const home = await call("PUT", "/api/games/demo/collections/facts/assets/answer/pic_home?ext=svg", { raw: SVG });
  assert.equal(home.data.asset.path, "assets/quiz/pic_home.svg");
  assert.equal(fake.read(EDIT_BRANCH, "assets/home/home.svg"), SVG, "outside the field's folder: never touched");
  assert.equal(
    JSON.parse(fake.read(EDIT_BRANCH, "data/assets.json") as string).assets.pic_home,
    "res://assets/quiz/pic_home.svg",
  );
});

test("GitHub trouble becomes a calm message", async () => {
  const { fake } = setup();
  const res = await handleApi(
    new Request("https://editor.test/api/games/demo", {
      headers: { "Cf-Access-Jwt-Assertion": TOKEN, "Accept-Language": "uk" },
    }),
    { ...ENV, GITHUB_TOKEN: "revoked" },
    access.fetch(fake.fetch),
  );
  assert.equal(res.status, 502);
  assert.match(((await res.json()) as { error: string }).error, /не може увійти в GitHub/);
});
