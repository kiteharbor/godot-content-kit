import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { vi } from "vitest";
import type { Review } from "../core/models";
import { Reviews, type ReviewChanges } from "../core/reviews";
import { Player } from "../recording/player";
import { StandInCheck } from "../recording/stand-in-check";
import { Waveforms } from "../recording/waveforms";
import { CheckCards } from "./check-cards";
import { setUpTable, stubDialogs, withStandIn } from "./testing";

const EMPTY: Review = { verdict: "", note: "", reference: "", reply: "" };
const later = (ms = 260) => new Promise((r) => setTimeout(r, ms));
const pointer = (type: string, clientX: number) =>
  Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 }), { pointerId: 1 });

/**
 * The check's cards on the table of facts with a TTS voice for the flag and the pie (the sun is a
 * person's take), checked by the table. Marks are kept on the page, as the server would answer.
 */
async function open(reviews: Record<string, Review> = {}) {
  const { context } = setUpTable();
  const table = context.table()!;
  withStandIn(table);
  const rec = table.collection.fields.find((f) => f.type === "recording")!;
  rec.stand_in!.review = { file: "voice-review/review.csv", folder: "voice-review" };
  table.registries["data/voice.json"]["pie"] = "assets/voice/tts/pie.ogg";
  table.reviews = reviews;
  const marks: [string, ReviewChanges][] = [];
  const service = TestBed.inject(Reviews);
  vi.spyOn(service, "mark").mockImplementation((_game, t, key, changes) => {
    marks.push([key, changes]);
    t.reviews = { ...t.reviews, [key]: { ...EMPTY, ...t.reviews?.[key], ...changes } };
    service.revision.update((n) => n + 1);
    return Promise.resolve();
  });
  const player = TestBed.inject(Player);
  const play = vi.spyOn(player, "play").mockResolvedValue("playing");
  vi.spyOn(player, "prime").mockImplementation(() => {});
  vi.spyOn(TestBed.inject(Waveforms), "load").mockImplementation(() => {});

  const fixture = TestBed.createComponent(CheckCards);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const stable = () => fixture.whenStable();
  const card = () => el.querySelector<HTMLElement>(".ce-swipe");
  return {
    fixture,
    el,
    marks,
    play,
    table,
    stable,
    card,
    say: () => card()?.querySelector(".ce-say")?.textContent?.trim(),
    progress: () => el.querySelector(".ce-cards__progress")!.textContent!.replace(/\s+/g, " ").trim(),
    button: (selector: string) => el.querySelector<HTMLButtonElement>(selector)!,
    sheet: () => el.querySelector<HTMLDialogElement>("dialog.ce-sheet")!,
    foot: (text: string) =>
      [...el.querySelectorAll<HTMLButtonElement>(".ce-sheet .wb-dialog__foot .wb-btn")].find((b) =>
        b.textContent?.includes(text),
      )!,
    check: () => fixture.debugElement.query(By.directive(StandInCheck))?.componentInstance as StandInCheck | undefined,
    press: (key: string) => document.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true })),
  };
}

