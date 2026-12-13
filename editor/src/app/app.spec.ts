import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { vi } from "vitest";
import { App, CHANGES_DELAY_MS } from "./app";
import { EditorStore } from "./core/editor-store";
import { setLang } from "./core/i18n";
import type { Changes, RowChange } from "./core/models";
import { Toasts } from "./core/toasts";
import { facts } from "./pages/testing";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const PENDING = {
  branch: "content/edits",
  exists: true,
  pending: true,
  pr: { number: 7, url: "https://github.com/o/r/pull/7" },
};
const tick = () => new Promise((r) => setTimeout(r));

const row = (key: string): RowChange => ({ key, kind: "changed", label: key, authors: [], date: null, fields: [] });
const changes = (keys: string[], more: Partial<Changes> = {}): Changes => ({
  base: BASE,
  head: HEAD,
  edits: PENDING,
  collections: [{ id: "facts", title: "Факти", rows: keys.map(row) }],
  other: [],
  more: false,
  ...more,
});

@Component({ template: "" })
class Blank {}

/** The frame with game "g" open; `pending`: saved edits wait for the owner. */
async function open(pending = true) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: "**", component: Blank }]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: Toasts, useValue: { ok: vi.fn(), error: vi.fn() } },
    ],
  });
  const store = TestBed.inject(EditorStore);
  const http = TestBed.inject(HttpTestingController);
  const { game, table } = facts();
  store.openGame.set(game);
  store.edits.set(pending ? PENDING : game.edits);
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  await tick();
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await tick();
    await fixture.whenStable();
  };
  /** Answers the read of the changes that is under way. */
  const answer = async (body: Changes) => {
    http.expectOne("/api/games/g/changes").flush(body);
    await settle();
  };
  return {
    store,
    http,
    fixture,
    el,
    table,
    settle,
    answer,
    banner: () => el.querySelector<HTMLElement>(".ce-pending"),
  };
}

describe("the banner about saved edits the game does not have yet", () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.useRealTimers();
    setLang("uk");
  });

  it("is not there, and reads nothing, while no edits wait", async () => {
    const { banner } = await open(false);
    expect(banner()).toBeNull();
  });

  it("says in plain words that the saved edits wait for the owner, with a way to their list and no way to GitHub", async () => {
    const { banner, answer, fixture } = await open();
    const b = banner()!;
    expect(b.getAttribute("role")).toBe("status");
    expect(b.querySelector("p")?.textContent?.trim()).toBe(
      "Збережено, але в грі цього ще немає: зміни чекають, поки адміністратор їх схвалить. Їх уже бачать усі, хто працює в редакторі.",
    );
    const link = b.querySelector<HTMLAnchorElement>("a.wb-btn")!;
    expect(link.textContent?.trim()).toBe("Що змінено");
    expect(link.getAttribute("href")).toBe("/g/~changes");
    expect(b.querySelectorAll("a").length).toBe(1);
    expect(b.textContent).not.toMatch(/GitHub|github/);
    await answer(changes(["flag", "sun"]));
    setLang("en");
    await fixture.whenStable();
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("What changed (2)");
  });

  it("reads the game's changes when it shows and puts how many rows wait on its button", async () => {
    const { banner, answer } = await open();
    await answer(changes(["flag", "sun", "pie"]));
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено (3)");
  });

  it("says there are more when the list leaves some out", async () => {
    const { banner, answer } = await open();
    await answer(changes(["flag", "sun"], { more: true }));
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено (2+)");
  });

  it("goes once the changes are read and there are none, though the edits still wait for review", async () => {
    const { banner, answer, store } = await open();
    await answer(changes([]));
    expect(store.edits()?.pending).toBe(true);
    expect(banner()).toBeNull();
  });

  it("stays, with no number, when only files that belong to no row changed", async () => {
    const { banner, answer } = await open();
    await answer(changes([], { other: ["editions/a/data/voice-review.csv"] }));
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено");
  });

  it("shows no count when the changes cannot be read, and nothing else breaks", async () => {
    const { banner, http, settle } = await open();
    http.expectOne("/api/games/g/changes").flush({ error: "Не вдалося." }, { status: 502, statusText: "Bad Gateway" });
    await settle();
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено");
  });

  it("reads the changes again a moment after the last of a run of saves, once", async () => {
    const { banner, answer, store, table, fixture, http } = await open();
    await answer(changes(["flag"]));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    store.afterWrite("g", table, { ref: "c".repeat(40), changed: true, edits: PENDING }, "sun");
    fixture.detectChanges();
    vi.advanceTimersByTime(CHANGES_DELAY_MS - 100);
    store.afterWrite("g", table, { ref: "d".repeat(40), changed: true, edits: PENDING }, "pie");
    fixture.detectChanges();
    vi.advanceTimersByTime(CHANGES_DELAY_MS - 100);
    http.expectNone("/api/games/g/changes");
    // The last count stays on the button meanwhile.
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено (1)");
    vi.advanceTimersByTime(100);
    vi.useRealTimers();
    await answer(changes(["flag", "sun", "pie"]));
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено (3)");
  });

  it("shows again at once, with no number yet, after a save where nothing waited", async () => {
    const { banner, answer, store, table, fixture } = await open();
    await answer(changes([]));
    expect(banner()).toBeNull();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    store.afterWrite("g", table, { ref: "c".repeat(40), changed: true, edits: { ...PENDING } }, "sun");
    fixture.detectChanges();
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено");
    vi.advanceTimersByTime(CHANGES_DELAY_MS);
    vi.useRealTimers();
    await answer(changes(["sun"]));
    expect(banner()!.querySelector("a")?.textContent?.trim()).toBe("Що змінено (1)");
  });

  it("is not on the page that lists the changes, which says the same", async () => {
    const { banner, answer, fixture } = await open();
    await answer(changes(["flag"]));
    const router = TestBed.inject(Router);
    await router.navigateByUrl("/g/~changes");
    await fixture.whenStable();
    expect(banner()).toBeNull();
    await router.navigateByUrl("/g/facts");
    await fixture.whenStable();
    expect(banner()).not.toBeNull();
  });
});
