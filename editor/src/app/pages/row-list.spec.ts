import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { vi } from "vitest";
import { EditorStore } from "../core/editor-store";
import { setLang } from "../core/i18n";
import { ALL, chooseVersion } from "../core/versions";
import { ImagePreview } from "../preview/image-preview";
import { RowList } from "./row-list";
import { CollectionContext } from "./collection-context";
import { setUpTable, withPictures, withStandIn } from "./testing";

async function open() {
  setUpTable();
  const fixture = TestBed.createComponent(RowList);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const keys = () => [...el.querySelectorAll<HTMLElement>(".ce-row")].map((r) => r.dataset["key"]);
  return { fixture, el, keys };
}

describe("the list of rows", () => {
  afterEach(() => chooseVersion("g", ALL));

  it("shows only the rows of the part the filter shows, and counts only them", async () => {
    const { context } = setUpTable();
    context.game.update((g) => ({
      ...g!,
      versions: [
        { id: "1", title: "Перша" },
        { id: "2", title: "Друга" },
      ],
    }));
    context.table()!.collection.row_versions = [{ column: "age", match: "^5$", version: "2" }];
    chooseVersion("g", "1");
    const fixture = TestBed.createComponent(RowList);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const keys = () => [...el.querySelectorAll<HTMLElement>(".ce-row")].map((r) => r.dataset["key"]);
    expect(keys()).toEqual(["flag", "sun"]);
    expect(el.querySelector(".ce-progress__line")?.textContent).toContain("Записано 1 з 2");
    expect(el.querySelector(".ce-count")?.textContent).toContain("Рядків: 2, ще 1 сховано фільтром «Показати»");
    chooseVersion("g", "2");
    await fixture.whenStable();
    expect(keys()).toEqual(["flag", "sun", "pie"]);
    expect(el.querySelector(".ce-count")?.textContent?.trim()).toBe("Рядків: 3");
  });

  it("counts the recorded lines and marks each line", async () => {
    const { el, keys } = await open();
    expect(keys()).toEqual(["flag", "sun", "pie"]);
    expect(el.querySelector(".ce-progress__line")?.textContent).toContain("Записано 1 з 3");
    expect(el.querySelector('.ce-row[data-key="sun"] .ce-rec-mark')?.getAttribute("data-recorded")).toBe("true");
    expect(el.querySelector('.ce-row[data-key="flag"] .ce-rec-mark')?.getAttribute("data-recorded")).toBeNull();
  });

  it("shows only the lines without a recording, then all again", async () => {
    const { el, fixture, keys } = await open();
    el.querySelector<HTMLInputElement>('input[value="missing"]')!.dispatchEvent(new Event("change"));
    await fixture.whenStable();
    expect(keys()).toEqual(["flag", "pie"]);
    expect(el.querySelector(".wb-search__info")?.textContent).toContain("2 з 3");
    el.querySelector<HTMLAnchorElement>(".wb-search__info a")!.click();
    await fixture.whenStable();
    expect(keys()).toEqual(["flag", "sun", "pie"]);
  });

  it("finds rows by any of their texts and says when nothing matches", async () => {
    const { el, fixture, keys } = await open();
    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "сонце";
    search.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    expect(keys()).toEqual(["sun"]);
    search.value = "нема такого";
    search.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    expect(el.querySelector(".wb-empty")?.textContent).toContain("Нічого не знайдено.");
  });
});

