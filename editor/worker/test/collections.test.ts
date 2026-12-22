import assert from "node:assert/strict";
import { test } from "vitest";
import {
  describeCollection,
  mergeChanges,
  openTable,
  parseEditorConfig,
  resolveOptions,
  rowAt,
  validateValues,
} from "../src/collections.ts";
import { HttpError } from "../src/http.ts";

const CONFIG = JSON.stringify({
  title: "Demo",
  collections: [
    {
      id: "facts",
      title: "Facts",
      file: "data/facts.csv",
      key: "id",
      label: "question",
      fields: [
        { column: "id", title: "ID", type: "id" },
        {
          column: "region",
          title: "Region",
          type: "select",
          options_from: { file: "data/regions.csv", column: "region" },
        },
        { column: "question", title: "Question", type: "text", hint: "Short, for ages 4-6" },
        { column: "fact", title: "Fact", type: "longtext" },
        {
          column: "answer",
          title: "Picture",
          type: "asset",
          registry: "data/assets.json",
          folder: "assets/quiz/",
          accept: ["SVG", ".png"],
        },
        { column: "source", title: "Source", type: "url" },
        { column: "age", title: "Age", type: "number" },
        { column: "status", title: "Status", type: "select", options: ["draft", "reviewed"] },
        { column: "reviewer", title: "Reviewer", type: "readonly" },
      ],
    },
    {
      id: "voice",
      file: "data/voice.csv",
      key: "n",
      add: false,
      delete: false,
      fields: [{ column: "text", title: "Text", type: "text" }],
    },
  ],
});
const FACTS = [
  "id,region,question,fact,answer,source,age,status,reviewer,extra",
  'flag,north,Де прапор?,"Три смуги, як небо, пісок і море.",pic_flag,https://example.org/a,4,draft,,keep me',
  "sun,coast,Де сонце?,Воно сходить щоранку.,pic_sun,,5,draft,Alice,",
  "",
].join("\n");

const config = parseEditorConfig(CONFIG);
const facts = config.collections[0];

test("parses the editor schema with defaults", () => {
  assert.equal(config.title, "Demo");
  assert.equal(facts.format, "csv");
  assert.equal(facts.canAdd, true);
  assert.equal(facts.canDelete, true);
  const answer = facts.fields.find((f) => f.column === "answer");
  assert.deepEqual([answer?.folder, answer?.accept], ["assets/quiz", ["svg", "png"]]);
  assert.equal(facts.fields.find((f) => f.column === "question")?.hint, "Short, for ages 4-6");
  const voice = config.collections[1];
  assert.deepEqual([voice.title, voice.label, voice.canAdd, voice.canDelete], ["voice", "n", false, false]);
});

test("rejects a broken schema with a clear message", () => {
  const bad = (c: any) => () => parseEditorConfig(JSON.stringify({ collections: [c] }));
  const base = { id: "x", file: "a.csv", key: "id", fields: [{ column: "id", type: "id" }] };
  assert.throws(() => parseEditorConfig("{"), /not valid JSON/);
  assert.throws(bad({ ...base, file: "../secret.csv" }), /path inside the repository/);
  assert.throws(bad({ ...base, fields: [{ column: "a", type: "colour" }] }), /type must be one of/);
  assert.throws(bad({ ...base, fields: [{ column: "a", type: "select" }] }), /needs "options"/);
  assert.throws(
    bad({ ...base, fields: [{ column: "a", type: "asset", registry: "r.json", folder: "f", accept: ["exe"] }] }),
    /accept/,
  );
  assert.throws(bad({ ...base, add: "no" }), /add must be true or false/);
  assert.throws(bad({ ...base, i18n: "en" }), /i18n must be an object of languages/);
  assert.throws(bad({ ...base, i18n: { english: { title: "X" } } }), /two-letter language/);
  assert.throws(
    bad({ ...base, fields: [{ column: "id", type: "id", i18n: { en: { label: "X" } } }] }),
    /only "title" and "hint"/,
  );
  assert.throws(
    () => parseEditorConfig(JSON.stringify({ i18n: { en: { title: 1 } }, collections: [base] })),
    /editor.json.i18n.en/,
  );
});

