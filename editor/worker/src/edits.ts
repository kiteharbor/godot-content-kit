// The edit branch and its pull request. All saves of a game go to its own branch,
// `content/edits-<game>`, and the editor keeps one pull request open from it into the game's base
// branch. Two games of one repository (two editions) never share a branch, so each is reviewed and
// published on its own.
//
// Branch states:
// - missing: the next save creates it at the new commit (made on top of the base head);
// - live: it has an open pull request, or commits that never went through one (a save whose
//   pull request failed to open); saves build on it;
// - spent: its pull request was merged or closed, or it has nothing the base lacks; reads come
//   from the base, and the next save moves it (force) to a new commit on top of the base head.
//
// Before each game had its own branch, every game saved to `content/edits`. While that branch is
// still live (an open pull request, or commits that never went through one) and the game has no
// branch of its own yet, the game keeps reading and saving there, so edits waiting at the
// change-over are not hidden; once it is spent, the next save starts the game's own branch.

import {
  type Author,
  type CommitInfo,
  type FileChange,
  type GitHub,
  GitHubError,
  type Pull,
  type PullRef,
} from "./github.ts";
import { HttpError, words } from "./http.ts";

/** The branch every game once shared; in use only while it still holds edits that wait. */
export const SHARED_BRANCH = "content/edits";
/**
 * A game's own edit branch. Letters, digits and "_" of the game's ID stand as they are; any other
 * character becomes "-<its code in hex>-", so two IDs never get one branch ("a.b" and "a-b" differ).
 */
export const editBranch = (game: string): string =>
  `${SHARED_BRANCH}-${game.replace(/[^A-Za-z0-9_]/gu, (ch) => `-${(ch.codePointAt(0) as number).toString(16)}-`)}`;
/** How every pull request of the editor starts; the game's ID follows in brackets. */
export const PR_TITLE = "content: edits from the editor";
export const prTitle = (game: string): string => `${PR_TITLE} (${game})`;
const PR_BODY = [
  "Edits made in the content editor. Every commit names the person who made it.",
  "",
  "The game's checks run on this pull request. Merging it (squash, the only merge allowed) publishes the content as one commit that lists each edit and its author; the editor then starts a new branch for the next edits.",
].join("\n");

export interface EditState {
  /** The game's ID in GAMES. */
  game: string;
  /** The branch the game's edits are on: its own, or the shared one while that still has an open pull request. */
  branch: string;
  baseSha: string;
  headSha: string | null;
  pr: PullRef | null;
  live: boolean;
}

/** What the page shows about pending edits. */
export interface EditsInfo {
  branch: string;
  exists: boolean;
  pending: boolean;
  pr: PullRef | null;
}

/** Reads files at the commit an edit starts from. */
export type FileReader = (path: string) => Promise<Uint8Array | null>;

export interface Edit {
  message: string;
  author: Author;
  /**
   * The files to write, read at the commit the edit starts from (`parent`); an empty list when
   * nothing changes.
   */
  build: (read: FileReader, parent: string) => Promise<FileChange[]>;
}

const toPull = (p: Pull): PullRef => ({ number: p.number, url: p.html_url });

/** The state of a branch that exists, as the game's edit branch: live or spent (see the top of the file). */
async function branchState(
  gh: GitHub,
  base: string,
  baseSha: string,
  game: string,
  branch: string,
  headSha: string,
): Promise<EditState> {
  const pulls = await gh.pulls(branch, base, "all");
  const open = pulls.find((p) => p.state === "open");
  if (open) return { game, branch, baseSha, headSha, pr: toPull(open), live: true };
  if (pulls.some((p) => p.head?.sha === headSha)) return { game, branch, baseSha, headSha, pr: null, live: false };
  const { ahead_by: ahead } = await gh.compare(baseSha, headSha);
  return { game, branch, baseSha, headSha, pr: null, live: ahead > 0 };
}

