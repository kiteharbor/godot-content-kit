import assert from "node:assert/strict";
import { test, vi } from "vitest";
import {
  authenticate,
  gamesOf,
  loadGames,
  personOf,
  reachableGame,
  teamIssuer,
  verifyAccessToken,
} from "../src/auth.ts";
import type { FetchLike } from "../src/github.ts";
import { HttpError } from "../src/http.ts";
import { fakeAccess } from "./fake-access.ts";

const request = (token: string | null) =>
  new Request("https://editor.test/api/me", token ? { headers: { "Cf-Access-Jwt-Assertion": token } } : {});
const is = (status: number) => (e: unknown) => e instanceof HttpError && e.status === status;

test("a token Access signed gives the email and the name from EDITORS", async () => {
  const access = await fakeAccess();
  const env = { ...access.env, EDITORS: JSON.stringify({ "Teacher@Example.test": "Alice" }) };
  const token = await access.token("teacher@example.test");
  assert.deepEqual(await authenticate(request(token), env, access.fetch()), {
    name: "Alice",
    email: "teacher@example.test",
  });
});

test("without EDITORS, or for an email it lacks, the name is the email before @", async () => {
  const access = await fakeAccess();
  const token = await access.token("Voice.Actor@mail.test");
  assert.deepEqual(await authenticate(request(token), access.env, access.fetch()), {
    name: "voice.actor",
    email: "voice.actor@mail.test",
  });
  assert.equal(personOf("other@mail.test", { EDITORS: { "teacher@example.test": "Alice" } }).name, "other");
  assert.equal(
    personOf("teacher@example.test", { EDITORS: { "teacher@example.test": "  " } }).name,
    "teacher",
    "a blank name is no name",
  );
  assert.throws(() => personOf("a@b.test", { EDITORS: "[1]" }), is(500));
});

test("an EDITORS entry may limit a person to some games; a plain name or no entry keeps every game", async () => {
  const EDITORS = {
    "Admin@Example.test": "Carol",
    "bob@example.org": { name: " Bob ", games: ["second"] },
    "joe@example.org": { games: ["second", "demo", "second"] },
  };
  assert.deepEqual(personOf("admin@example.test", { EDITORS }), { name: "Carol", email: "admin@example.test" });
  assert.deepEqual(personOf("bob@example.org", { EDITORS }), {
    name: "Bob",
    email: "bob@example.org",
    games: ["second"],
  });
  assert.deepEqual(
    personOf("joe@example.org", { EDITORS: JSON.stringify(EDITORS) }),
    { name: "joe", email: "joe@example.org", games: ["second", "demo"] },
    "no name: the email before @",
  );
  assert.deepEqual(personOf("guest@mail.test", { EDITORS }), { name: "guest", email: "guest@mail.test" });

  const access = await fakeAccess();
  const token = await access.token("Bob@Example.org");
  assert.deepEqual(await authenticate(request(token), { ...access.env, EDITORS }, access.fetch()), {
    name: "Bob",
    email: "bob@example.org",
    games: ["second"],
  });

  const env = {
    GAMES: { demo: { repo: "o/r", root: "editions/a" }, second: { repo: "o/r", root: "editions/b" } },
  };
  const rita = personOf("bob@example.org", { EDITORS });
  assert.deepEqual(Object.keys(gamesOf(rita, env)), ["second"]);
  assert.deepEqual(Object.keys(gamesOf(personOf("admin@example.test", { EDITORS }), env)), ["demo", "second"]);
  assert.deepEqual(
    Object.keys(gamesOf({ name: "x", email: "x@y.test", games: ["gone"] }, env)),
    [],
    "limited to a game GAMES lacks: none",
  );
  assert.equal(reachableGame("second", rita, env).root, "editions/b");
  const unknown = (e: unknown) => e instanceof HttpError && e.status === 404 && e.words.en === "There is no such game.";
  for (const id of ["demo", "nope", "constructor", "__proto__", "toString"])
    assert.throws(() => reachableGame(id, rita, env), unknown, id);
  assert.throws(
    () => reachableGame("constructor", personOf("admin@example.test", { EDITORS }), env),
    unknown,
    "a name of Object's own is no game",
  );
});

