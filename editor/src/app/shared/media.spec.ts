import { Injector, runInInjectionContext } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { media } from "./media";

/** A window whose width the test sets: the one query it is asked about matches below 601 px. */
function fakeWindow(width: number) {
  const listeners = new Set<(e: { matches: boolean }) => void>();
  const list = {
    get matches() {
      return width <= 600;
    },
    addEventListener: (_: string, f: (e: { matches: boolean }) => void) => listeners.add(f),
    removeEventListener: (_: string, f: (e: { matches: boolean }) => void) => listeners.delete(f),
  };
  return {
    matchMedia: vi.fn(() => list),
    resize(to: number) {
      width = to;
      for (const f of listeners) f({ matches: list.matches });
    },
    listeners,
  };
}

describe("a media query as a signal", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows the window across the phone's width, and stops listening once its owner goes", () => {
    const win = fakeWindow(1280);
    vi.stubGlobal("matchMedia", win.matchMedia);
    const injector = Injector.create({ providers: [], parent: TestBed.inject(Injector) });
    const phone = runInInjectionContext(injector, () => media("(max-width: 600px)"));
    expect(win.matchMedia).toHaveBeenCalledWith("(max-width: 600px)");
    expect(phone()).toBe(false);
    win.resize(390);
    expect(phone()).toBe(true);
    win.resize(1024);
    expect(phone()).toBe(false);
    injector.destroy();
    expect(win.listeners.size).toBe(0);
  });

  it("is false where the browser cannot tell", () => {
    vi.stubGlobal("matchMedia", undefined);
    const phone = TestBed.runInInjectionContext(() => media("(max-width: 600px)"));
    expect(phone()).toBe(false);
  });
});
