// A small GitHub REST client: just the calls the editor needs. Reads use the raw contents API at
// a commit SHA; writes build one commit with the git data API (blobs, tree, commit) and then
// move the branch, so a save with several files (a picture, the registry, the table) is atomic.
// A row's history lists the commits that changed a file; restoring a take reuses its old blob by
// SHA, so nothing is downloaded or sent again. With a root (a game edition's folder, such as
// "editions/a"), every file path given to the client is inside that folder.

import { isSafePath } from "./collections.ts";

const API = "https://api.github.com";

/** The fetch that reaches GitHub; tests pass an in-memory one. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class GitHubError extends Error {
  readonly status: number;
  readonly path: string;
  readonly rateLimited: boolean;

  /** @param message GitHub's own message, for logs. */
  constructor(status: number, message: string, path: string, rateLimited: boolean) {
    super(message);
    this.status = status;
    this.path = path;
    this.rateLimited = rateLimited;
  }
}

/** An open pull request, as the page shows it. */
export interface PullRef {
  number: number;
  url: string;
}

/** A file to write, or to delete with `remove`; `blob` reuses a blob already in the repository by its SHA. */
export interface FileChange {
  path: string;
  text?: string;
  bytes?: Uint8Array;
  blob?: string;
  remove?: boolean;
}

/** A commit as the commits list gives it: the fields the editor reads. */
export interface CommitInfo {
  sha: string;
  commit: { message: string; author?: { name?: string; email?: string; date?: string } | null };
  parents: { sha: string }[];
}

export interface Author {
  name: string;
  email: string;
}

/** A pull request as GitHub lists it: the fields the editor reads. */
export interface Pull {
  number: number;
  state: string;
  html_url: string;
  head?: { sha?: string | null };
  /** Only on a pull request read by its number: "clean" when GitHub would merge it now, "dirty" on a conflict. */
  mergeable_state?: string;
}

/** What `head` has that `base` lacks: counted from the commit they share. */
export interface Comparison {
  ahead_by: number;
  behind_by: number;
  /** The newest commit both have. */
  merge_base_commit?: { sha: string };
  /** How many commits only `head` has. */
  total_commits?: number;
  /** Those commits, oldest first: at most 250 of them when the call asks for no page. */
  commits?: CommitInfo[];
  /** The files they changed, by repository path (GitHub lists 300 at most). */
  files?: { filename: string; status: string; previous_filename?: string }[];
}

export interface GitHubOptions {
  token: string;
  repo: string;
  fetch?: FetchLike;
  /**
   * The folder of the repository that file paths are relative to (in readFile, blobSha, commits
   * and the files of a commit), such as "editions/a"; "" (the default) for the repository's root.
   * A safe path with no trailing slash (loadGames checks GAMES).
   */
  root?: string;
}

interface CallOptions {
  body?: unknown;
  raw?: boolean;
}

