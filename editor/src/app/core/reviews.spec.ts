import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { facts, setUpTable } from "../pages/testing";
import { EditorStore } from "./editor-store";
import type { Review, Table } from "./models";
import { Reviews, SEND_AT, UNSENT_KEY } from "./reviews";

const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
const REF = "c".repeat(40);
const BATCH = "/api/games/g/collections/facts/reviews";
const tick = () => new Promise((r) => setTimeout(r));
const R = (verdict: string, note = ""): Review => ({ verdict, note, reference: "", reply: "" });
const answer = (
  reviews: Record<string, Review | null>,
  missing: string[] = [],
  refused: Record<string, string> = {},
) => ({ reviews, missing, refused, ref: REF, changed: true, edits: EDITS });
const stored = () => JSON.parse(localStorage.getItem(UNSENT_KEY) ?? "{}");

/** The table of facts read by the signed-in person `email`, as the page has it after opening it. */
async function setUp(email = "ira@example.test", reviews: Record<string, Review> = {}) {
  const { toasts } = setUpTable();
  const http = TestBed.inject(HttpTestingController);
  const store = TestBed.inject(EditorStore);
  store.me.set({ name: "Іра", email, games: ["g"] });
  const read = store.table("g", "facts");
  http.expectOne("/api/games/g/collections/facts").flush({ ...facts().table, reviews });
  const table = await read;
  const service = TestBed.inject(Reviews);
  service.applyUnsent("g", table);
  return { http, store, table, reviews: service, toasts };
}

/** A new page: the app made again, the device's storage kept. */
async function reload(email?: string, reviews?: Record<string, Review>) {
  TestBed.inject(HttpTestingController).verify();
  TestBed.resetTestingModule();
  return setUp(email, reviews);
}

