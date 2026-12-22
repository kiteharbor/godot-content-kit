// Who reaches which game. One deployment serves two editions of one repository, each in its own
// folder (`root`), and Access lets every person on its list into the whole editor. EDITORS limits a
// reviewer of one edition to it: the other edition answers as a game that does not exist, on every
// route, before anything is read from GitHub, and the list of games shows only theirs. Both
// editions' saves share the edit branch and its pull request, each in its own folder.

import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { handleApi } from "../src/app.ts";
import { editBranch, prTitle, SHARED_BRANCH } from "../src/edits.ts";
import { fakeAccess } from "./fake-access.ts";
import { fakeGitHub } from "./fake-github.ts";
import { encodeWav } from "../../src/app/audio/audio.ts";

const REPO = "owner/game";
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 2"><rect width="4" height="1" fill="#8a3ffc"/></svg>';
const take = () =>
  encodeWav(
    Float32Array.from({ length: 24000 }, (_, i) => 0.3 * Math.sin(i / 10)),
    24000,
  );

/** One edition's files: the same schema and table names in both, as an edition borrows its base's. */
function edition(title: string, flag: string, hello: string): Record<string, string> {
  const editor = {
    title,
    collections: [
      {
        id: "facts",
        title: "Facts",
        file: "data/facts.csv",
        key: "id",
        label: "question",
        fields: [
          { column: "id", title: "ID", type: "id" },
          { column: "question", title: "Question", type: "text" },
          {
            column: "answer",
            title: "Picture",
            type: "asset",
            registry: "data/assets.json",
            folder: "assets/quiz",
            accept: ["svg"],
          },
        ],
      },
      {
        id: "voice",
        title: "Voice",
        file: "data/voice.csv",
        key: "id",
        add: false,
        delete: false,
        fields: [
          { column: "id", title: "ID", type: "readonly" },
          { column: "text", title: "Text", type: "longtext" },
          { type: "recording", registry: "data/assets.json", folder: "assets/voice", text_column: "text" },
        ],
      },
    ],
  };
  return {
    "content/editor.json": JSON.stringify(editor, null, "\t"),
    "data/facts.csv": `id,question,answer\nflag,${flag},pic_flag\n`,
    "data/voice.csv": `id,text\nvoice_hello,${hello}\n`,
    "data/assets.json": '{\n\t"assets": {\n\t\t"pic_flag": "res://assets/quiz/flag.svg"\n\t}\n}\n',
    "assets/quiz/flag.svg": SVG,
  };
}
const under = (root: string, files: Record<string, string>) =>
  Object.fromEntries(Object.entries(files).map(([path, value]) => [`${root}/${path}`, value]));

/** Each edition's own edit branch. */
const BRANCH_A = editBranch("demo");
const BRANCH_B = editBranch("second");

const access = await fakeAccess();
const GAMES = {
  demo: { repo: REPO, config: "editions/a/content/editor.json", root: "editions/a" },
  second: { repo: REPO, config: "editions/b/content/editor.json", root: "editions/b" },
};
const EDITORS = {
  "admin@example.test": "Carol",
  "Bob@Example.org": { name: "Bob", games: ["second"] },
  "alice@example.net": { name: "Alice", games: ["demo"] },
  "both@example.test": { games: ["demo", "second"] },
  "lost@example.org": { name: "Lost", games: ["gone"] },
};
const ENV = {
  ...access.env,
  GITHUB_TOKEN: "test-token",
  AUTHOR_EMAIL: "editor@example.test",
  GAMES: JSON.stringify(GAMES),
  EDITORS: JSON.stringify(EDITORS),
};
const tokens = new Map<string, string>();

function setup() {
  const fake = fakeGitHub({
    repo: REPO,
    files: {
      ...under("editions/a", edition("Edition A", "Де прапор?", "Привіт!")),
      ...under("editions/b", edition("Edition B", "¿Dónde está la bandera?", "¡Hola!")),
    },
  });
  const call = async (
    email: string,
    method: string,
    path: string,
    { json, body, lang, page = true }: { json?: unknown; body?: BodyInit; lang?: string; page?: boolean } = {},
  ) => {
    if (!tokens.has(email)) tokens.set(email, await access.token(email));
    const headers: Record<string, string> = { "Cf-Access-Jwt-Assertion": tokens.get(email)! };
    if (page) headers["X-Requested-With"] = "XMLHttpRequest";
    if (lang) headers["Accept-Language"] = lang;
    const res = await handleApi(
      new Request(`https://editor.test${path}`, {
        method,
        headers,
        body: json === undefined ? body : JSON.stringify(json),
      }),
      ENV,
      access.fetch(fake.fetch),
    );
    const type = res.headers.get("Content-Type") ?? "";
    return {
      status: res.status,
      data: type.startsWith("application/json") ? ((await res.json()) as any) : await res.text(),
    };
  };
  return { fake, call };
}

