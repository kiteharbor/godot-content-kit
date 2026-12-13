import {
  PAD,
  STEP,
  canPan,
  clampView,
  fitScale,
  fitView,
  isFit,
  limits,
  panBy,
  pinchView,
  resizeView,
  toggleZoom,
  wheelFactor,
  zoomBy,
  zoomTo,
  type Point,
  type View,
} from "./zoom";

// A picture of 1000 x 500 on a stage whose room inside the pad is 800 x 600: it fits at 0.8,
// 800 x 400, with 16 px on the sides and 116 px above and below.
const image = { w: 1000, h: 500 };
const stage = { w: 800 + 2 * PAD, h: 600 + 2 * PAD };
/** The picture's own pixel under a point of the stage. */
const under = (v: View, at: Point) => ({ x: (at.x - v.x) / v.scale, y: (at.y - v.y) / v.scale });

describe("fitting the picture", () => {
  it("fits the whole picture inside the pad, in the middle", () => {
    expect(fitScale(image, stage)).toBe(0.8);
    expect(fitView(image, stage)).toEqual({ scale: 0.8, x: 16, y: 116 });
    expect(isFit(fitView(image, stage), image, stage)).toBe(true);
  });

  it("enlarges a small picture to fit, an SVG of 100 x 100 included", () => {
    expect(fitScale({ w: 100, h: 100 }, stage)).toBe(6);
  });

  it("zooms out to half the fit and in to eight times it, 100% always within reach", () => {
    expect(limits(image, stage)).toEqual({ min: 0.4, max: 8 });
    expect(limits({ w: 100, h: 100 }, stage)).toEqual({ min: 1, max: 48 });
  });
});

describe("zooming around a point", () => {
  const zoomed: View = { scale: 2, x: -300, y: -200 };

  it("keeps the picture's pixel under the pointer where it was", () => {
    const at = { x: 400, y: 300 };
    const z = zoomBy(zoomed, STEP, at, image, stage);
    expect(z.scale).toBeCloseTo(2.5);
    expect(under(z, at).x).toBeCloseTo(under(zoomed, at).x);
    expect(under(z, at).y).toBeCloseTo(under(zoomed, at).y);
  });

  it("zooms in from the fit around the pointer, not the middle", () => {
    const fit = fitView(image, stage);
    const at = { x: 216, y: 216 };
    const z = zoomBy(fit, 2, at, image, stage);
    expect(z.scale).toBeCloseTo(1.6);
    expect(under(z, at).x).toBeCloseTo(under(fit, at).x);
    expect(under(z, at).y).toBeCloseTo(under(fit, at).y);
  });

  it("stops at the limits", () => {
    expect(zoomTo(zoomed, 1000, { x: 0, y: 0 }, image, stage).scale).toBe(8);
    expect(zoomTo(zoomed, 0.001, { x: 0, y: 0 }, image, stage).scale).toBe(0.4);
  });

  it("puts a picture smaller than the stage back in the middle", () => {
    const z = zoomTo(zoomed, 0.5, { x: 0, y: 0 }, image, stage);
    expect(z).toEqual({ scale: 0.5, x: (stage.w - 500) / 2, y: (stage.h - 250) / 2 });
  });
});

describe("panning", () => {
  it("does not move a picture that fits", () => {
    const fit = fitView(image, stage);
    expect(canPan(fit, image, stage)).toBe(false);
    expect(panBy(fit, 120, -80, image, stage)).toEqual(fit);
  });

  it("moves a zoomed picture with the pointer", () => {
    const v: View = { scale: 2, x: -300, y: -200 };
    expect(canPan(v, image, stage)).toBe(true);
    expect(panBy(v, 50, -40, image, stage)).toEqual({ scale: 2, x: -250, y: -240 });
  });

  it("never drags an edge into the stage further than the pad", () => {
    const v: View = { scale: 2, x: -300, y: -200 };
    // 2000 x 1000 on 832 x 632: x from 832 - 16 - 2000 to 16, y from 632 - 16 - 1000 to 16.
    expect(panBy(v, 5000, 5000, image, stage)).toEqual({ scale: 2, x: 16, y: 16 });
    expect(panBy(v, -5000, -5000, image, stage)).toEqual({ scale: 2, x: -1184, y: -384 });
  });

  it("keeps a wide picture in the middle on the axis where it fits", () => {
    // At 1.0 it is 1000 x 500: wider than the stage, lower than it.
    expect(clampView({ scale: 1, x: -100, y: 0 }, image, stage)).toEqual({ scale: 1, x: -100, y: 66 });
  });
});

