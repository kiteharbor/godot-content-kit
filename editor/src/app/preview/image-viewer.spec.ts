import { TestBed } from "@angular/core/testing";
import { vi } from "vitest";
import { MediaFiles } from "../core/media-files";
import { ImagePreview } from "./image-preview";
import { ImageViewer } from "./image-viewer";
import type { Picture } from "./pictures";

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><rect width="1000" height="500" fill="red"/></svg>';
const picture = (rowKey: string, column = "answer"): Picture => ({
  path: `assets/quiz/${rowKey}.svg`,
  assetId: `quiz_${rowKey}`,
  rowKey,
  column,
  title: `Рядок ${rowKey}`,
  field: "Правильна картинка",
});
const THREE = [picture("flag"), picture("sun"), picture("pie")];

// jsdom has neither modal dialogs nor ResizeObserver: a dialog that opens and closes, and a stage
// of 832 x 632 (800 x 600 inside the pad), so the picture of 1000 x 500 fits at 80%.
const dialogProto = HTMLDialogElement.prototype as HTMLDialogElement & Record<string, unknown>;
const native = { showModal: dialogProto.showModal, close: dialogProto.close };
beforeAll(() => {
  dialogProto.showModal = function (this: HTMLDialogElement) {
    this.open = true;
    this.querySelector<HTMLElement>("button")?.focus();
  };
  dialogProto.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private readonly callback: (entries: { contentRect: { width: number; height: number } }[]) => void) {}
      observe(): void {
        this.callback([{ contentRect: { width: 832, height: 632 } }]);
      }
      disconnect(): void {}
    },
  );
});
afterAll(() => {
  Object.assign(dialogProto, native);
  vi.unstubAllGlobals();
});
afterEach(() => document.querySelectorAll(".ce-pane").forEach((p) => p.remove()));

/**
 * The viewer opened on `pictures[index]` from a thumbnail; the part of the page has thumbnails of
 * the pictures in `thumbs` (all by default).
 */
async function open(pictures: Picture[], index = 0, thumbs = pictures) {
  const media = {
    get: vi.fn(async (_game: string, _ref: string, path: string) => {
      if (path.includes("broken")) throw new Error("Такого файлу немає.");
      return { blob: new Blob([SVG], { type: "image/svg+xml" }), url: `blob:${path}` };
    }),
  };
  TestBed.configureTestingModule({ providers: [{ provide: MediaFiles, useValue: media }] });
  const fixture = TestBed.createComponent(ImageViewer);
  await fixture.whenStable();
  const pane = document.createElement("div");
  pane.className = "ce-pane";
  for (const p of thumbs) {
    const thumb = document.createElement("button");
    thumb.setAttribute("data-picture-row", p.rowKey);
    thumb.setAttribute("data-picture-column", p.column);
    pane.append(thumb);
  }
  document.body.append(pane);
  const opener = pane.querySelectorAll("button")[index];
  opener.focus();
  const preview = TestBed.inject(ImagePreview);
  preview.open({ game: "g", ref: "r", pictures, index, opener });
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const dialog = el.querySelector("dialog")!;
  const press = async (key: string, more: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
    (document.activeElement ?? document.body).dispatchEvent(event);
    await fixture.whenStable();
    return event;
  };
  const zoom = () => el.querySelector(".ce-viewer__zoom")!.textContent!.trim();
  const img = () => el.querySelector<HTMLImageElement>(".ce-viewer__img")!;
  const title = () => el.querySelector("h2")!.textContent!.trim();
  return { fixture, el, dialog, pane, opener, preview, media, press, zoom, img, title };
}