describe("marks kept on the device and sent together", () => {
  beforeEach(() => localStorage.removeItem(UNSENT_KEY));
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    localStorage.removeItem(UNSENT_KEY);
  });

  it("show at once and are counted, kept on the device, and sent in one request when asked", async () => {
    const { http, table, reviews } = await setUp();
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    void reviews.mark("g", table, "pie", { verdict: "wrong" });
    void reviews.mark("g", table, "pie", { note: "Повільно" });
    expect(table.reviews).toEqual({ flag: R("ok"), pie: R("wrong", "Повільно") });
    expect(reviews.unsent()).toBe(2);
    expect(reviews.unsentIn("g", "facts")).toBe(2);
    expect(stored()["ira@example.test"]["g/facts"].pie.changes).toEqual({ verdict: "wrong", note: "Повільно" });

    const sent = reviews.send();
    await tick();
    const req = http.expectOne(BATCH);
    expect(req.request.method).toBe("PUT");
    expect(req.request.body).toEqual({
      lines: { flag: { verdict: "ok" }, pie: { verdict: "wrong", note: "Повільно" } },
    });
    expect(reviews.sending()).toBe(true);
    req.flush(answer({ flag: R("ok"), pie: R("wrong", "Повільно") }));
    await sent;
    expect(reviews.unsent()).toBe(0);
    expect(reviews.sending()).toBe(false);
    expect(localStorage.getItem(UNSENT_KEY), "nothing left to keep").toBeNull();
    expect(table.ref).toBe(REF);
    expect(table.reviews).toEqual({ flag: R("ok"), pie: R("wrong", "Повільно") });
  });

  it("wait for nothing when a line is marked back to what the server has", async () => {
    const { table, reviews } = await setUp(undefined, { flag: R("ok") });
    void reviews.mark("g", table, "flag", { verdict: "wrong" });
    expect(reviews.unsent()).toBe(1);
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    expect(reviews.unsent()).toBe(0);
    expect(table.reviews?.["flag"]).toEqual(R("ok"));
  });

  it("outlive a reload for the same person, over the server's checks; another person's stay apart", async () => {
    const first = await setUp();
    void first.reviews.mark("g", first.table, "pie", { verdict: "wrong", note: "Наголос" });

    const again = await reload("ira@example.test", { flag: R("ok") });
    expect(again.reviews.unsent()).toBe(1);
    expect(again.table.reviews).toEqual({ flag: R("ok"), pie: R("wrong", "Наголос") });

    const other = await reload("oleh@example.test");
    expect(other.reviews.unsent()).toBe(0);
    expect(other.table.reviews).toEqual({});
    expect(Object.keys(stored())).toEqual(["ira@example.test"]);
  });

  it(`go by themselves when ${SEND_AT} lines wait, then every ${SEND_AT} more`, async () => {
    const { http, table, reviews } = await setUp();
    const markMany = (from: number, n: number) => {
      for (let i = from; i < from + n; i++) void reviews.mark("g", table, `line_${i}`, { verdict: "ok" });
    };
    markMany(0, SEND_AT - 1);
    await tick();
    http.expectNone(BATCH);
    markMany(SEND_AT - 1, 1);
    await tick();
    const req = http.expectOne(BATCH);
    expect(Object.keys(req.request.body.lines)).toHaveLength(SEND_AT);
    req.flush(answer(Object.fromEntries(Object.keys(req.request.body.lines).map((k) => [k, R("ok")]))));
    await tick();
    expect(reviews.unsent()).toBe(0);
    markMany(SEND_AT, SEND_AT - 1);
    await tick();
    http.expectNone(BATCH);
    markMany(2 * SEND_AT - 1, 1);
    await tick();
    http.expectOne(BATCH).flush(answer({}));
    await tick();
  });

  it("stay when the send fails, and say so; a line marked again while sent waits for the next", async () => {
    const { http, table, reviews, toasts } = await setUp();
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    let sent = reviews.send();
    await tick();
    http.expectOne(BATCH).flush({ error: "GitHub is down" }, { status: 502, statusText: "Bad Gateway" });
    await sent;
    expect(toasts.error).toHaveBeenCalledTimes(1);
    expect(reviews.unsent()).toBe(1);
    expect(table.reviews?.["flag"]).toEqual(R("ok"));

    sent = reviews.send();
    await tick();
    const req = http.expectOne(BATCH);
    void reviews.mark("g", table, "flag", { verdict: "wrong" });
    req.flush(answer({ flag: R("ok") }));
    await sent;
    expect(reviews.unsent()).toBe(1);
    expect(table.reviews?.["flag"], "the newer mark shows").toEqual(R("wrong"));
  });

  it("wait again when a line is marked back while its mark is sent, whether the send works or fails", async () => {
    const { http, table, reviews } = await setUp();
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    let sent = reviews.send();
    await tick();
    let req = http.expectOne(BATCH);
    void reviews.mark("g", table, "flag", { verdict: "" });
    expect(reviews.unsent(), "the server is about to have ok: the clear is a mark to send").toBe(1);
    req.flush(answer({ flag: R("ok") }));
    await sent;
    expect(reviews.unsent()).toBe(1);
    expect(table.reviews?.["flag"]).toBeUndefined();
    sent = reviews.send();
    await tick();
    req = http.expectOne(BATCH);
    expect(req.request.body).toEqual({ lines: { flag: { verdict: "" } } });
    req.flush(answer({ flag: null }));
    await sent;

    void reviews.mark("g", table, "pie", { verdict: "ok" });
    sent = reviews.send();
    await tick();
    req = http.expectOne(BATCH);
    void reviews.mark("g", table, "pie", { verdict: "wrong" });
    void reviews.mark("g", table, "pie", { verdict: "ok" });
    expect(reviews.unsent(), "back to what is being sent").toBe(0);
    req.flush({ error: "GitHub is down" }, { status: 502, statusText: "Bad Gateway" });
    await sent;
    expect(reviews.unsent(), "the send failed: the mark waits again").toBe(1);
    expect(stored()["ira@example.test"]["g/facts"].pie.changes).toEqual({ verdict: "ok" });
  });

  it("of another tab stay when this one marks or sends, and are counted here", async () => {
    const { http, table, reviews } = await setUp();
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    // Another tab of the same person keeps a mark of its own.
    const all = stored();
    all["ira@example.test"]["g/facts"].pie = { changes: { verdict: "wrong" }, base: { verdict: "", note: "" } };
    localStorage.setItem(UNSENT_KEY, JSON.stringify(all));
    window.dispatchEvent(new StorageEvent("storage", { key: UNSENT_KEY }));
    expect(reviews.unsent()).toBe(2);
    expect(table.reviews?.["pie"]).toEqual(R("wrong"));

    void reviews.mark("g", table, "flag", { note: "Тихо" });
    expect(Object.keys(stored()["ira@example.test"]["g/facts"]).sort()).toEqual(["flag", "pie"]);
    const sent = reviews.send();
    await tick();
    const req = http.expectOne(BATCH);
    expect(Object.keys(req.request.body.lines).sort()).toEqual(["flag", "pie"]);
    req.flush(answer({ flag: R("ok", "Тихо"), pie: R("wrong") }));
    await sent;
    expect(localStorage.getItem(UNSENT_KEY)).toBeNull();
  });

  it("a line the API will not take is dropped and said, and the others are written", async () => {
    const { http, table, reviews, toasts } = await setUp(undefined, { pie: R("ok") });
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    void reviews.mark("g", table, "pie", { note: "x".repeat(3000) });
    const sent = reviews.send();
    await tick();
    http.expectOne(BATCH).flush(answer({ flag: R("ok") }, [], { pie: "The note is too long" }));
    await sent;
    expect(reviews.unsent()).toBe(0);
    expect(table.reviews?.["flag"]).toEqual(R("ok"));
    expect(table.reviews?.["pie"], "back to the server's check").toEqual(R("ok"));
    expect(toasts.error).toHaveBeenCalledTimes(1);
  });

  it("go before a sample is saved, and a line whose row is gone is dropped", async () => {
    const { http, table, reviews } = await setUp();
    void reviews.mark("g", table, "flag", { verdict: "ok" });
    void reviews.mark("g", table, "gone", { verdict: "ok" });
    const saved = reviews.reference("g", table as Table, "pie", new Blob(["RIFF"]));
    await tick();
    http.expectOne(BATCH).flush(answer({ flag: R("ok") }, ["gone"]));
    await tick();
    const sample = http.expectOne(`${BATCH}/pie/reference`);
    expect(sample.request.method).toBe("PUT");
    sample.flush({
      key: "pie",
      review: { ...R("wrong"), reference: "voice-review/pie.wav" },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await saved;
    expect(reviews.unsent()).toBe(0);
    expect(table.reviews?.["pie"]?.reference).toBe("voice-review/pie.wav");
  });
});