describe("double click", () => {
  it("goes from the fit to twice the fit at the point, then back to the fit", () => {
    const fit = fitView(image, stage);
    const at = { x: 300, y: 250 };
    const twice = toggleZoom(fit, at, image, stage);
    expect(twice.scale).toBeCloseTo(1.6);
    expect(under(twice, at).x).toBeCloseTo(under(fit, at).x);
    expect(under(twice, at).y).toBeCloseTo(under(fit, at).y);
    expect(toggleZoom(twice, at, image, stage)).toEqual(fit);
  });

  it("zooms in from a view smaller than the fit too", () => {
    expect(toggleZoom({ scale: 0.5, x: 166, y: 191 }, { x: 416, y: 316 }, image, stage).scale).toBeCloseTo(1.6);
  });
});

describe("pinch", () => {
  const start: View = { scale: 1, x: -84, y: 66 };

  it("scales with the distance between the fingers", () => {
    const v = pinchView(
      start,
      [
        { x: 300, y: 300 },
        { x: 500, y: 300 },
      ],
      [
        { x: 200, y: 300 },
        { x: 600, y: 300 },
      ],
      image,
      stage,
    );
    expect(v.scale).toBeCloseTo(2);
    // The pixel under the midpoint stays under it.
    expect(under(v, { x: 400, y: 300 }).x).toBeCloseTo(under(start, { x: 400, y: 300 }).x);
  });

  it("pans with the midpoint when the fingers move together", () => {
    const v = pinchView(
      start,
      [
        { x: 300, y: 300 },
        { x: 500, y: 300 },
      ],
      [
        { x: 250, y: 300 },
        { x: 450, y: 300 },
      ],
      image,
      stage,
    );
    expect(v).toEqual({ scale: 1, x: -134, y: 66 });
  });

  it("stays within the limits however far the fingers go", () => {
    const v = pinchView(
      start,
      [
        { x: 399, y: 300 },
        { x: 401, y: 300 },
      ],
      [
        { x: 0, y: 300 },
        { x: 800, y: 300 },
      ],
      image,
      stage,
    );
    expect(v.scale).toBe(8);
  });
});

describe("the wheel", () => {
  it("zooms in on a notch away from the person, out on a notch towards them", () => {
    expect(wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeCloseTo(Math.exp(0.2));
    expect(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeCloseTo(Math.exp(-0.2));
  });

  it("takes a trackpad pinch's small steps five times as strongly", () => {
    expect(wheelFactor({ deltaY: -4, deltaMode: 0, ctrlKey: true })).toBeCloseTo(Math.exp(0.04));
  });

  it("counts lines and pages, and never zooms more than one button press per event", () => {
    expect(wheelFactor({ deltaY: -3, deltaMode: 1, ctrlKey: false })).toBeCloseTo(Math.exp(0.198));
    expect(wheelFactor({ deltaY: -1, deltaMode: 2, ctrlKey: false })).toBe(STEP);
    expect(wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: true })).toBe(1 / STEP);
  });
});

describe("a stage that changes size", () => {
  it("fits the fitted picture again", () => {
    const bigger = { w: 1032, h: 632 };
    expect(resizeView(fitView(image, stage), image, stage, bigger)).toEqual(fitView(image, bigger));
  });

  it("keeps a zoomed picture's scale and what was in the middle", () => {
    const v: View = { scale: 2, x: -300, y: -200 };
    const bigger = { w: 1032, h: 832 };
    const r = resizeView(v, image, stage, bigger);
    expect(r.scale).toBe(2);
    expect(under(r, { x: bigger.w / 2, y: bigger.h / 2 })).toEqual(under(v, { x: stage.w / 2, y: stage.h / 2 }));
  });
});
