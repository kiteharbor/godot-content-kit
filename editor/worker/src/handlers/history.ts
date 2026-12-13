// History and restore.
// A row's versions and a line's takes come from git: the commits that changed the table (those whose
// message names the row, and the editor's squashed pull requests) or the line's own take file. A
// restore writes the version back as a new commit on the edit branch, like any other save, so it
// can be undone the same way. The pure part is ../history.ts.

import { registryAssets, registryEntry, removeRegistryEntry, setRegistryEntry } from "../assets.ts";
import {
  type Collection,
  type Field,
  findCollection,
  ID_PATTERN,
  openTable,
  restorableColumns,
  type Row,
  rowAt,
  type Values,
} from "../collections.ts";
import { commitEdit, readRef } from "../edits.ts";
import { type FileChange, GitHub } from "../github.ts";
import {
  aboutRow,
  mergeCommits,
  ROW_READS,
  type Step,
  stepOf,
  TAKE_READS,
  takeIdentity,
  takeRestores,
  takeState,
  versionsOf,
} from "../history.ts";
import { HttpError, json, readJson, words } from "../http.ts";
import {
  type ApiContext,
  authorOf,
  changed,
  decodeText,
  mustRead,
  noSuchRow,
  openGame,
  versionRef,
  written,
} from "./shared.ts";

/** The row `key` of the collection's table at commit `ref`, or null. */
async function rowAtRef(gh: GitHub, c: Collection, key: string, ref: string): Promise<Values | null> {
  const text = decodeText(await gh.readFile(c.file, ref), c.file);
  return text === null ? null : rowAt(text, c, key);
}

/** GET /api/games/:game/collections/:collection/rows/:key/history */
export async function rowHistory(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const ref = readRef(g.state);
  const columns = restorableColumns(c);
  const pick = (values: Values) =>
    Object.fromEntries(columns.filter((col) => Object.hasOwn(values, col)).map((col) => [col, values[col]]));
  const [now, listed] = await Promise.all([rowAtRef(g.gh, c, key, ref), g.gh.commits(ref, c.file, 100)]);
  if (!now) throw noSuchRow();
  const candidates = listed.filter((commit) => aboutRow(commit.commit.message, c.id, key));
  const read = candidates.slice(0, ROW_READS);
  const parent = read.at(-1)?.parents[0]?.sha;
  const values = await Promise.all(
    [...read.map((commit) => commit.sha), ...(parent ? [parent] : [])].map((sha) => rowAtRef(g.gh, c, key, sha)),
  );
  const steps: Step<Values>[] = [];
  for (const [i, found] of values.entries()) {
    // Before a state with no such row there is nothing to bring back.
    if (!found) break;
    const v = pick(found);
    const same = JSON.stringify(v);
    steps.push(
      i < read.length ? stepOf(read[i], same, v) : { ref: parent as string, date: null, author: null, same, value: v },
    );
  }
  const { current, versions } = versionsOf(steps, JSON.stringify(pick(now)));
  return json({
    made: current,
    versions: versions.map((v) => ({ ref: v.ref, date: v.date, author: v.author, values: v.value })),
    more: candidates.length > ROW_READS || listed.length >= 100,
  });
}

