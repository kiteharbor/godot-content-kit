// The JSON API as a Hono app (see docs/editor.md). Every route checks the Access sign-in before
// its handler, a write that it came from the editor's page, and a game's route that the person may
// reach that game; an unknown path is 404 and a known path with another method is 405, both before
// the sign-in is checked. Errors become calm messages in onError, in Ukrainian or, when the page asks
// for it, in English.

import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { authenticate, type Env, reachableGame, type User } from "./auth.ts";
import { GitHubError, type FetchLike } from "./github.ts";
import {
  addRow,
  deleteReference,
  deleteRow,
  gameInfo,
  getChanges,
  getCollection,
  getFile,
  type Handler,
  me,
  publish,
  recordingHistory,
  restoreRecording,
  restoreRow,
  revertRow,
  rowHistory,
  updateReview,
  updateReviews,
  updateRow,
  uploadAsset,
  uploadRecording,
  uploadReference,
} from "./handlers.ts";
import { HttpError, json, type Lang, langOf, type Words, words } from "./http.ts";

/** Hono's types for this app: the Worker's settings, and the person once checked. */
export interface AppEnv {
  Bindings: Env;
  Variables: { user: User };
}

const NOT_FOUND = words("Такої адреси немає.", "There is no such address.");
const NOT_ALLOWED = words("Цей запит тут не підтримується.", "This request is not supported here.");

const ROUTES: [method: string, path: string, handler: Handler][] = [
  ["GET", "/api/me", me],
  ["GET", "/api/games/:game", gameInfo],
  ["GET", "/api/games/:game/file", getFile],
  ["GET", "/api/games/:game/changes", getChanges],
  ["POST", "/api/games/:game/publish", publish],
  ["GET", "/api/games/:game/collections/:collection", getCollection],
  ["POST", "/api/games/:game/collections/:collection/rows", addRow],
  ["PUT", "/api/games/:game/collections/:collection/rows/:key", updateRow],
  ["DELETE", "/api/games/:game/collections/:collection/rows/:key", deleteRow],
  ["GET", "/api/games/:game/collections/:collection/rows/:key/history", rowHistory],
  ["POST", "/api/games/:game/collections/:collection/rows/:key/restore", restoreRow],
  ["POST", "/api/games/:game/collections/:collection/rows/:key/revert", revertRow],
  ["PUT", "/api/games/:game/collections/:collection/assets/:column/:asset", uploadAsset],
  ["PUT", "/api/games/:game/collections/:collection/recordings/:key", uploadRecording],
  ["GET", "/api/games/:game/collections/:collection/recordings/:key/history", recordingHistory],
  ["POST", "/api/games/:game/collections/:collection/recordings/:key/restore", restoreRecording],
  ["PUT", "/api/games/:game/collections/:collection/reviews", updateReviews],
  ["PUT", "/api/games/:game/collections/:collection/reviews/:key", updateReview],
  ["PUT", "/api/games/:game/collections/:collection/reviews/:key/reference", uploadReference],
  ["DELETE", "/api/games/:game/collections/:collection/reviews/:key/reference", deleteReference],
];

/**
 * A path segment that is not valid percent-encoding never names anything here, so it is 404.
 * (Hono would keep such a segment as it is and pass it on as a param.)
 */
const decodablePath = createMiddleware<AppEnv>(async (c, next) => {
  for (const segment of new URL(c.req.url).pathname.split("/")) {
    try {
      decodeURIComponent(segment);
    } catch {
      throw new HttpError(404, NOT_FOUND);
    }
  }
  await next();
});

/** Hono answers HEAD with the GET route; the API has no HEAD routes, so HEAD is refused like any other method a route lacks. */
const noHead = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.raw.method === "HEAD") throw new HttpError(405, NOT_ALLOWED);
  await next();
});

/**
 * Writes only from the editor's page: it sends X-Requested-With on every call, which a form or a
 * page of another site cannot send without a CORS preflight that the API never allows. The Access
 * cookie alone would let another site's form post a change as the signed-in person.
 */
