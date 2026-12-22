// An in-memory GitHub for tests and the local server: just enough of the REST API for the editor
// (refs, contents, git data, pulls and merging one, compare, the commits that changed a file). Every
// commit holds a full map of path -> bytes and a date a minute after the one before. No network.

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface FakeCommit {
  files: Map<string, Uint8Array>;
  parents: string[];
  message: string;
  author?: { name: string; email: string };
  tree: string;
  date: string;
}

export interface FakePull {
  number: number;
  state: "open" | "closed";
  merged: boolean;
  title: string;
  body: string;
  head: string;
  base: string;
  headSha: string | null | undefined;
  /** What GitHub says about merging it; "clean" unless a test sets "blocked" (checks) or "dirty" (a conflict). */
  mergeable?: string;
}

export interface FakeCall {
  method: string;
  path: string;
  body?: any;
}

export interface FakeGitHubOptions {
  repo?: string;
  base?: string;
  files?: Record<string, string | Uint8Array>;
  token?: string;
}

export type FakeGitHub = ReturnType<typeof fakeGitHub>;

export function fakeGitHub({
  repo = "owner/game",
  base = "main",
  files = {},
  token = "test-token",
}: FakeGitHubOptions = {}) {
  const commits = new Map<string, FakeCommit>();
  const trees = new Map<string, Map<string, Uint8Array>>();
  const blobs = new Map<string, Uint8Array>();
  const refs = new Map<string, string>();
  const pulls: FakePull[] = [];
  const calls: FakeCall[] = [];
  let counter = 0;
  const newSha = () => (++counter).toString(16).padStart(40, "0");
  let minutes = 0;
  const nextDate = () => new Date(Date.UTC(2026, 10, 7, 9, minutes++)).toISOString();
  /** Blob SHAs by content, so the same bytes always have the same SHA, as in git. */
  const blobByContent = new Map<string, string>();
  const contentKey = (bytes: Uint8Array) => {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return s;
  };
  function blobOf(bytes: Uint8Array): string {
    const k = contentKey(bytes);
    let sha = blobByContent.get(k);
    if (!sha) {
      sha = newSha();
      blobByContent.set(k, sha);
      blobs.set(sha, bytes);
    }
    return sha;
  }
  const sameBytes = (a: Uint8Array | undefined, b: Uint8Array | undefined) =>
    a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]));

  function addCommit(
    fileMap: Map<string, Uint8Array>,
    parents: string[],
    message: string,
    author?: FakeCommit["author"],
  ) {
    const tree = newSha();
    trees.set(tree, fileMap);
    const sha = newSha();
    commits.set(sha, { files: fileMap, parents, message, author, tree, date: nextDate() });
    return sha;
  }
  const toBytes = (v: string | Uint8Array) => (typeof v === "string" ? enc.encode(v) : v);
  refs.set(base, addCommit(new Map(Object.entries(files).map(([p, v]) => [p, toBytes(v)])), [], "init"));

  /** Commits reachable from `sha`. */
  function ancestors(sha: string) {
    const seen = new Set<string>();
    const stack = [sha];
    while (stack.length) {
      const s = stack.pop() as string;
      if (seen.has(s)) continue;
      seen.add(s);
      stack.push(...(commits.get(s)?.parents ?? []));
    }
    return seen;
  }
  const resolve = (ref: string) => (commits.has(ref) ? ref : refs.get(ref));
  const reply = (status: number, body: unknown) =>
    new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const commitView = (sha: string) => {
    const c = commits.get(sha) as FakeCommit;
    return {
      sha,
      commit: {
        message: c.message,
        author: { name: c.author?.name ?? "Owner", email: c.author?.email ?? "owner@example.com", date: c.date },
      },
      parents: c.parents.map((s) => ({ sha: s })),
    };
  };
  /** The paths whose bytes differ between two commits. */
  const changedPaths = (from: string, to: string) => {
    const a = commits.get(from)?.files ?? new Map<string, Uint8Array>();
    const b = commits.get(to)?.files ?? new Map<string, Uint8Array>();
    return [...new Set([...a.keys(), ...b.keys()])]
      .filter((path) => !sameBytes(a.get(path), b.get(path)))
      .map((path) => ({ filename: path, status: !a.has(path) ? "added" : !b.has(path) ? "removed" : "modified" }));
  };
  /** The newest commit of `to`'s first-parent line that `from` has too. */
  const mergeBase = (from: string, to: string) => {
    const has = ancestors(from);
    let at: string | undefined = to;
    while (at && !has.has(at)) at = commits.get(at)?.parents[0];
    return at;
  };
  const pullView = (p: FakePull) => ({
    number: p.number,
    state: p.state,
    merged: p.merged,
    html_url: `https://github.com/${repo}/pull/${p.number}`,
    title: p.title,
    head: { ref: p.head, sha: p.state === "open" ? refs.get(p.head) : p.headSha },
    base: { ref: p.base },
  });

  async function fetchImpl(input: string | URL | Request, init: RequestInit = {}): Promise<Response> {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname + url.search, body });
    const headers = new Headers(init.headers);
    if (headers.get("Authorization") !== `Bearer ${token}`) return reply(401, { message: "Bad credentials" });
    const prefix = `/repos/${repo}`;
    if (!url.pathname.startsWith(prefix)) return reply(404, { message: "Not Found" });
    const p = decodeURIComponent(url.pathname.slice(prefix.length));
    let m: RegExpExecArray | null;
    if (method === "GET" && (m = /^\/git\/ref\/heads\/(.+)$/.exec(p))) {
      const sha = refs.get(m[1]);
      return sha
        ? reply(200, { ref: `refs/heads/${m[1]}`, object: { sha, type: "commit" } })
        : reply(404, { message: "Not Found" });
    }
    if (method === "POST" && p === "/git/refs") {
      const name = body.ref.replace(/^refs\/heads\//, "");
      if (refs.has(name)) return reply(422, { message: "Reference already exists" });
      refs.set(name, body.sha);
      return reply(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (method === "PATCH" && (m = /^\/git\/refs\/heads\/(.+)$/.exec(p))) {
      const current = refs.get(m[1]);
      if (!current) return reply(422, { message: "Reference does not exist" });
      if (!body.force && !ancestors(body.sha).has(current))
        return reply(422, { message: "Update is not a fast forward" });
      refs.set(m[1], body.sha);
      return reply(200, { object: { sha: body.sha } });
    }
    if (method === "GET" && (m = /^\/contents\/(.+)$/.exec(p))) {
      const sha = resolve(url.searchParams.get("ref") ?? base);
      const bytes = sha ? commits.get(sha)?.files.get(m[1]) : undefined;
      if (!bytes) return reply(404, { message: "Not Found" });
      // The raw media type gives the bytes; the JSON one describes the file.
      if (headers.get("Accept")?.includes("raw")) return new Response(bytes, { status: 200 });
      return reply(200, { type: "file", path: m[1], size: bytes.length, sha: blobOf(bytes) });
    }
    if (method === "GET" && p === "/commits") {
      // First-parent history from `sha`, the commits whose `path` differs from their parent's.
      const path = url.searchParams.get("path") ?? "";
      const count = Number(url.searchParams.get("per_page") ?? 30);
      const out: unknown[] = [];
      let at = resolve(url.searchParams.get("sha") ?? base);
      while (at && out.length < count) {
        const c = commits.get(at) as FakeCommit;
        const parent = c.parents[0] ? commits.get(c.parents[0]) : undefined;
        if (!sameBytes(c.files.get(path), parent?.files.get(path))) out.push(commitView(at));
        at = c.parents[0];
      }
      return reply(200, out);
    }
    if (method === "GET" && (m = /^\/git\/commits\/(\w+)$/.exec(p))) {
      const c = commits.get(m[1]);
      return c
        ? reply(200, { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((s) => ({ sha: s })) })
        : reply(404, { message: "Not Found" });
    }
    if (method === "POST" && p === "/git/blobs") {
      const sha = newSha();
      blobs.set(
        sha,
        Uint8Array.from(atob(body.content), (ch) => ch.charCodeAt(0)),
      );
      return reply(201, { sha });
    }
    if (method === "POST" && p === "/git/trees") {
      const next = new Map(trees.get(body.base_tree));
      for (const entry of body.tree) {
        if (entry.sha === null) next.delete(entry.path);
        else
          next.set(
            entry.path,
            entry.content !== undefined ? enc.encode(entry.content) : (blobs.get(entry.sha) as Uint8Array),
          );
      }
      const sha = newSha();
      trees.set(sha, next);
      return reply(201, { sha });
    }
    if (method === "POST" && p === "/git/commits") {
      const sha = newSha();
      commits.set(sha, {
        files: trees.get(body.tree) as Map<string, Uint8Array>,
        parents: body.parents,
        message: body.message,
        author: body.author,
        tree: body.tree,
        date: nextDate(),
      });
      return reply(201, { sha });
    }
    if (method === "GET" && p === "/pulls") {
      const head = (url.searchParams.get("head") ?? "").split(":")[1];
      const state = url.searchParams.get("state") ?? "open";
      const list = pulls.filter(
        (x) => x.head === head && x.base === url.searchParams.get("base") && (state === "all" || x.state === state),
      );
      return reply(200, list.slice().reverse().map(pullView));
    }
    if (method === "POST" && p === "/pulls") {
      if (pulls.some((x) => x.head === body.head && x.base === body.base && x.state === "open")) {
        return reply(422, { message: "Validation Failed", errors: [{ message: "A pull request already exists" }] });
      }
      const pull: FakePull = {
        number: pulls.length + 1,
        state: "open",
        merged: false,
        title: body.title,
        body: body.body,
        head: body.head,
        base: body.base,
        headSha: null,
      };
      pulls.push(pull);
      return reply(201, pullView(pull));
    }
    if (method === "GET" && (m = /^\/pulls\/(\d+)$/.exec(p))) {
      const pull = pulls[Number(m[1]) - 1];
      return pull
        ? reply(200, { ...pullView(pull), mergeable_state: pull.mergeable ?? "clean" })
        : reply(404, { message: "Not Found" });
    }
    if (method === "GET" && (m = /^\/pulls\/(\d+)\/commits$/.exec(p))) {
      // The head's own commits, oldest first, along its first-parent line.
      const pull = pulls[Number(m[1]) - 1];
      if (!pull) return reply(404, { message: "Not Found" });
      const head = pull.headSha ?? (refs.get(pull.head) as string);
      const shared = mergeBase(refs.get(pull.base) as string, head) as string;
      const only: unknown[] = [];
      for (let at: string | undefined = head; at && at !== shared; at = commits.get(at)?.parents[0])
        only.unshift(commitView(at));
      return reply(200, only);
    }
    if (method === "PUT" && (m = /^\/pulls\/(\d+)\/merge$/.exec(p))) {
      // A squash merge, the one merge every repository allows: one commit on the base with
      // the base's files and what the head changed, titled by the pull request.
      const pull = pulls[Number(m[1]) - 1];
      if (!pull || pull.state !== "open") return reply(404, { message: "Not Found" });
      if (body.merge_method !== "squash")
        return reply(405, { message: "Merge commits are not allowed on this repository." });
      const head = refs.get(pull.head) as string;
      if (body.sha !== head)
        return reply(409, { message: "Head branch was modified. Review and try the merge again." });
      if ((pull.mergeable ?? "clean") !== "clean") return reply(405, { message: "Pull Request is not mergeable" });
      const onto = refs.get(pull.base) as string;
      const merged = new Map(commits.get(onto)?.files);
      for (const { filename } of changedPaths(mergeBase(onto, head) as string, head)) {
        const bytes = commits.get(head)?.files.get(filename);
        if (bytes) merged.set(filename, bytes);
        else merged.delete(filename);
      }
      const sha = addCommit(merged, [onto], `${pull.title} (#${pull.number})\n\n${body.commit_message ?? ""}`);
      refs.set(pull.base, sha);
      pull.headSha = head;
      pull.state = "closed";
      pull.merged = true;
      return reply(200, { merged: true, sha });
    }
    if (method === "GET" && (m = /^\/compare\/(.+)\.\.\.(.+)$/.exec(p))) {
      const fromSha = resolve(m[1]) as string;
      const toSha = resolve(m[2]) as string;
      const from = ancestors(fromSha);
      const to = ancestors(toSha);
      const shared = mergeBase(fromSha, toSha) as string;
      // The commits only the head has, oldest first, along its first-parent line.
      const only: unknown[] = [];
      for (let at: string | undefined = toSha; at && at !== shared; at = commits.get(at)?.parents[0])
        only.unshift(commitView(at));
      return reply(200, {
        ahead_by: [...to].filter((s) => !from.has(s)).length,
        behind_by: [...from].filter((s) => !to.has(s)).length,
        merge_base_commit: { sha: shared },
        total_commits: only.length,
        commits: only,
        files: changedPaths(shared, toSha),
      });
    }
    return reply(404, { message: `fake GitHub has no ${method} ${p}` });
  }

  return {
    fetch: fetchImpl,
    refs,
    pulls,
    calls,
    commits,
    /** Text of a file on a branch, or null. */
    read(branch: string, path: string): string | null {
      const bytes = commits.get(refs.get(branch) as string)?.files.get(path);
      return bytes ? dec.decode(bytes) : null;
    },
    /** The newest commit on a branch. */
    head(branch: string): FakeCommit | undefined {
      return commits.get(refs.get(branch) as string);
    },
    /** Someone else pushes straight to a branch. */
    push(branch: string, changes: Record<string, string>, message = "direct push") {
      const parent = refs.get(branch) as string;
      const next = new Map(commits.get(parent)?.files);
      for (const [path, text] of Object.entries(changes)) next.set(path, enc.encode(text));
      refs.set(branch, addCommit(next, [parent], message));
    },
    /** Squash-merges an open pull request into its base, like the owner pressing the button. */
    merge(number: number) {
      const pull = pulls[number - 1];
      pull.headSha = refs.get(pull.head);
      pull.state = "closed";
      pull.merged = true;
      const merged = new Map(commits.get(pull.headSha as string)?.files);
      refs.set(pull.base, addCommit(merged, [refs.get(pull.base) as string], `squash #${number}`));
    },
    /** Closes an open pull request without merging. */
    close(number: number) {
      const pull = pulls[number - 1];
      pull.headSha = refs.get(pull.head);
      pull.state = "closed";
    },
  };
}