export async function editState(gh: GitHub, base: string, game: string): Promise<EditState> {
  const branch = editBranch(game);
  const [baseSha, headSha] = await Promise.all([gh.branchSha(base), gh.branchSha(branch)]);
  if (!baseSha)
    throw new HttpError(
      500,
      words(`У репозиторії гри немає гілки ${base}.`, `The game's repository has no branch ${base}.`),
    );
  if (headSha) return branchState(gh, base, baseSha, game, branch, headSha);
  // No branch of its own yet: the shared one is still the game's while it is live, by the same
  // rules as ever, so a save that landed there as its pull request was being merged is not lost.
  const sharedSha = await gh.branchSha(SHARED_BRANCH);
  const shared = sharedSha ? await branchState(gh, base, baseSha, game, SHARED_BRANCH, sharedSha) : null;
  return shared?.live ? shared : { game, branch, baseSha, headSha: null, pr: null, live: false };
}

/** The commit that reads see: pending edits when there are any, else the base. */
export function readRef(state: EditState): string {
  return state.live && state.headSha ? state.headSha : state.baseSha;
}

/** What the page shows about pending edits. */
export function editsInfo(state: EditState): EditsInfo {
  return { branch: state.branch, exists: state.headSha !== null, pending: state.pr !== null, pr: state.pr };
}

/**
 * The message of the one commit a published pull request becomes (a squash merge):
 * each edit's first line with its author's name, oldest first, so the base's history still says
 * who made each edit although the commit has a single author. No lines naming co-authors: every
 * editor commits under the one AUTHOR_EMAIL, so they would name one address for everybody.
 */
export function squashMessage(commits: CommitInfo[]): string {
  const lines = ["Edits made in the content editor, each with the person who made it:", ""];
  for (const c of commits) {
    const who = c.commit.author?.name;
    lines.push(`- ${c.commit.message.split("\n", 1)[0]}${who ? ` (${who})` : ""}`);
  }
  if (commits.length >= 100) lines.push("- and later edits the first 100 do not show");
  return lines.join("\n");
}

/** Opens the pull request, or finds the one that is already open. */
export async function ensurePull(
  gh: GitHub,
  base: string,
  state: Pick<EditState, "game" | "branch">,
): Promise<PullRef> {
  try {
    // The branch the games once shared keeps the old title: its pull request is not one game's.
    const title = state.branch === SHARED_BRANCH ? PR_TITLE : prTitle(state.game);
    return toPull(await gh.createPull({ head: state.branch, base, title, body: PR_BODY }));
  } catch (e) {
    if (!(e instanceof GitHubError) || e.status !== 422) throw e;
    const [open] = await gh.pulls(state.branch, base, "open");
    if (!open) throw e;
    return toPull(open);
  }
}

/**
 * Builds and commits one edit on the edit branch, then makes sure the pull request is open.
 * `build` reads files at the commit the edit starts from and returns the files to write (an
 * empty list when nothing changes). When someone else moved the branch in the meantime, the
 * state is read again and `build` runs once more on top of their commit; a second clash gives up.
 * `parent` in the answer is the commit the new one stands on (null when nothing was written): a
 * page that read its table at another commit learns by it that someone else saved in between.
 */
export async function commitEdit(
  gh: GitHub,
  base: string,
  state: EditState,
  { message, author, build }: Edit,
): Promise<{ state: EditState; commit: string | null; parent: string | null }> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const parent = readRef(state);
    const files = await build((path) => gh.readFile(path, parent), parent);
    if (files.length === 0) {
      // Nothing to write; a live branch whose pull request failed to open still gets one.
      const pr = state.live && !state.pr ? await ensurePull(gh, base, state) : state.pr;
      return { state: { ...state, pr }, commit: null, parent: null };
    }
    const commit = await gh.commit({ parent, message, author, files });
    try {
      if (state.headSha === null) await gh.createBranch(state.branch, commit);
      // A spent branch restarts from the base head. Force is needed because the base may not
      // contain its old commits (squash merge, closed pull request).
      else await gh.moveBranch(state.branch, commit, !state.live);
    } catch (e) {
      if (!(e instanceof GitHubError) || (e.status !== 409 && e.status !== 422)) throw e;
      state = await editState(gh, base, state.game);
      continue;
    }
    const pr = state.pr ?? (await ensurePull(gh, base, state));
    return { state: { ...state, headSha: commit, pr, live: true }, commit, parent };
  }
  throw new HttpError(
    409,
    words(
      "Хтось зберіг зміни одночасно з вами. Оновіть дані і спробуйте ще раз.",
      "Someone saved changes at the same time as you. Reload the data and try again.",
    ),
  );
}