/** The paths a commit of the edit branch added, changed or removed against its parent. */
function changedBy(fake: ReturnType<typeof fakeGitHub>, sha: string): string[] {
  const commit = fake.commits.get(sha)!;
  const before = fake.commits.get(commit.parents[0])!.files;
  const paths = new Set([...commit.files.keys(), ...before.keys()]);
  return [...paths]
    .filter((p) => {
      const [a, b] = [commit.files.get(p), before.get(p)];
      return !a || !b || a.length !== b.length || a.some((x, i) => x !== b[i]);
    })
    .sort();
}

test("the list of games shows only the person's: a plain name or no entry sees every game", async () => {
  const { call } = setup();
  const games = async (email: string) => (await call(email, "GET", "/api/me")).data.games;
  assert.deepEqual((await call("admin@example.test", "GET", "/api/me")).data, {
    name: "Carol",
    email: "admin@example.test",
    games: ["demo", "second"],
  });
  assert.deepEqual((await call("bob@example.org", "GET", "/api/me")).data, {
    name: "Bob",
    email: "bob@example.org",
    games: ["second"],
  });
  assert.deepEqual(await games("alice@example.net"), ["demo"]);
  assert.deepEqual(await games("both@example.test"), ["demo", "second"]);
  assert.deepEqual(await games("guest@mail.test"), ["demo", "second"], "absent from EDITORS: every game, as before");
  assert.deepEqual(
    await games("lost@example.org"),
    [],
    "limited to a game GAMES lacks: none, and the page shows its empty state",
  );
  assert.equal((await call("lost@example.org", "GET", "/api/games/second")).status, 404);
});

test("a game the person may not reach answers on every route exactly as an unknown game, and GitHub is never asked", async () => {
  const { fake, call } = setup();
  const ref = "0".repeat(39) + "1";
  const routes: [method: string, path: string, init?: { json?: unknown; body?: BodyInit; page?: boolean }][] = [
    ["GET", ""],
    ["GET", "/file?path=assets/quiz/flag.svg"],
    ["GET", `/file?path=assets/quiz/flag.svg&ref=${ref}`],
    ["GET", "/collections/facts"],
    ["POST", "/collections/facts/rows", { json: { values: { id: "cross", question: "?" } } }],
    ["PUT", "/collections/facts/rows/flag", { json: { values: { question: "Changed by someone else" } } }],
    ["DELETE", "/collections/facts/rows/flag"],
    ["GET", "/collections/facts/rows/flag/history"],
    ["POST", "/collections/facts/rows/flag/restore", { json: { ref } }],
    ["PUT", "/collections/facts/assets/answer/pic_flag?ext=svg&row=flag", { body: SVG }],
    ["PUT", "/collections/voice/recordings/voice_hello", { body: take() }],
    ["GET", "/collections/voice/recordings/voice_hello/history"],
    ["POST", "/collections/voice/recordings/voice_hello/restore", { json: { ref } }],
    // Answers that would differ by the request were the game checked after it is read.
    ["PUT", "/collections/facts/rows/flag", { body: "not json" }],
    ["PUT", "/collections/facts/assets/answer/Not-An-ID?ext=exe", { body: SVG }],
    ["GET", "/file?path=../secret.svg"],
    // Without the page's header a write is 403 for any game, known or not.
    ["PUT", "/collections/facts/rows/flag", { json: { values: { question: "x" } }, page: false }],
  ];
  const before = fake.calls.length;
  for (const lang of ["en", "uk"]) {
    for (const [method, path, init] of routes) {
      const forbidden = await call("bob@example.org", method, `/api/games/demo${path}`, { ...init, lang });
      const unknown = await call("bob@example.org", method, `/api/games/nope${path}`, { ...init, lang });
      const nobody = await call("admin@example.test", method, `/api/games/nope${path}`, { ...init, lang });
      assert.deepEqual(forbidden, unknown, `${method} ${path}`);
      assert.deepEqual(forbidden, nobody, `${method} ${path}`);
      assert.equal(forbidden.status, init?.page === false ? 403 : 404, `${method} ${path}`);
    }
  }
  assert.deepEqual((await call("bob@example.org", "GET", "/api/games/demo", { lang: "en" })).data, {
    error: "There is no such game.",
  });
  assert.equal(fake.calls.length, before, "nothing read from or written to GitHub");
  assert.deepEqual([fake.refs.has(BRANCH_A), fake.refs.has(BRANCH_B)], [false, false]);
  assert.equal(
    (await call("bob@example.org", "GET", "/api/games/second")).data.title,
    "Edition B",
    "her own game opens",
  );
});

