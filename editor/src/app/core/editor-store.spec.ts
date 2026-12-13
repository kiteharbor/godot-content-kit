import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { facts } from "../pages/testing";
import { EditorStore } from "./editor-store";
import type { Changes, RowChange } from "./models";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const NEXT = "c".repeat(40);
const EDITS = {
  branch: "content/edits",
  exists: true,
  pending: true,
  pr: { number: 7, url: "https://github.com/o/r/pull/7" },
};
const tick = () => new Promise((r) => setTimeout(r));

const row = (key: string, kind: RowChange["kind"] = "changed"): RowChange => ({
  key,
  kind,
  label: key,
  authors: [],
  date: null,
  fields: [],
});
const changes = (rows: RowChange[], more: Partial<Changes> = {}): Changes => ({
  base: BASE,
  head: HEAD,
  edits: EDITS,
  collections: [{ id: "facts", title: "Факти", rows }],
  other: [],
  more: false,
  ...more,
});

function setUp() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const store = TestBed.inject(EditorStore);
  const http = TestBed.inject(HttpTestingController);
  /** Answers the one read of the changes that is under way. */
  const answer = async (body: Changes) => {
    http.expectOne("/api/games/g/changes").flush(body);
    await tick();
  };
  return { store, http, answer };
}

describe("the store's pending changes", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("knows nothing until they are read: no count, no marks, not fresh", () => {
    const { store } = setUp();
    expect(store.changesCount("g")).toBeNull();
    expect(store.changesFresh("g")).toBe(false);
    expect(store.nothingWaits("g")).toBe(false);
    expect(store.waitingRows("g", "facts").size).toBe(0);
  });

  it("reads them once for everyone who asks, and keeps the count and the rows that wait", async () => {
    const { store, answer } = setUp();
    const first = store.changes("g");
    expect(store.changes("g")).toBe(first);
    await answer(changes([row("flag"), row("pie", "added")]));
    expect((await first).head).toBe(HEAD);
    expect(store.changes("g")).toBe(first);
    expect(store.changesCount("g")).toEqual({ rows: 2, more: false });
    expect(store.changesFresh("g")).toBe(true);
    expect([...store.waitingRows("g", "facts")]).toEqual(["flag", "pie"]);
    expect(store.waitingRows("g", "other").size).toBe(0);
  });

  it("takes the pending edits from the answer for the open game's banner", async () => {
    const { store, http, answer } = setUp();
    const game = store.game("g");
    http.expectOne("/api/games/g").flush(facts().game);
    await game;
    expect(store.edits()?.pending).toBe(false);
    void store.changes("g");
    await answer(changes([row("flag")]));
    expect(store.edits()).toEqual(EDITS);
  });

  it("marks a row this page wrote at once, and reads again only when asked", async () => {
    const { store, answer } = setUp();
    void store.changes("g");
    await answer(changes([row("flag")]));
    const seq = store.changesSeq("g");
    const { table } = facts();
    store.afterWrite("g", table, { ref: NEXT, changed: true, edits: EDITS }, "sun");
    expect([...store.waitingRows("g", "facts")]).toEqual(["flag", "sun"]);
    expect(store.changesFresh("g")).toBe(false);
    expect(store.changesSeq("g")).toBe(seq + 1);
    // The last count stays until the next read; the write itself asks for nothing (verify() checks).
    expect(store.changesCount("g")).toEqual({ rows: 1, more: false });
    expect(store.madeHere("g", NEXT)).toBe(true);

    void store.changes("g");
    await answer(changes([row("flag"), row("sun")], { head: NEXT }));
    expect(store.changesFresh("g")).toBe(true);
    expect(store.changesCount("g")).toEqual({ rows: 2, more: false });
  });

  it("drops its own mark once a fresh answer says the row no longer differs", async () => {
    const { store, answer } = setUp();
    store.afterWrite("g", facts().table, { ref: NEXT, changed: true, edits: EDITS }, "sun");
    expect([...store.waitingRows("g", "facts")]).toEqual(["sun"]);
    void store.changes("g");
    await answer(changes([]));
    expect(store.waitingRows("g", "facts").size).toBe(0);
    expect(store.nothingWaits("g")).toBe(true);
  });

  it("tells every kept table of the game that edits wait after a save in one, so the banner stays when another opens", async () => {
    const { store, http } = setUp();
    const game = store.game("g");
    http.expectOne("/api/games/g").flush(facts().game);
    await game;
    const first = store.table("g", "facts");
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    const table = await first;
    const second = store.table("g", "regions");
    const regions = facts().table;
    regions.collection = { ...regions.collection, id: "regions" };
    http.expectOne("/api/games/g/collections/regions").flush(regions);
    await second;
    expect(store.edits()?.pending).toBe(false);
    store.afterWrite("g", table, { ref: NEXT, changed: true, edits: EDITS }, "sun");
    // Opened again from the store's copy, read before anything waited.
    expect((await store.table("g", "regions")).edits).toEqual(EDITS);
    expect(store.edits()).toEqual(EDITS);
    expect((await store.game("g")).edits).toEqual(EDITS);
  });

  it("leaves a write that changed nothing alone", () => {
    const { store } = setUp();
    store.afterWrite("g", facts().table, { ref: HEAD, changed: false, edits: EDITS }, "sun");
    expect(store.waitingRows("g", "facts").size).toBe(0);
    expect(store.changesSeq("g")).toBe(0);
    expect(store.madeHere("g", HEAD)).toBe(false);
  });

  it("does not keep an answer that a write overtook: it may miss that write", async () => {
    const { store, http, answer } = setUp();
    const late = store.changes("g");
    store.afterWrite("g", facts().table, { ref: NEXT, changed: true, edits: EDITS }, "sun");
    http.expectOne("/api/games/g/changes").flush(changes([row("flag")]));
    expect((await late).collections[0].rows.map((r) => r.key)).toEqual(["flag"]);
    expect(store.changesCount("g")).toBeNull();
    expect(store.changesFresh("g")).toBe(false);
    expect([...store.waitingRows("g", "facts")]).toEqual(["sun"]);
    void store.changes("g");
    await answer(changes([row("flag"), row("sun")]));
    expect(store.changesFresh("g")).toBe(true);
  });

  it("shows no count and no marks after a read that failed, and reads again next time", async () => {
    const { store, http, answer } = setUp();
    const failed = store.changes("g");
    http.expectOne("/api/games/g/changes").flush({ error: "Не вдалося." }, { status: 502, statusText: "Bad Gateway" });
    await expect(failed).rejects.toThrow("Не вдалося.");
    expect(store.changesCount("g")).toBeNull();
    expect(store.waitingRows("g", "facts").size).toBe(0);
    void store.changes("g");
    await answer(changes([row("flag")]));
    expect(store.changesCount("g")?.rows).toBe(1);
  });

  it("says nothing waits only for a fresh answer with no rows, no other files and nothing left out", async () => {
    const { store, answer } = setUp();
    void store.changes("g");
    await answer(changes([], { other: ["editions/a/data/voice-review.csv"] }));
    expect(store.nothingWaits("g")).toBe(false);
    store.forgetChanges("g");
    void store.changes("g");
    await answer(changes([], { more: true }));
    expect(store.nothingWaits("g")).toBe(false);
    expect(store.changesCount("g")).toEqual({ rows: 0, more: true });
    store.forgetChanges("g");
    void store.changes("g");
    await answer(changes([]));
    expect(store.nothingWaits("g")).toBe(true);
    // Old again: it may no longer be true.
    store.forgetChanges("g");
    expect(store.nothingWaits("g")).toBe(false);
  });

  it("counts a table read again as a reason to read the changes again", async () => {
    const { store, answer } = setUp();
    void store.changes("g");
    await answer(changes([row("flag")]));
    store.forgetTable("g", "facts");
    expect(store.changesFresh("g")).toBe(false);
    expect([...store.waitingRows("g", "facts")]).toEqual(["flag"]);
  });

  it("after a publish forgets the game's tables and knows that nothing waits, without asking", async () => {
    const { store, http, answer } = setUp();
    const game = store.game("g");
    http.expectOne("/api/games/g").flush({ ...facts().game, edits: EDITS });
    await game;
    const read = store.table("g", "facts");
    http.expectOne("/api/games/g/collections/facts").flush({ ...facts().table, edits: EDITS });
    await read;
    void store.changes("g");
    await answer(changes([row("flag")]));

    const none = { branch: "content/edits", exists: false, pending: false, pr: null };
    const now = store.published("g", { published: true, edits: none, ref: NEXT });
    expect(now).toEqual({ base: NEXT, head: NEXT, edits: none, collections: [], other: [], more: false });
    expect(store.edits()).toEqual(none);
    expect(store.cachedTable("g", "facts")).toBeUndefined();
    expect(store.tableRead("g", "facts")).toBeUndefined();
    expect(store.nothingWaits("g")).toBe(true);
    expect(await store.changes("g")).toBe(now);
  });

  it("after a row is put back reads its table again next time, and the changes too", async () => {
    const { store, http, answer } = setUp();
    const read = store.table("g", "facts");
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    await read;
    void store.changes("g");
    await answer(changes([row("flag")]));
    store.reverted("g", "facts", { ref: NEXT, changed: true, edits: EDITS });
    expect(store.cachedTable("g", "facts")).toBeUndefined();
    expect(store.changesFresh("g")).toBe(false);
    expect(store.madeHere("g", NEXT)).toBe(true);
  });
});

