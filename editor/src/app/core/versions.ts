// The version switch in the head: a game whose editor.json lists "versions" (such as the first
// one in the store, then the ones after it) can show only what one version carries. Each version
// carries everything of the ones before it, so choosing the second shows the first's tables, rows
// and fields too. Nothing is removed: a hidden row or field is only out of sight, and the choice
// is kept per game on this device (`ce.version.<game>` in its storage).

import { signal } from "@angular/core";
import type { Collection, Field, Game, Values, Version } from "./models";

/** The switch's value for "every version": nothing hidden. */
export const ALL = "";

const STORE = "ce.version.";
const chosen = signal<Readonly<Record<string, string>>>({});

function saved(game: string): string {
  try {
    return localStorage.getItem(STORE + game) ?? ALL;
  } catch {
    return ALL;
  }
}

/** The version chosen for a game, or ALL; a choice the game no longer lists counts as ALL. */
export function chosenVersion(game: Pick<Game, "game" | "versions"> | null): string {
  if (!game?.versions?.length) return ALL;
  const id = chosen()[game.game] ?? saved(game.game);
  return game.versions.some((v) => v.id === id) ? id : ALL;
}

/** Chooses a version for a game (ALL for every one) and keeps the choice on this device. */
export function chooseVersion(game: string, id: string): void {
  chosen.update((all) => ({ ...all, [game]: id }));
  try {
    if (id === ALL) localStorage.removeItem(STORE + game);
    else localStorage.setItem(STORE + game, id);
  } catch {
    // A private window keeps the choice for this visit only.
  }
}

/**
 * Whether something that first comes in version `item` shows while `choice` is chosen: always
 * with ALL; else when `item` is that version or one before it. Without a version of its own a
 * thing is in the first one; a version the game does not list never hides anything.
 */
export function shows(versions: readonly Version[] | undefined, choice: string, item: string | undefined): boolean {
  if (choice === ALL || !versions?.length) return true;
  const limit = versions.findIndex((v) => v.id === choice);
  if (limit === -1) return true;
  const at = item === undefined ? 0 : versions.findIndex((v) => v.id === item);
  return at <= limit;
}

const patterns = new Map<string, RegExp>();

function pattern(source: string): RegExp {
  let re = patterns.get(source);
  if (!re) {
    re = new RegExp(source, "u");
    patterns.set(source, re);
  }
  return re;
}

/** The version a row first comes in: the first of the table's rules that matches, else the table's. */
export function rowVersion(c: Pick<Collection, "version" | "row_versions">, values: Values): string | undefined {
  for (const rule of c.row_versions ?? []) {
    if (pattern(rule.match).test(values[rule.column] ?? "")) return rule.version;
  }
  return c.version;
}

/** Whether a field shows while `choice` is chosen. */
export const fieldShows = (
  versions: readonly Version[] | undefined,
  choice: string,
  f: Pick<Field, "version">,
): boolean => shows(versions, choice, f.version);
