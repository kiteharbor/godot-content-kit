import { autoplay, setAutoplay } from "./autoplay";

describe("autoplay", () => {
  afterEach(() => {
    setAutoplay(false);
    vi.restoreAllMocks();
  });

  it("is off until turned on, and the device keeps the choice", () => {
    expect(autoplay()).toBe(false);
    setAutoplay(true);
    expect(autoplay()).toBe(true);
    expect(localStorage.getItem("ce.autoplay")).toBe("on");
    setAutoplay(false);
    expect(autoplay()).toBe(false);
    expect(localStorage.getItem("ce.autoplay")).toBeNull();
  });

  it("still turns on for the visit where the storage is closed, as in a private window", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("closed", "SecurityError");
    });
    expect(() => setAutoplay(true)).not.toThrow();
    expect(autoplay()).toBe(true);
  });
});
