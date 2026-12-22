// Where the check of a table's stand-in takes stands (a TTS voice a person listens to line by
// line). Only lines that play a stand-in now are checked; a line a person recorded, or one with no
// file, has nothing to check. The list, the table's home, the row's check and its keys read this.

import type { RecordingField, Review, Row } from "./models";
import { lineState } from "./recording-state";

/** A checked line's state, or "unchecked". "remade": made again after a note, to hear once more. */
export type CheckState = "unchecked" | "ok" | "wrong" | "remade";

export function checkState(review: Review | null | undefined): CheckState {
  const v = review?.verdict;
  return v === "ok" || v === "wrong" || v === "remade" ? v : "unchecked";
}

/** The table checks its stand-ins. */
export const checksStandIns = (field: Pick<RecordingField, "stand_in"> | null | undefined): boolean =>
  !!field?.stand_in?.review;

/** The line plays a stand-in now, so it can be checked. */
export const checkable = (
  field: Pick<RecordingField, "stand_in">,
  assets: Readonly<Record<string, string>>,
  key: string,
): boolean => checksStandIns(field) && lineState(field, assets, key) === "stand_in";

/** A line still waits for the person's ear: never checked, or made again after a note. */
export const waitsForCheck = (state: CheckState): boolean => state === "unchecked" || state === "remade";

/** How far the check is, over the lines that play a stand-in now. */
export interface CheckProgress {
  total: number;
  unchecked: number;
  ok: number;
  wrong: number;
  remade: number;
}

export function checkProgress(
  field: Pick<RecordingField, "stand_in">,
  assets: Readonly<Record<string, string>>,
  rows: readonly Row[],
  reviews: Readonly<Record<string, Review>>,
): CheckProgress {
  const p: CheckProgress = { total: 0, unchecked: 0, ok: 0, wrong: 0, remade: 0 };
  for (const r of rows) {
    if (!checkable(field, assets, r.key)) continue;
    p.total++;
    p[checkState(reviews[r.key])]++;
  }
  return p;
}

/**
 * The next line that waits for a check (a stand-in never checked, or remade), in table order:
 * after `after` and round the end when given, else from the first. Never `after` itself.
 */
export function nextToCheck(
  field: Pick<RecordingField, "stand_in">,
  assets: Readonly<Record<string, string>>,
  rows: readonly Row[],
  reviews: Readonly<Record<string, Review>>,
  after?: string,
): string | null {
  const start = after === undefined ? -1 : rows.findIndex((r) => r.key === after);
  for (let step = 1; step <= rows.length; step++) {
    const r = rows[(start + step + rows.length) % rows.length];
    if (r.key !== after && checkable(field, assets, r.key) && waitsForCheck(checkState(reviews[r.key]))) return r.key;
  }
  return null;
}
