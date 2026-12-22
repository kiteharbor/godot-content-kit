import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { EditorStore } from "../core/editor-store";
import { facts, setUpTable } from "../pages/testing";
import { FreshNote, TICK_MS } from "./fresh-note";

const MIN = 60_000;
const NOON = new Date(2026, 10, 11, 12, 0, 0).getTime();
const PENDING = { branch: "content/edits", exists: true, pending: true, pr: null };
const NEWER = "b".repeat(40);
const tick = () => new Promise((r) => setTimeout(r));

/** The note over a table read at noon, with the clock at `minutes` past it. */
async function open(minutes = 0) {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOON + minutes * MIN);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const { context, toasts } = setUpTable();
  context.readAt.set(NOON);
  const fixture = TestBed.createComponent(FreshNote);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);
  /** The clock moves on, and the note's timer with it. */
  const pass = async (more: number) => {
    vi.advanceTimersByTime(more * MIN);
    await fixture.whenStable();
  };
  /** The person comes back to the tab. */
  const comeBack = async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await fixture.whenStable();
  };
  const button = () => el.querySelector<HTMLButtonElement>("button");
  return { context, toasts, fixture, el, http, pass, comeBack, button };
}

describe("the note of how fresh the table is", () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows nothing until the table's time is known", async () => {
    const { context, fixture, el } = await open();
    context.readAt.set(null);
    await fixture.whenStable();
    expect(el.textContent?.trim()).toBe("");
  });

  it("says quietly when the table was read, with no button, while that is under 5 minutes ago", async () => {
    const { el, pass, button } = await open();
    expect(el.querySelector("p.ce-fresh")?.textContent).toBe("Дані завантажено о 12:00.");
    expect(button()).toBeNull();
    await pass(4);
    expect(el.querySelector(".wb-notice")).toBeNull();
  });

  it("stands out after 5 minutes with a plain Оновити, and makes it the main button after 10", async () => {
    const { el, pass, button } = await open();
    await pass(5);
    const notice = el.querySelector(".wb-notice.ce-fresh")!;
    expect(notice.getAttribute("data-kind")).toBe("warn");
    expect(notice.textContent).toContain(
      "Дані завантажено о 12:00, це 5 хв тому. Перед правками оновіть: хтось міг уже щось змінити.",
    );
    expect(button()!.textContent).toContain("Оновити");
    expect(button()!.classList.contains("wb-btn--primary")).toBe(false);
    await pass(5);
    expect(el.textContent).toContain("це 10 хв тому");
    expect(button()!.classList.contains("wb-btn--primary")).toBe(true);
  });

  it("counts the minutes once a minute, and stops when it leaves the page", async () => {
    const { fixture } = await open();
    expect(TICK_MS).toBe(MIN);
    expect(vi.getTimerCount()).toBe(1);
    fixture.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads the table again on Оновити and is quiet again, with the new time", async () => {
    const { context, el, http, fixture, button } = await open(12);
    const store = TestBed.inject(EditorStore);
    const writes = store.writes();
    button()!.click();
    await fixture.whenStable();
    expect(button()!.disabled).toBe(true);
    expect(button()!.textContent).toContain("Оновлюю…");
    http.expectOne("/api/me").flush({ name: "Dev", email: "dev@test", games: ["g"] });
    await tick();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    const fresh = facts().table;
    fresh.rows[0].values["text"] = "Прапор острова";
    http.expectOne("/api/games/g/collections/facts").flush(fresh);
    await tick();
    await fixture.whenStable();
    expect(context.table()!.rows[0].values["text"]).toBe("Прапор острова");
    expect(context.readAt()).toBe(NOON + 12 * MIN);
    // An open row takes the saved values, the list draws again.
    expect(store.writes()).toBe(writes + 1);
    expect(el.querySelector(".wb-notice")).toBeNull();
    expect(el.querySelector("p.ce-fresh")?.textContent).toBe("Дані завантажено о 12:12.");
  });

  it("keeps the table and says why when the read fails", async () => {
    const { context, toasts, http, fixture, button } = await open(6);
    const table = context.table();
    TestBed.inject(EditorStore).me.set({ name: "Dev", email: "dev@test", games: ["g"] });
    button()!.click();
    await tick();
    http.expectOne("/api/games/g").flush({ error: "Немає зв’язку." }, { status: 502, statusText: "Bad Gateway" });
    await tick();
    await fixture.whenStable();
    expect(toasts.error).toHaveBeenCalledWith("Немає зв’язку.");
    expect(context.table()).toBe(table);
    expect(context.reloading()).toBe(false);
    expect(button()!.disabled).toBe(false);
  });
});

describe("coming back to the tab", () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("asks nothing while the table is under a minute old", async () => {
    const { comeBack, el } = await open();
    vi.setSystemTime(NOON + 59_000);
    await comeBack();
    expect(el.querySelector(".wb-notice")).toBeNull();
  });

  it("asks the game once and says at once that someone saved after the table was read", async () => {
    const { context, el, http, fixture, comeBack, button } = await open(2);
    await comeBack();
    await comeBack();
    http.expectOne("/api/games/g").flush({ ...facts().game, ref: NEWER, edits: PENDING });
    await tick();
    await fixture.whenStable();
    expect(context.moved()).toBe(true);
    const notice = el.querySelector(".wb-notice.ce-fresh")!;
    expect(notice.textContent).toContain("Після 12:00 хтось зберіг зміни. Оновіть, перш ніж правити.");
    expect(button()!.classList.contains("wb-btn--primary")).toBe(true);
    // Known now: coming back again asks nothing more.
    await comeBack();
  });

  it("says the same when the edits the table came from were published meanwhile", async () => {
    const { context, el, http, fixture, comeBack } = await open(2);
    Object.assign(context.table()!, { source: "content/edits", edits: PENDING });
    await comeBack();
    http.expectOne("/api/games/g").flush({ ...facts().game, ref: NEWER });
    await tick();
    await fixture.whenStable();
    expect(el.textContent).toContain("Після 12:00 хтось зберіг зміни.");
  });

  it("stays quiet when nothing moved, when the newest save is this page's own, and when the check fails", async () => {
    const { context, el, http, fixture, comeBack } = await open(2);
    const store = TestBed.inject(EditorStore);
    await comeBack();
    http.expectOne("/api/games/g").flush({ ...facts().game, edits: PENDING });
    await tick();
    // A save in another table of the game moved the game on: not someone else's.
    store.afterWrite("g", facts().table, { ref: NEWER, changed: true, edits: PENDING }, "sun");
    await comeBack();
    http.expectOne("/api/games/g").flush({ ...facts().game, ref: NEWER, edits: PENDING });
    await tick();
    await comeBack();
    http.expectOne("/api/games/g").flush({ error: "Не вдалося." }, { status: 502, statusText: "Bad Gateway" });
    await tick();
    await fixture.whenStable();
    expect(context.moved()).toBe(false);
    expect(el.querySelector(".wb-notice")).toBeNull();
    expect(el.querySelector("p.ce-fresh")?.textContent).toBe("Дані завантажено о 12:00.");
  });

  it("counts the minutes afresh, since a hidden tab's timer may have slept", async () => {
    const { el, http, comeBack } = await open();
    vi.setSystemTime(NOON + 7 * MIN);
    await comeBack();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    expect(el.querySelector(".wb-notice")?.textContent).toContain("це 7 хв тому");
  });
});
