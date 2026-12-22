import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { autoplay, setAutoplay } from "../core/autoplay";
import { EditorStore } from "../core/editor-store";
import { MediaFiles } from "../core/media-files";
import { ImagePreview } from "../preview/image-preview";
import { Player } from "../recording/player";
import { RowEditor } from "./row-editor";
import { facts, setUpTable, withPictures, withStandIn } from "./testing";

/** Opens the row editor for `key` and returns its element and the test backend. */
async function open(key: string) {
  const setup = setUpTable();
  const fixture = TestBed.createComponent(RowEditor);
  fixture.componentRef.setInput("rowKey", key);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const http = TestBed.inject(HttpTestingController);
  const type = async (id: string, value: string) => {
    const input = el.querySelector<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event("input"));
    await fixture.whenStable();
  };
  const save = async () => {
    el.querySelector<HTMLFormElement>("#row-form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await fixture.whenStable();
  };
  return { ...setup, fixture, el, http, type, save };
}

describe("the row editor", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("copies a field of words as the form has it now; a number has no copy button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      const { el, type, fixture } = await open("flag");
      const fieldOf = (id: string) => el.querySelector(`#${id}`)!.closest(".wb-field")!;
      await type("f-text", "Прапор острова");
      fieldOf("f-text").querySelector<HTMLButtonElement>(".ce-copy")!.click();
      await fixture.whenStable();
      expect(writeText).toHaveBeenCalledWith("Прапор острова");
      expect(fieldOf("f-age").querySelector(".ce-copy")).toBeNull();
      await type("f-text", "");
      expect(fieldOf("f-text").querySelector(".ce-copy")).toBeNull();
      const id = [...el.querySelectorAll(".wb-field")].find((f) => f.textContent?.includes("Код"))!;
      expect(id.querySelector(".ce-copy")?.getAttribute("aria-label")).toBe("Копіювати: Код");
    } finally {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("shows the save bar for an edit and keeps it as a draft for the row", async () => {
    const { el, type } = await open("flag");
    expect(el.querySelector(".ce-savebar")).toBeNull();
    await type("f-text", "Прапор острова");
    expect(el.querySelector(".ce-savebar")?.textContent).toContain("Є незбережені зміни");
    expect(TestBed.inject(EditorStore).draft("g/facts/flag")).toEqual({ text: "Прапор острова", age: "3" });
  });

  it("sends only the changed columns with what they were, then forgets the draft", async () => {
    const { http, type, save, toasts, context } = await open("flag");
    await type("f-text", "Прапор острова");
    await save();
    const req = http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(req.request.method).toBe("PUT");
    expect(req.request.body).toEqual({ values: { text: "Прапор острова" }, original: { text: "Прапор" } });
    expect(req.request.headers.has("Authorization")).toBe(false);
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор острова", age: "3" } },
      ref: "b".repeat(40),
      changed: true,
      edits: { branch: "content/edits", exists: true, pending: true, pr: null },
    });
    await new Promise((r) => setTimeout(r));
    expect(toasts.ok).toHaveBeenCalledWith("Збережено. Зміни чекають на перевірку.");
    expect(TestBed.inject(EditorStore).draft("g/facts/flag")).toBeUndefined();
    expect(context.table()!.rows[0].values["text"]).toBe("Прапор острова");
    expect(TestBed.inject(EditorStore).edits()?.pending).toBe(true);
  });

  it("refuses a number with a comma in words, without a request", async () => {
    const { el, type, save } = await open("flag");
    await type("f-age", "1,5");
    await save();
    expect(el.querySelector(".wb-field:has(#f-age) .ce-error")?.textContent).toBe(
      "Число пишіть з крапкою, наприклад 1.5.",
    );
  });

  it("says when someone else changed the row and offers to read it again", async () => {
    const { el, http, type, save, fixture } = await open("flag");
    await type("f-text", "Інший текст");
    await save();
    http
      .expectOne("/api/games/g/collections/facts/rows/flag")
      .flush({ error: "Хтось уже змінив цей рядок." }, { status: 409, statusText: "Conflict" });
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    const notice = el.querySelector(".wb-notice[data-kind=warn]");
    expect(notice?.textContent).toContain("Хтось уже змінив цей рядок.");
    expect(notice?.querySelector("button")?.textContent).toContain("Оновити дані");
  });

  it("asks a new row for an ID that can name a file", async () => {
    const { el, type, save } = await open("+");
    await type("f-id", "Bad ID");
    await save();
    expect(el.querySelector(".wb-field:has(#f-id) .ce-error")?.textContent).toBe("Таке ID не підійде.");
    expect(el.querySelector(".ce-savebar")?.textContent).toContain("Новий рядок ще не збережено");
  });

  it("names the row's place and the way to the next one, and fetches its recording for the waveform", async () => {
    const { el, http } = await open("sun");
    expect(el.querySelector(".ce-overline")?.textContent).toBe("Рядок 2 з 3");
    expect(el.querySelector<HTMLAnchorElement>('a[aria-label="Наступний рядок"]')?.getAttribute("href")).toBe(
      "/g/facts/pie",
    );
    const file = http.expectOne((r) => r.url.startsWith("/api/games/g/file"));
    expect(file.request.urlWithParams).toContain(`path=${encodeURIComponent("assets/voice/sun.wav")}`);
    expect(file.request.responseType).toBe("blob");
  });

  it("names each key on the bar's own buttons, with no line of keys beside them", async () => {
    const { el, http } = await open("sun");
    http.expectOne((r) => r.url.startsWith("/api/games/g/file"));
    const previous = el.querySelector('.ce-dock a[aria-label="Попередній рядок"]')!;
    const next = el.querySelector('.ce-dock a[aria-label="Наступний рядок"]')!;
    const play = el.querySelector(".ce-dock__play")!;
    expect([previous.getAttribute("title"), previous.getAttribute("aria-keyshortcuts")]).toEqual([
      "Попередній рядок (←)",
      "ArrowLeft",
    ]);
    expect([next.getAttribute("title"), next.getAttribute("aria-keyshortcuts")]).toEqual([
      "Наступний рядок (→)",
      "ArrowRight",
    ]);
    expect([play.getAttribute("title"), play.getAttribute("aria-keyshortcuts")]).toEqual([
      "Слухати (пробіл)",
      "Space K",
    ]);
    expect(el.querySelector(".ce-dock kbd")).toBeNull();
  });

  it("steps with the arrows, listens with Space, and keeps the bar's autoplay switch", async () => {
    const { el, http, fixture } = await open("sun");
    http.expectOne((r) => r.url.startsWith("/api/games/g/file"));
    const navigate = vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    const player = TestBed.inject(Player);
    const play = vi.spyOn(player, "play").mockResolvedValue("playing");
    const prime = vi.spyOn(player, "prime").mockImplementation(() => {});
    const press = (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
    try {
      press("ArrowRight");
      expect(navigate).toHaveBeenLastCalledWith(["/", "g", "facts", "pie"]);
      press("ArrowLeft");
      expect(navigate).toHaveBeenLastCalledWith(["/", "g", "facts", "flag"]);
      press(" ");
      expect(play).toHaveBeenCalledWith("g/facts/sun#file:assets/voice/sun.wav", expect.any(Function), -1);
      // Typing in a field keeps its keys.
      const text = el.querySelector<HTMLElement>("#f-text")!;
      text.focus();
      navigate.mockClear();
      text.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
      expect(navigate).not.toHaveBeenCalled();
      text.blur();

      // Off by default: a step only moves. On: the step primes the player and arms the next take.
      const auto = el.querySelector<HTMLButtonElement>(".ce-dock__auto")!;
      expect(auto.getAttribute("aria-checked")).toBe("false");
      press("ArrowRight");
      expect(prime).not.toHaveBeenCalled();
      auto.click();
      await fixture.whenStable();
      expect(autoplay()).toBe(true);
      expect(auto.getAttribute("aria-checked")).toBe("true");
      press("ArrowRight");
      expect(prime).toHaveBeenCalled();
      expect(player.takeArmed("pie")).toBe(true);
    } finally {
      setAutoplay(false);
      fixture.destroy();
    }
  });

  it("says a line has only the TTS voice, which a person's recording replaces, and offers to record it", async () => {
    const setup = setUpTable();
    withStandIn(setup.context.table()!);
    const show = async (key: string) => {
      const fixture = TestBed.createComponent(RowEditor);
      fixture.componentRef.setInput("rowKey", key);
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      TestBed.inject(HttpTestingController).match((r) => r.url.startsWith("/api/games/g/file"));
      return {
        tag: el.querySelector(".ce-take__head .wb-tag")?.textContent?.trim(),
        note: el.querySelector(".ce-stand-in-note")?.textContent?.trim() ?? null,
        record: el.querySelector(".ce-record")?.textContent?.trim(),
      };
    };
    expect(await show("flag")).toEqual({
      tag: "TTS-голос",
      note: "Зараз у грі звучить TTS-голос. Запишіть фразу своїм голосом, і ваш запис замінить його.",
      record: "Записати",
    });
    expect(await show("sun")).toEqual({ tag: "Є запис", note: null, record: "Записати ще раз" });
  });

  it("opens a picture field's picture in the viewer, with the row's other pictures as the form has them", async () => {
    TestBed.overrideProvider(MediaFiles, {
      useValue: { get: async () => ({ blob: new Blob(["<svg/>"]), url: "blob:pic" }), forget: () => {} },
    });
    const setup = setUpTable();
    withPictures(setup.context.table()!);
    const fixture = TestBed.createComponent(RowEditor);
    fixture.componentRef.setInput("rowKey", "pie");
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    // An ID typed in the second picture field, not saved yet.
    const second = el.querySelector<HTMLInputElement>("#f-pic2")!;
    second.value = "pic_sun";
    second.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    const zoom = el.querySelector<HTMLButtonElement>('.ce-asset__zoom[data-picture-column="pic"]')!;
    expect(zoom.getAttribute("aria-label")).toBe("Переглянути картинку: Картинка");
    zoom.click();
    const r = TestBed.inject(ImagePreview).request()!;
    expect(r.pictures.map((p) => `${p.rowKey}.${p.column} ${p.path}`)).toEqual([
      "flag.pic assets/pics/flag.svg",
      "flag.pic2 assets/pics/sun.png",
      "pie.pic assets/pics/pie.png",
      "pie.pic2 assets/pics/sun.png",
    ]);
    expect([r.index, r.opener]).toEqual([2, zoom]);
  });
  it("shows the new picture once an upload replaced the file under the same path", async () => {
    TestBed.overrideProvider(MediaFiles, {
      useValue: {
        get: async (_game: string, ref: string, path: string) => ({
          blob: new Blob(["<svg/>"]),
          url: `blob:${path}@${ref}`,
        }),
        forget: () => {},
      },
    });
    const setup = setUpTable();
    const table = setup.context.table()!;
    withPictures(table);
    const before = table.ref;
    const fixture = TestBed.createComponent(RowEditor);
    fixture.componentRef.setInput("rowKey", "pie");
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const img = () => el.querySelector<HTMLImageElement>('.ce-asset__zoom[data-picture-column="pic"] img')!;
    expect(img().getAttribute("src")).toBe(`blob:assets/pics/pie.png@${before}`);
    const picker = img().closest(".ce-asset")!.parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(picker, "files", { value: [new File(["png"], "pie.png", { type: "image/png" })] });
    picker.dispatchEvent(new Event("change"));
    const http = TestBed.inject(HttpTestingController);
    http.expectOne("/api/games/g/collections/facts/assets/pic/pic_pie?ext=png&row=pie").flush({
      asset: { id: "pic_pie", path: "assets/pics/pie.png" },
      row: null,
      ref: "b".repeat(40),
      changed: true,
      edits: { branch: "content/edits", exists: true, pending: true, pr: null },
    });
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    expect(img().getAttribute("src")).toBe(`blob:assets/pics/pie.png@${"b".repeat(40)}`);
  });
});

