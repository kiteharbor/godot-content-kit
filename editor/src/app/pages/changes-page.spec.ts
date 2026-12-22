import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { vi } from "vitest";
import { EditorStore } from "../core/editor-store";
import { Head } from "../core/head";
import { setLang } from "../core/i18n";
import { MediaFiles } from "../core/media-files";
import type { Changes, Me } from "../core/models";
import { Toasts } from "../core/toasts";
import { ChangesPage } from "./changes-page";
import { answerConfirm, facts, stubDialogs, withStandIn } from "./testing";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const NEXT = "c".repeat(40);
const EDITS = {
  branch: "content/edits",
  exists: true,
  pending: true,
  pr: { number: 7, url: "https://github.com/o/r/pull/7" },
};
const NONE = { branch: "content/edits", exists: false, pending: false, pr: null };
const tick = () => new Promise((r) => setTimeout(r));

/**
 * Edits that wait in two tables. The facts: the flag has another text, another picture and a
 * person's take over the TTS one; the moon is new (its age empty); the pie is deleted. The regions:
 * one text. One more file belongs to no row, and the list is not whole.
 */
function waiting(): Changes {
  return {
    base: BASE,
    head: HEAD,
    edits: EDITS,
    collections: [
      {
        id: "facts",
        title: "Факти",
        i18n: { en: { title: "Facts" } },
        rows: [
          {
            key: "flag",
            kind: "changed",
            label: "Прапор",
            authors: ["Ольга", "Тарас"],
            date: "2026-11-07T19:14:00Z",
            fields: [
              {
                column: "text",
                title: "Текст",
                type: "text",
                before: "Прапор синій і білий",
                after: "Прапор блакитний і білий",
              },
              {
                column: "pic",
                title: "Картинка",
                type: "asset",
                before: "pic_flag",
                after: "pic_flag_new",
                files: { before: "assets/pics/flag.svg", after: "assets/pics/flag_new.png" },
              },
              {
                column: "",
                title: "Запис",
                type: "recording",
                before: null,
                after: null,
                files: { before: "assets/voice/tts/flag.ogg", after: "assets/voice/flag.wav" },
                takes: { before: "stand_in", after: "recorded" },
              },
            ],
          },
          {
            key: "moon",
            kind: "added",
            label: "Місяць",
            authors: ["Ольга"],
            date: null,
            fields: [
              { column: "id", title: "Код", type: "id", before: null, after: "moon" },
              { column: "text", title: "Текст", type: "text", before: null, after: "Місяць" },
              { column: "age", title: "Вік", type: "number", before: null, after: "" },
              {
                column: "",
                title: "Запис",
                type: "recording",
                before: null,
                after: null,
                files: { before: null, after: null },
                takes: { before: "missing", after: "missing" },
              },
            ],
          },
          {
            key: "pie",
            kind: "deleted",
            label: "",
            authors: [],
            date: null,
            fields: [{ column: "text", title: "Текст", type: "text", before: "Пиріг", after: null }],
          },
        ],
      },
      {
        id: "regions",
        title: "Регіони",
        rows: [
          {
            key: "coast",
            kind: "changed",
            label: "Узбережжя",
            authors: [],
            date: null,
            fields: [{ column: "name", title: "Назва", type: "text", before: "Узбережжя", after: "" }],
          },
        ],
      },
    ],
    other: ["editions/a/data/voice-review.csv"],
    more: true,
  };
}

const empty = (): Changes => ({ base: BASE, head: BASE, edits: EDITS, collections: [], other: [], more: false });

