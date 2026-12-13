import assert from "node:assert/strict";
import { test } from "vitest";
import { commitEdit, editBranch, editState, type FileReader, PR_TITLE, prTitle, readRef } from "../src/edits.ts";
import { GitHub, GitHubError, toBase64 } from "../src/github.ts";
import { HttpError } from "../src/http.ts";
import { fakeGitHub } from "./fake-github.ts";

/** The edit branch of the game these tests edit. */
const EDIT_BRANCH = editBranch("demo");

const AUTHOR = { name: "Teacher", email: "editor@example.com" };
const setup = () => {
  const fake = fakeGitHub({ files: { "data/a.txt": "one\n", "pic.png": Uint8Array.from([1, 2, 3]) } });
  return { fake, gh: new GitHub({ token: "test-token", repo: "owner/game", fetch: fake.fetch }) };
};
/** An edit that appends a line to data/a.txt. */
const append = (line: string) => async (read: FileReader) => {
  const text = new TextDecoder().decode((await read("data/a.txt")) as Uint8Array);
  return [{ path: "data/a.txt", text: text + line + "\n" }];
};

test("client: sends the token and API headers, reads raw files, maps 404 to null", async () => {
  const { fake, gh } = setup();
  const main = (await gh.branchSha("main")) as string;
  assert.match(main, /^[0-9a-f]{40}$/);
  assert.equal(await gh.branchSha("nope"), null);
  assert.deepEqual([...((await gh.readFile("pic.png", main)) as Uint8Array)], [1, 2, 3]);
  assert.equal(await gh.readFile("missing.txt", main), null);
  const call = fake.calls.find((c) => c.path.startsWith("/repos/owner/game/contents/"));
  assert.ok(call?.path.endsWith(`?ref=${main}`));
  const bad = new GitHub({ token: "wrong", repo: "owner/game", fetch: fake.fetch });
  await assert.rejects(bad.branchSha("main"), (e) => e instanceof GitHubError && e.status === 401);
});

test("client: one commit writes text inline and bytes as a blob, author kept", async () => {
  const { fake, gh } = setup();
  const main = (await gh.branchSha("main")) as string;
  const sha = await gh.commit({
    parent: main,
    message: "content(x): test",
    author: AUTHOR,
    files: [
      { path: "data/a.txt", text: "two\n" },
      { path: "new/b.bin", bytes: Uint8Array.from([255, 0, 7]) },
    ],
  });
  const commit = fake.commits.get(sha);
  assert.deepEqual(commit?.parents, [main]);
  assert.deepEqual(commit?.author, AUTHOR);
  assert.equal(new TextDecoder().decode(commit?.files.get("data/a.txt")), "two\n");
  assert.deepEqual([...(commit?.files.get("new/b.bin") ?? [])], [255, 0, 7]);
  assert.deepEqual([...(commit?.files.get("pic.png") ?? [])], [1, 2, 3], "other files come from the parent tree");
  assert.equal(fake.calls.filter((c) => c.path.endsWith("/git/blobs")).length, 1);
});

test("client: with a root, every file path is inside that folder; branches and pull requests are the repository's", async () => {
  const fake = fakeGitHub({
    files: {
      "editions/a/data/a.txt": "a\n",
      "editions/a/old.txt": "old\n",
      "data/a.txt": "root\n",
      "old.txt": "root old\n",
    },
  });
  const gh = new GitHub({ token: "test-token", repo: "owner/game", fetch: fake.fetch, root: "editions/a" });
  const whole = new GitHub({ token: "test-token", repo: "owner/game", fetch: fake.fetch });
  assert.deepEqual(
    [gh.root, gh.repoPath("data/a.txt"), whole.root, whole.repoPath("data/a.txt")],
    ["editions/a", "editions/a/data/a.txt", "", "data/a.txt"],
  );
  const main = (await gh.branchSha("main")) as string;
  const text = (bytes: Uint8Array | null) => (bytes ? new TextDecoder().decode(bytes) : null);
  assert.equal(text(await gh.readFile("data/a.txt", main)), "a\n");
  assert.equal(await gh.readFile("editions/a/data/a.txt", main), null, "a path is never put under the root twice");
  assert.equal(await gh.blobSha("data/a.txt", main), await whole.blobSha("editions/a/data/a.txt", main));
  assert.notEqual(await gh.blobSha("data/a.txt", main), await whole.blobSha("data/a.txt", main));

  const sha = await gh.commit({
    parent: main,
    message: "content(x): test",
    author: AUTHOR,
    files: [
      { path: "data/a.txt", text: "ua 2\n" },
      { path: "new/b.bin", bytes: Uint8Array.from([7]) },
      { path: "old.txt", remove: true },
    ],
  });
  const files = fake.commits.get(sha)?.files as Map<string, Uint8Array>;
  assert.deepEqual([...files.keys()].sort(), [
    "data/a.txt",
    "editions/a/data/a.txt",
    "editions/a/new/b.bin",
    "old.txt",
  ]);
  assert.equal(text(files.get("editions/a/data/a.txt") ?? null), "ua 2\n");
  assert.equal(text(files.get("data/a.txt") ?? null), "root\n", "the same path outside the root is untouched");
  assert.equal(text(files.get("old.txt") ?? null), "root old\n");
  assert.deepEqual(
    (await gh.commits(sha, "data/a.txt", 10)).map((c) => c.sha),
    [sha, main],
  );
  assert.deepEqual(
    (await whole.commits(sha, "data/a.txt", 10)).map((c) => c.sha),
    [main],
    "the file outside the root did not change",
  );
  const tree = fake.calls.find((c) => c.method === "POST" && c.path.endsWith("/git/trees"));
  assert.deepEqual(
    tree?.body.tree.map((e: { path: string }) => e.path),
    ["editions/a/data/a.txt", "editions/a/new/b.bin", "editions/a/old.txt"],
  );
});