describe("the store's look at the game as it is now", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("asks the server past its own copy, which keeps all but the pending edits it now hears of", async () => {
    const { store, http } = setUp();
    const first = store.game("g");
    http.expectOne("/api/games/g").flush(facts().game);
    const kept = await first;
    const now = store.gameNow("g");
    http.expectOne("/api/games/g").flush({ ...facts().game, title: "Інша", ref: NEXT, edits: EDITS });
    expect((await now).ref).toBe(NEXT);
    expect(await store.game("g")).toBe(kept);
    expect([kept.title, kept.ref]).toEqual(["Гра", BASE]);
    // Someone's first save meanwhile: the banner of the open game shows at once.
    expect(kept.edits).toEqual(EDITS);
    expect(store.edits()).toEqual(EDITS);
  });

  it("counts someone else's newest commit as a reason to read the changes again, its own or a known one not", async () => {
    const { store, http, answer } = setUp();
    void store.changes("g");
    await answer(changes([row("flag")]));
    const look = async (ref: string) => {
      const now = store.gameNow("g");
      http.expectOne("/api/games/g").flush({ ...facts().game, ref, edits: EDITS });
      await now;
    };
    await look(HEAD);
    expect(store.changesFresh("g")).toBe(true);
    await look(NEXT);
    expect(store.changesFresh("g")).toBe(false);

    void store.changes("g");
    await answer(changes([row("flag")], { head: NEXT }));
    const own = "d".repeat(40);
    store.afterWrite("g", facts().table, { ref: own, changed: true, edits: EDITS }, "sun");
    const seq = store.changesSeq("g");
    await look(own);
    expect(store.changesSeq("g")).toBe(seq);
  });
});

