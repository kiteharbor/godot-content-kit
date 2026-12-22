// The finger's sums for the check's cards (pages/check-cards.ts) and a take's waveform
// (recording/wave.ts), as plain functions so they are tested without a browser.

/** Which way a card went: right is "Правильно", left "Неправильно". */
export type SwipeMark = "ok" | "wrong";

/** How far a card goes, as a share of its width, to count when let go slowly. */
const SHARE = 0.3;
/** The least distance that counts, for a narrow card. */
const MIN_PX = 72;
/** A flick: this fast (px per ms) the way it moves counts after a shorter way. */
const FLICK = 0.5;
const FLICK_MIN_PX = 28;

/** The distance at which a slow swipe counts. */
const reach = (width: number): number => Math.max(MIN_PX, width * SHARE);

/**
 * What a card let go after `dx` px (right is positive) at `velocity` px per ms says: a mark when it
 * went far enough, or was flicked the same way; null when it goes back to its place.
 */
export function swipeMark(dx: number, velocity: number, width: number): SwipeMark | null {
  const far = Math.abs(dx) >= reach(width);
  const flick = Math.abs(velocity) >= FLICK && Math.abs(dx) >= FLICK_MIN_PX && Math.sign(velocity) === Math.sign(dx);
  if (!far && !flick) return null;
  return dx > 0 ? "ok" : "wrong";
}

/** How sure a swipe looks while the card moves, 0 to 1: the word on the card shows this much. */
export const swipeStrength = (dx: number, width: number): number => Math.min(1, Math.abs(dx) / reach(width));

/** Where `x` falls along a box from `left`, `width` wide: 0 at its start, 1 at its end. */
export const fractionAt = (x: number, left: number, width: number): number =>
  width > 0 ? Math.max(0, Math.min(1, (x - left) / width)) : 0;