/** Opens the page of game "g" for a person, with the changes the server answers. */
async function open(
  changes: Changes = waiting(),
  me: Partial<Me> = {},
  before?: (http: HttpTestingController) => Promise<void>,
) {
  const toasts = { ok: vi.fn(), error: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: Toasts, useValue: toasts },
    ],
  });
  // No file is fetched: each has an address that says where it would come from.
  const at = vi
    .spyOn(TestBed.inject(MediaFiles), "at")
    .mockImplementation(async (_game, ref, path) => ({ blob: new Blob(), url: `blob:${ref[0]}/${path}` }));
  const http = TestBed.inject(HttpTestingController);
  const store = TestBed.inject(EditorStore);
  await before?.(http);
  const fixture = TestBed.createComponent(ChangesPage);
  fixture.componentRef.setInput("game", "g");
  await tick();
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await tick();
    await fixture.whenStable();
  };
  /** Answers the reads a load or a reload makes: the game (when it is read again) and the changes. */
  const answer = async (body: Changes, game = true) => {
    // A reload asks with the page's next draw.
    fixture.detectChanges();
    if (game) http.expectOne("/api/games/g").flush({ ...facts().game, edits: body.edits });
    http.expectOne("/api/games/g/changes").flush(body);
    await settle();
  };
  http.expectOne("/api/me").flush({ name: "Dev", email: "dev@test", games: ["g"], ...me });
  await answer(changes);
  const card = (id: string) => el.querySelector<HTMLElement>(`.ce-change[data-row="${id}"]`)!;
  const field = (id: string, name: string) =>
    [...card(id).querySelectorAll<HTMLElement>("app-change-field")].find(
      (f) => f.querySelector(".ce-change__name")?.textContent === name,
    )!;
  const side = (id: string, name: string, which: "before" | "after") =>
    field(id, name).querySelector<HTMLElement>(`.ce-side[data-side="${which}"]`);
  return { toasts, at, http, store, fixture, el, settle, answer, card, field, side };
}

