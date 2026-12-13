// The check of the stand-in takes (../review.ts).

import { checkRecording, MAX_ASSET_BYTES } from "../assets.ts";
import { type Collection, type Field, findCollection, openTable, rowAt } from "../collections.ts";
import { commitEdit, type FileReader, readRef } from "../edits.ts";
import type { FileChange } from "../github.ts";
import { HttpError, isObject, json, langOf, readJson, words } from "../http.ts";
import { MAX_BATCH, pageChanges, type Review, setReview, setReviews } from "../review.ts";
import { recordingOf } from "./history.ts";
import {
  type ApiContext,
  authorOf,
  changed,
  decodeText,
  mustRead,
  noSuchRow,
  openGame,
  type OpenGame,
  written,
} from "./shared.ts";

/** The collection's recording with its check of the stand-ins, and a key that can name a file (null: any line). */
function reviewOf(c: Collection, key: string | null): { field: Field; file: string; folder: string } {
  const field = recordingOf(c, key);
  const review = field.stand_in?.review;
  if (!review)
    throw new HttpError(
      404,
      words("У цій таблиці немає перевірки тимчасових записів.", "This table has no check of the stand-in takes."),
    );
  return { field, ...review };
}

/**
 * Writes line `key`'s check in one commit: `changes` to its row of the check file, and `files`
 * besides (a reference take, or its removal). The line must be a row of the table.
 */
async function writeReview(
  ctx: ApiContext,
  g: OpenGame,
  c: Collection,
  key: string,
  message: string,
  changes: Partial<Review>,
  files: (read: FileReader) => Promise<FileChange[]> = async () => [],
): Promise<Response> {
  const { file } = reviewOf(c, key);
  let review: Review | null = null;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message,
    author: authorOf(ctx),
    build: async (read) => {
      if (!rowAt(await mustRead(read, c.file), c, key)) throw noSuchRow();
      const before = decodeText(await read(file), file);
      const next = setReview(before, file, key, changes);
      review = next.review;
      return [...(await files(read)), ...changed(file, before ?? "", next.text)];
    },
  });
  return json({ key, review, ...written(result) });
}

/**
 * PUT /api/games/:game/collections/:collection/reviews/:key  body {verdict?, note?}
 * The person's mark on the line's stand-in: "ok", "wrong" or "" (not checked), and the note.
 */
export async function updateReview(ctx: ApiContext): Promise<Response> {
  const changes = pageChanges(await readJson(ctx.request));
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const what = changes.verdict !== undefined ? changes.verdict || "unchecked" : "note";
  return writeReview(ctx, g, c, key, `content(${c.id}): check of the stand-in for ${key}: ${what}`, changes);
}

/**
 * PUT /api/games/:game/collections/:collection/reviews  body {lines: {<key>: {verdict?, note?}}}
 * Marks of many lines in one commit: the page keeps marks and sends them together, so a check of
 * a whole table is a handful of commits, not one per line. A line whose row is gone from the table
 * is left out and named in `missing`; a line the API cannot take (a bad ID, a mark it does not
 * know, a note too long) is left out and named in `refused` with the reason, so one bad line never
 * holds back the others. The others are written.
 */
export async function updateReviews(ctx: ApiContext): Promise<Response> {
  const body = await readJson(ctx.request);
  const malformed = () => new HttpError(400, words("Запит має неправильний вигляд.", "The request is malformed."));
  if (!isObject(body.lines)) throw malformed();
  const sent = Object.entries(body.lines);
  if (!sent.length) throw malformed();
  if (sent.length > MAX_BATCH) {
    throw new HttpError(
      413,
      words(`Забагато позначок разом: найбільше ${MAX_BATCH}.`, `Too many marks at once: ${MAX_BATCH} at most.`),
    );
  }
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  // The table's check is found (a table with none refuses the whole request) before anything is read.
  const { file } = reviewOf(c, null);
  const lang = langOf(ctx.request);
  const refused: Record<string, string> = {};
  const lines: (readonly [string, Partial<Review>])[] = [];
  for (const [key, value] of sent) {
    try {
      reviewOf(c, key);
      if (!isObject(value)) throw malformed();
      lines.push([key, pageChanges(value)]);
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== 400) throw error;
      refused[key] = error.words[lang];
    }
  }
  const keysAt = async (read: FileReader) => {
    const source = await mustRead(read, c.file);
    return new Set(
      openTable(source, { file: c.file, format: c.format, key: c.key, fields: [] })
        .rows()
        .map((r) => r.values[c.key]),
    );
  };
  // The lines whose rows are there, read once before the commit for its message, and again on
  // the commit it is built on.
  const there = await keysAt((path) => g.gh.readFile(path, readRef(g.state)));
  const counts = new Map<string, number>();
  for (const [key, changes] of lines) {
    if (!there.has(key)) continue;
    const what = changes.verdict !== undefined ? changes.verdict || "unchecked" : "note";
    counts.set(what, (counts.get(what) ?? 0) + 1);
  }
  const n = [...counts.values()].reduce((a, b) => a + b, 0);
  const summary = [...counts].map(([what, count]) => `${count} ${what}`).join(", ");
  let reviews: Record<string, Review | null> = {};
  let missing: string[] = [];
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    // The subject counts the marks; the body names each line, for whoever reads the history.
    message: [
      `content(${c.id}): check of the stand-in for ${n} ${n === 1 ? "line" : "lines"}: ${summary}`,
      "",
      ...lines.filter(([key]) => there.has(key)).map(([key]) => key),
    ].join("\n"),
    author: authorOf(ctx),
    build: async (read) => {
      const keys = await keysAt(read);
      missing = lines.filter(([key]) => !keys.has(key)).map(([key]) => key);
      const before = decodeText(await read(file), file);
      const next = setReviews(
        before,
        file,
        lines.filter(([key]) => keys.has(key)),
      );
      reviews = next.reviews;
      return changed(file, before ?? "", next.text);
    },
  });
  return json({ reviews, missing, refused, ...written(result) });
}

/**
 * PUT /api/games/:game/collections/:collection/reviews/:key/reference
 * The body is the person's take of how the line should sound, a WAV as a recording's. It goes to
 * <folder>/<key>.wav of the check (never the registry), the row names it, and the line counts as
 * wrong, in one commit.
 */
export async function uploadReference(ctx: ApiContext): Promise<Response> {
  const key = ctx.params.key;
  if (Number(ctx.request.headers.get("Content-Length") ?? 0) > MAX_ASSET_BYTES) {
    throw new HttpError(413, words("Запис завеликий. Найбільше 5 МБ.", "The recording is too big. 5 MB at most."));
  }
  const bytes = new Uint8Array(await ctx.request.arrayBuffer());
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const { field, folder } = reviewOf(c, key);
  checkRecording(bytes, field.sample_rate as number);
  const path = `${folder}/${key}.wav`;
  return writeReview(
    ctx,
    g,
    c,
    key,
    `content(${c.id}): reference take for ${key}`,
    { reference: path, verdict: "wrong" },
    async () => [{ path, bytes }],
  );
}

/** DELETE /api/games/:game/collections/:collection/reviews/:key/reference */
export async function deleteReference(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const path = `${reviewOf(c, key).folder}/${key}.wav`;
  return writeReview(
    ctx,
    g,
    c,
    key,
    `content(${c.id}): remove the reference take for ${key}`,
    { reference: "" },
    async (read) => ((await read(path)) !== null ? [{ path, remove: true }] : []),
  );
}
