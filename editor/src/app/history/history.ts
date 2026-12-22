// What the API answers about earlier versions (worker/src/history.ts), and how the page says when
// and by whom a version was made.

import { lang, t } from "../core/i18n";
import type { Values } from "../core/models";

/** Who made a version and when; both null for the state before the oldest commit read. */
export interface Made {
  /** The commit to bring back. */
  ref: string;
  date: string | null;
  author: string | null;
}

/** A row as it was: the columns a restore writes. */
export interface RowVersion extends Made {
  values: Values;
}

export interface RowHistoryData {
  /** Who made the row as it is now, when the history knows. */
  made: Made | null;
  /** Earlier versions, newest first, none equal to now. */
  versions: RowVersion[];
  /** Older versions exist that the list leaves out. */
  more: boolean;
}

/** A line's recording at a version: none, a stand-in take, or a person's take. */
export type TakeState = "missing" | "stand_in" | "recorded";

export interface TakeVersion extends Made {
  /** The file to listen to at `ref`; null when the line had none. */
  path: string | null;
  state: TakeState;
}

export interface TakeHistoryData {
  now: { path: string | null; state: TakeState; made: Made | null };
  versions: TakeVersion[];
  more: boolean;
}

/** "7 лист., 21:14", with the year when it is not this one. */
export function when(date: string): string {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return date;
  const year = d.getFullYear() !== new Date().getFullYear();
  return new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : "uk-UA", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

/** When and by whom: "7 лист., 21:14 · Ольга"; "Раніше" for a state older than the history read. */
export function madeText(made: Pick<Made, "date" | "author">): string {
  if (!made.date) return t("Раніше");
  return made.author ? `${when(made.date)} · ${made.author}` : when(made.date);
}
