import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { EditorStore } from "../core/editor-store";
import { CollectionContext } from "./collection-context";
import { facts } from "./testing";

const NOON = new Date(2026, 10, 11, 12, 0, 0).getTime();
const MIN = 60_000;
const tick = () => new Promise((r) => setTimeout(r));

function setUp() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOON);
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), CollectionContext] });
  const http = TestBed.inject(HttpTestingController);
  const store = TestBed.inject(EditorStore);
  store.me.set({ name: "Dev", email: "dev@test", games: ["g"] });
  const context = TestBed.inject(CollectionContext);
  /** Opens the table, answering what the server is asked for (nothing for a table the store has). */
  const load = async (asked = true) => {
    const loading = context.load("g", "facts");
    await tick();
    if (asked) {
      http.expectOne("/api/games/g").flush(facts().game);
      await tick();
      http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    }
    await loading;
  };
  return { http, store, context, load };
}

describe("the open table's time", () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.useRealTimers();
  });

  it("is when the server was asked, also when the table is opened again from the store's copy", async () => {
    const { context, load } = setUp();
    expect(context.readAt()).toBeNull();
    await load();
    expect(context.readAt()).toBe(NOON);
    vi.setSystemTime(NOON + 20 * MIN);
    await load(false);
    expect(context.readAt()).toBe(NOON);
  });

  it("reads once when asked again while it reads: the second asker waits for the same table", async () => {
    const { context, http } = setUp();
    const loading = context.load("g", "facts");
    await tick();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    await loading;
    const table = context.table();
    const first = context.reload();
    const second = context.reload();
    expect(second).toBe(first);
    await tick();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    await second;
    expect(context.table()).not.toBe(table);
    expect(context.reloading()).toBe(false);
  });

  it("moves on when the table is read again, and what was found out about the old one goes", async () => {
    const { context, store, http } = setUp();
    const loading = context.load("g", "facts");
    await tick();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    await loading;
    store.tableMoved("g", "facts");
    await context.load("g", "facts");
    expect(context.moved()).toBe(true);

    vi.setSystemTime(NOON + 8 * MIN);
    const table = context.table();
    const version = context.version();
    const reloading = context.reload();
    expect(context.reloading()).toBe(true);
    // The page keeps the table it has until the new one is here.
    expect(context.table()).toBe(table);
    await tick();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    http.expectOne("/api/games/g/collections/facts").flush(facts().table);
    await reloading;
    expect(context.reloading()).toBe(false);
    expect(context.table()).not.toBe(table);
    expect(context.readAt()).toBe(NOON + 8 * MIN);
    expect(context.moved()).toBe(false);
    expect(context.version()).toBe(version + 1);
  });
});
