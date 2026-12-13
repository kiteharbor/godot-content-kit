import { TestBed } from "@angular/core/testing";
import { Toasts } from "../core/toasts";
import { COPIED_MS, CopyButton } from "./copy-button";

describe("the copy button", () => {
  const toasts = { ok: vi.fn(), error: vi.fn() };
  let writeText: ReturnType<typeof vi.fn>;
  const execCommand = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    toasts.error.mockReset();
    execCommand.mockReset();
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: execCommand, configurable: true });
    TestBed.configureTestingModule({ providers: [{ provide: Toasts, useValue: toasts }] });
  });

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(document, "execCommand");
  });

  async function show(text: string) {
    const fixture = TestBed.createComponent(CopyButton);
    fixture.componentRef.setInput("text", text);
    fixture.componentRef.setInput("what", "Питання");
    await vi.advanceTimersByTimeAsync(0);
    const el = fixture.nativeElement as HTMLElement;
    const button = el.querySelector("button")!;
    const press = async () => {
      button.click();
      await vi.advanceTimersByTimeAsync(0);
    };
    return { fixture, el, button, press };
  }

  it("copies the whole text, says so, then goes back after two seconds", async () => {
    const { fixture, button, press } = await show("Де вишиванка?\nУ шафі.");
    expect(button.textContent).toContain("Копіювати");
    expect(button.getAttribute("aria-label")).toBe("Копіювати: Питання");
    await press();
    expect(writeText).toHaveBeenCalledWith("Де вишиванка?\nУ шафі.");
    expect(button.textContent).toContain("Скопійовано");
    await vi.advanceTimersByTimeAsync(COPIED_MS);
    fixture.detectChanges();
    expect(button.textContent).toContain("Копіювати");
    expect(toasts.error).not.toHaveBeenCalled();
  });

  it("falls back to the selection when the Clipboard API refuses, and leaves nothing behind", async () => {
    writeText.mockRejectedValue(new Error("not allowed"));
    execCommand.mockReturnValue(true);
    const { button, press } = await show("Сонях");
    button.focus();
    await press();
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(button.textContent).toContain("Скопійовано");
    expect(document.querySelector(".ce-copy-buffer")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("asks to copy by hand when the browser refuses both ways", async () => {
    writeText.mockRejectedValue(new Error("not allowed"));
    execCommand.mockReturnValue(false);
    const { button, press } = await show("Сонях");
    await press();
    expect(button.textContent).toContain("Копіювати");
    expect(toasts.error).toHaveBeenCalledWith("Не вдалося скопіювати. Виділіть текст і скопіюйте вручну.");
  });
});