/** POST /api/games/:game/collections/:collection/rows/:key/restore  body {ref} */
export async function restoreRow(ctx: ApiContext): Promise<Response> {
  const ref = versionRef(await readJson(ctx.request));
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const version = await rowAtRef(g.gh, c, key, ref);
  if (!version) throw new HttpError(404, words("У цій версії такого рядка немає.", "This version has no such row."));
  const columns = restorableColumns(c).filter((col) => Object.hasOwn(version, col));
  let row: Row | null = null;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): restore ${key} as of ${ref}`,
    author: authorOf(ctx),
    build: async (read) => {
      const source = await mustRead(read, c.file);
      const table = openTable(source, c);
      if (!table.find(key)) throw noSuchRow();
      table.update(key, Object.fromEntries(columns.map((col) => [col, version[col]])));
      row = { key, values: table.find(key) as Values };
      return changed(c.file, source, table.text());
    },
  });
  return json({ row, ...written(result) });
}

/** The collection's recording field, and a key that can name its file. */
export function recordingOf(c: Collection, key: string | null): Field & { registry: string; folder: string } {
  if (key !== null && !ID_PATTERN.test(key))
    throw new HttpError(
      400,
      words(
        "Запис можна додати лише рядку, чий код має малі латинські літери, цифри та _.",
        "A recording can be added only to a row whose ID has small Latin letters, digits and _.",
      ),
    );
  const field = c.fields.find((f) => f.type === "recording");
  if (!field || !field.registry || !field.folder)
    throw new HttpError(404, words("У цій таблиці немає запису голосу.", "This table has no voice recording."));
  return field as Field & { registry: string; folder: string };
}

/**
 * GET /api/games/:game/collections/:collection/recordings/:key/history
 * The line's takes: the commits that changed its own file (`<folder>/<key>.wav`, or the take the
 * registry names when that is another file of the folder), each read for the registry's entry then,
 * and the state before the oldest one, such as the stand-in take a person's first recording replaced.
 */
export async function recordingHistory(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const { registry, folder, stand_in: standIn } = recordingOf(c, key);
  const ref = readRef(g.state);
  const entryAt = async (sha: string) => registryEntry(decodeText(await g.gh.readFile(registry, sha), registry), key);
  // The line's file in the folder, a person's take or the stand-in's: a stand-in made again goes
  // over its old file, and each earlier one is a version that can be heard and brought back.
  const own = (path: string | null): path is string => path !== null && path.startsWith(`${folder}/`);
  const now = await entryAt(ref);
  const watched = [...new Set([`${folder}/${key}.wav`, ...(own(now) ? [now] : [])])];
  const lists = await Promise.all(watched.map((path) => g.gh.commits(ref, path, TAKE_READS + 1)));
  const commits = mergeCommits(lists, TAKE_READS + 1);
  const read = commits.slice(0, TAKE_READS);
  const order = commits.map((commit) => commit.sha);
  const touches = new Map(watched.map((path, i) => [path, new Set(lists[i].map((commit) => commit.sha))]));
  const restores = takeRestores(commits, c.id, key);
  const parent = read.at(-1)?.parents[0]?.sha;
  const paths = await Promise.all([...read.map((commit) => commit.sha), ...(parent ? [parent] : [])].map(entryAt));
  const steps: Step<string | null>[] = paths.map((path, i) => {
    // The state before the oldest commit read follows the commits older than it, if any were listed.
    const same = takeIdentity(path, i, order, touches, restores);
    return i < read.length
      ? stepOf(read[i], same, path)
      : { ref: parent as string, date: null, author: null, same, value: path };
  });
  const { current, versions } = versionsOf(steps, takeIdentity(now, 0, order, touches, restores));
  const sf = standIn?.folder;
  return json({
    now: { path: now, state: takeState(now, sf), made: current },
    versions: versions.map((v) => ({
      ref: v.ref,
      date: v.date,
      author: v.author,
      path: v.value,
      state: takeState(v.value, sf),
    })),
    more: commits.length > TAKE_READS,
  });
}

/**
 * POST /api/games/:game/collections/:collection/recordings/:key/restore  body {ref}
 * Brings back the line's take as it was at `ref`: its file (the same blob, nothing sent again) and
 * the registry entry, or no entry when it had no take then. The take it replaces is removed when it
 * is in the folder and no other ID uses it, as a recording does with a stand-in's.
 */
export async function restoreRecording(ctx: ApiContext): Promise<Response> {
  const ref = versionRef(await readJson(ctx.request));
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  const { registry, folder } = recordingOf(c, key);
  const inFolder = (path: string) => path.startsWith(`${folder}/`);
  const target = registryEntry(decodeText(await g.gh.readFile(registry, ref), registry), key);
  const blob = target && inFolder(target) ? await g.gh.blobSha(target, ref) : null;
  if (target && inFolder(target) && !blob)
    throw new HttpError(
      404,
      words("Файлу цієї версії запису в історії немає.", "The history has no file for this version of the recording."),
    );
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: `content(${c.id}): restore recording for ${key} as of ${ref}`,
    author: authorOf(ctx),
    build: async (read, parent) => {
      if (!rowAt(await mustRead(read, c.file), c, key)) throw noSuchRow();
      const before = decodeText(await read(registry), registry);
      const back = await entryBack(g.gh, parent, before, key, folder, target, blob);
      return [
        ...back.files,
        ...(back.text !== null && back.text !== before ? [{ path: registry, text: back.text }] : []),
      ];
    },
  });
  return json({ asset: { id: key, path: target }, ...written(result) });
}

/**
 * What brings a registry entry back: `id` points at `target` again (no entry when null), with the
 * file as it was (`blob`: its bytes at the older commit, for a file inside `folder`; a file outside
 * the folder is never written here and must still be in the game). The file the entry names now is
 * removed when it is in the folder and no other ID uses it. Returns the registry's text after it
 * and the files besides the registry.
 */
export async function entryBack(
  gh: GitHub,
  parent: string,
  registryText: string | null,
  id: string,
  folder: string,
  target: string | null,
  blob: string | null,
): Promise<{ text: string | null; files: FileChange[] }> {
  const assets = registryAssets(registryText);
  const now = assets[id] ?? null;
  const files: FileChange[] = [];
  let text: string | null;
  if (target) {
    if (blob) {
      if ((await gh.blobSha(target, parent)) !== blob) files.push({ path: target, blob });
    } else if ((await gh.blobSha(target, parent)) === null) {
      throw new HttpError(
        409,
        words(
          "Файлу цієї версії запису в грі вже немає, тож її не повернути.",
          "The game no longer has the file of this version, so it cannot be brought back.",
        ),
      );
    }
    text = setRegistryEntry(registryText, id, `res://${target}`);
  } else {
    text = removeRegistryEntry(registryText, id);
  }
  const shared = Object.entries(assets).some(([other, path]) => other !== id && path === now);
  if (now && now !== target && now.startsWith(`${folder}/`) && !shared && (await gh.blobSha(now, parent)) !== null)
    files.push({ path: now, remove: true });
  return { text, files };
}
