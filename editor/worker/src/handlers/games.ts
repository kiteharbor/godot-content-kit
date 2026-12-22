// Reading: the person's games, a game's schema, a collection's rows, and the raw bytes of a
// picture or sound for the previews.

import { extOf, MEDIA, registryAssets } from "../assets.ts";
import { gamesOf } from "../auth.ts";
import {
  type Collection,
  describeCollection,
  findCollection,
  isSafePath,
  openTable,
  resolveOptions,
} from "../collections.ts";
import { editsInfo, readRef } from "../edits.ts";
import { API_HEADERS, HttpError, json, langOf, words } from "../http.ts";
import { readReviews } from "../review.ts";
import { type ApiContext, decodeText, openGame, SHA, textReader } from "./shared.ts";

/** GET /api/me: the games are only those the person may reach. */
export async function me({ user, env }: ApiContext): Promise<Response> {
  return json({
    name: user.name,
    email: user.email,
    games: Object.keys(gamesOf(user, env)),
    ...(user.publish ? { publish: true } : {}),
  });
}

/** GET /api/games/:game */
export async function gameInfo(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  return json({
    game: g.id,
    title: g.config.title || g.id,
    ...(g.config.i18n ? { i18n: g.config.i18n } : {}),
    ...(g.config.versions.length ? { versions: g.config.versions } : {}),
    collections: g.config.collections.map((c) => ({
      id: c.id,
      title: c.title,
      ...(c.i18n ? { i18n: c.i18n } : {}),
      ...(c.fields.some((f) => f.type === "recording") ? { recording: true } : {}),
      ...(c.version ? { version: c.version } : {}),
    })),
    // The commit reads come from now: a page that read a table earlier sees by it that someone saved since.
    ref: readRef(g.state),
    edits: editsInfo(g.state),
  });
}

/** GET /api/games/:game/collections/:collection */
export async function getCollection(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const ref = readRef(g.state);
  const read = textReader(g.gh, ref);
  const registryFiles = [...new Set(c.fields.flatMap((f) => (f.registry ? [f.registry] : [])))];
  const review = c.fields.find((f) => f.type === "recording")?.stand_in?.review;
  const [source, options, registries, reviews] = await Promise.all([
    read(c.file),
    resolveOptions(c, read),
    Promise.all(registryFiles.map(async (file) => [file, registryAssets(await read(file))] as const)),
    // A check file that cannot be read (a script wrote a bad quote) must not close the table:
    // its rows are still recorded and edited, and the page says what is wrong with the check.
    review
      ? read(review.file)
          .then((text) => readReviews(text, review.file))
          .catch((e: unknown) => {
            if (e instanceof HttpError) return e;
            throw e;
          })
      : null,
  ]);
  if (source === null)
    throw new HttpError(
      404,
      words(`Файлу ${c.file} немає в репозиторії гри.`, `The file ${c.file} is not in the game's repository.`),
    );
  const table = openTable(source, c);
  return json({
    collection: describeCollection(c, options),
    ref,
    source: g.state.live ? g.state.branch : g.game.base,
    columns: table.columns,
    rows: table.rows(),
    registries: Object.fromEntries(registries),
    ...(reviews instanceof HttpError
      ? { reviews: {}, reviews_error: reviews.words[langOf(ctx.request)] }
      : reviews
        ? { reviews }
        : {}),
    edits: editsInfo(g.state),
  });
}

/**
 * GET /api/games/:game/file?path=<path>&ref=<commit sha, optional>
 * Raw bytes of a picture or sound for previews: only inside an asset or recording field's folder
 * or listed in their registries. With a commit SHA the answer never changes, so the browser may
 * keep it.
 */
export async function getFile(ctx: ApiContext): Promise<Response> {
  const path = ctx.url.searchParams.get("path") ?? "";
  if (!isSafePath(path)) throw new HttpError(400, words("Неправильний шлях до файлу.", "Wrong path to the file."));
  // Object.hasOwn: "x.constructor" must not find a key every object has.
  const ext = extOf(path);
  const media = Object.hasOwn(MEDIA, ext) ? MEDIA[ext] : undefined;
  if (!media) throw new HttpError(403, words("Цей файл не можна показати.", "This file cannot be shown."));
  const refParam = ctx.url.searchParams.get("ref") ?? "";
  const fixed = SHA.test(refParam) ? refParam : null;
  const g = await openGame(ctx, fixed);
  const ref = fixed ?? readRef(g.state);
  const fields = g.config.collections
    .flatMap((c: Collection) => c.fields)
    .filter((f) => f.type === "asset" || f.type === "recording");
  const folders = fields.flatMap((f) => [
    f.folder as string,
    ...(f.stand_in?.review ? [f.stand_in.review.folder] : []),
  ]);
  let allowed = folders.some((folder) => path.startsWith(`${folder}/`));
  for (const file of new Set(fields.map((f) => f.registry as string))) {
    if (allowed) break;
    allowed = Object.values(registryAssets(decodeText(await g.gh.readFile(file, ref), file))).includes(path);
  }
  if (!allowed) throw new HttpError(403, words("Цей файл не можна показати.", "This file cannot be shown."));
  const bytes = await g.gh.readFile(path, ref);
  if (bytes === null) throw new HttpError(404, words("Такого файлу немає.", "There is no such file."));
  return new Response(bytes, {
    headers: {
      ...API_HEADERS,
      "Content-Type": media.type,
      "Cache-Control": fixed ? "private, max-age=31536000, immutable" : "no-store",
    },
  });
}