test("labels in other languages are kept on the game, the tables and the fields", () => {
  const field = {
    column: "q",
    title: "Питання",
    hint: "Коротко",
    type: "text",
    i18n: { en: { title: "Question", hint: "Short" } },
  };
  const parsed = parseEditorConfig(
    JSON.stringify({
      title: "Гра",
      i18n: { en: { title: "Game" } },
      collections: [
        { id: "x", title: "Факти", i18n: { en: { title: "Facts" } }, file: "a.csv", key: "q", fields: [field] },
      ],
    }),
  );
  assert.deepEqual(parsed.i18n, { en: { title: "Game" } });
  assert.deepEqual(parsed.collections[0].i18n, { en: { title: "Facts" } });
  assert.deepEqual(parsed.collections[0].fields[0].i18n, { en: { title: "Question", hint: "Short" } });
  assert.equal(config.i18n, undefined, "no i18n, no key");
  assert.equal("i18n" in facts.fields[0], false);
});

test("game versions: listed in order, named on tables, fields and row rules", () => {
  const parsed = parseEditorConfig(
    JSON.stringify({
      versions: [
        { id: "1", title: "Версія 1", i18n: { en: { title: "Version 1" } } },
        { id: "2", title: "Версія 2", hint: "11-20" },
      ],
      collections: [
        {
          id: "voice",
          file: "a.csv",
          key: "id",
          version: "1",
          row_versions: [{ column: "where", match: "11[-–]20", version: "2" }],
          fields: [
            { column: "id", type: "id" },
            { column: "extra", type: "text", version: "2" },
          ],
        },
      ],
    }),
  );
  assert.deepEqual(
    parsed.versions.map((v) => v.id),
    ["1", "2"],
  );
  assert.deepEqual(parsed.versions[0].i18n, { en: { title: "Version 1" } });
  assert.equal(parsed.versions[1].hint, "11-20");
  const c = parsed.collections[0];
  assert.equal(c.version, "1");
  assert.deepEqual(c.row_versions, [{ column: "where", match: "11[-–]20", version: "2" }]);
  assert.equal(c.fields[1].version, "2");
  const described = describeCollection(c, {});
  assert.equal(described.version, "1");
  assert.deepEqual(described.row_versions, c.row_versions);
  assert.equal((described.fields[1] as { version?: string }).version, "2");
  assert.deepEqual(config.versions, [], "no versions, no switch");
  assert.equal("version" in facts, false);

  const bad =
    (extra: object, c: object = {}) =>
    () =>
      parseEditorConfig(
        JSON.stringify({
          versions: [{ id: "1" }],
          ...extra,
          collections: [{ id: "x", file: "a.csv", key: "id", fields: [{ column: "id", type: "id" }], ...c }],
        }),
      );
  assert.throws(bad({ versions: "1" }), /"versions" must be a list/);
  assert.throws(bad({ versions: [{ id: "1" }, { id: "1" }] }), /version "1" is listed twice/);
  assert.throws(bad({}, { version: "2" }), /version "2" is not one of "versions"/);
  assert.throws(bad({}, { fields: [{ column: "id", type: "id", version: "7" }] }), /fields\[0\]\.version "7"/);
  assert.throws(bad({}, { row_versions: [{ column: "a", match: "(", version: "1" }] }), /not a regular expression/);
  assert.throws(
    bad({}, { row_versions: [{ column: "a", match: "x", version: "5" }] }),
    /row_versions\[0\]\.version "5"/,
  );
});

test("row update keeps other columns, other rows and row order", () => {
  const table = openTable(FACTS, facts);
  table.update("sun", { question: "Де велике сонце?", fact: "Воно, як і ми, любить ранок." });
  const lines = table.text().split("\n");
  const before = FACTS.split("\n");
  assert.equal(lines.length, before.length);
  assert.equal(lines[0], before[0]);
  assert.equal(lines[1], before[1], "the other row keeps its bytes");
  assert.equal(lines[2], 'sun,coast,Де велике сонце?,"Воно, як і ми, любить ранок.",pic_sun,,5,draft,Alice,');
  assert.equal(table.find("sun")?.reviewer, "Alice");
  assert.deepEqual(
    table.rows().map((r) => r.key),
    ["flag", "sun"],
  );
});

