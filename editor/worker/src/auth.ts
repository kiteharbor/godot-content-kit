// Who is editing, and the settings. Cloudflare Access stands in front of every address of the
// deployed editor: only people on its list get in, with a one-time code sent to their email. It
// passes the checked email to the Worker in a signed token, the Cf-Access-Jwt-Assertion header.
// The Worker checks that token's signature against the team's public keys, its audience (this
// editor's Access application) and its time, so a request that did not come through Access is
// refused. The name in the history comes from EDITORS (email -> name), else from the email. Access
// lets a person into the whole editor; EDITORS may also limit them to some of its games (a reviewer
// of one edition), and a game they may not reach answers as one that does not exist. EDITORS is
// also the only place that lets a person publish (`"publish": true`, an administrator): nobody
// else is offered it, and the API refuses it to anyone else.

import { isSafePath } from "./collections.ts";
import type { FetchLike } from "./github.ts";
import { HttpError, isObject, words } from "./http.ts";

/**
 * The Worker's settings (docs/editor.md): the secret GITHUB_TOKEN, the optional secret EDITORS,
 * the variables GAMES, ACCESS_TEAM_DOMAIN, ACCESS_AUD and AUTHOR_EMAIL. Each value is checked
 * where it is read.
 */
export type Env = Record<string, unknown>;

/** The person signed in through Access. */
export interface User {
  name: string;
  email: string;
  /** The only games the person may reach, by ID, from their EDITORS entry; absent: every game. */
  games?: string[];
  /** The person may publish the pending edits into the game: only with `"publish": true` in their EDITORS entry. */
  publish?: boolean;
}

/** A game this deployment serves. */
export interface Game {
  repo: string;
  base: string;
  /** Path of the game's editor schema in its repository (a full repository path, root or not). */
  config: string;
  /**
   * The folder of the repository that holds the game's files, such as "editions/a" for one
   * edition of a game sold as several apps; "" for the repository's root. Every path in the
   * schema (tables, registries, folders) is inside it; the values written into the game's files
   * (a registry's res:// paths) stay the game's own paths.
   */
  root: string;
}

/** A JSON setting: a string (secret, plain text var) or an object (a JSON var). */
export function setting(env: Env, name: string): unknown {
  const value = env[name];
  if (value === undefined || value === null || value === "") {
    throw new HttpError(
      500,
      words(`Редактор ще не налаштовано: немає ${name}.`, `The editor is not set up yet: ${name} is missing.`),
    );
  }
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(
      500,
      words(
        `Редактор налаштовано з помилкою: ${name} не є JSON.`,
        `The editor is set up with an error: ${name} is not JSON.`,
      ),
    );
  }
}

/** A plain text setting that must be there. */
function textSetting(env: Env, name: string): string {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new HttpError(
      500,
      words(`Редактор ще не налаштовано: немає ${name}.`, `The editor is not set up yet: ${name} is missing.`),
    );
  }
  return value.trim();
}

const SIGNED_OUT = words(
  "Вхід за поштою не підтверджено. Оновіть сторінку й увійдіть ще раз.",
  "The email sign-in could not be confirmed. Reload the page and sign in again.",
);
/** Clocks may differ a little between Access and the Worker. */
const LEEWAY_S = 60;
/**
 * The team's keys are read again after an hour, or for a key ID not seen yet; never more often
 * than every 10 s, so tokens with made-up key IDs cannot make the Worker ask Access on every call.
 */
const KEYS_TTL_MS = 60 * 60 * 1000;
const KEYS_RETRY_MS = 10 * 1000;

interface TeamKeys {
  keys: Map<string, CryptoKey>;
  /** When the keys were read. */
  at: number;
  /** When Access was last asked for them, read or not. */
  asked: number;
}
const teamKeys = new Map<string, TeamKeys>();
/** A read under way, shared by the calls that need it meanwhile. */
const reading = new Map<string, Promise<TeamKeys>>();

function base64UrlBytes(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("not base64url");
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (text.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64UrlJson(text: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64UrlBytes(text)));
}

/** "myteam.cloudflareaccess.com" or with https:// in front: the issuer every token names. */
export function teamIssuer(domain: string): string {
  return `https://${domain
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase()}`;
}

async function readTeamKeys(issuer: string, fetch: FetchLike): Promise<TeamKeys> {
  const response = await fetch(`${issuer}/cdn-cgi/access/certs`, { method: "GET" });
  if (!response.ok) throw new Error(`certs ${response.status}`);
  const body: unknown = await response.json();
  const keys = new Map<string, CryptoKey>();
  for (const jwk of isObject(body) && Array.isArray(body.keys) ? body.keys : []) {
    if (!isObject(jwk) || jwk.kty !== "RSA" || typeof jwk.kid !== "string") continue;
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    keys.set(jwk.kid, key);
  }
  const now = Date.now();
  return { keys, at: now, asked: now };
}