test("each reviewer edits only their edition, on its own edit branch with its own pull request", async () => {
  const { fake, call } = setup();
  const head = (branch = BRANCH_B) => fake.refs.get(branch)!;

  const bRow = await call("bob@example.org", "PUT", "/api/games/second/collections/facts/rows/flag", {
    json: { values: { question: "¿Dónde está la bandera de la isla?" } },
  });
  assert.equal(bRow.status, 200);
  assert.deepEqual(changedBy(fake, head()), ["editions/b/data/facts.csv"]);
  assert.equal(fake.head(BRANCH_B)!.author?.name, "Bob");

  const picture = await call(
    "bob@example.org",
    "PUT",
    "/api/games/second/collections/facts/assets/answer/pic_flag?ext=svg&row=flag",
    { body: SVG.replace("#8a3ffc", "#fff") },
  );
  assert.equal(picture.status, 200);
  assert.deepEqual(changedBy(fake, head()), ["editions/b/assets/quiz/flag.svg"]);
  const recording = await call("bob@example.org", "PUT", "/api/games/second/collections/voice/recordings/voice_hello", {
    body: take(),
  });
  assert.equal(recording.status, 200);
  assert.deepEqual(changedBy(fake, head()), ["editions/b/assets/voice/voice_hello.wav", "editions/b/data/assets.json"]);

  // Alice edits the same table and row of her edition: her own branch and pull request, her folder only.
  const mtHead = head();
  const aRow = await call("alice@example.net", "PUT", "/api/games/demo/collections/facts/rows/flag", {
    json: { values: { question: "Де наш прапор?" } },
  });
  assert.equal(aRow.status, 200);
  assert.deepEqual(changedBy(fake, head(BRANCH_A)), ["editions/a/data/facts.csv"]);
  assert.equal(head(), mtHead, "Bob's branch is not moved");
  assert.deepEqual(
    fake.head(BRANCH_A)!.parents,
    [fake.refs.get("main")],
    "it starts from the game, without Bob's edits",
  );
  assert.notEqual(aRow.data.edits.pr.number, bRow.data.edits.pr.number);
  assert.deepEqual(
    fake.pulls.map((pull) => [pull.head, pull.title]),
    [
      [BRANCH_B, prTitle("second")],
      [BRANCH_A, prTitle("demo")],
    ],
  );
  assert.deepEqual([aRow.data.edits.branch, bRow.data.edits.branch], [BRANCH_A, BRANCH_B]);
  assert.equal(fake.refs.has(SHARED_BRANCH), false, "the branch they once shared is not made");

  // Each reads their own edition from its branch; the history of a row lists only its edition's commits.
  const bRows = await call("bob@example.org", "GET", "/api/games/second/collections/facts");
  assert.deepEqual(
    bRows.data.rows.map((r: any) => r.values.question),
    ["¿Dónde está la bandera de la isla?"],
  );
  assert.equal(bRows.data.source, BRANCH_B);
  const history = await call("bob@example.org", "GET", "/api/games/second/collections/facts/rows/flag/history");
  assert.deepEqual(
    [history.data.made.author, ...history.data.versions.map((v: any) => v.values.question)],
    ["Bob", "¿Dónde está la bandera?"],
  );
  const aRows = await call("alice@example.net", "GET", "/api/games/demo/collections/facts");
  assert.deepEqual(
    aRows.data.rows.map((r: any) => r.values.question),
    ["Де наш прапор?"],
  );

  // Bob still cannot write into edition A, and her branch holds nothing of it.
  const cross = await call("bob@example.org", "PUT", "/api/games/demo/collections/facts/rows/flag", {
    json: { values: { question: "x" } },
  });
  assert.equal(cross.status, 404);
  assert.equal(fake.read(BRANCH_A, "editions/a/data/facts.csv"), "id,question,answer\nflag,Де наш прапор?,pic_flag\n");
  assert.equal(fake.read(BRANCH_B, "editions/a/data/facts.csv"), fake.read("main", "editions/a/data/facts.csv"));

  // The owner (a plain name) and a person limited to both reach both.
  for (const email of ["admin@example.test", "both@example.test"]) {
    assert.equal(
      (await call(email, "GET", "/api/games/demo/collections/facts")).data.rows[0].values.question,
      "Де наш прапор?",
      email,
    );
    assert.equal(
      (await call(email, "GET", "/api/games/second/collections/facts")).data.rows[0].values.question,
      "¿Dónde está la bandera de la isla?",
      email,
    );
  }
  const owner = await call("admin@example.test", "PUT", "/api/games/demo/collections/voice/rows/voice_hello", {
    json: { values: { text: "Привіт, друже!" } },
  });
  assert.equal(owner.status, 200);
  assert.deepEqual(changedBy(fake, head(BRANCH_A)), ["editions/a/data/voice.csv"]);
  assert.equal(fake.head(BRANCH_A)!.author?.name, "Carol");

  // Publishing one edition leaves the other waiting: merging edition A's pull request does not touch edition B's.
  fake.merge(aRow.data.edits.pr.number);
  assert.equal((await call("admin@example.test", "GET", "/api/games/demo")).data.edits.pending, false);
  const waiting = await call("admin@example.test", "GET", "/api/games/second");
  assert.deepEqual([waiting.data.edits.pending, waiting.data.edits.pr.number], [true, bRow.data.edits.pr.number]);
});

