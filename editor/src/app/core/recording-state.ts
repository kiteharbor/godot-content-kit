// Where each line of a recording table stands. A line has no file yet, or only a stand-in take (a
// generated voice the game plays until a person records the line, when the game's editor.json
// names a stand-in folder for the recording), or a person's recording. The list, the table's
// home, the recording panel and the game's tables all count and mark lines through this.

import type { RecordingField, Row, Table } from "./models";

export type LineState = "missing" | "stand_in" | "recorded";

/** Asset ID -> file of the recording's registry, as the table was read. */
export const recordingAssets = (
  table: Pick<Table, "registries">,
  field: Pick<RecordingField, "registry">,
): Readonly<Record<string, string>> => table.registries[field.registry] ?? {};

/** A line's state from the registry: no entry, an entry inside the stand-in folder, or another file. */
export function lineState(
  field: Pick<RecordingField, "stand_in">,
  assets: Readonly<Record<string, string>>,
  key: string,
): LineState {
  if (!Object.hasOwn(assets, key)) return "missing";
  const standIn = field.stand_in?.folder;
  return standIn && assets[key].startsWith(`${standIn}/`) ? "stand_in" : "recorded";
}

/** How far a table's recording is: its lines, and how many are recorded, stand-ins or missing. */
export interface Progress {
  total: number;
  recorded: number;
  standIn: number;
  missing: number;
}

export function progressOf(
  field: Pick<RecordingField, "stand_in">,
  assets: Readonly<Record<string, string>>,
  rows: readonly Row[],
): Progress {
  const p: Progress = { total: rows.length, recorded: 0, standIn: 0, missing: 0 };
  for (const r of rows) {
    const state = lineState(field, assets, r.key);
    if (state === "recorded") p.recorded++;
    else if (state === "stand_in") p.standIn++;
    else p.missing++;
  }
  return p;
}

/** The sum of several tables' progress, for the game as a whole. */
export const addProgress = (all: readonly Progress[]): Progress =>
  all.reduce(
    (sum, p) => ({
      total: sum.total + p.total,
      recorded: sum.recorded + p.recorded,
      standIn: sum.standIn + p.standIn,
      missing: sum.missing + p.missing,
    }),
    { total: 0, recorded: 0, standIn: 0, missing: 0 },
  );

/** A share as a whole percent, rounded down so 999 of 1000 never reads as 100%. */
export const percent = (part: number, total: number): number => (total ? Math.floor((part / total) * 100) : 0);

/**
 * The next line that still waits for a person's recording (no file, or a stand-in), in table
 * order: after `after` and round the end when given, else from the first. Never `after` itself.
 */
export function nextToRecord(
  field: Pick<RecordingField, "stand_in">,
  assets: Readonly<Record<string, string>>,
  rows: readonly Row[],
  after?: string,
): string | null {
  const start = after === undefined ? -1 : rows.findIndex((r) => r.key === after);
  for (let step = 1; step <= rows.length; step++) {
    const r = rows[(start + step + rows.length) % rows.length];
    if (r.key !== after && lineState(field, assets, r.key) !== "recorded") return r.key;
  }
  return null;
}
