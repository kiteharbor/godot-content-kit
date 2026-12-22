// What the editor's API answers (worker/src/handlers.ts), as the page reads it.

import type { TakeState } from "../history/history";
import { nameOf, type Translations } from "./i18n";

export interface Me {
  /** The person's name; it is shown in the head and signs their commits. */
  name: string;
  /** The email the person signed in with (Cloudflare Access). */
  email: string;
  /** IDs of the games this editor serves. */
  games: string[];
  /** The person may publish the pending edits into a game (its owner). */
  publish?: boolean;
}

/** The game's pending edits: one branch and its pull request. */
export interface Edits {
  branch: string;
  exists: boolean;
  /** Saved edits wait for review in the pull request. */
  pending: boolean;
  pr: { number: number; url: string } | null;
}

export interface CollectionRef {
  id: string;
  title: string;
  /** The title in other languages. */
  i18n?: Translations;
  /** The table has lines to be spoken and recorded. */
  recording?: boolean;
  /** The game version the table first comes in. */
  version?: string;
}

/** A version of the game, for the switch in the head (./versions.ts). */
export interface Version {
  id: string;
  title: string;
  hint?: string;
  i18n?: Translations;
}

/** A rule that gives a row its version: the first whose `match` finds something in `column`. */
export interface RowVersionRule {
  column: string;
  match: string;
  version: string;
}

export interface Game {
  game: string;
  title: string;
  /** The title in other languages. */
  i18n?: Translations;
  /** The game's versions in order; none: no switch. */
  versions?: Version[];
  collections: CollectionRef[];
  edits: Edits;
  /**
   * The commit reads come from right now: the pending edits' newest commit while edits wait, else
   * the game's own newest commit.
   */
  ref: string;
}

/** A recording's stand-in takes: a line whose file is inside `folder` still waits for a person. */
export interface StandIn {
  folder: string;
  /** What they are called, such as "TTS voice". */
  title: string;
  i18n?: Translations;
  /** A person checks the stand-ins (core/review-state.ts): the marks' file, and their own takes' folder. */
  review?: { file: string; folder: string };
}

/**
 * A person's check of a line's stand-in take: "ok", "wrong" (the note says why; `reference` is
 * their take of how it should sound) or "remade" (made again after a note; `reply` says how).
 */
export interface Review {
  verdict: string;
  note: string;
  reference: string;
  reply: string;
}

export type FieldType = "text" | "longtext" | "number" | "url" | "select" | "id" | "readonly" | "asset" | "recording";

export interface Field {
  /** The table column; a recording has none, its asset ID is the row's key. */
  column: string;
  title: string;
  /** The title and the hint in other languages. */
  i18n?: Translations;
  type: FieldType;
  /** A line under the input. */
  hint?: string;
  /** select: the values to pick from. */
  options?: string[];
  /** asset, recording: the registry JSON that maps asset IDs to files. */
  registry?: string;
  /** asset, recording: the folder for uploads. */
  folder?: string;
  /** asset: allowed extensions. */
  accept?: string[];
  /** recording: the column with the text to read. */
  text_column?: string;
  /** recording: columns shown beside it (how and where it is said). */
  note_columns?: string[];
  /** recording: sample rate of the saved WAV. */
  sample_rate?: number;
  /** recording: takes that only stand in for a person's (a generated voice), in a folder inside `folder`. */
  stand_in?: StandIn;
  /** The game version the field first comes in. */
  version?: string;
}

/** A recording field, with what the server always sends for one. */
export type RecordingField = Field & {
  type: "recording";
  registry: string;
  folder: string;
  text_column: string;
  note_columns: string[];
  sample_rate: number;
};

export interface Collection {
  id: string;
  title: string;
  /** The title in other languages. */
  i18n?: Translations;
  file: string;
  format: "csv" | "json";
  /** The column with the row's ID. */
  key: string;
  /** The column shown in the list of rows. */
  label: string;
  canAdd: boolean;
  canDelete: boolean;
  /** The game version the table first comes in. */
  version?: string;
  /** Rules that give each row its own version. */
  row_versions?: RowVersionRule[];
  fields: Field[];
}

/** Column -> cell text. */
export type Values = Record<string, string>;

export interface Row {
  key: string;
  values: Values;
}

