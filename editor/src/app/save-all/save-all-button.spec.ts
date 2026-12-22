import { HttpTestingController } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Router } from "@angular/router";
import { EditorStore } from "../core/editor-store";
import { facts, setUpTable, stubDialogs } from "../pages/testing";
import { SaveAllButton } from "./save-all-button";

const REF = "b".repeat(40);
const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
const tick = () => new Promise((r) => setTimeout(r));

async function open() {
  const { toasts } = setUpTable();
  const http = TestBed.inject(HttpTestingController);
  const store = TestBed.inject(EditorStore);
  const read = store.table("g", "facts");
  http.expectOne("/api/games/g/collections/facts").flush(facts().table);
  await read;
  const fixture = TestBed.createComponent(SaveAllButton);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  return { http, store, toasts, fixture, el, button: () => el.querySelector<HTMLButtonElement>(".ce-saveall") };
}

describe("the Зберегти все button", () => {
  stubDialogs();
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("shows only while something waits unsaved, with how many", async () => {
    const { store, fixture, button } = await open();
    expect(button()).toBeNull();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    store.setDraft("g/facts/sun", { id: "sun", text: "Сонце вранці", age: "4" });
    await fixture.whenStable();
    expect(button()!.textContent).toContain("Зберегти все");
    expect(button()!.querySelector(".ce-saveall__count")!.textContent).toBe("2");
    expect(button()!.getAttribute("aria-label")).toBe("Незбережені зміни і записи: 2. Зберегти все одразу.");
  });

  it("closes and says so when everything is saved", async () => {
    const { http, store, toasts, fixture, el, button } = await open();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    await fixture.whenStable();
    button()!.click();
    await tick();
    await fixture.whenStable();
    const dialog = el.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelectorAll(".ce-saveall-item").length).toBe(1);
    http.expectOne("/api/games/g/collections/facts/rows/flag").flush({
      row: { key: "flag", values: { id: "flag", text: "Прапор острова", age: "3" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await tick();
    await fixture.whenStable();
    expect(dialog.open).toBe(false);
    expect(toasts.ok).toHaveBeenCalledWith("Збережено все: 1. Зміни чекають на перевірку.");
    expect(button()).toBeNull();
  });

  it("stays open when one failed, with the reason, a way to its row and another try", async () => {
    const { http, store, fixture, el, button } = await open();
    store.setDraft("g/facts/flag", { id: "flag", text: "Прапор острова", age: "3" });
    store.setDraft("g/facts/sun", { id: "sun", text: "Сонце вранці", age: "4" });
    await fixture.whenStable();
    button()!.click();
    await tick();
    await fixture.whenStable();
    http
      .expectOne("/api/games/g/collections/facts/rows/flag")
      .flush({ error: "Хтось уже змінив цей рядок." }, { status: 409, statusText: "Conflict" });
    await tick();
    http.expectOne("/api/games/g/collections/facts/rows/sun").flush({
      row: { key: "sun", values: { id: "sun", text: "Сонце вранці", age: "4" } },
      ref: REF,
      changed: true,
      edits: EDITS,
    });
    await tick();
    await fixture.whenStable();
    const dialog = el.querySelector("dialog")!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector("#ce-saveall-state")!.textContent!.trim()).toBe("Збережено 1 з 2. Не вдалося: 1.");
    const failed = dialog.querySelector('.ce-saveall-item[data-status="failed"]')!;
    expect(failed.textContent).toContain("Хтось уже змінив цей рядок.");
    expect(dialog.querySelector(".wb-dialog__foot")!.textContent).toContain("Спробувати ще раз");

    const navigate = vi.spyOn(TestBed.inject(Router), "navigate").mockResolvedValue(true);
    failed.querySelector<HTMLButtonElement>(".wb-btn")!.click();
    await tick();
    expect(navigate).toHaveBeenCalledWith(["/", "g", "facts", "flag"]);
    expect(dialog.open).toBe(false);
    expect(store.unsavedCount()).toBe(1);
  });
});
