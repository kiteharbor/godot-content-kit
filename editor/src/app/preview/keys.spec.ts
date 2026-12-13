import { viewerAction, wrapTab } from "./keys";

const key = (key: string, more: Partial<KeyboardEvent> = {}) =>
  viewerAction({ key, code: "", altKey: false, ctrlKey: false, metaKey: false, ...more });

describe("the viewer's keys", () => {
  it("closes on Esc", () => {
    expect(key("Escape")).toBe("close");
  });

  it("zooms in on + and =, out on - and _, and fits on 0", () => {
    expect(["+", "=", "-", "_", "0"].map((k) => key(k))).toEqual(["zoomIn", "zoomIn", "zoomOut", "zoomOut", "fit"]);
  });

  it("zooms with the number pad whatever its key writes", () => {
    expect(key("Unidentified", { code: "NumpadAdd" })).toBe("zoomIn");
    expect(key("Unidentified", { code: "NumpadSubtract" })).toBe("zoomOut");
    expect(key("Insert", { code: "Numpad0" })).toBe("fit");
  });

  it("zooms the picture, not the page, on Ctrl or Cmd with +, - and 0", () => {
    expect(key("=", { ctrlKey: true })).toBe("zoomIn");
    expect(key("-", { ctrlKey: true })).toBe("zoomOut");
    expect(key("0", { metaKey: true })).toBe("fit");
  });

  it("goes to the previous and next picture on the arrows", () => {
    expect(key("ArrowLeft")).toBe("previous");
    expect(key("ArrowRight")).toBe("next");
  });

  it("leaves Alt, Ctrl with the arrows and other keys to the browser", () => {
    expect(key("ArrowLeft", { altKey: true })).toBeNull();
    expect(key("ArrowRight", { ctrlKey: true })).toBeNull();
    expect(key("+", { altKey: true })).toBeNull();
    expect(key("Escape", { ctrlKey: true })).toBeNull();
    expect(["a", "Enter", " ", "ArrowUp", "1"].map((k) => key(k))).toEqual([null, null, null, null, null]);
  });
});

describe("Tab inside the viewer", () => {
  const controls = ["close", "minus", "plus", "fit"];

  it("goes from the last control to the first, and back with Shift", () => {
    expect(wrapTab(controls, "fit", false)).toBe("close");
    expect(wrapTab(controls, "close", true)).toBe("fit");
  });

  it("lets the browser step between the controls in between", () => {
    expect(wrapTab(controls, "minus", false)).toBeNull();
    expect(wrapTab(controls, "plus", true)).toBeNull();
  });

  it("brings focus that is outside the controls back in", () => {
    expect(wrapTab(controls, null, false)).toBe("close");
    expect(wrapTab(controls, "elsewhere", true)).toBe("fit");
    expect(wrapTab([], null, false)).toBeNull();
  });
});
