import { fractionAt, swipeMark, swipeStrength } from "./swipe";

describe("a card let go", () => {
  it("marks right far enough to the right, wrong far enough to the left, as a share of its width", () => {
    expect(swipeMark(120, 0, 360)).toBe("ok");
    expect(swipeMark(-120, 0, 360)).toBe("wrong");
    expect(swipeMark(100, 0, 360), "a third of the card is 108 px").toBeNull();
    expect(swipeMark(-200, 0, 800), "a wide card asks for more").toBeNull();
    expect(swipeMark(-250, 0, 800)).toBe("wrong");
  });

  it("asks for some distance on a narrow card", () => {
    expect(swipeMark(70, 0, 120)).toBeNull();
    expect(swipeMark(72, 0, 120)).toBe("ok");
  });

  it("counts a flick the way it moves after a short way, never one back or on the spot", () => {
    expect(swipeMark(40, 0.8, 360)).toBe("ok");
    expect(swipeMark(-40, -0.8, 360)).toBe("wrong");
    expect(swipeMark(40, -0.8, 360), "flicked back").toBeNull();
    expect(swipeMark(10, 2, 360), "too short").toBeNull();
    expect(swipeMark(40, 0.3, 360), "too slow").toBeNull();
    expect(swipeMark(0, 0, 360)).toBeNull();
  });

  it("shows its word as strongly as it is close to counting", () => {
    expect(swipeStrength(0, 360)).toBe(0);
    expect(swipeStrength(54, 360)).toBeCloseTo(0.5);
    expect(swipeStrength(-54, 360)).toBeCloseTo(0.5);
    expect(swipeStrength(400, 360)).toBe(1);
  });
});

describe("a point on the waveform", () => {
  it("is the share of the way along it, never outside it", () => {
    expect(fractionAt(150, 100, 200)).toBe(0.25);
    expect(fractionAt(50, 100, 200)).toBe(0);
    expect(fractionAt(400, 100, 200)).toBe(1);
    expect(fractionAt(150, 100, 0), "a box with no width yet").toBe(0);
  });
});