/** Encodes each segment of a repository path for a URL. */
export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/** Base64 of bytes, in chunks so big files do not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export class GitHub {
  readonly token: string;
  readonly repo: string;
  readonly owner: string;
  readonly root: string;
  private readonly send: FetchLike;

  constructor({ token, repo, fetch: fetchImpl, root = "" }: GitHubOptions) {
    this.token = token;
    this.repo = repo;
    this.owner = repo.split("/")[0];
    this.root = root;
    const send = fetchImpl ?? globalThis.fetch;
    // Called as a plain function: Workers refuse a fetch bound to another object.
    this.send = (url, init) => send(url, init);
  }

  /**
   * The repository path of a file path given to this client: under the root, when there is one.
   * A path with an empty, "." or ".." part, a leading "/" or a backslash is refused: the URL of a
   * read would resolve its ".." and climb out of the root (to another edition's files) or out of
   * the repository. The editor's own paths never have one; a registry line written by hand might.
   */
  repoPath(path: string): string {
    if (!isSafePath(path)) throw new Error(`not a path inside the repository: ${path}`);
    return this.root ? `${this.root}/${path}` : path;
  }

  /** A repository path as the game's own path, or null when it is outside the game's root. */
  gamePath(repoPath: string): string | null {
    if (!this.root) return repoPath;
    return repoPath.startsWith(`${this.root}/`) ? repoPath.slice(this.root.length + 1) : null;
  }

  /** @param path Path under /repos/<owner>/<repo>. */
  async call(method: string, path: string, { body, raw = false }: CallOptions = {}): Promise<any> {
    const url = `${API}/repos/${this.repo}${path}`;
    const headers: Record<string, string> = {
      Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
      Authorization: `Bearer ${this.token}`,
      "User-Agent": "content-kit-editor",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await this.send(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok) {
      let message = res.statusText;
      try {
        message = ((await res.json()) as { message?: string }).message ?? message;
      } catch {
        // keep the status text
      }
      const limited =
        res.status === 429 ||
        (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(message)));
      throw new GitHubError(res.status, message, path, limited);
    }
    if (raw) return new Uint8Array(await res.arrayBuffer());
    return res.status === 204 ? null : res.json();
  }

  /** The branch's head commit, or null when there is no such branch. */
  async branchSha(branch: string): Promise<string | null> {
    try {
      return (await this.call("GET", `/git/ref/heads/${encodePath(branch)}`)).object.sha;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }

  /** Creates a branch at `sha`. GitHub answers 422 when it already exists. */
  createBranch(branch: string, sha: string): Promise<unknown> {
    return this.call("POST", "/git/refs", { body: { ref: `refs/heads/${branch}`, sha } });
  }

  /** Moves a branch to `sha`. Without `force` GitHub answers 422 unless it is a fast forward. */
  moveBranch(branch: string, sha: string, force: boolean): Promise<unknown> {
    return this.call("PATCH", `/git/refs/heads/${encodePath(branch)}`, { body: { sha, force } });
  }

  /** The file's bytes at `ref`, or null when it is missing. */
  async readFile(path: string, ref: string): Promise<Uint8Array | null> {
    try {
      return await this.call("GET", `/contents/${encodePath(this.repoPath(path))}?ref=${encodeURIComponent(ref)}`, {
        raw: true,
      });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }

  /**
   * The SHA of the file's blob at `ref`, or null when it is missing. Reads the contents API's
   * description of the file, so a large file is not downloaded.
   */
  async blobSha(path: string, ref: string): Promise<string | null> {
    try {
      const file = await this.call(
        "GET",
        `/contents/${encodePath(this.repoPath(path))}?ref=${encodeURIComponent(ref)}`,
      );
      return file && !Array.isArray(file) && file.type === "file" && typeof file.sha === "string" ? file.sha : null;
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }

  /** The commits reachable from `ref` that changed `path`, newest first: at most `count` (up to 100). */
  async commits(ref: string, path: string, count: number): Promise<CommitInfo[]> {
    const q = new URLSearchParams({ sha: ref, path: this.repoPath(path), per_page: String(Math.min(100, count)) });
    return this.call("GET", `/commits?${q}`);
  }

  /**
   * Creates one commit on top of `parent` that writes (or removes) `files`; does not move any
   * branch. Returns the new commit's SHA.
   */
  async commit({
    parent,
    message,
    author,
    files,
  }: {
    parent: string;
    message: string;
    author: Author;
    files: FileChange[];
  }): Promise<string> {
    const base = await this.call("GET", `/git/commits/${parent}`);
    const tree: Record<string, unknown>[] = [];
    for (const f of files) {
      const path = this.repoPath(f.path);
      if (f.remove) {
        tree.push({ path, mode: "100644", type: "blob", sha: null });
      } else if (f.blob) {
        tree.push({ path, mode: "100644", type: "blob", sha: f.blob });
      } else if (f.bytes) {
        const blob = await this.call("POST", "/git/blobs", {
          body: { content: toBase64(f.bytes), encoding: "base64" },
        });
        tree.push({ path, mode: "100644", type: "blob", sha: blob.sha });
      } else {
        tree.push({ path, mode: "100644", type: "blob", content: f.text ?? "" });
      }
    }
    const newTree = await this.call("POST", "/git/trees", { body: { base_tree: base.tree.sha, tree } });
    const created = await this.call("POST", "/git/commits", {
      body: { message, tree: newTree.sha, parents: [parent], author },
    });
    return created.sha;
  }

  /** Pull requests from `head` (a branch of this repository) into `base`, newest first. */
  pulls(head: string, base: string, state: "open" | "closed" | "all"): Promise<Pull[]> {
    const q = new URLSearchParams({
      head: `${this.owner}:${head}`,
      base,
      state,
      sort: "created",
      direction: "desc",
      per_page: "20",
    });
    return this.call("GET", `/pulls?${q}`);
  }

  createPull(pull: { head: string; base: string; title: string; body: string }): Promise<Pull> {
    return this.call("POST", "/pulls", { body: pull });
  }

  compare(base: string, head: string): Promise<Comparison> {
    // No page asked for: GitHub then lists up to 250 commits (a page holds 100 at most).
    return this.call("GET", `/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
  }

  /** One pull request, with whether GitHub would merge it now (`mergeable_state`). */
  pull(number: number): Promise<Pull> {
    return this.call("GET", `/pulls/${number}`);
  }

  /** A pull request's commits, oldest first (GitHub lists up to 250; one page of 100 is read). */
  pullCommits(number: number): Promise<CommitInfo[]> {
    return this.call("GET", `/pulls/${number}/commits?per_page=100`);
  }

  /**
   * Squash-merges a pull request whose head is still `sha`: a repository
   * may allow no other merge, and every repository allows this one. The commit takes the pull request's title (the repository's
   * setting) and `message`, which names each edit and its author, since the one commit on the
   * base has a single author. GitHub answers 405 while the base branch's rules are not met
   * (checks running or failed, a conflict) and 409 when the head has moved on.
   */
  mergePull(number: number, sha: string, message: string): Promise<{ merged?: boolean; sha?: string }> {
    return this.call("PUT", `/pulls/${number}/merge`, {
      body: { sha, merge_method: "squash", commit_message: message },
    });
  }
}