test("a malformed EDITORS entry is a 500 naming EDITORS, whoever signs in", () => {
  const bad: unknown[] = [
    { games: "second" },
    { games: [] },
    { games: ["second", 5] },
    { games: [""] },
    { name: "Bob" },
    { name: 5, games: ["second"] },
    { name: "Bob", game: ["second"] },
    { name: "Bob", games: ["second"], admin: true },
    5,
    null,
    ["second"],
    true,
  ];
  const setUp = (e: unknown) =>
    e instanceof HttpError && e.status === 500 && e.words.en === "The editor is set up with an error: EDITORS.";
  for (const entry of bad) {
    const EDITORS = { "admin@example.test": "Carol", "bob@example.org": entry };
    assert.throws(() => personOf("admin@example.test", { EDITORS }), setUp, JSON.stringify(entry));
    assert.throws(
      () => personOf("admin@example.test", { EDITORS: JSON.stringify(EDITORS) }),
      setUp,
      JSON.stringify(entry),
    );
  }
  const twice = { "bob@example.org": { games: ["second"] }, "Bob@Example.org": "Bob" };
  assert.throws(() => personOf("admin@example.test", { EDITORS: twice }), setUp, "one email twice, in another case");
  assert.throws(
    () => personOf("a@b.test", { EDITORS: "{oops" }),
    (e) => is(500)(e) && /EDITORS/.test(String(e)),
  );
});

test("no token, or one that fails any check, is 401", async () => {
  const access = await fakeAccess();
  const stranger = await fakeAccess();
  const now = Math.floor(Date.now() / 1000);
  const good = await access.token("a@b.test");
  const [head, body, signature] = good.split(".");
  const otherBody = Buffer.from(
    JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), email: "boss@b.test" }),
  ).toString("base64url");
  const bad = [
    null,
    "not a token",
    `${head}.${otherBody}.${signature}`, // the claims changed after signing
    await stranger.token("a@b.test", { iss: access.issuer, aud: [access.audience] }), // another team's key
    await access.token("a@b.test", { aud: ["someone-else"] }),
    await access.token("a@b.test", { iss: "https://other.cloudflareaccess.com" }),
    await access.token("a@b.test", { exp: now - 120 }),
    await access.token("a@b.test", { nbf: now + 120 }),
    await access.token("a@b.test", { email: undefined }),
    await access.token("a@b.test", {}, { alg: "HS256" }),
    await access.token("a@b.test", {}, { kid: "unknown" }),
  ];
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    for (const token of bad) {
      await assert.rejects(
        authenticate(request(token), access.env, access.fetch()),
        is(401),
        String(token).slice(0, 40),
      );
    }
    const said = warn.mock.calls.map((c) => String(c[0]));
    assert.equal(said.length, bad.length, "each refusal says why");
    assert.ok(
      said.some((s) => /ACCESS_AUD/.test(s)),
      "a wrong audience names the setting",
    );
    assert.ok(
      said.every((s) => !s.includes(good)),
      "never the token",
    );
  } finally {
    warn.mockRestore();
  }
});

test("the aud claim may be one string; a minute of clock difference is allowed", async () => {
  const access = await fakeAccess();
  const now = Math.floor(Date.now() / 1000);
  const options = { issuer: access.issuer, audience: access.audience, fetch: access.fetch() };
  assert.equal(await verifyAccessToken(await access.token("a@b.test", { aud: access.audience }), options), "a@b.test");
  assert.equal(
    await verifyAccessToken(await access.token("a@b.test", { exp: now - 30, nbf: now + 30 }), options),
    "a@b.test",
  );
});

test("the team's keys are read once and kept, also by calls that come together", async () => {
  const access = await fakeAccess();
  const tokens = await Promise.all([1, 2, 3].map(() => access.token("a@b.test")));
  await Promise.all(tokens.map((token) => authenticate(request(token), access.env, access.fetch())));
  for (const token of tokens) await authenticate(request(token), access.env, access.fetch());
  assert.equal(access.certsReads(), 1);
});