describe("a list whose lines a TTS voice stands in for", () => {
  afterEach(() => setLang("uk"));

  async function openWithStandIn() {
    const { context } = setUpTable();
    withStandIn(context.table()!);
    const fixture = TestBed.createComponent(RowList);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const keys = () => [...el.querySelectorAll<HTMLElement>(".ce-row")].map((r) => r.dataset["key"]);
    return { fixture, el, keys, context };
  }

  it("counts only a person's recordings as recorded, and the TTS lines apart", async () => {
    const { el } = await openWithStandIn();
    expect(el.querySelector(".ce-progress__line")?.textContent).toContain("Записано 1 з 3");
    expect([...el.querySelectorAll(".ce-legend__key")].map((k) => k.textContent?.trim())).toEqual([
      "TTS-голос: 1",
      "Без запису: 1",
    ]);
    const bar = [...el.querySelectorAll<HTMLElement>(".wb-bar > span")].map((s) => s.style.getPropertyValue("--value"));
    expect(bar).toEqual(["33%", "33%"]);
  });

  it("marks each line: a TTS word, a tick for a person's recording, an empty ring for none", async () => {
    const { el } = await openWithStandIn();
    const flag = el.querySelector('.ce-row[data-key="flag"] .ce-marks')!;
    expect(flag.querySelector(".ce-stand-in")?.textContent?.trim()).toBe("TTS-голос");
    expect(flag.querySelector(".ce-stand-in")?.getAttribute("title")).toBe("TTS-голос, запису ще немає");
    expect(flag.querySelector(".ce-rec-mark")).toBeNull();
    expect(el.querySelector('.ce-row[data-key="sun"] .ce-rec-mark')?.getAttribute("data-recorded")).toBe("true");
    expect(el.querySelector('.ce-row[data-key="pie"] .ce-rec-mark')?.getAttribute("data-recorded")).toBeNull();
    expect(el.querySelector('.ce-row[data-key="pie"] .ce-stand-in')).toBeNull();
  });

  it("filters by each state, the TTS one named by the game", async () => {
    const { el, fixture, keys } = await openWithStandIn();
    expect([...el.querySelectorAll(".wb-segment span")].map((s) => s.textContent?.trim())).toEqual([
      "Усі",
      "Без запису",
      "TTS-голос",
      "Записані",
    ]);
    expect(el.querySelector<HTMLElement>(".wb-segmented")?.style.getPropertyValue("--count")).toBe("4");
    const pick = async (value: string) => {
      el.querySelector<HTMLInputElement>(`input[value="${value}"]`)!.dispatchEvent(new Event("change"));
      await fixture.whenStable();
      return keys();
    };
    expect(await pick("stand_in")).toEqual(["flag"]);
    expect(await pick("missing")).toEqual(["pie"]);
    expect(await pick("done")).toEqual(["sun"]);
    expect(await pick("all")).toEqual(["flag", "sun", "pie"]);
  });

  it("names the TTS voice in English when the page speaks it", async () => {
    const { el, fixture } = await openWithStandIn();
    setLang("en");
    await fixture.whenStable();
    expect([...el.querySelectorAll(".wb-segment span")].map((s) => s.textContent?.trim())).toEqual([
      "All",
      "Not recorded",
      "TTS voice",
      "Recorded",
    ]);
    expect(el.querySelector('.ce-row[data-key="flag"] .ce-stand-in')?.textContent?.trim()).toBe("TTS voice");
  });

  it("moves a line from TTS to recorded once a person's take is saved", async () => {
    const { el, fixture, context } = await openWithStandIn();
    const table = context.table()!;
    table.registries["data/voice.json"] = { ...table.registries["data/voice.json"], flag: "assets/voice/flag.wav" };
    context.changed();
    await fixture.whenStable();
    expect(el.querySelector(".ce-progress__line")?.textContent).toContain("Записано 2 з 3");
    expect(el.querySelector('.ce-row[data-key="flag"] .ce-rec-mark')?.getAttribute("data-recorded")).toBe("true");
  });
});

describe("the list in English", () => {
  afterEach(() => setLang("uk"));

  it("follows a switch of the page's language at once", async () => {
    const { el, fixture } = await open();
    setLang("en");
    await fixture.whenStable();
    expect(el.querySelector(".ce-progress__line")?.textContent).toContain("Recorded 1 of 3");
    expect(el.querySelector<HTMLInputElement>('input[type="search"]')?.placeholder).toBe("Search");
    expect([...el.querySelectorAll(".wb-segment span")].map((s) => s.textContent?.trim())).toEqual([
      "All",
      "Not recorded",
      "Recorded",
    ]);
    expect(el.getAttribute("aria-label")).toBe("The table's rows");
    setLang("uk");
    await fixture.whenStable();
    expect(el.querySelector(".ce-progress__line")?.textContent).toContain("Записано 1 з 3");
  });
});

describe("the pictures in the list", () => {
  // jsdom has no IntersectionObserver: the thumbnails wait, as they would off screen.
  beforeAll(() =>
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        observe(): void {}
        disconnect(): void {}
      },
    ),
  );
  afterAll(() => vi.unstubAllGlobals());

  async function openWithPictures() {
    const { context } = setUpTable();
    withPictures(context.table()!);
    const fixture = TestBed.createComponent(RowList);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, preview: TestBed.inject(ImagePreview) };
  }

  it("makes each row's picture a named button over it, and none where a row has no picture", async () => {
    const { el } = await openWithPictures();
    const buttons = [...el.querySelectorAll<HTMLButtonElement>(".ce-thumb-open")];
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Переглянути картинку: Прапор",
      "Переглянути картинку: Пиріг",
    ]);
    // A sibling of the row's link, not inside it.
    expect(buttons.every((b) => !b.closest("a"))).toBe(true);
  });

  it("opens the viewer on the row's picture, among the pictures of the rows it shows", async () => {
    const { el, fixture, preview } = await openWithPictures();
    const pie = el.querySelector<HTMLButtonElement>('.ce-thumb-open[data-picture-row="pie"]')!;
    pie.click();
    let r = preview.request()!;
    expect(r.pictures.map((p) => `${p.rowKey}.${p.column}`)).toEqual(["flag.pic", "flag.pic2", "pie.pic"]);
    expect([r.index, r.opener, r.game, r.ref]).toEqual([2, pie, "g", "a".repeat(40)]);
    preview.close();

    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "пиріг";
    search.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    el.querySelector<HTMLButtonElement>(".ce-thumb-open")!.click();
    r = preview.request()!;
    expect(r.pictures.map((p) => p.rowKey)).toEqual(["pie"]);
  });
});