test("edits waiting on the branch the editions once shared stay in use until its pull request is merged", async () => {
  const { fake, call } = setup();
  // As the editor left it before each game had its own branch: one branch, one open pull request.
  fake.refs.set(SHARED_BRANCH, fake.refs.get("main")!);
  fake.push(
    SHARED_BRANCH,
    { "editions/b/data/facts.csv": "id,question,answer\nflag,¿Dónde está?,pic_flag\n" },
    "content(facts): edit flag",
  );
  fake.pulls.push({
    number: 1,
    state: "open",
    merged: false,
    title: "content: edits from the editor",
    body: "",
    head: SHARED_BRANCH,
    base: "main",
    headSha: null,
  });

  // Both editions still read and save there, so nothing that waits is hidden.
  const bRows = await call("bob@example.org", "GET", "/api/games/second/collections/facts");
  assert.deepEqual(
    [bRows.data.source, bRows.data.rows[0].values.question, bRows.data.edits.branch],
    [SHARED_BRANCH, "¿Dónde está?", SHARED_BRANCH],
  );
  const saved = await call("alice@example.net", "PUT", "/api/games/demo/collections/facts/rows/flag", {
    json: { values: { question: "Де наш прапор?" } },
  });
  assert.deepEqual([saved.status, saved.data.edits.pr.number, fake.pulls.length], [200, 1, 1]);
  assert.equal(
    fake.read(SHARED_BRANCH, "editions/a/data/facts.csv"),
    "id,question,answer\nflag,Де наш прапор?,pic_flag\n",
  );
  assert.deepEqual([fake.refs.has(BRANCH_A), fake.refs.has(BRANCH_B)], [false, false]);

  // The old draft holds every game's edits, so it is not published from the page, by anyone.
  const env = {
    ...ENV,
    EDITORS: JSON.stringify({ ...EDITORS, "admin@example.test": { name: "Carol", publish: true } }),
  };
  const asOwner = async (method: string, path: string, json?: unknown) => {
    const res = await handleApi(
      new Request(`https://editor.test${path}`, {
        method,
        headers: {
          "Cf-Access-Jwt-Assertion": await access.token("admin@example.test"),
          "X-Requested-With": "XMLHttpRequest",
          "Accept-Language": "en",
        },
        body: json === undefined ? undefined : JSON.stringify(json),
      }),
      env,
      access.fetch(fake.fetch),
    );
    return { status: res.status, data: (await res.json()) as any };
  };
  assert.equal("publish" in (await asOwner("GET", "/api/games/demo/changes")).data, false);
  const refused = await asOwner("POST", "/api/games/demo/publish", { head: fake.refs.get(SHARED_BRANCH) });
  assert.deepEqual([refused.status, fake.pulls[0].state], [409, "open"]);
  assert.match(refused.data.error, /old draft all the games shared/);

  // A save lands on it just as its pull request is merged: it is still there to read, and the
  // next save opens a pull request for it, so it is never hidden.
  fake.merge(1);
  fake.push(
    SHARED_BRANCH,
    { "editions/a/data/facts.csv": "id,question,answer\nflag,Де наш смугастий прапор?,pic_flag\n" },
    "content(facts): edit flag",
  );
  const late = await call("alice@example.net", "GET", "/api/games/demo/collections/facts");
  assert.deepEqual([late.data.source, late.data.rows[0].values.question], [SHARED_BRANCH, "Де наш смугастий прапор?"]);
  const again = await call("alice@example.net", "PUT", "/api/games/demo/collections/voice/rows/voice_hello", {
    json: { values: { text: "Привіт, друже!" } },
  });
  assert.deepEqual([again.status, again.data.edits.branch, again.data.edits.pr.number], [200, SHARED_BRANCH, 2]);
  assert.deepEqual([fake.pulls[1].head, fake.pulls[1].title], [SHARED_BRANCH, "content: edits from the editor"]);

  // Once it is merged with nothing left on it, the next save of each edition starts its own branch.
  fake.merge(2);
  const next = await call("bob@example.org", "PUT", "/api/games/second/collections/facts/rows/flag", {
    json: { values: { question: "¿Dónde está la bandera?" } },
  });
  assert.deepEqual([next.status, next.data.edits.branch, fake.pulls.at(-1)!.head], [200, BRANCH_B, BRANCH_B]);
  assert.equal(fake.refs.has(BRANCH_A), false);
  assert.equal((await call("alice@example.net", "GET", "/api/games/demo")).data.edits.pending, false);
});

