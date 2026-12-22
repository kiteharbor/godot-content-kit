// Saving rows: change, add and delete. Each save is one commit on the game's edit branch.

import {
  findCollection,
  mergeChanges,
  openTable,
  resolveOptions,
  type Row,
  validateValues,
  type Values,
} from "../collections.ts";
import { commitEdit, readRef } from "../edits.ts";
import { HttpError, isObject, json, readJson, words } from "../http.ts";
import { type ApiContext, authorOf, changed, mustRead, openGame, textReader, written } from "./shared.ts";

/** PUT /api/games/:game/collections/:collection/rows/:key  body {values, original?} */
export async function updateRow(ctx: ApiContext): Promise<Response> {
  const body = await readJson(ctx.request);
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const options = await resolveOptions(c, textReader(g.gh, readRef(g.state)));
  const original = isObject(body.original) ? body.original : null;
  let row: Row | null = null;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): edit ${key}`,
    author: authorOf(ctx),
    build: async (read) => {
      const source = await mustRead(read, c.file);
      const table = openTable(source, c);
      const current = table.find(key);
      if (!current)
        throw new HttpError(
          404,
          words(
            "Такого рядка немає. Можливо, його вже видалили.",
            "There is no such row. Maybe it was deleted already.",
          ),
        );
      table.update(key, mergeChanges(current, validateValues(c, body.values, options, current), original));
      row = { key, values: table.find(key) as Values };
      return changed(c.file, source, table.text());
    },
  });
  return json({ row, ...written(result) });
}

/** POST /api/games/:game/collections/:collection/rows  body {values} */
export async function addRow(ctx: ApiContext): Promise<Response> {
  const body = await readJson(ctx.request);
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  if (!c.canAdd)
    throw new HttpError(403, words("У цю таблицю не можна додавати рядки.", "Rows cannot be added to this table."));
  const options = await resolveOptions(c, textReader(g.gh, readRef(g.state)));
  const values = validateValues(c, body.values, options, null);
  const key = values[c.key];
  let row: Row | null = null;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): add ${key}`,
    author: authorOf(ctx),
    build: async (read) => {
      const source = await mustRead(read, c.file);
      const table = openTable(source, c);
      const rows = table.rows();
      for (const f of c.fields) {
        if (f.type === "id" && rows.some((r) => r.values[f.column] === values[f.column])) {
          throw new HttpError(
            409,
            words(
              `Рядок з ID «${values[f.column]}» вже є. Оберіть інше ID.`,
              `A row with the ID "${values[f.column]}" exists already. Pick another ID.`,
            ),
          );
        }
      }
      table.add(key, values);
      row = { key, values: table.find(key) as Values };
      return changed(c.file, source, table.text());
    },
  });
  return json({ row, ...written(result) }, 201);
}

/** DELETE /api/games/:game/collections/:collection/rows/:key */
export async function deleteRow(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  if (!c.canDelete)
    throw new HttpError(
      403,
      words("З цієї таблиці не можна видаляти рядки.", "Rows cannot be deleted from this table."),
    );
  const key = ctx.params.key;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): delete ${key}`,
    author: authorOf(ctx),
    build: async (read) => {
      const source = await mustRead(read, c.file);
      const table = openTable(source, c);
      if (!table.find(key))
        throw new HttpError(
          404,
          words(
            "Такого рядка немає. Можливо, його вже видалили.",
            "There is no such row. Maybe it was deleted already.",
          ),
        );
      table.remove(key);
      return changed(c.file, source, table.text());
    },
  });
  return json({ deleted: key, ...written(result) });
}