describe("when the store read a table", () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.useRealTimers();
  });

  it("learns from its own save that someone else saved in between: the save stands on a commit it never read or made", async () => {
    const { store, http } = setUp();
    const read = store.table("g", "facts");
    http.expectOne("/api/games/g/collections/facts").flush({ ...facts().table, ref: BASE });
    const table = await read;
    const moves = store.tableMoves();
    // A first save stands on the commit the table was read at: nobody in between.
    store.afterWrite("g", table, { ref: HEAD, changed: true, edits: EDITS, parent: BASE }, "flag");
    expect(store.tableRead("g", "facts")?.moved).toBe(false);
    // The next one stands on the page's own save: still nobody.
    store.afterWrite("g", table, { ref: NEXT, changed: true, edits: EDITS, parent: HEAD }, "flag");
    expect([store.tableRead("g", "facts")?.moved, store.tableMoves()]).toEqual([false, moves]);
    // This one stands on a commit of someone else: the table here is older than the game.
    store.afterWrite("g", table, { ref: "e".repeat(40), changed: true, edits: EDITS, parent: "d".repeat(40) }, "flag");
    expect(store.tableRead("g", "facts")?.moved).toBe(true);
    expect(store.tableMoves()).toBe(moves + 1);
  });

  it("keeps the time with the table, and what was found out since, until the table is read again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 12, 0, 0));
    const { store, http } = setUp();
    expect(store.tableRead("g", "facts")).toBeUndefined();
    const read = store.table("g", "facts");
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    await read;
    expect(store.tableRead("g", "facts")).toEqual({ at: new Date(2026, 10, 11, 12, 0, 0).getTime(), moved: false });
    vi.setSystemTime(new Date(2026, 10, 11, 12, 7, 0));
    await store.table("g", "facts");
    expect(store.tableRead("g", "facts")?.at).toBe(new Date(2026, 10, 11, 12, 0, 0).getTime());
    store.tableMoved("g", "facts");
    expect(store.tableRead("g", "facts")?.moved).toBe(true);
    store.forgetTable("g", "facts");
    expect(store.tableRead("g", "facts")).toBeUndefined();
  });
});