/**
 * The team's public key with this ID, read from Access when it is not known (yet) or the keys are
 * old. When Access cannot give them, the keys known stay in use and Access is asked again in 10 s;
 * with none known yet, that is an error.
 */
async function teamKey(issuer: string, kid: string, fetch: FetchLike): Promise<CryptoKey | undefined> {
  let known = teamKeys.get(issuer);
  const now = Date.now();
  const wanted = !known || now - known.at > KEYS_TTL_MS || !known.keys.has(kid);
  if (wanted && (!known || now - known.asked > KEYS_RETRY_MS)) {
    let read = reading.get(issuer);
    if (!read) {
      read = readTeamKeys(issuer, fetch).finally(() => reading.delete(issuer));
      reading.set(issuer, read);
    }
    try {
      known = await read;
      teamKeys.set(issuer, known);
    } catch (error) {
      if (!known) throw error;
      known.asked = Date.now();
      console.error(
        `Access keys not read, the known ones kept: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return known?.keys.get(kid);
}

interface TokenCheck {
  issuer: string;
  audience: string;
  fetch: FetchLike;
  now?: number;
}

/**
 * The email in an Access token, after checking its signature (RS256 with the team's key), its
 * issuer, its audience and its time; else why the token was refused (never the token itself).
 */
async function checkAccessToken(
  token: string,
  { issuer, audience, fetch, now = Date.now() }: TokenCheck,
): Promise<{ email: string } | { refused: string }> {
  const parts = token.split(".");
  if (parts.length !== 3) return { refused: "not a token" };
  const [head, body, signature] = parts as [string, string, string];
  let header: unknown;
  let claims: unknown;
  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    header = base64UrlJson(head);
    claims = base64UrlJson(body);
    signatureBytes = base64UrlBytes(signature);
  } catch {
    return { refused: "not a token" };
  }
  if (!isObject(header) || header.alg !== "RS256" || typeof header.kid !== "string")
    return { refused: "not RS256 with a key ID" };
  if (!isObject(claims)) return { refused: "no claims" };
  const key = await teamKey(issuer, header.kid, fetch);
  if (!key) return { refused: "a key ID the team does not have (check ACCESS_TEAM_DOMAIN)" };
  const signed = new TextEncoder().encode(`${head}.${body}`);
  if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, signatureBytes, signed)))
    return { refused: "bad signature" };

  const seconds = now / 1000;
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.iss !== issuer) return { refused: "another issuer (check ACCESS_TEAM_DOMAIN)" };
  if (!audiences.includes(audience)) return { refused: "another application (check ACCESS_AUD)" };
  if (typeof claims.exp !== "number" || claims.exp + LEEWAY_S < seconds) return { refused: "expired" };
  if (typeof claims.nbf === "number" && claims.nbf - LEEWAY_S > seconds) return { refused: "not valid yet" };
  if (typeof claims.email !== "string" || !claims.email.includes("@"))
    return { refused: "no email (a service token?)" };
  return { email: claims.email.toLowerCase() };
}

/** The email in an Access token that passes every check, else null. */
export async function verifyAccessToken(token: string, check: TokenCheck): Promise<string | null> {
  const result = await checkAccessToken(token, check);
  return "email" in result ? result.email : null;
}

/** A person's entry in EDITORS: a name for the history (null: none), their games when limited, and whether they may publish. */
interface Editor {
  name: string | null;
  games?: string[];
  publish?: boolean;
}

const editorsError = () =>
  new HttpError(
    500,
    words("Редактор налаштовано з помилкою: EDITORS.", "The editor is set up with an error: EDITORS."),
  );

/**
 * One value of EDITORS: a name ("Alice"), or an object: {"name": "Alice", "games": ["second"]} for a
 * person who reaches only those games, {"name": "Carol", "publish": true} for one who may publish
 * (the owner), or both (the name optional). Anything else (another key, a name that is not text,
 * games that are not a non-empty list of IDs, a publish that is not true or false, an object with
 * neither games nor publish) is a setting error, so a typo never opens every game or lets anyone publish.
 */
function editorEntry(value: unknown): Editor {
  if (typeof value === "string") return { name: value.trim() || null };
  if (!isObject(value) || Object.keys(value).some((key) => key !== "name" && key !== "games" && key !== "publish"))
    throw editorsError();
  const { name, games, publish } = value;
  if (name !== undefined && typeof name !== "string") throw editorsError();
  if (games === undefined && publish === undefined) throw editorsError();
  if (publish !== undefined && typeof publish !== "boolean") throw editorsError();
  if (
    games !== undefined &&
    (!Array.isArray(games) || games.length === 0 || games.some((id) => typeof id !== "string" || !id))
  )
    throw editorsError();
  return {
    name: name?.trim() || null,
    ...(games ? { games: [...new Set<string>(games as string[])] } : {}),
    ...(publish === true ? { publish: true } : {}),
  };
}

/**
 * The optional secret EDITORS: email (any case) -> its entry (editorEntry). The whole setting is
 * checked on every call, whoever signs in, so a mistake shows at once; an email listed twice (in
 * any case) is one too, since the two entries could disagree about the games.
 */
function loadEditors(env: Env): Map<string, Editor> {
  const editors = new Map<string, Editor>();
  const raw = env.EDITORS;
  if (raw === undefined || raw === null || raw === "") return editors;
  const value = setting(env, "EDITORS");
  if (!isObject(value)) throw editorsError();
  for (const [address, entry] of Object.entries(value)) {
    const email = address.toLowerCase();
    if (editors.has(email)) throw editorsError();
    editors.set(email, editorEntry(entry));
  }
  return editors;
}

/**
 * The person with this checked (lower case) email: the name from EDITORS, else the email before
 * "@", and the games their entry limits them to, if it does.
 */
export function personOf(email: string, env: Env): User {
  const editor = loadEditors(env).get(email);
  return {
    name: editor?.name ?? email.slice(0, email.indexOf("@")),
    email,
    ...(editor?.games ? { games: editor.games } : {}),
    ...(editor?.publish ? { publish: true } : {}),
  };
}

/** The person behind a request, from the Access token; 401 without a valid one. */
export async function authenticate(request: Request, env: Env, fetch: FetchLike): Promise<User> {
  const issuer = teamIssuer(textSetting(env, "ACCESS_TEAM_DOMAIN"));
  const audience = textSetting(env, "ACCESS_AUD");
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    console.warn("Access token refused: none (did the request come through Access?)");
    throw new HttpError(401, SIGNED_OUT);
  }
  let result: Awaited<ReturnType<typeof checkAccessToken>>;
  try {
    result = await checkAccessToken(token, { issuer, audience, fetch });
  } catch (error) {
    console.error(`Access token check failed: ${error instanceof Error ? error.message : String(error)}`);
    throw new HttpError(
      503,
      words(
        "Не вдалося перевірити вхід. Спробуйте за хвилину.",
        "The sign-in could not be checked. Try again in a minute.",
      ),
    );
  }
  if ("refused" in result) {
    console.warn(`Access token refused: ${result.refused}`);
    throw new HttpError(401, SIGNED_OUT);
  }
  return personOf(result.email, env);
}

/** A setting of GAMES that is wrong: 500, naming it. */
function gamesError(at: string): HttpError {
  return new HttpError(
    500,
    words(`Редактор налаштовано з помилкою: GAMES.${at}.`, `The editor is set up with an error: GAMES.${at}.`),
  );
}

/**
 * A game's optional root: "" when it has none, else a folder inside the repository (no leading
 * slash, no "." or ".." parts); trailing slashes are dropped.
 */
function gameRoot(value: unknown, at: string): string {
  if (value === undefined || value === "") return "";
  const root = typeof value === "string" ? value.replace(/\/+$/, "") : value;
  if (!isSafePath(root)) throw gamesError(at);
  return root;
}

/** The GAMES variable: game id -> repository, base branch, editor schema path and root. */
export function loadGames(env: Env): Record<string, Game> {
  const raw = setting(env, "GAMES");
  if (!isObject(raw))
    throw new HttpError(
      500,
      words("Редактор налаштовано з помилкою: GAMES.", "The editor is set up with an error: GAMES."),
    );
  const games: Record<string, Game> = {};
  for (const [id, game] of Object.entries(raw)) {
    if (!isObject(game) || typeof game.repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(game.repo))
      throw gamesError(`${id}.repo`);
    games[id] = {
      repo: game.repo,
      base: typeof game.base === "string" ? game.base : "main",
      config: typeof game.config === "string" ? game.config : "content/editor.json",
      root: gameRoot(game.root, `${id}.root`),
    };
  }
  return games;
}

/** The games of GAMES the person may reach: every one, or those their EDITORS entry lists. */
export function gamesOf(user: User, env: Env): Record<string, Game> {
  const games = loadGames(env);
  const only = user.games;
  return only ? Object.fromEntries(Object.entries(games).filter(([id]) => only.includes(id))) : games;
}

/**
 * The game `id`, if the person may reach it. One they may not reach answers exactly as one that
 * does not exist (the same 404 and words), so the answer never tells that it is there.
 */
export function reachableGame(id: string, user: User, env: Env): Game {
  const games = gamesOf(user, env);
  if (!Object.hasOwn(games, id)) throw new HttpError(404, words("Такої гри немає.", "There is no such game."));
  return games[id];
}