test("client: a path that could climb out of the root or the repository is refused before any call", async () => {
  const fake = fakeGitHub({ files: { "editions/a/data/a.txt": "ua", "editions/b/data/a.txt": "mt" } });
  const gh = new GitHub({ token: "test-token", repo: "owner/game", fetch: fake.fetch, root: "editions/b" });
  const whole = new GitHub({ token: "test-token", repo: "owner/game", fetch: fake.fetch });
  const main = (await gh.branchSha("main")) as string;
  const calls = fake.calls.length;
  for (const path of [
    "../ua/data/a.txt",
    "data/../../ua/data/a.txt",
    "./data/a.txt",
    "data//a.txt",
    "/data/a.txt",
    String.raw`data\a.txt`,
    "",
  ]) {
    for (const client of [gh, whole]) {
      assert.throws(() => client.repoPath(path), /not a path inside the repository/, path);
      await assert.rejects(client.readFile(path, main), /not a path inside the repository/, path);
      await assert.rejects(client.blobSha(path, main), /not a path inside the repository/, path);
      await assert.rejects(client.commits(main, path, 10), /not a path inside the repository/, path);
      await assert.rejects(
        client.commit({ parent: main, message: "x", author: AUTHOR, files: [{ path, text: "x" }] }),
        /not a path inside the repository/,
        path,
      );
    }
  }
  assert.equal(
    fake.calls.filter((c) => !c.path.startsWith("/repos/owner/game/git/commits/")).length,
    calls,
    "no read, no history, no blob or tree",
  );
  assert.equal(
    new TextDecoder().decode((await gh.readFile("data/a.txt", main)) ?? undefined),
    "mt",
    "a path inside the root still reads",
  );
});

test("client: base64 of big buffers", () => {
  const big = new Uint8Array(200_000).map((_, i) => i % 256);
  assert.equal(toBase64(big), Buffer.from(big).toString("base64"));
});

test("first save creates the branch from the base head and opens the pull request", async () => {
  const { fake, gh } = setup();
  const state = await editState(gh, "main", "demo");
  assert.deepEqual([state.headSha, state.live, state.pr], [null, false, null]);
  const result = await commitEdit(gh, "main", state, {
    message: "content(a): add two",
    author: AUTHOR,
    build: append("two"),
  });
  assert.equal(fake.refs.get(EDIT_BRANCH), result.commit);
  assert.deepEqual(fake.head(EDIT_BRANCH)?.parents, [fake.refs.get("main")]);
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\ntwo\n");
  assert.equal(fake.read("main", "data/a.txt"), "one\n", "the base is untouched");
  assert.equal(fake.pulls.length, 1);
  assert.deepEqual(
    [fake.pulls[0].title, fake.pulls[0].head, fake.pulls[0].base],
    [prTitle("demo"), EDIT_BRANCH, "main"],
  );
  assert.deepEqual(result.state.pr, { number: 1, url: "https://github.com/owner/game/pull/1" });
});

test("later saves build on the branch and reuse the open pull request", async () => {
  const { fake, gh } = setup();
  await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m1",
    author: AUTHOR,
    build: append("two"),
  });
  const state = await editState(gh, "main", "demo");
  assert.equal(state.live, true);
  assert.equal(readRef(state), fake.refs.get(EDIT_BRANCH));
  await commitEdit(gh, "main", state, { message: "m2", author: AUTHOR, build: append("three") });
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\ntwo\nthree\n");
  assert.equal(fake.pulls.length, 1);
  assert.equal(
    fake.calls.filter((c) => c.method === "PATCH" && c.body.force === true).length,
    0,
    "no force on a live branch",
  );
});