describe("the changes that wait for approval", () => {
  stubDialogs();
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.restoreAllMocks();
    setLang("uk");
  });

  it("names itself in the head, with Back to the game's tables", async () => {
    await open();
    const head = TestBed.inject(Head).state();
    expect([head.title, head.subtitle, head.back, head.home]).toEqual([
      "Зміни, що чекають на схвалення",
      "Гра",
      "/g",
      "/g",
    ]);
  });

  it("lists the rows table by table, each table with its name and how many rows wait", async () => {
    const { el, fixture } = await open();
    const groups = [...el.querySelectorAll(".ce-changes__group")];
    expect(groups.map((g) => g.querySelector(".ce-changes__table")?.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      "Факти3",
      "Регіони1",
    ]);
    expect([...groups[0].querySelectorAll<HTMLElement>(".ce-change")].map((c) => c.dataset["row"])).toEqual([
      "facts/flag",
      "facts/moon",
      "facts/pie",
    ]);
    setLang("en");
    await fixture.whenStable();
    expect(groups[0].querySelector(".ce-changes__table")?.textContent).toContain("Facts");
  });

  it("gives each row its label, key, kind, who saved it and when, and a link to the row unless it is deleted", async () => {
    const { card } = await open();
    const flag = card("facts/flag");
    expect(flag.querySelector(".ce-change__title a")?.textContent).toBe("Прапор");
    expect(flag.querySelector(".ce-change__title a")?.getAttribute("href")).toBe("/g/facts/flag");
    expect(flag.querySelector(".ce-key")?.textContent).toBe("flag");
    expect(flag.querySelector(".wb-tag")?.textContent).toBe("змінено");
    expect(flag.querySelector(".ce-change__who")?.textContent).toMatch(/^7 лист.*\d\d:14 · Ольга, Тарас$/);
    const moon = card("facts/moon");
    expect(moon.querySelector(".wb-tag")?.textContent).toBe("новий рядок");
    expect(moon.querySelector(".ce-change__who")?.textContent).toBe("Ольга");
    expect(moon.querySelector(".ce-change__title a")?.getAttribute("href")).toBe("/g/facts/moon");
    const pie = card("facts/pie");
    expect(pie.querySelector(".wb-tag")?.textContent).toBe("видалено");
    // No label: the key stands for it. No link: the row is not in the editor any more.
    expect(pie.querySelector(".ce-change__title")?.textContent?.trim()).toBe("pie");
    expect(pie.querySelector(".ce-change__title a")).toBeNull();
    expect(pie.querySelector(".ce-change__who")).toBeNull();
    expect([flag, moon, pie].map((c) => c.querySelector(".ce-change__back")?.textContent?.trim())).toEqual([
      "Повернути як у грі",
      "Прибрати новий рядок",
      "Повернути рядок",
    ]);
  });

  it("shows a changed text on both sides, the words taken out marked on the game's and the words put in on the edits'", async () => {
    const { side } = await open();
    const before = side("facts/flag", "Текст", "before")!;
    const after = side("facts/flag", "Текст", "after")!;
    expect(before.querySelector(".ce-side__cap")?.textContent).toBe("У грі зараз");
    expect(after.querySelector(".ce-side__cap")?.textContent).toBe("Після схвалення");
    expect(before.querySelector(".ce-side__text")?.textContent).toBe("Прапор синій і білий");
    expect(after.querySelector(".ce-side__text")?.textContent).toBe("Прапор блакитний і білий");
    expect([...before.querySelectorAll("del")].map((d) => d.textContent)).toEqual(["синій"]);
    expect([...after.querySelectorAll("ins")].map((d) => d.textContent)).toEqual(["блакитний"]);
    expect(before.querySelector("ins")).toBeNull();
    expect(after.querySelector("del")).toBeNull();
  });

  it("says (порожньо) on the side where a text is empty", async () => {
    const { side } = await open();
    expect(side("regions/coast", "Назва", "before")?.querySelector("del")?.textContent).toBe("Узбережжя");
    const after = side("regions/coast", "Назва", "after")!.querySelector(".ce-side__text")!;
    expect(after.textContent).toBe("(порожньо)");
    expect(after.hasAttribute("data-empty")).toBe(true);
  });

  it("shows a new row's side only, with the fields that have something, and a deleted row's game side only", async () => {
    const { card, side } = await open();
    const names = (id: string) => [...card(id).querySelectorAll(".ce-change__name")].map((n) => n.textContent);
    expect(names("facts/moon")).toEqual(["Код", "Текст"]);
    expect(side("facts/moon", "Текст", "before")).toBeNull();
    expect(side("facts/moon", "Текст", "after")?.querySelector(".ce-side__text")?.textContent).toBe("Місяць");
    expect(side("facts/moon", "Текст", "after")?.querySelector("ins")).toBeNull();
    expect(card("facts/moon").querySelector(".ce-sides")?.hasAttribute("data-one")).toBe(true);
    expect(names("facts/pie")).toEqual(["Текст"]);
    expect(side("facts/pie", "Текст", "after")).toBeNull();
    expect(side("facts/pie", "Текст", "before")?.querySelector(".ce-side__text")?.textContent).toBe("Пиріг");
  });

  it("shows a picture as the game has it and as the edits have it, each read at its own commit, with the IDs that changed", async () => {
    const { side, at } = await open();
    const before = side("facts/flag", "Картинка", "before")!;
    const after = side("facts/flag", "Картинка", "after")!;
    expect(before.querySelector("img")?.getAttribute("src")).toBe("blob:a/assets/pics/flag.svg");
    expect(after.querySelector("img")?.getAttribute("src")).toBe("blob:b/assets/pics/flag_new.png");
    expect(at).toHaveBeenCalledWith("g", BASE, "assets/pics/flag.svg");
    expect(at).toHaveBeenCalledWith("g", HEAD, "assets/pics/flag_new.png");
    expect([before, after].map((s) => s.querySelector(".ce-key")?.textContent)).toEqual(["pic_flag", "pic_flag_new"]);
  });

  it("says what a line's take is on each side, with a button to hear each; the sound is fetched only on a press", async () => {
    const { side, at } = await open();
    const before = side("facts/flag", "Запис", "before")!;
    const after = side("facts/flag", "Запис", "after")!;
    expect(before.querySelector(".ce-side__take")?.textContent).toBe("Тимчасовий запис");
    expect(after.querySelector(".ce-side__take")?.textContent).toBe("Запис людини");
    expect(before.querySelector("button")?.textContent?.trim()).toBe("Було");
    expect(after.querySelector("button")?.textContent?.trim()).toBe("Стало");
    expect(at.mock.calls.some(([, , path]) => path.startsWith("assets/voice/"))).toBe(false);
  });

  it("calls the stand-in take by the table's own name for it when the table is on the page already", async () => {
    const { side } = await open(waiting(), {}, async (http) => {
      const { table } = facts();
      withStandIn(table);
      const read = TestBed.inject(EditorStore).table("g", "facts");
      http.expectOne("/api/games/g/collections/facts").flush(table);
      await read;
    });
    expect(side("facts/flag", "Запис", "before")?.querySelector(".ce-side__take")?.textContent).toBe("TTS-голос");
  });

  it("says when not everything is listed, and folds away the other changed files", async () => {
    const { el } = await open();
    expect(el.querySelector(".wb-note")?.textContent).toBe("Змін дуже багато, тож тут показано не всі.");
    const other = el.querySelector<HTMLDetailsElement>("details.ce-changes__other")!;
    expect(other.open).toBe(false);
    expect(other.querySelector("summary")?.textContent).toContain("Інші змінені файли");
    expect([...other.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["editions/a/data/voice-review.csv"]);
  });

  it("gives the owner the way to the same changes on GitHub, in a new tab, and says who it is for", async () => {
    const { el } = await open();
    const link = el.querySelector<HTMLAnchorElement>(".ce-changes__owner a")!;
    expect([link.textContent, link.getAttribute("href"), link.target, link.rel]).toEqual([
      "Відкрити на GitHub",
      EDITS.pr.url,
      "_blank",
      "noopener noreferrer",
    ]);
    expect(el.querySelector(".ce-changes__owner")?.textContent).toContain(
      "Для адміністраторів: потрібен доступ до репозиторію гри на GitHub.",
    );
  });

  it("has no GitHub link while the edits have no review open", async () => {
    const { el } = await open({ ...waiting(), edits: { ...EDITS, pr: null } });
    expect(el.querySelector(".ce-changes__owner")).toBeNull();
    expect(el.textContent).not.toContain("GitHub");
  });

  it("says calmly that everything is in the game when nothing waits", async () => {
    const { el } = await open(empty(), { publish: true });
    expect(el.querySelector(".wb-empty strong")?.textContent).toBe("Усе вже в грі");
    expect(el.querySelector(".wb-empty a")?.getAttribute("href")).toBe("/g");
    expect(el.querySelector(".ce-change")).toBeNull();
    expect(el.querySelector(".ce-publish")).toBeNull();
  });

  it("reads the changes again on Оновити", async () => {
    const { el, answer, card } = await open();
    el.querySelector<HTMLButtonElement>(".ce-changes__refresh")!.click();
    await tick();
    const next = waiting();
    next.collections[0].rows = next.collections[0].rows.slice(0, 1);
    await answer(next, false);
    expect(card("facts/flag")).not.toBeNull();
    expect(card("facts/moon")).toBeNull();
  });

  it("says why it could not open, and tries again", async () => {
    const toasts = { ok: vi.fn(), error: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: Toasts, useValue: toasts },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(ChangesPage);
    fixture.componentRef.setInput("game", "g");
    await tick();
    http.expectOne("/api/me").flush({ name: "Dev", email: "dev@test", games: ["g"] });
    http.expectOne("/api/games/g").flush(facts().game);
    http
      .expectOne("/api/games/g/changes")
      .flush({ error: "Не вдалося прочитати зміни." }, { status: 502, statusText: "Bad Gateway" });
    await tick();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector("app-problem")?.textContent).toContain("Не вдалося прочитати зміни.");
    el.querySelector<HTMLButtonElement>("app-problem .wb-btn--primary")!.click();
    await tick();
    fixture.detectChanges();
    http.expectOne("/api/games/g/changes").flush(empty());
    await tick();
    await fixture.whenStable();
    expect(el.querySelector(".wb-empty strong")?.textContent).toBe("Усе вже в грі");
  });
});