const fromPage = createMiddleware<AppEnv>(async (c, next) => {
  if (c.req.raw.method !== "GET" && c.req.header("X-Requested-With") !== "XMLHttpRequest") {
    throw new HttpError(
      403,
      words("Зміни можна зберегти лише зі сторінки редактора.", "Changes can only be saved from the editor's page."),
    );
  }
  await next();
});

/**
 * A game the person may not reach (EDITORS) answers as an unknown game does, and so does an
 * unknown game, before anything of the request is read: the same 404 and words, so the answer
 * never tells that the game exists. openGame in the handlers asks the same again.
 */
const reachable = createMiddleware<AppEnv>(async (c, next) => {
  const id = c.req.param("game");
  if (id !== undefined) reachableGame(id, c.get("user"), c.env);
  await next();
});

/** An error as the person reads it, in the language the page asked for. */
export function errorResponse(error: unknown, lang: Lang = "en"): Response {
  const say = (message: Words, status: number) => json({ error: message[lang] }, status);
  if (error instanceof HttpError) return say(error.words, error.status);
  if (error instanceof GitHubError) {
    console.error(`GitHub ${error.status} ${error.path}: ${error.message}`);
    if (error.rateLimited)
      return say(
        words(
          "GitHub просить зачекати. Спробуйте за кілька хвилин.",
          "GitHub asks us to wait. Try again in a few minutes.",
        ),
        503,
      );
    if (error.status === 401)
      return say(
        words(
          "Редактор не може увійти в GitHub. Повідомте адміністратора.",
          "The editor cannot sign in to GitHub. Tell an administrator.",
        ),
        502,
      );
    if (error.status === 403)
      return say(
        words(
          "Редактор не має прав на цю дію в GitHub. Повідомте адміністратора.",
          "The editor has no right to do this on GitHub. Tell an administrator.",
        ),
        502,
      );
    if (error.status === 404)
      return say(
        words(
          "Редактор не бачить репозиторій гри. Повідомте адміністратора.",
          "The editor cannot see the game's repository. Tell an administrator.",
        ),
        502,
      );
    return say(
      words(
        "GitHub зараз відповідає з помилкою. Спробуйте за хвилину.",
        "GitHub answers with an error just now. Try again in a minute.",
      ),
      502,
    );
  }
  console.error(error);
  return say(words("Щось пішло не так. Спробуйте ще раз.", "Something went wrong. Try again."), 500);
}

/**
 * The API app. `fetchImpl` is the fetch that reaches GitHub and Access's public keys (tests and the
 * local server pass an in-memory GitHub and Access); the global fetch by default.
 */
export function createApp(fetchImpl?: FetchLike): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const send: FetchLike = fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
  /** Checks the Access sign-in and keeps the person for the handler. */
  const auth = createMiddleware<AppEnv>(async (c, next) => {
    c.set("user", await authenticate(c.req.raw, c.env, send));
    await next();
  });
  app.use(decodablePath);
  for (const [method, path, handler] of ROUTES) {
    app.on(method, path, noHead, auth, fromPage, reachable, (c) =>
      handler({
        request: c.req.raw,
        env: c.env,
        url: new URL(c.req.url),
        params: c.req.param(),
        user: c.get("user"),
        fetch: send,
      }),
    );
  }
  // Registered after the routes, so they only answer a known path whose method has no route.
  for (const path of new Set(ROUTES.map(([, p]) => p))) {
    app.all(path, () => {
      throw new HttpError(405, NOT_ALLOWED);
    });
  }
  app.notFound((c) => json({ error: NOT_FOUND[langOf(c.req.raw)] }, 404));
  app.onError((error, c) => errorResponse(error, langOf(c.req.raw)));
  return app;
}

/** Handles a request under /api/. Tests pass the fetch that reaches GitHub. */
export async function handleApi(request: Request, env: Env, fetchImpl?: FetchLike): Promise<Response> {
  return createApp(fetchImpl).fetch(request, env);
}
