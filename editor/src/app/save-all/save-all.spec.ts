import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { EditorStore, splitId } from "../core/editor-store";
import { facts, setUpTable } from "../pages/testing";
import type { Take } from "../recording/take";
import { SaveAll } from "./save-all";

const REF = "b".repeat(40);
const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
const tick = () => new Promise((r) => setTimeout(r));
const take = (): Take => ({
  blob: new Blob(["RIFF"], { type: "audio/wav" }),
  peaks: new Float32Array(4),
  duration: 1.5,
  trimmed: 0,
  quiet: false,
  clipped: false,
  source: "mic",
});

/** The store with the table of facts read, as the page has it after opening the table. */
async function setUp() {
  setUpTable();
  const http = TestBed.inject(HttpTestingController);
  const store = TestBed.inject(EditorStore);
  const read = store.table("g", "facts");
  http.expectOne("/api/games/g/collections/facts").flush(facts().table);
  const table = await read;
  return { http, store, table, saveAll: TestBed.inject(SaveAll) };
}

describe("unsaved rows and takes", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("are counted, and listed in the table's order with a row's edits before its take", async () => {
    const { store } = await setUp();
    expect(store.unsavedCount()).toBe(0);
    store.setDraft("g/facts/pie", { text: "Пиріжок" });
    store.setTake("g/facts/flag", take());
    store.setDraft("g/facts/flag", { text: "Прапор острова" });
    expect(store.unsavedCount()).toBe(3);
    expect(store.unsavedItems().map((u) => `${u.row}:${u.kind}`)).toEqual(["flag:row", "flag:take", "pie:row"]);
    store.setDraft("g/facts/pie", null);
    expect(store.unsavedCount()).toBe(2);
  });
});

describe("splitId", () => {
  it("keeps a row key with a slash whole", () => {
    expect(splitId("g/facts/a/b")).toEqual({ game: "g", collection: "facts", row: "a/b" });
  });
});

