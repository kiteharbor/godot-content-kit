import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { EditorStore } from "../core/editor-store";
import { MediaFiles } from "../core/media-files";
import type { RecordingField } from "../core/models";
import { answerConfirm, setUpTable, stubDialogs, withStandIn } from "../pages/testing";
import { madeText } from "./history";
import { RowHistory } from "./row-history";
import { TakeHistory } from "./take-history";

const OLD = "1".repeat(40);
const OLDER = "2".repeat(40);
const NOW = "3".repeat(40);
const REF = "b".repeat(40);
const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
const tick = () => new Promise((r) => setTimeout(r));

/** Opens a "Попередні версії" disclosure as a press on its summary would. */
async function expand(el: HTMLElement, settle: () => Promise<unknown>): Promise<void> {
  const details = el.querySelector("details")!;
  details.open = true;
  details.dispatchEvent(new Event("toggle"));
  await settle();
}

describe("madeText", () => {
  it("says when and by whom, or Раніше for the state before the history read", () => {
    expect(madeText({ date: null, author: null })).toBe("Раніше");
    expect(madeText({ date: "2026-11-07T19:14:00Z", author: "Ольга" })).toMatch(/ · Ольга$/);
  });
});

describe("a row's earlier versions", () => {
  stubDialogs();
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  async function open(unsaved = false) {
    const { context, toasts } = setUpTable();
    const fixture = TestBed.createComponent(RowHistory);
    fixture.componentRef.setInput("row", context.table()!.rows[0]);
    fixture.componentRef.setInput("unsaved", unsaved);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    expect(el.querySelector(".ce-versions")).toBeNull();
    await expand(el, () => fixture.whenStable());
    http.expectOne("/api/games/g/collections/facts/rows/flag/history").flush({
      made: { ref: NOW, date: "2026-11-07T19:14:00Z", author: "Ольга" },
      versions: [
        { ref: OLD, date: "2026-11-07T18:00:00Z", author: "Тарас", values: { text: "Прапорець", age: "3" } },
        { ref: OLDER, date: null, author: null, values: { text: "", age: "4" } },
      ],
      more: true,
    });
    await tick();
    await fixture.whenStable();
    return { context, toasts, fixture, el, http };
  }

  it("is read when it opens and shows, under Зараз, what each version had that differs", async () => {
    const { el } = await open();
    const items = [...el.querySelectorAll(".ce-version")];
    expect(items[0].textContent).toContain("Зараз");
    expect(items[0].textContent).toContain("Ольга");
    const pairs = (li: Element) =>
      [...li.querySelectorAll("dt")].map((dt) => `${dt.textContent}=${dt.nextElementSibling!.textContent}`);
    expect(pairs(items[1])).toEqual(["Текст=Прапорець"]);
    expect(items[1].textContent).toContain("Тарас");
    expect(pairs(items[2])).toEqual(["Текст=(порожньо)", "Вік=4"]);
    expect(items[2].textContent).toContain("Раніше");
    expect(el.textContent).toContain("Старіші версії тут не показано.");
  });

  it("brings a version back as a new change, after a yes, and the form and list take it", async () => {
    const { context, toasts, el, http, fixture } = await open();
    const store = TestBed.inject(EditorStore);
    const writes = store.writes();
    el.querySelectorAll<HTMLButtonElement>(".ce-version .wb-btn")[0].click();
    await tick();
    answerConfirm(true);
    await tick();
    const req = http.expectOne("/api/games/g/collections/facts/rows/flag/restore");
    expect(req.request.method).toBe("POST");
    expect(req.request.body).toEqual({ ref: OLD });
    req.flush({
      row: { key: "flag", values: { id: "flag", text: "Прапорець", age: "3" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await tick();
    expect(context.table()!.rows[0].values["text"]).toBe("Прапорець");
    expect(context.table()!.ref).toBe(REF);
    expect(store.writes()).toBe(writes + 1);
    expect(store.edits()?.pending).toBe(true);
    expect(toasts.ok).toHaveBeenCalledWith("Версію повернуто. Зміни чекають на перевірку.");
    // The row the form shows now changed: the list is read again.
    fixture.componentRef.setInput("row", context.table()!.rows[0]);
    await fixture.whenStable();
    http.expectOne("/api/games/g/collections/facts/rows/flag/history").flush({ made: null, versions: [], more: false });
    await tick();
  });

  it("sends nothing on a no", async () => {
    const { el } = await open();
    el.querySelectorAll<HTMLButtonElement>(".ce-version .wb-btn")[0].click();
    await tick();
    answerConfirm(false);
    await tick();
  });

  it("waits for unsaved edits to be saved or cancelled first", async () => {
    const { el } = await open(true);
    const buttons = [...el.querySelectorAll<HTMLButtonElement>(".ce-version .wb-btn")];
    expect(buttons.length).toBe(2);
    expect(buttons.every((b) => b.disabled)).toBe(true);
    expect(el.textContent).toContain("Спершу збережіть або скасуйте незбережені зміни");
  });
});

describe("a take's earlier versions", () => {
  stubDialogs();
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  async function open(takeWaiting = false) {
    const { context, toasts } = setUpTable();
    const table = context.table()!;
    withStandIn(table);
    const field = table.collection.fields.find((f) => f.type === "recording") as RecordingField;
    const fixture = TestBed.createComponent(TakeHistory);
    fixture.componentRef.setInput("field", field);
    fixture.componentRef.setInput("rowKey", "sun");
    fixture.componentRef.setInput("takeWaiting", takeWaiting);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    await expand(el, () => fixture.whenStable());
    http.expectOne("/api/games/g/collections/facts/recordings/sun/history").flush({
      now: {
        path: "assets/voice/sun.wav",
        state: "recorded",
        made: { ref: NOW, date: "2026-11-07T19:14:00Z", author: "Ольга" },
      },
      versions: [
        { ref: OLD, date: "2026-11-07T18:00:00Z", author: "Ольга", path: "assets/voice/sun.wav", state: "recorded" },
        {
          ref: OLDER,
          date: "2026-11-06T10:00:00Z",
          author: "Тарас",
          path: "assets/voice/tts/sun.ogg",
          state: "stand_in",
        },
        { ref: "4".repeat(40), date: null, author: null, path: null, state: "missing" },
      ],
      more: false,
    });
    await tick();
    await fixture.whenStable();
    return { context, toasts, fixture, el, http, table };
  }

  it("lists the takes, the TTS voice and no recording, each with its own way back", async () => {
    const { el } = await open();
    const items = [...el.querySelectorAll(".ce-version")];
    expect(items.map((li) => li.querySelector(".ce-version__title")!.textContent!.trim())).toEqual([
      "Запис",
      "Запис",
      "TTS-голос",
      "Без запису",
    ]);
    expect(items[0].textContent).toContain("Зараз у грі");
    const labels = items.slice(1).map((li) => [...li.querySelectorAll(".wb-btn")].map((b) => b.textContent!.trim()));
    expect(labels).toEqual([
      ["Слухати", "Повернути цю версію"],
      ["Слухати", "Повернути: TTS-голос"],
      ["Повернути: без запису"],
    ]);
  });

  it("plays a version's file as it was at that commit", async () => {
    const { el, fixture } = await open();
    const media = TestBed.inject(MediaFiles);
    const at = vi.spyOn(media, "at").mockResolvedValue({ url: "blob:take", blob: new Blob(["RIFF"]) });
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    try {
      el.querySelectorAll<HTMLButtonElement>(".ce-version")[2].querySelector<HTMLButtonElement>(".wb-btn")!.click();
      await tick();
      await fixture.whenStable();
      expect(at).toHaveBeenCalledWith("g", OLDER, "assets/voice/tts/sun.ogg");
      expect(play).toHaveBeenCalled();
      expect(el.querySelectorAll(".ce-version")[2].textContent).toContain("Пауза");
    } finally {
      fixture.destroy();
      play.mockRestore();
      pause.mockRestore();
    }
  });

  it("brings the TTS voice back as a new change and points the line at it", async () => {
    const { el, http, table, toasts, context } = await open();
    const version = context.version();
    const restore = [...el.querySelectorAll<HTMLButtonElement>(".ce-version .wb-btn")].find((b) =>
      b.textContent!.includes("TTS-голос"),
    )!;
    restore.click();
    await tick();
    expect(document.querySelector("dialog")!.textContent).toContain("У грі знову звучатиме TTS-голос.");
    answerConfirm(true);
    await tick();
    const req = http.expectOne("/api/games/g/collections/facts/recordings/sun/restore");
    expect(req.request.body).toEqual({ ref: OLDER });
    req.flush({ asset: { id: "sun", path: "assets/voice/tts/sun.ogg" }, ref: REF, changed: true, edits: EDITS });
    await tick();
    expect(table.registries["data/voice.json"]["sun"]).toBe("assets/voice/tts/sun.ogg");
    expect(table.ref).toBe(REF);
    expect(toasts.ok).toHaveBeenCalledWith("Запис повернуто. Зміни чекають на перевірку.");
    expect(context.version()).toBe(version + 1);
    // Open, it reads the history again.
    http
      .expectOne("/api/games/g/collections/facts/recordings/sun/history")
      .flush({ now: { path: "assets/voice/tts/sun.ogg", state: "stand_in", made: null }, versions: [], more: false });
    await tick();
  });

  it("takes the line's file away for a version with no recording", async () => {
    const { el, http, table } = await open();
    [...el.querySelectorAll<HTMLButtonElement>(".ce-version .wb-btn")]
      .find((b) => b.textContent!.includes("без запису"))!
      .click();
    await tick();
    answerConfirm(true);
    await tick();
    http
      .expectOne("/api/games/g/collections/facts/recordings/sun/restore")
      .flush({ asset: { id: "sun", path: null }, ref: REF, changed: true, edits: EDITS });
    await tick();
    expect(Object.hasOwn(table.registries["data/voice.json"], "sun")).toBe(false);
    http
      .expectOne("/api/games/g/collections/facts/recordings/sun/history")
      .flush({ now: { path: null, state: "missing", made: null }, versions: [], more: false });
    await tick();
  });

  it("waits for a new take to be saved or removed first", async () => {
    const { el } = await open(true);
    const restores = [...el.querySelectorAll<HTMLButtonElement>(".ce-version .wb-btn")].filter((b) =>
      b.textContent!.includes("Повернути"),
    );
    expect(restores.length).toBe(3);
    expect(restores.every((b) => b.disabled)).toBe(true);
    expect(el.textContent).toContain("Спершу збережіть або приберіть новий запис");
  });
});