describe("putting a row back as the game has it", () => {
  stubDialogs();
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.restoreAllMocks();
    document.querySelectorAll("dialog").forEach((d) => d.remove());
  });

  const press = async (card: HTMLElement) => {
    card.querySelector<HTMLButtonElement>(".ce-change__back")!.click();
    await tick();
  };

  it("asks first, in plain words, and does nothing after a no", async () => {
    const { card, toasts } = await open();
    await press(card("facts/flag"));
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Повернути рядок «Прапор» як у грі?");
    expect(dialog.textContent).toContain(
      "Це збережеться як нова зміна: теперішній текст залишиться в «Попередніх версіях» рядка, його можна буде повернути.",
    );
    answerConfirm(false);
    await tick();
    expect(toasts.ok).not.toHaveBeenCalled();
  });

  it("after a yes asks the server with the game's commit, says so, forgets the table and reads the changes again", async () => {
    const { card, toasts, http, store, fixture, answer } = await open(waiting(), {}, async (http) => {
      const read = TestBed.inject(EditorStore).table("g", "facts");
      http.expectOne("/api/games/g/collections/facts").flush(facts().table);
      await read;
    });
    expect(store.cachedTable("g", "facts")).toBeDefined();
    await press(card("facts/flag"));
    answerConfirm(true);
    await tick();
    await fixture.whenStable();
    expect(card("facts/flag").querySelector(".ce-change__back")?.textContent).toContain("Повертаю…");
    expect(card("facts/moon").querySelector<HTMLButtonElement>(".ce-change__back")?.disabled).toBe(true);
    const req = http.expectOne("/api/games/g/collections/facts/rows/flag/revert");
    // The game's commit to go back to, and the list's own, so a row saved again since is not put back unseen.
    expect([req.request.method, req.request.body]).toEqual(["POST", { ref: BASE, head: HEAD }]);
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор синій і білий", age: "3" } },
      ref: NEXT,
      changed: true,
      edits: EDITS,
    });
    await tick();
    expect(toasts.ok).toHaveBeenCalledWith("Рядок знову такий, як у грі.");
    expect(store.cachedTable("g", "facts")).toBeUndefined();
    const next = waiting();
    next.head = NEXT;
    next.collections[0].rows = next.collections[0].rows.slice(1);
    await answer(next);
    expect(card("facts/flag")).toBeNull();
    expect(card("facts/moon").querySelector<HTMLButtonElement>(".ce-change__back")?.disabled).toBe(false);
  });

  it("removes a new row and brings a deleted one back, each with its own words", async () => {
    const { card, toasts, http, answer } = await open();
    await press(card("facts/moon"));
    expect(document.querySelector("dialog")!.textContent).toContain("Прибрати новий рядок «Місяць»?");
    expect(document.querySelector("dialog")!.textContent).toContain("Рядок зникне з редактора і в гру не потрапить.");
    answerConfirm(true);
    await tick();
    http
      .expectOne("/api/games/g/collections/facts/rows/moon/revert")
      .flush({ row: null, ref: NEXT, changed: true, edits: EDITS });
    await tick();
    expect(toasts.ok).toHaveBeenCalledWith("Новий рядок прибрано.");
    await answer(waiting());
    document.querySelectorAll("dialog").forEach((d) => d.remove());

    await press(card("facts/pie"));
    expect(document.querySelector("dialog")!.textContent).toContain("Повернути рядок «pie»?");
    answerConfirm(true);
    await tick();
    http.expectOne("/api/games/g/collections/facts/rows/pie/revert").flush({
      row: { key: "pie", values: { id: "pie", text: "Пиріг", age: "5" } },
      ref: NEXT,
      changed: true,
      edits: EDITS,
    });
    await tick();
    expect(toasts.ok).toHaveBeenCalledWith("Рядок повернуто.");
    await answer(waiting());
  });

  it("says the server's reason when it refuses, and keeps the list", async () => {
    const { card, toasts, http, fixture } = await open();
    await press(card("facts/flag"));
    answerConfirm(true);
    await tick();
    http
      .expectOne("/api/games/g/collections/facts/rows/flag/revert")
      .flush({ error: "Хтось зберіг зміни одночасно з вами." }, { status: 409, statusText: "Conflict" });
    await tick();
    await fixture.whenStable();
    expect(toasts.error).toHaveBeenCalledWith("Хтось зберіг зміни одночасно з вами.");
    expect(card("facts/flag").querySelector<HTMLButtonElement>(".ce-change__back")?.disabled).toBe(false);
  });
});

