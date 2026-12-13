// How fresh a table on the page is: when it was read, how the note about it reads as the minutes
// pass (shared/fresh-note.ts), and whether someone has saved since (pages/collection-context.ts).

import { lang, t } from "./i18n";
import type { Game, Table } from "./models";

/** From this many minutes the note stands out and asks to read the table again. */
export const AGING_MINUTES = 5;
/** From this many minutes "Оновити" is the note's main button. */
export const OLD_MINUTES = 10;
/** Coming back to the tab asks the server whether anyone saved, once the table is this old (ms). */
export const LOOK_AGAIN_AFTER_MS = 60_000;

/** A table read under AGING_MINUTES ago, from then on, and from OLD_MINUTES on. */
export type Freshness = "fresh" | "aging" | "old";

/** Whole minutes from `readAt` to `now` (ms, this device's clock); 0 when the clock went back. */
export const minutesSince = (readAt: number, now: number): number => Math.max(0, Math.floor((now - readAt) / 60_000));

export function freshness(minutes: number): Freshness {
  return minutes >= OLD_MINUTES ? "old" : minutes >= AGING_MINUTES ? "aging" : "fresh";
}

/** "14:05", as the page's language writes the time of day. */
export function clock(at: number): string {
  return new Intl.DateTimeFormat(lang() === "en" ? "en-GB" : "uk-UA", { hour: "2-digit", minute: "2-digit" }).format(
    at,
  );
}

/** The note about a table's freshness, as the page shows it. */
export interface FreshNoteView {
  text: string;
  /** Stands out, with "Оновити" beside it. */
  highlighted: boolean;
  /** "Оновити" is the main button. */
  urgent: boolean;
}

/**
 * What the note says for a table read at `readAt`, seen at `now`. `moved`: someone is known to
 * have saved after it was read, which stands out at once, whatever the table's age.
 */
export function freshNote(readAt: number, now: number, moved: boolean): FreshNoteView {
  const time = clock(readAt);
  if (moved)
    return {
      text: t("Після {time} хтось зберіг зміни. Оновіть, перш ніж правити.", { time }),
      highlighted: true,
      urgent: true,
    };
  const minutes = minutesSince(readAt, now);
  const level = freshness(minutes);
  if (level === "fresh") return { text: t("Дані завантажено о {time}.", { time }), highlighted: false, urgent: false };
  const text =
    minutes < 60
      ? t("Дані завантажено о {time}, це {n} хв тому. Перед правками оновіть: хтось міг уже щось змінити.", {
          time,
          n: minutes,
        })
      : t("Дані завантажено о {time}, це понад {n} год тому. Перед правками оновіть: хтось міг уже щось змінити.", {
          time,
          n: Math.floor(minutes / 60),
        });
  return { text, highlighted: true, urgent: level === "old" };
}

/**
 * Whether the game moved on after `table` was read, by the game as the server has it now. While
 * edits wait: its newest commit is not the one the table was read at (or last written at by this
 * page), and not this page's own save elsewhere (`madeHere`). With nothing waiting: the table came
 * from the edits, which have since been published.
 */
export function movedSince(
  table: Pick<Table, "ref" | "source" | "edits">,
  now: Pick<Game, "ref" | "edits">,
  madeHere: (ref: string) => boolean = () => false,
): boolean {
  if (now.edits.pending) return now.ref !== table.ref && !madeHere(now.ref);
  return table.source === table.edits.branch;
}