describe("the picture viewer", () => {
  it("opens as a labelled modal dialog with the picture fitted", async () => {
    const { dialog, el, zoom, img, title } = await open(THREE);
    expect(dialog.open).toBe(true);
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Рядок flag");
    expect(title()).toBe("Рядок flag");
    expect(el.querySelector(".wb-dialog__sub")?.textContent).toContain("Правильна картинка");
    expect(el.querySelector(".wb-dialog__sub")?.textContent).toContain("1 з 3");
    expect(zoom()).toBe("80%");
    expect(img().getAttribute("src")).toBe("blob:assets/quiz/flag.svg");
    expect(img().alt).toBe("Рядок flag, Правильна картинка");
    // Focus starts inside the viewer.
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it("says the asset ID, the file's name, its size in pixels and in bytes", async () => {
    const { el } = await open(THREE);
    const about = el.querySelector(".ce-viewer__about")!.textContent!.replace(/\s+/g, " ").trim();
    expect(about).toBe(`quiz_flag · flag.svg · 1000 × 500 px · ${new Blob([SVG]).size} Б`);
  });

  it("names every control in Ukrainian", async () => {
    const { el } = await open(THREE);
    const names = [...el.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent!.trim());
    expect(names).toEqual([
      "Закрити",
      "Попереднє зображення",
      "Наступне зображення",
      "Темне тло",
      "Зменшити",
      "Збільшити",
      "Вмістити",
      "100%",
    ]);
  });

  it("sizes the picture by the zoom instead of scaling it, so an SVG is drawn sharp", async () => {
    const { img, press } = await open(THREE);
    expect([img().style.width, img().style.height, img().style.translate]).toEqual(["800px", "400px", "16px 116px"]);
    await press("+");
    expect([img().style.width, img().style.height]).toEqual(["1000px", "500px"]);
    expect(img().style.transform).toBe("");
  });
});

describe("the viewer's keyboard", () => {
  it("zooms in on +, out on -, and fits on 0", async () => {
    const { press, zoom } = await open(THREE);
    await press("+");
    expect(zoom()).toBe("100%");
    await press("+");
    expect(zoom()).toBe("125%");
    await press("-");
    expect(zoom()).toBe("100%");
    await press("0");
    expect(zoom()).toBe("80%");
  });

  it("zooms the picture on Ctrl with + and keeps the page's zoom", async () => {
    const { press, zoom } = await open(THREE);
    const event = await press("=", { ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(zoom()).toBe("100%");
  });

  it("goes to the next and previous picture on the arrows, fitted, and stops at the ends", async () => {
    const { press, title, zoom, el } = await open(THREE);
    await press("+");
    await press("ArrowRight");
    expect(title()).toBe("Рядок sun");
    expect(el.querySelector(".wb-dialog__sub")?.textContent).toContain("2 з 3");
    expect(zoom()).toBe("80%");
    await press("ArrowRight");
    await press("ArrowRight");
    expect(title()).toBe("Рядок pie");
    expect(el.querySelector('[data-side="next"]')?.getAttribute("aria-disabled")).toBe("true");
    await press("ArrowLeft");
    expect(title()).toBe("Рядок sun");
  });

  it("closes on Esc and gives the focus back to the thumbnail that opened it", async () => {
    const { press, dialog, preview, opener } = await open(THREE, 1);
    const event = await press("Escape");
    expect(event.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(false);
    expect(preview.request()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("gives the focus to the thumbnail of the picture on screen when the arrows moved on", async () => {
    const { press, pane } = await open(THREE);
    await press("ArrowRight");
    await press("Escape");
    expect(document.activeElement).toBe(pane.querySelector('[data-picture-row="sun"]'));
  });

  it("gives the focus to the opener when the picture on screen has no thumbnail there", async () => {
    const { press, opener } = await open(THREE, 0, [THREE[0]]);
    await press("ArrowRight");
    await press("Escape");
    expect(document.activeElement).toBe(opener);
  });

  it("keeps Tab inside: from the last control to the first and back", async () => {
    const { press, el } = await open(THREE);
    const buttons = [...el.querySelectorAll<HTMLElement>("button")];
    buttons.at(-1)!.focus();
    const forward = await press("Tab");
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(buttons[0]);
    await press("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(buttons.at(-1));
  });

  it("closes with the close button too", async () => {
    const { el, dialog, opener, fixture } = await open(THREE);
    el.querySelector<HTMLButtonElement>(".wb-close")!.click();
    await fixture.whenStable();
    expect(dialog.open).toBe(false);
    expect(document.activeElement).toBe(opener);
  });
});

describe("the viewer's pointer and buttons", () => {
  it("zooms around the pointer on the wheel, and never lets it zoom the page", async () => {
    const { img, zoom, fixture } = await open(THREE);
    const wheel = new WheelEvent("wheel", {
      deltaY: -100,
      clientX: 416,
      clientY: 316,
      bubbles: true,
      cancelable: true,
    });
    img().dispatchEvent(wheel);
    await fixture.whenStable();
    expect(wheel.defaultPrevented).toBe(true);
    expect(zoom()).toBe("98%");
  });

  it("toggles the fit and twice the fit on a double click", async () => {
    const { img, zoom, fixture } = await open(THREE);
    img().dispatchEvent(new MouseEvent("dblclick", { clientX: 300, clientY: 250, bubbles: true }));
    await fixture.whenStable();
    expect(zoom()).toBe("160%");
    img().dispatchEvent(new MouseEvent("dblclick", { clientX: 300, clientY: 250, bubbles: true }));
    await fixture.whenStable();
    expect(zoom()).toBe("80%");
  });

  it("zooms with the buttons, shows 100% and fits again", async () => {
    const { el, zoom, fixture } = await open(THREE);
    const button = (name: string) =>
      [...el.querySelectorAll<HTMLButtonElement>("button")].find(
        (b) => (b.getAttribute("aria-label") ?? b.textContent!.trim()) === name,
      )!;
    button("Збільшити").click();
    await fixture.whenStable();
    expect(zoom()).toBe("100%");
    button("Зменшити").click();
    button("Зменшити").click();
    await fixture.whenStable();
    expect(zoom()).toBe("64%");
    button("100%").click();
    await fixture.whenStable();
    expect(zoom()).toBe("100%");
    button("Вмістити").click();
    await fixture.whenStable();
    expect(zoom()).toBe("80%");
  });

  it("flips the checkerboard between light and dark", async () => {
    const { el, fixture } = await open(THREE);
    const stage = el.querySelector(".ce-viewer__stage")!;
    const ground = el.querySelector<HTMLButtonElement>('[aria-label="Темне тло"]')!;
    expect([stage.getAttribute("data-ground"), ground.getAttribute("aria-pressed")]).toEqual(["light", "false"]);
    ground.click();
    await fixture.whenStable();
    expect([stage.getAttribute("data-ground"), ground.getAttribute("aria-pressed")]).toEqual(["dark", "true"]);
  });

  it("says when a file does not load, and the arrows still go on", async () => {
    const { el, press, title, img } = await open([picture("broken"), picture("sun")]);
    expect(el.querySelector('.ce-viewer__state[role="alert"]')?.textContent).toContain(
      "Не вдалося відкрити картинку. Такого файлу немає.",
    );
    expect(el.querySelector(".ce-viewer__about")?.textContent).toContain("broken.svg");
    await press("ArrowRight");
    expect(title()).toBe("Рядок sun");
    expect(img().getAttribute("src")).toBe("blob:assets/quiz/sun.svg");
  });

  it("loads the pictures beside the one on screen, so the arrows show them at once", async () => {
    const { media } = await open(THREE, 1);
    expect(media.get.mock.calls.map((c) => c[2]).sort()).toEqual([
      "assets/quiz/flag.svg",
      "assets/quiz/pie.svg",
      "assets/quiz/sun.svg",
    ]);
  });
});