test("a malformed EDITORS answers every call with a 500 naming it", async () => {
  const { call } = setup();
  const env = {
    ...ENV,
    EDITORS: JSON.stringify({ ...EDITORS, "Bob@Example.org": { name: "Bob", game: ["second"] } }),
  };
  const res = await handleApi(
    new Request("https://editor.test/api/me", {
      headers: { "Cf-Access-Jwt-Assertion": await access.token("admin@example.test"), "Accept-Language": "en" },
    }),
    env,
    access.fetch(),
  );
  assert.deepEqual([res.status, await res.json()], [500, { error: "The editor is set up with an error: EDITORS." }]);
  assert.equal((await call("admin@example.test", "GET", "/api/me")).status, 200, "with the entry right it works");
});

test("a registry line written by hand that climbs out of the edition is refused, and the other edition is never read", async () => {
  const { fake, call } = setup();
  fake.push("main", {
    "editions/b/data/assets.json": JSON.stringify(
      { assets: { voice_hello: "res://assets/voice/../../../a/assets/quiz/flag.svg" } },
      null,
      "\t",
    ),
  });
  const main = fake.refs.get("main")!;
  const loud = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const before = fake.calls.length;
    assert.equal(
      (await call("bob@example.org", "GET", "/api/games/second/collections/voice/recordings/voice_hello/history"))
        .status,
      500,
    );
    assert.equal(
      (
        await call("bob@example.org", "POST", "/api/games/second/collections/voice/recordings/voice_hello/restore", {
          json: { ref: main },
        })
      ).status,
      500,
    );
    const touched = fake.calls.slice(before).map((c) => `${c.method} ${c.path}`);
    assert.ok(
      touched.every((c) => !c.includes("editions/a/") && !c.includes("..")),
      touched.join(", "),
    );
    assert.deepEqual([fake.refs.has(BRANCH_A), fake.refs.has(BRANCH_B)], [false, false], "nothing written");
  } finally {
    loud.mockRestore();
  }
});