describe("rows with saved edits that wait for approval", () => {
  const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
  const marks = (el: HTMLElement, key: string) =>
    [...el.querySelectorAll<HTMLElement>(`.ce-row[data-key="${key}"] .ce-marks .wb-tag`)].map(
      (t) => `${t.dataset["kind"]}:${t.textContent?.trim()}`,
    );
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("have no mark while the store knows nothing about the changes, and the list reads nothing itself", async () => {
    const { el } = await open();
    expect(el.querySelector(".ce-waits")).toBeNull();
  });

  it("get a mark of their own, apart from the one for edits not saved yet, once the changes are read", async () => {
    const { el, fixture } = await open();
    const store = TestBed.inject(EditorStore);
    const read = store.changes("g");
    TestBed.inject(HttpTestingController)
      .expectOne("/api/games/g/changes")
      .flush({
        base: "a".repeat(40),
        head: "b".repeat(40),
        edits: EDITS,
        other: [],
        more: false,
        collections: [
          {
            id: "facts",
            title: "Факти",
            rows: [{ key: "flag", kind: "changed", label: "Прапор", authors: [], date: null, fields: [] }],
          },
          {
            id: "regions",
            title: "Регіони",
            rows: [{ key: "sun", kind: "changed", label: "", authors: [], date: null, fields: [] }],
          },
        ],
      });
    await read;
    await fixture.whenStable();
    expect(marks(el, "flag")).toEqual(["info:на перевірці"]);
    expect(el.querySelector('.ce-row[data-key="flag"] .ce-waits')?.getAttribute("title")).toBe(
      "Збережено, чекає схвалення",
    );
    // Another table's row with the same key is not this one.
    expect(marks(el, "sun")).toEqual([]);
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    await fixture.whenStable();
    expect(marks(el, "flag")).toEqual(["warn:змінено", "info:на перевірці"]);
    setLang("en");
    await fixture.whenStable();
    expect(marks(el, "flag")).toEqual(["warn:changed", "info:in review"]);
    setLang("uk");
  });

  it("are marked right after this page saves one, before the changes are read again", async () => {
    const { el, fixture } = await open();
    const store = TestBed.inject(EditorStore);
    const table = TestBed.inject(CollectionContext).table()!;
    store.afterWrite("g", table, { ref: "b".repeat(40), changed: true, edits: EDITS }, "pie");
    await fixture.whenStable();
    expect(marks(el, "pie")).toEqual(["info:на перевірці"]);
    expect(marks(el, "flag")).toEqual([]);
  });
});

describe("how fresh the list is", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("is said at the top of the list's head, before the search", async () => {
    const { context } = setUpTable();
    context.readAt.set(Date.now());
    const fixture = TestBed.createComponent(RowList);
    await fixture.whenStable();
    const head = (fixture.nativeElement as HTMLElement).querySelector(".ce-list__head")!;
    expect(head.firstElementChild?.tagName.toLowerCase()).toBe("app-fresh-note");
    expect(head.querySelector(".ce-fresh")?.textContent).toContain("Дані завантажено о");
  });

  it("keeps the list and says why when Оновити список cannot read the table", async () => {
    const { context, toasts } = setUpTable();
    TestBed.inject(EditorStore).me.set({ name: "Dev", email: "dev@test", games: ["g"] });
    const fixture = TestBed.createComponent(RowList);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>(".ce-list__foot button")!.click();
    await new Promise((r) => setTimeout(r));
    TestBed.inject(HttpTestingController)
      .expectOne("/api/games/g")
      .flush({ error: "Немає зв’язку." }, { status: 502, statusText: "Bad Gateway" });
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    expect(toasts.error).toHaveBeenCalledWith("Немає зв’язку.");
    expect(context.table()).not.toBeNull();
    expect(el.querySelectorAll(".ce-row").length).toBe(3);
  });
});