describe("publishing the changes into the game", () => {
  stubDialogs();
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.restoreAllMocks();
    document.querySelectorAll("dialog").forEach((d) => d.remove());
  });

  const ready = (): Changes => ({ ...waiting(), publish: "ready" });

  it("is offered only to a person who may publish, and only when the server says how the game stands", async () => {
    let page = await open(ready());
    expect(page.el.querySelector("[data-publish]")).toBeNull();
    TestBed.resetTestingModule();
    page = await open(waiting(), { publish: true });
    expect(page.el.querySelector("[data-publish]")).toBeNull();
    TestBed.resetTestingModule();
    page = await open(ready(), { publish: true });
    expect(page.el.querySelector('[data-publish="ready"] .wb-btn--primary')?.textContent?.trim()).toBe(
      "Опублікувати в гру",
    );
  });

  it("asks to come back in a few minutes while the game's checks are not through, with Оновити", async () => {
    const { el, answer } = await open({ ...waiting(), publish: "waiting" }, { publish: true });
    const block = el.querySelector('[data-publish="waiting"]')!;
    expect(block.querySelector(".wb-hint")?.textContent).toBe(
      "Перевірки гри ще йдуть або не пройшли. Оновіть за кілька хвилин.",
    );
    expect(block.querySelector(".wb-btn--primary")).toBeNull();
    block.querySelector<HTMLButtonElement>("button")!.click();
    await tick();
    await answer(ready(), false);
    expect(el.querySelector('[data-publish="ready"]')).not.toBeNull();
  });

  it("warns that a developer is needed when the changes do not fit the game", async () => {
    const { el } = await open({ ...waiting(), publish: "conflict" }, { publish: true });
    const notice = el.querySelector('.wb-notice[data-publish="conflict"]')!;
    expect(notice.getAttribute("data-kind")).toBe("warn");
    expect(notice.textContent?.trim()).toBe("Ці зміни не сходяться з грою. Потрібен розробник.");
    expect(el.querySelector(".ce-publish")).toBeNull();
  });

  it("after a yes sends the commit it showed, says so, and shows that nothing waits any more", async () => {
    const { el, toasts, http, store, fixture } = await open(ready(), { publish: true }, async (http) => {
      const read = TestBed.inject(EditorStore).table("g", "facts");
      http.expectOne("/api/games/g/collections/facts").flush(facts().table);
      await read;
    });
    el.querySelector<HTMLButtonElement>('[data-publish="ready"] button')!.click();
    await tick();
    const dialog = document.querySelector("dialog")!;
    expect(dialog.textContent).toContain("Опублікувати зміни в гру?");
    expect(dialog.textContent).toContain(
      "Усі зміни з цього списку потраплять у гру, яка вже є в людей на телефонах. Забрати їх назад звідси не вийде.",
    );
    answerConfirm(true);
    await tick();
    const req = http.expectOne("/api/games/g/publish");
    expect([req.request.method, req.request.body]).toEqual(["POST", { head: HEAD }]);
    req.flush({ published: true, edits: NONE, ref: NEXT });
    await tick();
    await fixture.whenStable();
    expect(toasts.ok).toHaveBeenCalledWith("Опубліковано. Гра отримає зміни за кілька хвилин.");
    expect(store.edits()).toEqual(NONE);
    expect(store.cachedTable("g", "facts")).toBeUndefined();
    expect(store.nothingWaits("g")).toBe(true);
    expect(el.querySelector(".wb-empty strong")?.textContent).toBe("Усе вже в грі");
    expect(el.querySelector(".ce-change")).toBeNull();
    expect(el.querySelector("[data-publish]")).toBeNull();
    expect(el.querySelector(".ce-changes__owner")).toBeNull();
  });

  it("does nothing after a no, and says the server's reason when it refuses", async () => {
    const { el, toasts, http, fixture, card } = await open(ready(), { publish: true });
    const button = () => el.querySelector<HTMLButtonElement>('[data-publish="ready"] button')!;
    button().click();
    await tick();
    answerConfirm(false);
    await tick();
    document.querySelectorAll("dialog").forEach((d) => d.remove());
    button().click();
    await tick();
    answerConfirm(true);
    await tick();
    http
      .expectOne("/api/games/g/publish")
      .flush({ error: "Хтось зберіг ще зміни. Оновіть і перегляньте їх." }, { status: 409, statusText: "Conflict" });
    await tick();
    await fixture.whenStable();
    expect(toasts.error).toHaveBeenCalledWith("Хтось зберіг ще зміни. Оновіть і перегляньте їх.");
    expect(toasts.ok).not.toHaveBeenCalled();
    expect(card("facts/flag")).not.toBeNull();
    expect(button().disabled).toBe(false);
  });
});