test("an update to the same values changes no bytes", () => {
  const table = openTable(FACTS, facts);
  table.update("flag", { question: "Де прапор?" });
  assert.equal(table.text(), FACTS);
});

test("add appends a row with empty unknown columns; delete removes only that line", () => {
  const table = openTable(FACTS, facts);
  table.add("boat", { id: "boat", question: "Де човен?", status: "draft" });
  assert.ok(table.text().endsWith("\nboat,,Де човен?,,,,,draft,,\n"));
  table.remove("flag");
  const lines = table.text().split("\n");
  assert.deepEqual(
    lines.map((l) => l.split(",")[0]),
    ["id", "sun", "boat", ""],
  );
});

test("a plural form of Godot's strings table is a row of its own, keyed by its message", () => {
  const strings = { file: "s.csv", format: "csv" as const, key: "keys", fields: [{ column: "uk", type: "text" }] };
  const source = [
    "keys,en,?plural,uk",
    "?pluralrule,,,",
    "SPARKS,%d spark,%d sparks,%d іскра",
    ",%d sparks,,%d іскри",
    ",,,%d іскор",
    "HELLO,Hello,,Привіт",
    "",
  ].join("\n");
  const table = openTable(source, strings as any);
  assert.deepEqual(
    table.rows().map((r) => r.key),
    ["?pluralrule", "SPARKS", "SPARKS#2", "SPARKS#3", "HELLO"],
  );
  table.update("SPARKS#3", { uk: "%d іскор!" });
  assert.equal(table.text().split("\n")[4], ",,,%d іскор!");
  assert.deepEqual(rowAt(source, strings, "SPARKS#2"), { keys: "", en: "%d sparks", "?plural": "", uk: "%d іскри" });
  assert.throws(
    () => table.remove("SPARKS#2"),
    (e: HttpError) => e.status === 409,
  );
  assert.throws(
    () => table.add("SPARKS#2", { keys: "", uk: "x" }),
    (e: HttpError) => e.status === 409,
  );
  // A row put back before a form goes after the message's last form; a message goes with its forms.
  table.add("NEW", { keys: "NEW", uk: "Нове" }, "SPARKS#2");
  assert.deepEqual(
    table.rows().map((r) => r.key),
    ["?pluralrule", "SPARKS", "SPARKS#2", "SPARKS#3", "NEW", "HELLO"],
  );
  table.remove("SPARKS");
  assert.deepEqual(
    table.rows().map((r) => r.key),
    ["?pluralrule", "NEW", "HELLO"],
  );
});

test("a table missing a field's column is a schema error", () => {
  assert.throws(() => openTable("id,question\nflag,x\n", facts), /column "region" is not in data\/facts.csv/);
});

test("JSON tables are edited in place", () => {
  const source =
    '{\n\t"flag": {\n\t\t"question": "Де прапор?",\n\t\t"age": 4\n\t},\n\t"sun": {\n\t\t"question": "Де сонце?"\n\t}\n}\n';
  const c = {
    file: "q.json",
    format: "json" as const,
    key: "id",
    fields: [
      { column: "id", title: "ID", type: "id" },
      { column: "question", title: "Q", type: "text" },
      { column: "age", title: "Age", type: "number" },
    ],
  };
  const table = openTable(source, c);
  assert.deepEqual(table.rows(), [
    { key: "flag", values: { id: "flag", question: "Де прапор?", age: "4" } },
    { key: "sun", values: { id: "sun", question: "Де сонце?" } },
  ]);
  table.update("flag", { age: "5" });
  table.update("sun", { age: "6" });
  table.add("star", { id: "star", question: "Де зірка?", age: "" });
  table.remove("flag");
  assert.equal(
    table.text(),
    '{\n\t"sun": {\n\t\t"question": "Де сонце?",\n\t\t"age": 6\n\t},\n\t"star": {\n\t\t"question": "Де зірка?",\n\t\t"age": null\n\t}\n}\n',
  );
  assert.doesNotThrow(() => JSON.parse(table.text()));
});