describe("the check as cards", () => {
  stubDialogs();

  it("starts at the first line waiting for a check, says how far the check is, and plays the line", async () => {
    const { say, progress, play, fixture } = await open({ flag: { ...EMPTY, verdict: "ok" } });
    expect(say()).toBe("Пиріг");
    expect(progress()).toContain("Перевірено 1 з 2");
    expect(progress()).toContain("Залишилось 1");
    expect(progress()).toContain("Правильно: 1");
    expect(play).toHaveBeenCalledWith("g/facts/pie#file:assets/voice/tts/pie.ogg", expect.any(Function), -1);
    fixture.destroy();
  });

  it("marks right, moves on to the next card, and counts the cards of this visit", async () => {
    const { say, progress, marks, button, stable, el, fixture } = await open();
    expect(say()).toBe("Прапор");
    button('.ce-cards__mark[data-mark="ok"]').click();
    expect(marks).toEqual([["flag", { verdict: "ok" }]]);
    await later();
    await stable();
    expect(say()).toBe("Пиріг");
    expect(progress()).toContain("Перевірено 1 з 2");
    expect(progress()).toContain("Цього разу: 1");
    button('.ce-cards__mark[data-mark="ok"]').click();
    await later();
    await stable();
    expect(el.querySelector(".wb-empty strong")?.textContent).toBe("Усе перевірено!");
    expect(progress()).toContain("Залишилось 0");
    fixture.destroy();
  });

  it("opens the sheet on a swipe left; Скасувати keeps the card as it was, a note typed there dropped", async () => {
    const { card, sheet, foot, marks, say, stable, fixture } = await open();
    card()!.dispatchEvent(pointer("pointerdown", 250));
    card()!.dispatchEvent(pointer("pointermove", 120));
    await stable();
    expect(card()!.getAttribute("data-lean")).toBe("wrong");
    card()!.dispatchEvent(pointer("pointerup", 90));
    await stable();
    expect(sheet().open).toBe(true);
    expect(marks, "the line is marked as the sheet moves on").toEqual([]);
    expect(sheet().querySelector("#check-note"), "the note to say what is wrong").not.toBeNull();
    expect(sheet().querySelector(".ce-check__marks"), "the swipe made the mark").toBeNull();
    const note = sheet().querySelector<HTMLTextAreaElement>("#check-note")!;
    note.value = "ні, все добре";
    note.dispatchEvent(new Event("input"));
    foot("Скасувати").click();
    await stable();
    expect(sheet().open).toBe(false);
    await later();
    await stable();
    expect(marks).toEqual([]);
    expect(say()).toBe("Прапор");
    fixture.destroy();
  });

  it("marks the line wrong and moves on when the sheet closes by Esc, the cross or the backdrop", async () => {
    const { press, sheet, marks, say, stable, fixture } = await open();
    press("2");
    await stable();
    expect(sheet().open).toBe(true);
    sheet().close("backdrop");
    await stable();
    expect(marks).toEqual([["flag", { verdict: "wrong" }]]);
    await later();
    await stable();
    expect(say()).toBe("Пиріг");
    fixture.destroy();
  });

  it("stays open while a sample is recorded, and Скасувати waits out a sample saved there", async () => {
    const { press, sheet, foot, check, table, stable, fixture } = await open();
    press("2");
    await stable();
    const mode = (check() as unknown as { mode: { set(m: string): void } }).mode;
    mode.set("recording");
    await stable();
    const esc = new Event("cancel", { cancelable: true });
    sheet().dispatchEvent(esc);
    expect(esc.defaultPrevented, "Esc").toBe(true);
    sheet().dispatchEvent(
      Object.assign(new MouseEvent("pointerdown", { bubbles: true, clientX: 50 }), { pointerId: 1 }),
    );
    sheet().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 50 }));
    expect(sheet().open, "the backdrop").toBe(true);
    expect(sheet().querySelector<HTMLButtonElement>("[data-wb-close]")!.disabled, "the cross").toBe(true);
    expect(foot("Скасувати").disabled).toBe(true);
    expect(foot("Зберегти й далі").disabled).toBe(true);
    // The sample saved: the server marks the line wrong (core/reviews.ts).
    table.reviews = { flag: { ...EMPTY, verdict: "wrong", reference: "voice-review/flag.wav" } };
    TestBed.inject(Reviews).revision.update((n) => n + 1);
    mode.set("idle");
    await stable();
    expect(foot("Зберегти й далі").disabled).toBe(false);
    expect(foot("Скасувати").disabled, "the line is wrong now").toBe(true);
    fixture.destroy();
  });

  it("saves the note from the sheet and moves on", async () => {
    const { button, sheet, marks, say, stable, el, fixture } = await open();
    button('.ce-cards__mark[data-mark="wrong"]').click();
    await stable();
    const note = sheet().querySelector<HTMLTextAreaElement>("#check-note")!;
    note.value = "наголос на першому складі";
    note.dispatchEvent(new Event("input"));
    el.querySelector<HTMLButtonElement>(".ce-sheet .wb-dialog__foot .wb-btn--primary")!.click();
    await stable();
    expect(sheet().open).toBe(false);
    expect(marks).toEqual([["flag", { verdict: "wrong", note: "наголос на першому складі" }]]);
    await later();
    await stable();
    expect(say()).toBe("Пиріг");
    fixture.destroy();
  });

  it("goes back to its place after a short or slow swipe", async () => {
    const { card, marks, sheet, stable, fixture } = await open();
    card()!.dispatchEvent(pointer("pointerdown", 200));
    card()!.dispatchEvent(pointer("pointermove", 240));
    await stable();
    expect(card()!.style.transform).toContain("translateX(40px)");
    await later(120);
    card()!.dispatchEvent(pointer("pointerup", 240));
    await stable();
    expect(marks).toEqual([]);
    expect(sheet().open).toBe(false);
    expect(card()!.style.transform).toBe("");
    fixture.destroy();
  });

  it("brings back the card marked last with its mark, by the button and by Backspace, and marks by the keys", async () => {
    const { button, press, say, stable, marks, el, fixture } = await open();
    expect(button(".ce-cards__undo").disabled).toBe(true);
    press("ArrowRight");
    await later();
    await stable();
    expect(say()).toBe("Пиріг");
    button(".ce-cards__undo").click();
    await stable();
    expect(say()).toBe("Прапор");
    expect(el.querySelector('.ce-swipe__top .wb-tag[data-kind="ok"]')?.textContent).toBe("Правильно");
    press("1");
    await later();
    press("Backspace");
    await stable();
    expect(say()).toBe("Прапор");
    expect(marks.map(([key, c]) => `${key}:${c.verdict}`)).toEqual(["flag:ok", "flag:ok"]);
    fixture.destroy();
  });

  it("leaves no focus on a mark pressed with the mouse, so the space bar listens", async () => {
    const { button, fixture } = await open();
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button('.ce-cards__mark[data-mark="ok"]').dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    fixture.destroy();
  });

  it("says to press Слухати when the browser kept the take from playing by itself", async () => {
    const { play, card, stable, button, fixture } = await open();
    expect(card()!.querySelector(".ce-rec-status")).toBeNull();
    play.mockResolvedValue("blocked");
    button(".ce-player__play").click();
    await stable();
    expect(card()!.querySelector(".ce-rec-status")?.textContent).toContain("натисніть «Слухати»");
    fixture.destroy();
  });
});
