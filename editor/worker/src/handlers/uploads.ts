// Uploads: a picture or sound for an asset field, and a recorded take for a line. The file and
// its registry entry go in one commit.

import {
  checkAsset,
  checkRecording,
  MAX_ASSET_BYTES,
  MEDIA,
  planUpload,
  registryAssets,
  setRegistryEntry,
} from "../assets.ts";
import { findCollection, ID_PATTERN, openTable, type Row, type Values } from "../collections.ts";
import { commitEdit, type FileReader } from "../edits.ts";
import type { FileChange } from "../github.ts";
import { HttpError, json, words } from "../http.ts";
import { type ApiContext, authorOf, changed, decodeText, mustRead, openGame, written } from "./shared.ts";

/**
 * PUT /api/games/:game/collections/:collection/assets/:column/:asset?ext=png&row=<key>
 * The body is the file. Writes it where planUpload says (the asset's current file when that is in
 * the field's folder with the same extension, else <folder>/<asset>.<ext>), points the registry
 * at it, removes a replaced file of the folder that nothing else uses and, with `row`, sets the
 * row's column to the asset ID, all in one commit.
 */
export async function uploadAsset(ctx: ApiContext): Promise<Response> {
  const { column, asset } = ctx.params;
  const ext = (ctx.url.searchParams.get("ext") ?? "").toLowerCase();
  const rowKey = ctx.url.searchParams.get("row") || null;
  if (!ID_PATTERN.test(asset))
    throw new HttpError(
      400,
      words(
        "ID файлу може мати лише малі латинські літери, цифри та _.",
        "A file ID may have only small Latin letters, digits and _.",
      ),
    );
  if (Number(ctx.request.headers.get("Content-Length") ?? 0) > MAX_ASSET_BYTES) {
    throw new HttpError(413, words("Файл завеликий. Найбільше 5 МБ.", "The file is too big. 5 MB at most."));
  }
  const bytes = new Uint8Array(await ctx.request.arrayBuffer());
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const field = c.fields.find((f) => f.column === column && f.type === "asset");
  if (!field || !field.registry || !field.folder || !field.accept)
    throw new HttpError(
      404,
      words("У цій таблиці немає такого поля для файлів.", "This table has no such file field."),
    );
  if (!field.accept.includes(ext))
    throw new HttpError(
      415,
      words(
        `Цей тип файлу тут не підходить. Можна: ${field.accept.join(", ")}.`,
        `This type of file does not fit here. Allowed: ${field.accept.join(", ")}.`,
      ),
    );
  checkAsset(ext, bytes);
  const { registry, folder } = field;
  let path = "";
  let row: Row | null = null;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): ${MEDIA[ext].kind} ${rowKey ? `for ${rowKey}` : asset}`,
    author: authorOf(ctx),
    build: async (read) => {
      const upload = await uploadFiles(read, registry, folder, asset, ext, bytes);
      path = upload.path;
      const files = upload.files;
      if (rowKey) {
        const source = await mustRead(read, c.file);
        const table = openTable(source, c);
        if (!table.find(rowKey))
          throw new HttpError(
            404,
            words(
              "Такого рядка немає. Можливо, його вже видалили.",
              "There is no such row. Maybe it was deleted already.",
            ),
          );
        table.update(rowKey, { [column]: asset });
        row = { key: rowKey, values: table.find(rowKey) as Values };
        files.push(...changed(c.file, source, table.text()));
      }
      return files;
    },
  });
  return json({ asset: { id: asset, path }, row, ...written(result) });
}

/**
 * The files of an upload: the file where planUpload puts it, the file it replaces removed, and
 * the registry pointing at it.
 */
async function uploadFiles(
  read: FileReader,
  registry: string,
  folder: string,
  id: string,
  ext: string,
  bytes: Uint8Array,
  standIn?: string,
): Promise<{ path: string; files: FileChange[] }> {
  const before = decodeText(await read(registry), registry);
  const plan = planUpload(registryAssets(before), id, folder, ext, standIn);
  const files: FileChange[] = [{ path: plan.path, bytes }];
  if (plan.remove && (await read(plan.remove)) !== null) files.push({ path: plan.remove, remove: true });
  const after = setRegistryEntry(before, id, `res://${plan.path}`);
  if (after !== before) files.push({ path: registry, text: after });
  return { path: plan.path, files };
}

/**
 * PUT /api/games/:game/collections/:collection/recordings/:key
 * The body is the line's recording: 16-bit PCM mono WAV at the field's sample rate, which the
 * page makes. It goes where an asset upload would (<folder>/<key>.wav, or over the line's current
 * WAV in the folder, never over a stand-in's), and the registry maps the row's key to it, in one
 * commit.
 */
export async function uploadRecording(ctx: ApiContext): Promise<Response> {
  const key = ctx.params.key;
  if (!ID_PATTERN.test(key))
    throw new HttpError(
      400,
      words(
        "Запис можна додати лише рядку, чий код має малі латинські літери, цифри та _.",
        "A recording can be added only to a row whose ID has small Latin letters, digits and _.",
      ),
    );
  if (Number(ctx.request.headers.get("Content-Length") ?? 0) > MAX_ASSET_BYTES) {
    throw new HttpError(413, words("Запис завеликий. Найбільше 5 МБ.", "The recording is too big. 5 MB at most."));
  }
  const bytes = new Uint8Array(await ctx.request.arrayBuffer());
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const field = c.fields.find((f) => f.type === "recording");
  if (!field || !field.registry || !field.folder)
    throw new HttpError(404, words("У цій таблиці немає запису голосу.", "This table has no voice recording."));
  checkRecording(bytes, field.sample_rate as number);
  const { registry, folder } = field;
  let path = "";
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): recording for ${key}`,
    author: authorOf(ctx),
    build: async (read) => {
      const table = openTable(await mustRead(read, c.file), c);
      if (!table.find(key))
        throw new HttpError(
          404,
          words(
            "Такого рядка немає. Можливо, його вже видалили.",
            "There is no such row. Maybe it was deleted already.",
          ),
        );
      const upload = await uploadFiles(read, registry, folder, key, "wav", bytes, field.stand_in?.folder);
      path = upload.path;
      return upload.files;
    },
  });
  return json({ asset: { id: key, path }, ...written(result) });
}