describe("the row's form once the table is read again", () => {
  const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
  const tick = () => new Promise((r) => setTimeout(r));
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    vi.unstubAllGlobals();
  });

  /** Someone else saved the flag meanwhile, and the page has read the table again. */
  async function readAgain(page: Awaited<ReturnType<typeof open>>, values: Record<string, string>): Promise<void> {
    page.context.table()!.rows[0] = { key: "flag", values };
    TestBed.inject(EditorStore).writes.update((n) => n + 1);
    await page.fixture.whenStable();
  }
  const value = (el: HTMLElement, id: string) => el.querySelector<HTMLInputElement>(`#${id}`)!.value;

  it("says over the form how fresh the table is, where the list is another screen", async () => {
    const { el, context, fixture } = await open("flag");
    context.readAt.set(Date.now());
    await fixture.whenStable();
    const note = el.querySelector("app-fresh-note")!;
    expect(note.querySelector(".ce-fresh")?.textContent).toContain("Дані завантажено о");
    expect(
      note.compareDocumentPosition(el.querySelector("#row-form")!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("leaves the note to the list where the list is beside the row", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: true,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { el } = await open("flag");
    expect(el.querySelector("app-fresh-note")).toBeNull();
  });

  it("shows what is saved now in a field the person left alone, and keeps the field they are editing", async () => {
    const page = await open("flag");
    const { el, http, type, save } = page;
    await type("f-text", "Прапор острова");
    await readAgain(page, { id: "flag", text: "Прапор", age: "7" });
    expect([value(el, "f-text"), value(el, "f-age")]).toEqual(["Прапор острова", "7"]);
    expect([...el.querySelectorAll(".ce-changed")].map((f) => f.querySelector("input")?.id)).toEqual(["f-text"]);
    expect(TestBed.inject(EditorStore).draft("g/facts/flag")).toEqual({ text: "Прапор острова", age: "7" });
    await save();
    // The age someone else saved is not sent back as the person's change.
    const req = http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(req.request.body).toEqual({ values: { text: "Прапор острова" }, original: { text: "Прапор" } });
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор острова", age: "7" } },
      ref: "b".repeat(40),
      changed: true,
      edits: EDITS,
    });
    await tick();
  });

  it("keeps only the person's own edit when they come back to a row whose table was read again meanwhile", async () => {
    const first = await open("flag");
    await first.type("f-text", "Прапор острова");
    first.fixture.destroy();
    // On another row meanwhile: the table was read again, with the age someone else saved.
    first.context.table()!.rows[0] = { key: "flag", values: { id: "flag", text: "Прапор", age: "7" } };
    const fixture = TestBed.createComponent(RowEditor);
    fixture.componentRef.setInput("rowKey", "flag");
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect([value(el, "f-text"), value(el, "f-age")]).toEqual(["Прапор острова", "7"]);
    expect([...el.querySelectorAll(".ce-changed")].map((f) => f.querySelector("input")?.id)).toEqual(["f-text"]);
    el.querySelector<HTMLFormElement>("#row-form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await fixture.whenStable();
    // The age is not sent back as the person's change, and the text goes with what it started from.
    const req = first.http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(req.request.body).toEqual({ values: { text: "Прапор острова" }, original: { text: "Прапор" } });
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор острова", age: "7" } },
      ref: "b".repeat(40),
      changed: true,
      edits: EDITS,
    });
    await tick();
  });

  it("shows the row as it is saved after Скасувати зміни, not what an edit once started from", async () => {
    const page = await open("flag");
    const { el, type, fixture } = page;
    await type("f-text", "Мій текст");
    await readAgain(page, { id: "flag", text: "Чужий текст", age: "3" });
    [...el.querySelectorAll<HTMLButtonElement>(".ce-savebar button")]
      .find((b) => b.textContent?.includes("Скасувати зміни"))!
      .click();
    await fixture.whenStable();
    expect(value(el, "f-text")).toBe("Чужий текст");
    expect(el.querySelector(".ce-savebar")).toBeNull();
    expect(TestBed.inject(EditorStore).draft("g/facts/flag")).toBeUndefined();
    // An edit made now starts from the saved text, so the server has nothing to refuse.
    await type("f-text", "Наш текст");
    await page.save();
    const req = page.http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(req.request.body).toEqual({ values: { text: "Наш текст" }, original: { text: "Чужий текст" } });
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Наш текст", age: "3" } },
      ref: "b".repeat(40),
      changed: true,
      edits: EDITS,
    });
    await tick();
  });

  it("drops an edit that someone else has saved with the very same value", async () => {
    const page = await open("flag");
    await page.type("f-text", "Прапор острова");
    await readAgain(page, { id: "flag", text: "Прапор острова", age: "3" });
    expect(page.el.querySelector(".ce-savebar")).toBeNull();
    expect(TestBed.inject(EditorStore).draft("g/facts/flag")).toBeUndefined();
  });

  it("still sends what the person started from when someone else changed the same field, and starts from the saved text after Оновити дані", async () => {
    const page = await open("flag");
    const { el, http, type, save, fixture } = page;
    TestBed.inject(EditorStore).me.set({ name: "Dev", email: "dev@test", games: ["g"] });
    await type("f-text", "Мій текст");
    await readAgain(page, { id: "flag", text: "Чужий текст", age: "3" });
    expect(value(el, "f-text")).toBe("Мій текст");
    await save();
    const refused = http.expectOne("/api/games/g/collections/facts/rows/flag");
    // The server sees that the text is no longer what the person started from, and says so.
    expect(refused.request.body).toEqual({ values: { text: "Мій текст" }, original: { text: "Прапор" } });
    refused.flush({ error: "Цей рядок щойно змінив хтось інший." }, { status: 409, statusText: "Conflict" });
    await tick();
    await fixture.whenStable();
    el.querySelector<HTMLButtonElement>(".wb-notice[data-kind=warn] button")!.click();
    await tick();
    http.expectOne("/api/games/g").flush(facts().game);
    await tick();
    const table = facts().table;
    table.rows[0].values["text"] = "Чужий текст";
    http.expectOne("/api/games/g/collections/facts").flush(table);
    await tick();
    await fixture.whenStable();
    expect(value(el, "f-text")).toBe("Мій текст");
    await save();
    const req = http.expectOne("/api/games/g/collections/facts/rows/flag");
    expect(req.request.body).toEqual({ values: { text: "Мій текст" }, original: { text: "Чужий текст" } });
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Мій текст", age: "3" } },
      ref: "b".repeat(40),
      changed: true,
      edits: EDITS,
    });
    await tick();
  });
});
