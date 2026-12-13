import { TestBed } from "@angular/core/testing";
import { vi } from "vitest";
import { MediaFiles } from "../core/media-files";
import { Toasts } from "../core/toasts";
import { Player } from "../recording/player";
import { ChangeFile } from "./change-file";

const REF = "a".repeat(40);
const tick = () => new Promise((r) => setTimeout(r));

/** A file of a pending change at commit REF, with the files answered by `at`. */
async function show(path: string, at: MediaFiles["at"] = async () => ({ blob: new Blob(["x"]), url: "blob:file" })) {
  const toasts = { ok: vi.fn(), error: vi.fn() };
  const media = { at: vi.fn(at) };
  TestBed.configureTestingModule({
    providers: [
      { provide: MediaFiles, useValue: media },
      { provide: Toasts, useValue: toasts },
    ],
  });
  const fixture = TestBed.createComponent(ChangeFile);
  fixture.componentRef.setInput("game", "g");
  fixture.componentRef.setInput("gitRef", REF);
  fixture.componentRef.setInput("path", path);
  fixture.componentRef.setInput("label", "Було");
  await fixture.whenStable();
  const settle = async () => {
    await tick();
    await fixture.whenStable();
  };
  return { fixture, el: fixture.nativeElement as HTMLElement, media, toasts, settle };
}

describe("a file of a pending change", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetches a picture as it was at the commit only when it comes near the screen", async () => {
    let near: () => void = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
          near = () => seen([{ isIntersecting: true }]);
        }
        observe(): void {}
        disconnect = disconnect;
      },
    );
    const { el, media, settle } = await show("assets/pics/flag.svg");
    expect(media.at).not.toHaveBeenCalled();
    expect(el.querySelector(".wb-spinner")).not.toBeNull();
    near();
    await settle();
    expect(media.at).toHaveBeenCalledWith("g", REF, "assets/pics/flag.svg");
    expect(disconnect).toHaveBeenCalled();
    const img = el.querySelector("img")!;
    expect([img.getAttribute("src"), img.alt]).toEqual(["blob:file", "Було"]);
  });

  it("shows a picture at once where the browser cannot tell what is near, and again for another commit", async () => {
    const { el, media, fixture, settle } = await show("assets/pics/flag.png", async (_game, ref) => ({
      blob: new Blob(),
      url: `blob:${ref[0]}`,
    }));
    await settle();
    expect(el.querySelector("img")?.getAttribute("src")).toBe("blob:a");
    fixture.componentRef.setInput("gitRef", "b".repeat(40));
    await settle();
    expect(media.at).toHaveBeenLastCalledWith("g", "b".repeat(40), "assets/pics/flag.png");
    expect(el.querySelector("img")?.getAttribute("src")).toBe("blob:b");
  });

  it("says why a picture could not be fetched", async () => {
    const { el, settle } = await show("assets/pics/flag.webp", async () => {
      throw new Error("Файлу немає.");
    });
    await settle();
    expect(el.querySelector(".ce-error")?.textContent).toBe("Файлу немає.");
    expect(el.querySelector("img")).toBeNull();
  });

  it("fetches a sound on the press and plays it through the page's one player, with Пауза while it sounds", async () => {
    const { el, media, settle } = await show("assets/voice/flag.wav");
    const player = TestBed.inject(Player);
    const play = vi.spyOn(player, "play").mockImplementation(async (id, load) => {
      await load();
      player.loaded.set(id);
      player.playing.set(true);
      return "playing";
    });
    const pause = vi.spyOn(player, "pause").mockImplementation(() => player.playing.set(false));
    const button = () => el.querySelector<HTMLButtonElement>("button")!;
    expect(button().textContent?.trim()).toBe("Було");
    expect(media.at).not.toHaveBeenCalled();
    button().click();
    await settle();
    expect(media.at).toHaveBeenCalledWith("g", REF, "assets/voice/flag.wav");
    expect(play.mock.calls[0][0]).toBe(`change:${REF}:assets/voice/flag.wav`);
    expect(button().textContent?.trim()).toBe("Пауза");
    button().click();
    await settle();
    expect(pause).toHaveBeenCalled();
    expect(button().textContent?.trim()).toBe("Було");
  });

  it("says so when the sound cannot be fetched or played, and stops its sound when it leaves the page", async () => {
    let fail = true;
    const { el, toasts, fixture, settle } = await show("assets/voice/flag.ogg", async () => {
      if (fail) throw new Error("Немає зв’язку.");
      return { blob: new Blob(), url: "blob:sound" };
    });
    const player = TestBed.inject(Player);
    const play = vi.spyOn(player, "play").mockResolvedValue("failed");
    const stop = vi.spyOn(player, "stop").mockImplementation(() => {});
    el.querySelector<HTMLButtonElement>("button")!.click();
    await settle();
    expect(toasts.error).toHaveBeenLastCalledWith("Немає зв’язку.");
    expect(play).not.toHaveBeenCalled();
    fail = false;
    el.querySelector<HTMLButtonElement>("button")!.click();
    await settle();
    expect(toasts.error).toHaveBeenLastCalledWith("Цей браузер не може відтворити запис.");
    expect(el.querySelector("button")?.textContent?.trim()).toBe("Було");
    fixture.destroy();
    expect(stop).toHaveBeenCalledWith(`change:${REF}:assets/voice/flag.ogg`);
  });

  it("names any other file by its path", async () => {
    const { el, media } = await show("data/extra.json");
    expect(el.querySelector("code")?.textContent).toBe("data/extra.json");
    expect(media.at).not.toHaveBeenCalled();
  });
});