/** A table as the page edits it: its rows at `ref`, and the registries its asset fields use. */
export interface Table {
  collection: Collection;
  /** The commit the rows were read at; previews ask for files at it. */
  ref: string;
  /** The branch the rows came from: the edit branch while edits are pending. */
  source: string;
  columns: string[];
  rows: Row[];
  /** Registry file -> asset ID -> file path. */
  registries: Record<string, Record<string, string>>;
  /** Where the stand-ins are checked: row key -> its check; a line not checked has none. */
  reviews?: Record<string, Review>;
  /** The check file could not be read: why, in the page's language. The marks then show none. */
  reviews_error?: string;
  edits: Edits;
}

/** What every write answers besides its own result. */
export interface Written {
  ref: string;
  changed: boolean;
  edits: Edits;
  /** The commit the write stands on; none when nothing was written. Not the one the table was read at: someone else saved in between. */
  parent?: string;
}

export interface RowWritten extends Written {
  row: Row;
}

export interface ReviewWritten extends Written {
  key: string;
  review: Review | null;
}

/** The answer to a batch of marks: each line's check now, and the lines whose rows are gone. */
export interface ReviewsWritten extends Written {
  reviews: Record<string, Review | null>;
  /** Lines left out because their rows are gone. */
  missing: string[];
  /** Lines the API would not take, with the reason. */
  refused: Record<string, string>;
}

export interface AssetWritten extends Written {
  asset: { id: string; path: string };
  row?: Row | null;
}

/** Everything saved in the editor that the game does not have yet (GET /api/games/:game/changes). */
export interface Changes {
  /** The commit the pending edits started from: what the game has. "Before" files are read at it. */
  base: string;
  /** The commit with the pending edits; "after" files are read at it. Equal to `base` when nothing waits. */
  head: string;
  edits: Edits;
  collections: CollectionChanges[];
  /** Changed files of this game that belong to no row listed (paths), for the owner. */
  other: string[];
  /** The pending edits are too many to list in full. */
  more: boolean;
  /** Only for a person who may publish: would the game take the edits now? */
  publish?: "ready" | "waiting" | "conflict";
}

/** A table's rows with pending edits. */
export interface CollectionChanges {
  id: string;
  title: string;
  i18n?: Translations;
  rows: RowChange[];
}

export interface RowChange {
  key: string;
  kind: "added" | "changed" | "deleted";
  /** The row's label (as in the list of rows); "" when it has none. */
  label: string;
  /** People whose saves touched the row, oldest first; [] when unknown. */
  authors: string[];
  /** ISO date of the newest such save, or null. */
  date: string | null;
  fields: FieldChange[];
}

export interface FieldChange {
  /** The table column; "" for the recording. */
  column: string;
  title: string;
  i18n?: Translations;
  type: FieldType;
  /**
   * Cell text before and after; null on the side where the row does not exist. Both null for a
   * recording. For an asset field it is the asset ID.
   */
  before: string | null;
  after: string | null;
  /** asset and recording fields: the file on each side (a game path, read at `base` / `head`), null when there is none. */
  files?: { before: string | null; after: string | null };
  /** recording: what the take is on each side. */
  takes?: { before: TakeState; after: TakeState };
  /** recording with stand-in takes: what the table calls them ("TTS voice"). */
  stand_in?: { title: string; i18n?: Translations };
}

/** A row put back as the game has it: the row now, or null when it is gone (a new row removed). */
export interface RowReverted extends Written {
  row: Row | null;
}

/** The pending edits went into the game: its edits now (none waiting) and its newest commit. */
export interface Published {
  published: true;
  edits: Edits;
  ref: string;
}

export const recordingOf = (c: Collection): RecordingField | null =>
  (c.fields.find((f) => f.type === "recording") as RecordingField | undefined) ?? null;

export const labelOf = (c: Collection, row: Row): string => (row.values[c.label] || "").trim() || row.key;

/** A column's field name in the page's language, else the column. */
export function titleOf(c: Collection, column: string): string {
  const field = c.fields.find((f) => f.column === column);
  return (field && nameOf(field)) || column;
}

/** Asset IDs and row keys that can name a file: small Latin letters, digits and "_". */
export const ID_RE = /^[a-z0-9_]+$/;

/** The key of a new row in addresses and drafts. */
export const NEW_ROW = "+";

/**
 * The address of a table's check as cards (pages/check-cards.ts), where a row's key would be: a
 * key with "~" can never name a file, so no line to check is ever hidden behind it.
 */
export const CHECK_CARDS = "~cards";

/**
 * The address of a game's pending changes (pages/changes-page.ts), where a table's ID would be:
 * "~" keeps it apart from every table, as CHECK_CARDS is from every row.
 */
export const CHANGES = "~changes";
