// Where the viewer draws the picture and how big, as plain numbers, so zoom and pan are tested
// without a browser. A view is the picture's top-left corner in the stage's pixels and its scale
// (screen pixels per picture pixel). The viewer sizes the <img> by the scale itself, never with a
// CSS transform, so the browser draws an SVG afresh at every zoom and it stays sharp.

export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface View {
  scale: number;
  x: number;
  y: number;
}

/** One press of the + or - button or key. */
export const STEP = 1.25;
/** Room kept around the picture when it fits the stage. */
export const PAD = 16;

/** The scale at which the whole picture fits the stage, smaller or larger than its own size. */
export function fitScale(image: Size, stage: Size, pad = PAD): number {
  const w = Math.max(1, stage.w - 2 * pad);
  const h = Math.max(1, stage.h - 2 * pad);
  return Math.min(w / Math.max(1, image.w), h / Math.max(1, image.h));
}

/** How far out and in: down to half the fit (or 100%), up to 8 times the fit (or 800%). */
export function limits(image: Size, stage: Size, pad = PAD): { min: number; max: number } {
  const fit = fitScale(image, stage, pad);
  return { min: Math.min(fit / 2, 1), max: Math.max(8, fit * 8) };
}

/** One axis: a picture smaller than the stage sits in the middle, a larger one keeps its edges out. */
function place(pos: number, size: number, room: number, pad: number): number {
  if (size <= room - 2 * pad) return (room - size) / 2;
  return Math.min(pad, Math.max(room - pad - size, pos));
}

/** The view within the limits, the picture never dragged out of sight. */
export function clampView(view: View, image: Size, stage: Size, pad = PAD): View {
  const { min, max } = limits(image, stage, pad);
  const scale = Math.min(max, Math.max(min, view.scale));
  return {
    scale,
    x: place(view.x, image.w * scale, stage.w, pad),
    y: place(view.y, image.h * scale, stage.h, pad),
  };
}

/** The whole picture, in the middle. */
export function fitView(image: Size, stage: Size, pad = PAD): View {
  return clampView({ scale: fitScale(image, stage, pad), x: 0, y: 0 }, image, stage, pad);
}

/** True when the view is the fit, give or take rounding. */
export function isFit(view: View, image: Size, stage: Size, pad = PAD): boolean {
  return Math.abs(view.scale / fitScale(image, stage, pad) - 1) < 1e-3;
}

/** Zooms to `scale` (kept within the limits) so the picture's point under `at` stays under it. */
export function zoomTo(view: View, scale: number, at: Point, image: Size, stage: Size, pad = PAD): View {
  const { min, max } = limits(image, stage, pad);
  const s = Math.min(max, Math.max(min, scale));
  const k = s / view.scale;
  return clampView({ scale: s, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k }, image, stage, pad);
}

/** Zooms by `factor` around `at`. */
export function zoomBy(view: View, factor: number, at: Point, image: Size, stage: Size, pad = PAD): View {
  return zoomTo(view, view.scale * factor, at, image, stage, pad);
}

/** The stage's middle: where the buttons and keys zoom around. */
export function centre(stage: Size): Point {
  return { x: stage.w / 2, y: stage.h / 2 };
}

/** A drag: the picture follows the pointer as far as its edges allow. */
export function panBy(view: View, dx: number, dy: number, image: Size, stage: Size, pad = PAD): View {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, image, stage, pad);
}

/** The picture is larger than the stage, so a drag moves it. */
export function canPan(view: View, image: Size, stage: Size, pad = PAD): boolean {
  return image.w * view.scale > stage.w - 2 * pad + 0.5 || image.h * view.scale > stage.h - 2 * pad + 0.5;
}

/** A double click or a double tap: from the fit (or smaller) to twice the fit at that point, else back to the fit. */
export function toggleZoom(view: View, at: Point, image: Size, stage: Size, pad = PAD): View {
  const fit = fitScale(image, stage, pad);
  return view.scale <= fit * 1.001 ? zoomTo(view, fit * 2, at, image, stage, pad) : fitView(image, stage, pad);
}

/**
 * Two fingers: the scale follows the distance between them, and the picture's point under their
 * first midpoint follows the midpoint, so pinch and pan work in one gesture.
 */
export function pinchView(
  start: View,
  from: [Point, Point],
  to: [Point, Point],
  image: Size,
  stage: Size,
  pad = PAD,
): View {
  const d0 = Math.max(1, Math.hypot(from[0].x - from[1].x, from[0].y - from[1].y));
  const d1 = Math.hypot(to[0].x - to[1].x, to[0].y - to[1].y);
  const { min, max } = limits(image, stage, pad);
  const s = Math.min(max, Math.max(min, start.scale * (d1 / d0)));
  const m0 = { x: (from[0].x + from[1].x) / 2, y: (from[0].y + from[1].y) / 2 };
  const m1 = { x: (to[0].x + to[1].x) / 2, y: (to[0].y + to[1].y) / 2 };
  const px = (m0.x - start.x) / start.scale;
  const py = (m0.y - start.y) / start.scale;
  return clampView({ scale: s, x: m1.x - px * s, y: m1.y - py * s }, image, stage, pad);
}

/**
 * The zoom of one wheel event. A trackpad pinch comes as a wheel event with ctrlKey and small
 * deltas, so it counts five times as much per pixel; one event never zooms more than a button press.
 */
export function wheelFactor(e: { deltaY: number; deltaMode: number; ctrlKey: boolean }): number {
  const px = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
  const f = Math.exp(-px * (e.ctrlKey ? 0.01 : 0.002));
  return Math.min(STEP, Math.max(1 / STEP, f));
}

/**
 * The stage changed size (a window resize, a phone turned): a fitted picture fits again, a zoomed
 * one keeps its scale and the point at the middle.
 */
export function resizeView(view: View, image: Size, before: Size, after: Size, pad = PAD): View {
  if (isFit(view, image, before, pad)) return fitView(image, after, pad);
  return clampView(
    { ...view, x: view.x + (after.w - before.w) / 2, y: view.y + (after.h - before.h) / 2 },
    image,
    after,
    pad,
  );
}