test("select options come from the other table, distinct and in order", async () => {
  const regions = "region,city\nnorth,\ncoast,CITY_COAST\nnorth,again\n";
  const options = await resolveOptions(facts, async (path) => (path === "data/regions.csv" ? regions : null));
  assert.deepEqual(options, { region: ["north", "coast"], status: ["draft", "reviewed"] });
});

test("values are checked by field type and only writable fields pass", () => {
  const options = { region: ["north", "coast"], status: ["draft", "reviewed"] };
  const current = { id: "flag", region: "island", status: "draft", reviewer: "" };
  const ok = validateValues(
    facts,
    {
      id: "other",
      question: "  Де прапор? ",
      fact: "Line one\r\nline two",
      age: 5,
      source: "https://uk.wikipedia.org/wiki/Прапор",
      reviewer: "me",
      extra: "no",
      region: "island",
    },
    options,
    current,
  );
  assert.deepEqual(
    ok,
    {
      region: "island",
      question: "Де прапор?",
      fact: "Line one\nline two",
      source: "https://uk.wikipedia.org/wiki/Прапор",
      age: "5",
    },
    "id and readonly are dropped on edit; a select keeps the row's current value",
  );
  const fails = (v: Record<string, unknown>, cur: any, re: RegExp) =>
    assert.throws(
      () => validateValues(facts, v, options, cur),
      (e) => e instanceof HttpError && e.status === 400 && re.test(e.message),
    );
  fails({ question: "two\nlines" }, current, /один рядок/);
  fails({ age: "1,5" }, current, /з крапкою/);
  fails({ age: "five" }, current, /числом/);
  fails({ source: "javascript:alert(1)" }, current, /посиланням/);
  fails({ status: "published" }, current, /зі списку/);
  fails({ region: "atlantis" }, current, /зі списку/);
  fails({ answer: "Pic Flag" }, current, /ID файлу/);
  fails({ id: "Bad-ID" }, null, /малі латинські/);
  fails({ question: "no id" }, null, /вкажіть ID/);
  assert.deepEqual(validateValues(facts, { id: "new_one" }, options, null), { id: "new_one" });
});

test("a field someone else changed meanwhile is a conflict; untouched ones merge", () => {
  const current = { question: "theirs", fact: "same", status: "draft" };
  assert.deepEqual(mergeChanges(current, { fact: "mine" }, { fact: "same" }), { fact: "mine" });
  assert.deepEqual(mergeChanges(current, { question: "theirs" }, { question: "old" }), {}, "both made the same change");
  assert.throws(
    () => mergeChanges(current, { question: "mine" }, { question: "old" }),
    (e) => e instanceof HttpError && e.status === 409,
  );
  assert.deepEqual(
    mergeChanges(current, { question: "mine" }, null),
    { question: "mine" },
    "without original, last write wins",
  );
});

test("options from a JSON file are the field's values, or the row ids when no row has that field", async () => {
  const config = parseEditorConfig(
    JSON.stringify({
      title: "Demo",
      collections: [
        {
          id: "t",
          file: "data/t.csv",
          key: "id",
          fields: [
            { column: "name", title: "Name", type: "select", options_from: { file: "r.json", column: "name" } },
            { column: "id", title: "Region", type: "select", options_from: { file: "r.json", column: "id" } },
          ],
        },
      ],
    }),
  );
  const regions = '{"north": {"name": "North Coast"}, "south": {"name": "South Bay"}}';
  const options = await resolveOptions(config.collections[0], async () => regions);
  assert.deepEqual(options, { name: ["North Coast", "South Bay"], id: ["north", "south"] });
});

test("a JSON row put back keeps its numbers, booleans and lists", () => {
  const before =
    '{\n\t"x": {\n\t\t"age": 4,\n\t\t"hidden": false,\n\t\t"tags": ["a"]\n\t},\n\t"y": {\n\t\t"age": 5\n\t}\n}\n';
  const table = openTable('{\n\t"y": {\n\t\t"age": 5\n\t}\n}\n', {
    file: "data/a.json",
    format: "json",
    key: "id",
    fields: [],
  });
  table.restore?.("x", before);
  assert.deepEqual(JSON.parse(table.text()).x, { age: 4, hidden: false, tags: ["a"] });
});