test("Access is asked again for a new key ID at most every 10 s, and after an hour; its outage keeps the known keys", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const quiet = vi.spyOn(console, "warn").mockImplementation(() => {});
  const loud = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const access = await fakeAccess();
    let down = false;
    const up = access.fetch();
    const fetch: FetchLike = async (url, init) => (down ? new Response("down", { status: 502 }) : up(url, init));
    const signIn = async (kid?: string) =>
      authenticate(request(await access.token("a@b.test", {}, kid ? { kid } : {})), access.env, fetch);
    const start = Date.now();
    await signIn();
    await assert.rejects(signIn("rotated"), is(401));
    assert.equal(access.certsReads(), 1, "a new key ID within 10 s: not asked again");
    vi.setSystemTime(start + 11_000);
    await assert.rejects(signIn("rotated"), is(401));
    assert.equal(access.certsReads(), 2, "after 10 s: asked again");
    vi.setSystemTime(start + 2 * 60 * 60 * 1000);
    down = true;
    assert.equal((await signIn()).email, "a@b.test", "old keys, Access down: the known keys still work");
    down = false;
    await signIn();
    assert.equal(access.certsReads(), 2, "and Access is not asked on every call meanwhile");
    vi.setSystemTime(start + 2 * 60 * 60 * 1000 + 11_000);
    await signIn();
    assert.equal(access.certsReads(), 3, "10 s later it is asked again");
  } finally {
    vi.useRealTimers();
    quiet.mockRestore();
    loud.mockRestore();
  }
});

test("keys Access cannot give are a 503, missing settings a clear 500", async () => {
  const access = await fakeAccess();
  const down = async () => new Response("down", { status: 502 });
  const loud = vi.spyOn(console, "error").mockImplementation(() => {});
  await assert.rejects(authenticate(request(await access.token("a@b.test")), access.env, down), is(503));
  loud.mockRestore();
  await assert.rejects(
    authenticate(request("x"), { ACCESS_AUD: "x" }, down),
    (e) => is(500)(e) && /ACCESS_TEAM_DOMAIN/.test(String(e)),
  );
  await assert.rejects(
    authenticate(request("x"), { ACCESS_TEAM_DOMAIN: "t.test" }, down),
    (e) => is(500)(e) && /ACCESS_AUD/.test(String(e)),
  );
});

test("the team domain may be written with or without https://", () => {
  assert.equal(teamIssuer("myteam.cloudflareaccess.com"), "https://myteam.cloudflareaccess.com");
  assert.equal(teamIssuer("https://myteam.cloudflareaccess.com/"), "https://myteam.cloudflareaccess.com");
  assert.equal(teamIssuer("HTTPS://MyTeam.CloudflareAccess.com"), "https://myteam.cloudflareaccess.com");
});

test("GAMES can be a string or an object and gets defaults", () => {
  const expected = { demo: { repo: "o/r", base: "main", config: "content/editor.json", root: "" } };
  assert.deepEqual(loadGames({ GAMES: '{"demo": {"repo": "o/r"}}' }), expected);
  assert.deepEqual(loadGames({ GAMES: { demo: { repo: "o/r" } } }), expected);
  assert.throws(() => loadGames({ GAMES: "{oops" }), /GAMES/);
  assert.throws(() => loadGames({ GAMES: { demo: { repo: "not a repo" } } }), HttpError);
});

test("a game's root is a folder inside the repository, with trailing slashes dropped", () => {
  const game = (root: unknown) =>
    loadGames({ GAMES: { demo: { repo: "o/r", config: "editions/a/content/editor.json", root } } }).demo;
  assert.deepEqual(game("editions/a"), {
    repo: "o/r",
    base: "main",
    config: "editions/a/content/editor.json",
    root: "editions/a",
  });
  assert.equal(game("editions/a/").root, "editions/a");
  assert.equal(game("editions/a//").root, "editions/a");
  assert.equal(game("ua").root, "ua");
  assert.equal(game("").root, "", "an empty root is the repository's root");
  assert.equal(game(undefined).root, "");
  for (const bad of [
    "/editions/a",
    "/",
    "//",
    "..",
    "editions/../secret",
    "./editions",
    "editions/./ua",
    "editions//ua",
    "editions\\ua",
    5,
    null,
    ["editions/a"],
  ]) {
    assert.throws(
      () => game(bad),
      (e) =>
        e instanceof HttpError &&
        e.status === 500 &&
        e.words.en === "The editor is set up with an error: GAMES.demo.root.",
      String(bad),
    );
  }
});