test("an edit with nothing to write makes no commit", async () => {
  const { fake, gh } = setup();
  const result = await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m",
    author: AUTHOR,
    build: async () => [],
  });
  assert.equal(result.commit, null);
  assert.equal(fake.refs.has(EDIT_BRANCH), false);
});

test("after a merge the branch is spent: reads use the base, the next save restarts from it", async () => {
  const { fake, gh } = setup();
  await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m1",
    author: AUTHOR,
    build: append("two"),
  });
  fake.merge(1);
  fake.push("main", { "data/a.txt": "one\ntwo\nfrom main\n" });
  const state = await editState(gh, "main", "demo");
  assert.deepEqual([state.live, state.pr], [false, null]);
  assert.equal(readRef(state), fake.refs.get("main"));
  await commitEdit(gh, "main", state, { message: "m2", author: AUTHOR, build: append("three") });
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\ntwo\nfrom main\nthree\n");
  assert.deepEqual(fake.head(EDIT_BRANCH)?.parents, [fake.refs.get("main")]);
  assert.equal(fake.pulls.length, 2);
  assert.equal(fake.pulls[1].state, "open");
});

test("a closed pull request also leaves the branch spent", async () => {
  const { fake, gh } = setup();
  await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m1",
    author: AUTHOR,
    build: append("rejected"),
  });
  fake.close(1);
  const state = await editState(gh, "main", "demo");
  assert.equal(state.live, false);
  await commitEdit(gh, "main", state, { message: "m2", author: AUTHOR, build: append("two") });
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\ntwo\n");
});

test("commits that never got a pull request are kept, not reset", async () => {
  const { fake, gh } = setup();
  const main = fake.refs.get("main") as string;
  fake.refs.set(EDIT_BRANCH, main);
  fake.push(EDIT_BRANCH, { "data/a.txt": "one\norphan\n" });
  const state = await editState(gh, "main", "demo");
  assert.equal(state.live, true);
  await commitEdit(gh, "main", state, { message: "m", author: AUTHOR, build: append("two") });
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\norphan\ntwo\n");
  assert.equal(fake.pulls.length, 1);
});

test("a branch with nothing new and no pull request is spent", async () => {
  const { fake, gh } = setup();
  fake.refs.set(EDIT_BRANCH, fake.refs.get("main") as string);
  assert.equal((await editState(gh, "main", "demo")).live, false);
});

test("a clash re-reads and applies the edit once more on top of the other commit", async () => {
  const { fake, gh } = setup();
  await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m1",
    author: AUTHOR,
    build: append("two"),
  });
  const state = await editState(gh, "main", "demo");
  let runs = 0;
  await commitEdit(gh, "main", state, {
    message: "m2",
    author: AUTHOR,
    build: async (read) => {
      if (++runs === 1) fake.push(EDIT_BRANCH, { "data/a.txt": "one\ntwo\nsomeone else\n" });
      return append("mine")(read);
    },
  });
  assert.equal(runs, 2);
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\ntwo\nsomeone else\nmine\n");
});

test("a clash on creating the branch is handled the same way", async () => {
  const { fake, gh } = setup();
  const state = await editState(gh, "main", "demo");
  let runs = 0;
  await commitEdit(gh, "main", state, {
    message: "m",
    author: AUTHOR,
    build: async (read) => {
      if (++runs === 1) {
        fake.refs.set(EDIT_BRANCH, fake.refs.get("main") as string);
        fake.push(EDIT_BRANCH, { "data/a.txt": "one\nfirst\n" });
      }
      return append("second")(read);
    },
  });
  assert.equal(fake.read(EDIT_BRANCH, "data/a.txt"), "one\nfirst\nsecond\n");
});

test("a second clash gives up with a clear 409", async () => {
  const { fake, gh } = setup();
  await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m1",
    author: AUTHOR,
    build: append("two"),
  });
  let n = 0;
  await assert.rejects(
    commitEdit(gh, "main", await editState(gh, "main", "demo"), {
      message: "m2",
      author: AUTHOR,
      build: async (read) => {
        fake.push(EDIT_BRANCH, { "data/b.txt": `other ${++n}\n` });
        return append("mine")(read);
      },
    }),
    (e) => e instanceof HttpError && e.status === 409 && /одночасно/.test(e.message),
  );
  assert.equal(n, 2);
});

test("a pull request that failed to open is opened by the next save, even one with no change", async () => {
  const { fake, gh } = setup();
  const main = fake.refs.get("main") as string;
  fake.refs.set(EDIT_BRANCH, main);
  fake.push(EDIT_BRANCH, { "data/a.txt": "one\nsaved\n" });
  const result = await commitEdit(gh, "main", await editState(gh, "main", "demo"), {
    message: "m",
    author: AUTHOR,
    build: async () => [],
  });
  assert.equal(result.commit, null);
  assert.equal(result.state.pr?.number, 1);
  assert.equal(fake.pulls.length, 1);
});
