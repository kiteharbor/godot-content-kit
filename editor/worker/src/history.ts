// The history of a row and of a line's recording, from git: the commits that changed the table or
// the line's take, newest first, made into the versions the page lists with "Повернути цю версію".
// Pure functions here; handlers/history.ts reads the commits and the files.

import { PR_TITLE } from "./edits.ts";
import type { CommitInfo } from "./github.ts";

/** How many old versions of a table a row's history reads at most (a Worker has 50 requests). */
export const ROW_READS = 8;
/** How many commits of a line's take its history reads at most. */
export const TAKE_READS = 10;

/** A state of a row or a take, after one commit (or before the oldest one read). */
export interface Step<T> {
  /** The commit after which it looked like this; for the state before the oldest commit read, that commit's parent. */
  ref: string;
  /** When and by whom that commit was made; null for the state before the oldest commit read. */
  date: string | null;
  author: string | null;
  /** Equal for equal states. */
  same: string;
  value: T;
}

/** Who made a state and when; null when it is older than the commits read. */
export interface Made {
  ref: string;
  date: string | null;
  author: string | null;
}

/** The first line of a commit message. */
export const subject = (message: string): string => message.split("\n", 1)[0];

/** A commit as a step: its SHA, its date and its author's name. */
export function stepOf<T>(commit: CommitInfo, same: string, value: T): Step<T> {
  return {
    ref: commit.sha,
    date: commit.commit.author?.date ?? null,
    author: commit.commit.author?.name ?? null,
    same,
    value,
  };
}

/**
 * Whether a commit of the table may have changed row `key`: the editor's own commits name the row
 * ("content(<collection>): edit <key>", "add", "restore", a picture "for <key>"), and the editor's
 * pull request may come back squashed into one commit with its title.
 */
export function aboutRow(message: string, collection: string, key: string): boolean {
  const line = subject(message);
  if (line.startsWith(PR_TITLE)) return true;
  const prefix = `content(${collection}): `;
  if (!line.startsWith(prefix)) return false;
  const what = line.slice(prefix.length).split(" ");
  if (["edit", "add"].includes(what[0]) && what.length === 2 && what[1] === key) return true;
  // "restore <key> as of <commit>", never "restore recording for <key> as of <commit>".
  if (what[0] === "restore" && what.length === 5 && what[1] === key && what[2] === "as") return true;
  return what.length === 3 && what[1] === "for" && what[2] === key;
}

/**
 * The versions from steps newest first: consecutive equal states become one, said to be made by its
 * oldest step; the states equal to `current` are left out, and when the newest one is, it says who
 * made the current state. A state the list already has is not listed again: it is a list of what
 * can come back, and the newest time a state was made says enough.
 */
export function versionsOf<T>(steps: Step<T>[], current: string): { current: Made | null; versions: Step<T>[] } {
  const runs: Step<T>[] = [];
  for (const step of steps) {
    if (runs.length && runs[runs.length - 1].same === step.same) runs[runs.length - 1] = step;
    else runs.push(step);
  }
  const made = runs[0]?.same === current ? { ref: runs[0].ref, date: runs[0].date, author: runs[0].author } : null;
  const seen = new Set([current]);
  const versions = runs.filter((r) => !seen.has(r.same) && seen.add(r.same));
  return { current: made, versions };
}

/**
 * Commit lists of several files merged into one, newest first (by the author's date, as the lists
 * are), each commit once, at most `count`.
 */
export function mergeCommits(lists: CommitInfo[][], count: number): CommitInfo[] {
  const seen = new Map<string, CommitInfo>();
  for (const list of lists) for (const c of list) if (!seen.has(c.sha)) seen.set(c.sha, c);
  const time = (c: CommitInfo) => Date.parse(c.commit.author?.date ?? "") || 0;
  return [...seen.values()].sort((a, b) => time(b) - time(a)).slice(0, count);
}

/** A line's recording at a version: none, a stand-in take, or a person's take. */
export type TakeState = "missing" | "stand_in" | "recorded";

export function takeState(path: string | null, standIn: string | undefined): TakeState {
  if (path === null) return "missing";
  return standIn && path.startsWith(`${standIn}/`) ? "stand_in" : "recorded";
}

/**
 * The commits that brought a line's take back ("content(<collection>): restore recording for <key>
 * as of <commit>"), each with the commit whose take it wrote again.
 */
export function takeRestores(commits: CommitInfo[], collection: string, key: string): Map<string, string> {
  const prefix = `content(${collection}): restore recording for ${key} as of `;
  const out = new Map<string, string>();
  for (const c of commits) {
    const line = subject(c.commit.message);
    const ref = line.startsWith(prefix) ? line.slice(prefix.length) : "";
    if (/^[0-9a-f]{40}$/.test(ref)) out.set(c.sha, ref);
  }
  return out;
}

/**
 * What tells two versions of a take apart. A file the line's own takes are written to (`watched`)
 * changes with every commit that touched it, so its bytes are the ones of the newest commit at or
 * before this one that did (`touches`: path -> SHAs, `order`: SHAs newest first); a commit that
 * brought an older take back (`restores`) holds the bytes of that take. Any other file, such as a
 * stand-in take, is told apart by its path.
 * @param from Index in `order` of the commit the state follows; `order.length` for the state before them all.
 */
export function takeIdentity(
  path: string | null,
  from: number,
  order: string[],
  touches: Map<string, Set<string>>,
  restores = new Map<string, string>(),
): string {
  if (path === null) return "none";
  const shas = touches.get(path);
  if (!shas) return path;
  for (let j = from; j < order.length; j++) {
    if (!shas.has(order[j])) continue;
    const back = restores.get(order[j]);
    if (!back) return `${path}@${order[j]}`;
    const k = order.indexOf(back);
    // The take brought back is as it was at that older commit (one the list may not reach).
    return k > j ? takeIdentity(path, k, order, touches, restores) : `${path}@${back}`;
  }
  return `${path}@older`;
}