describe("Зберегти все", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("saves each row's changed columns and each take in turn, then forgets them and tells the lists", async () => {
    const { http, store, table, saveAll } = await setUp();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    store.setTake("g/facts/flag", take());
    store.setDraft("g/facts/+", { id: "bread", text: "Хліб", age: "3" });
    const writes = store.writes();
    const run = saveAll.run();
    await tick();
    expect(saveAll.items().map((i) => `${i.label}:${i.kind}:${i.status}`)).toEqual([
      "Прапор:row:saving",
      "Прапор:take:waiting",
      "Новий рядок:row:waiting",
    ]);

    const put = http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(put.request.method).toBe("PUT");
    expect(put.request.body).toEqual({ values: { text: "Прапор острова" }, original: { text: "Прапор" } });
    put.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор острова", age: "3" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await tick();

    const rec = http.expectOne("/api/games/g/collections/facts/recordings/flag");
    expect(rec.request.method).toBe("PUT");
    expect(rec.request.body).toBeInstanceOf(Blob);
    rec.flush({ asset: { id: "flag", path: "assets/voice/flag.wav" }, ref: REF, changed: true, edits: EDITS });
    await tick();

    const post = http.expectOne("/api/games/g/collections/facts/rows");
    expect(post.request.method).toBe("POST");
    expect(post.request.body).toEqual({ values: { id: "bread", text: "Хліб", age: "3" } });
    post.flush({
      row: { key: "bread", values: { id: "bread", text: "Хліб", age: "3" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await run;

    expect(saveAll.saved()).toBe(3);
    expect(saveAll.failed()).toBe(0);
    expect(store.unsavedCount()).toBe(0);
    expect(table.rows.map((r) => r.values["text"])).toEqual(["Прапор острова", "Сонце", "Пиріг", "Хліб"]);
    expect(table.registries["data/voice.json"]["flag"]).toBe("assets/voice/flag.wav");
    expect(store.edits()?.pending).toBe(true);
    expect(store.writes()).toBe(writes + 1);
  });

  it("goes on past a refused row and keeps it unsaved, with the server's words", async () => {
    const { http, store, saveAll } = await setUp();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    store.setDraft("g/facts/sun", { id: "sun", text: "Сонце вранці", age: "4" });
    const run = saveAll.run();
    await tick();
    http
      .expectOne("/api/games/g/collections/facts/rows/flag")
      .flush({ error: "Хтось уже змінив цей рядок." }, { status: 409, statusText: "Conflict" });
    await tick();
    http.expectOne("/api/games/g/collections/facts/rows/sun").flush({
      row: { key: "sun", values: { id: "sun", text: "Сонце вранці", age: "4" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await run;
    expect(saveAll.items().map((i) => [i.row, i.status, i.message])).toEqual([
      ["flag", "failed", "Хтось уже змінив цей рядок."],
      ["sun", "saved", ""],
    ]);
    expect(saveAll.stopped()).toBe("");
    expect(store.unsavedItems().map((u) => u.row)).toEqual(["flag"]);
  });

  it("stops when the connection is lost, since the rest would fail the same way", async () => {
    const { http, store, saveAll } = await setUp();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    store.setDraft("g/facts/sun", { id: "sun", text: "Сонце вранці", age: "4" });
    const run = saveAll.run();
    await tick();
    http.expectOne("/api/games/g/collections/facts/rows/flag").error(new ProgressEvent("error"));
    await run;
    expect(saveAll.items().map((i) => i.status)).toEqual(["failed", "waiting"]);
    expect(saveAll.stopped()).toContain("Немає зв’язку з сервером");
    expect(saveAll.running()).toBe(false);
    expect(store.unsavedCount()).toBe(2);
  });

  it("names a value the server would refuse without sending it", async () => {
    const { store, saveAll } = await setUp();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор", age: "1,5" });
    await saveAll.run();
    expect(saveAll.items()[0].status).toBe("failed");
    expect(saveAll.items()[0].message).toMatch(/^Вік: /);
    expect(store.unsavedCount()).toBe(1);
  });

  it("sends only what the person changed when the table was read again with someone else's change to the row", async () => {
    const { http, store, table, saveAll } = await setUp();
    // The edit started from the row as it was; the age is someone else's save, read since.
    store.setDraft(
      "g/facts/flag",
      { id: "flag", text: "Прапор острова", age: "3" },
      { id: "flag", text: "Прапор", age: "3" },
    );
    table.rows[0] = { key: "flag", values: { id: "flag", text: "Прапор", age: "7" } };
    const run = saveAll.run();
    await tick();
    const put = http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(put.request.body).toEqual({ values: { text: "Прапор острова" }, original: { text: "Прапор" } });
    put.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор острова", age: "7" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await run;
    expect(table.rows[0].values["age"]).toBe("7");
    expect(store.draftOrigin("g/facts/flag")).toBeUndefined();
  });

  it("sends a field both changed with the value the person started from, for the server to refuse", async () => {
    const { http, store, table, saveAll } = await setUp();
    store.setDraft(
      "g/facts/flag",
      { id: "flag", text: "Мій текст", age: "3" },
      { id: "flag", text: "Прапор", age: "3" },
    );
    table.rows[0] = { key: "flag", values: { id: "flag", text: "Чужий текст", age: "3" } };
    const run = saveAll.run();
    await tick();
    const put = http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(put.request.body).toEqual({ values: { text: "Мій текст" }, original: { text: "Прапор" } });
    put.flush({ error: "Цей рядок щойно змінив хтось інший." }, { status: 409, statusText: "Conflict" });
    await run;
    expect(store.draft("g/facts/flag")).toEqual({ id: "flag", text: "Мій текст", age: "3" });
  });

  it("drops a draft that matches the saved row, with no request", async () => {
    const { store, saveAll } = await setUp();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор", age: "3" });
    await saveAll.run();
    expect(saveAll.saved()).toBe(1);
    expect(store.unsavedCount()).toBe(0);
  });
});
