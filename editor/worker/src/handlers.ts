// The API's handlers (see docs/editor.md); app.ts routes to them after checking the email sign-in
// and that the person may reach the game. Everyone signed in may edit every game in GAMES that
// their EDITORS entry allows (all, unless it lists some). Reads come from the game's edit branch
// while it holds pending edits, else from the base branch. Writes go through commitEdit: one commit
// per save, one pull request per game. Only a person whose EDITORS entry says so may publish. File
// paths here and in the answers are the game's, as editor.json and
// the registries name them; with a root in GAMES the GitHub client reads and writes them under it.

import {
  checkAsset,
  checkRecording,
  extOf,
  MAX_ASSET_BYTES,
  MEDIA,
  planUpload,
  registryAssets,
  registryEntry,
  removeRegistryEntry,
  setRegistryEntry,
} from "./assets.ts";
import { type Env, type Game, gamesOf, reachableGame, type User } from "./auth.ts";
import {
  type Collection,
  describeCollection,
  type EditorConfig,
  type Field,
  findCollection,
  ID_PATTERN,
  isSafePath,
  mergeChanges,
  openTable,
  parseEditorConfig,
  resolveOptions,
  restorableColumns,
  type Row,
  rowAt,
  type Values,
  validateValues,
} from "./collections.ts";
import {
  type CollectionChanges,
  collectionChanges,
  fileSaves,
  filesOf,
  publishState,
  type RegistrySides,
  rowOfCommit,
  touches,
  touchId,
} from "./changes.ts";
import {
  commitEdit,
  type EditState,
  editState,
  editsInfo,
  type EditsInfo,
  type FileReader,
  readRef,
  SHARED_BRANCH,
  squashMessage,
} from "./edits.ts";
import { type FetchLike, type FileChange, GitHub, GitHubError } from "./github.ts";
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
} from "./history.ts";
import { API_HEADERS, HttpError, isObject, json, langOf, readJson, words } from "./http.ts";
import { MAX_BATCH, pageChanges, readReviews, type Review, setReview, setReviews } from "./review.ts";

/** Commit author email when the AUTHOR_EMAIL variable is not set. */
export const DEFAULT_AUTHOR_EMAIL = "editor@example.com";
const SHA = /^[0-9a-f]{40}$/;

/** What a handler gets: the request, the settings, the route's params and the person signed in. */
export interface ApiContext {
  request: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
  user: User;
  /** The fetch that reaches GitHub. */
  fetch: FetchLike;
}

export type Handler = (ctx: ApiContext) => Promise<Response>;

/** A game opened for one request: its settings, a GitHub client, the edit state and the schema. */
interface OpenGame {
  id: string;
  game: Game;
  gh: GitHub;
  state: EditState;
  config: EditorConfig;
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** UTF-8 bytes to text (a byte order mark is kept, so it is written back). */
function decodeText(bytes: Uint8Array | null, path: string): string | null {
  if (bytes === null) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    throw new HttpError(500, words(`Файл ${path} не в кодуванні UTF-8.`, `The file ${path} is not in UTF-8.`));
  }
}

/** A table file that must exist. */
async function mustRead(read: FileReader, path: string): Promise<string> {
  const text = decodeText(await read(path), path);
  if (text === null)
    throw new HttpError(
      404,
      words(`Файлу ${path} немає в репозиторії гри.`, `The file ${path} is not in the game's repository.`),
    );
  return text;
}

/** Files to commit: the table, unless it came out the same. */
function changed(path: string, before: string, after: string): FileChange[] {
  return before === after ? [] : [{ path, text: after }];
}

/**
 * Finds the game (one the person may reach), then reads the edit state and its editor schema.
 * With `ref`, reads the schema at that commit and skips the edit state (file previews).
 */
async function openGame(ctx: ApiContext, ref: string | null = null): Promise<OpenGame> {
  const id = ctx.params.game;
  const game = reachableGame(id, ctx.user, ctx.env);
  const token = ctx.env.GITHUB_TOKEN;
  if (typeof token !== "string" || !token)
    throw new HttpError(
      500,
      words(
        "Редактор ще не налаштовано: немає GITHUB_TOKEN.",
        "The editor is not set up yet: GITHUB_TOKEN is missing.",
      ),
    );
  // Every path of the schema (tables, registries, folders) is the game's, inside its root; the
  // client puts it there. The schema's own path is the repository's.
  const gh = new GitHub({ token, repo: game.repo, fetch: ctx.fetch, root: game.root });
  const state = ref ? null : await editState(gh, game.base, id);
  const at = ref ?? (state as EditState).baseSha;
  const whole = game.root ? new GitHub({ token, repo: game.repo, fetch: ctx.fetch }) : gh;
  const source = decodeText(await whole.readFile(game.config, at), game.config);
  if (source === null)
    throw new HttpError(404, words(`У грі ще немає файлу ${game.config}.`, `The game has no file ${game.config} yet.`));
  return { id, game, gh, state: state as EditState, config: parseEditorConfig(source) };
}

/** A reader of text files at one commit. */
function textReader(gh: GitHub, ref: string): (path: string) => Promise<string | null> {
  return async (path) => decodeText(await gh.readFile(path, ref), path);
}

function authorOf(ctx: ApiContext): { name: string; email: string } {
  const email = ctx.env.AUTHOR_EMAIL;
  return { name: ctx.user.name, email: typeof email === "string" && email ? email : DEFAULT_AUTHOR_EMAIL };
}

function written(result: { state: EditState; commit: string | null; parent: string | null }): {
  ref: string;
  changed: boolean;
  edits: EditsInfo;
  parent?: string;
} {
  return {
    ref: readRef(result.state),
    changed: result.commit !== null,
    edits: editsInfo(result.state),
    ...(result.parent ? { parent: result.parent } : {}),
  };
}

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

// History and restore ------------------------------------------------------------------------------
// A row's versions and a line's takes come from git: the commits that changed the table (those whose
// message names the row, and the editor's squashed pull requests) or the line's own take file. A
// restore writes the version back as a new commit on the edit branch, like any other save, so it
// can be undone the same way.

const noSuchRow = () =>
  new HttpError(
    404,
    words("Такого рядка немає. Можливо, його вже видалили.", "There is no such row. Maybe it was deleted already."),
  );

/** The `ref` of a restore: a full commit SHA. */
function versionRef(body: Record<string, unknown>): string {
  if (typeof body.ref !== "string" || !SHA.test(body.ref))
    throw new HttpError(
      400,
      words("Не вказано, яку версію повернути.", "It does not say which version to bring back."),
    );
  return body.ref;
}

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
function recordingOf(c: Collection, key: string | null): Field & { registry: string; folder: string } {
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
async function entryBack(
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

// The changes waiting for approval (changes.ts), putting one back, and publishing --------------------

/** How many files the list of changes reads at most (a Worker has 50 requests; the rest go to the edit state). */
const CHANGE_READS = 34;
/** How many other tables putting a row back reads at most, to see that no row of theirs names an asset before it removes it. */
const REVERT_TABLES = 12;
/** How many rows and other files the list of changes names at most. */
const CHANGE_ROWS = 400;
const CHANGE_OTHER = 50;

/**
 * GET /api/games/:game/changes
 * Everything the game's edit branch holds that the game does not have yet: per table the rows
 * added, changed and deleted (with their pictures, sounds and takes on both sides), counted from
 * the commit the edits started from (`base`), and the changed files no listed row accounts for.
 * A person who may publish also learns whether GitHub would take the edits now.
 */
export async function getChanges(ctx: ApiContext): Promise<Response> {
  const g = await openGame(ctx);
  const edits = editsInfo(g.state);
  const head = g.state.headSha;
  if (!g.state.live || !head) {
    return json({ base: g.state.baseSha, head: g.state.baseSha, edits, collections: [], other: [], more: false });
  }
  const compared = await g.gh.compare(g.state.baseSha, head);
  const base = compared.merge_base_commit?.sha ?? g.state.baseSha;
  const changedFiles = new Set<string>();
  for (const file of compared.files ?? []) {
    for (const repoPath of [file.filename, file.previous_filename]) {
      const path = repoPath ? g.gh.gamePath(repoPath) : null;
      if (path !== null) changedFiles.add(path);
    }
  }
  // GitHub lists 300 files and 250 commits at most: beyond that a save or a file may be missing here.
  let more = (compared.files?.length ?? 0) >= 300 || (compared.total_commits ?? 0) > (compared.commits?.length ?? 0);
  const touched = touches(compared.commits ?? []);
  const brought = fileSaves(compared.commits ?? []);

  // Each file is read once per side; a file the edits did not change is read once for both.
  const texts = new Map<string, Promise<string | null>>();
  const text = (path: string, ref: string) => {
    const id = `${ref}:${path}`;
    let reading = texts.get(id);
    if (!reading) {
      reading = g.gh.readFile(path, ref).then((bytes) => decodeText(bytes, path));
      texts.set(id, reading);
    }
    return reading;
  };
  const sides = async (path: string) => {
    const [before, after] = await Promise.all([text(path, changedFiles.has(path) ? base : head), text(path, head)]);
    return { before, after };
  };
  const unread = (path: string) => (texts.has(`${head}:${path}`) ? 0 : changedFiles.has(path) ? 2 : 1);

  const collections: CollectionChanges[] = [];
  const known = new Set<string>();
  const shown = new Set<string>();
  let rows = 0;
  for (const c of g.config.collections) {
    const registryFiles = [...new Set(c.fields.flatMap((f) => (f.registry ? [f.registry] : [])))];
    const folders = c.fields.flatMap((f) => (f.folder ? [`${f.folder}/`] : []));
    known.add(c.file);
    for (const file of registryFiles) known.add(file);
    const touchedHere =
      changedFiles.has(c.file) ||
      registryFiles.some((file) => changedFiles.has(file)) ||
      [...changedFiles].some((path) => folders.some((folder) => path.startsWith(folder)));
    if (!touchedHere) continue;
    const needs = [c.file, ...registryFiles];
    if (texts.size + needs.reduce((n, path) => n + unread(path), 0) > CHANGE_READS || rows >= CHANGE_ROWS) {
      more = true;
      continue;
    }
    const [tables, ...registryTexts] = await Promise.all(needs.map(sides));
    if (tables.before === null && tables.after === null) continue;
    const registries: Record<string, RegistrySides> = Object.fromEntries(
      registryFiles.map((file, i) => [
        file,
        { before: registryAssets(registryTexts[i].before), after: registryAssets(registryTexts[i].after) },
      ]),
    );
    let found = collectionChanges(c, tables, registries, changedFiles, touched, brought);
    if (rows + found.length > CHANGE_ROWS) {
      found = found.slice(0, CHANGE_ROWS - rows);
      more = true;
    }
    rows += found.length;
    for (const path of filesOf(found)) shown.add(path);
    if (found.length) collections.push({ id: c.id, title: c.title, ...(c.i18n ? { i18n: c.i18n } : {}), rows: found });
  }
  const other = [...changedFiles].filter((path) => !known.has(path) && !shown.has(path)).sort();
  // Publishing is one game's: not from the branch the games once shared, whose pull request holds them all.
  const pull =
    ctx.user.publish && g.state.pr && g.state.branch !== SHARED_BRANCH ? await g.gh.pull(g.state.pr.number) : null;
  return json({
    base,
    head,
    edits,
    collections,
    other: other.slice(0, CHANGE_OTHER),
    more: more || other.length > CHANGE_OTHER,
    ...(pull ? { publish: publishState(pull.mergeable_state) } : {}),
  });
}

/**
 * POST /api/games/:game/collections/:collection/rows/:key/revert  body {ref, head?}
 * Puts one row back as it was at `ref` (the `base` of the list of changes: what the game has), in
 * one commit: a changed row gets its cells back, a row added since is removed, a row deleted since
 * comes back where it stood. The line's take goes back with it, and so does a picture or a sound
 * that this row's own save brought (fileSaves): a picture other rows show too is left alone when
 * the row only kept it, so putting one row back never undoes another row's new picture. `ref` must
 * be the commit the pending edits started from, as the list gave it: an older list (the edits were
 * published since) is refused, and so is any other commit, which could read as "the row was not
 * there" and remove it. With `head` (the list's own commit), a row someone saved again after the
 * list was read is refused too, since the person has not seen that save. Like every restore it is a
 * new commit on the edit branch, so it can be undone.
 */
export async function revertRow(ctx: ApiContext): Promise<Response> {
  const body = await readJson(ctx.request);
  const ref = versionRef(body);
  const seen = typeof body.head === "string" && SHA.test(body.head) ? body.head : null;
  const g = await openGame(ctx);
  const c = findCollection(g.config, ctx.params.collection);
  const key = ctx.params.key;
  if (!g.state.live || !g.state.headSha)
    throw new HttpError(409, words("Змін, що чекають на схвалення, немає.", "No changes are waiting for approval."));
  const compared = await g.gh.compare(g.state.baseSha, g.state.headSha);
  if ((compared.merge_base_commit?.sha ?? g.state.baseSha) !== ref) {
    throw new HttpError(
      409,
      words(
        "Список змін застарів. Оновіть його і спробуйте ще раз.",
        "The list of changes is out of date. Refresh it and try again.",
      ),
    );
  }
  // `head`: the commit of the list the person looked at. A save of this very row made after it
  // is a change they have not seen, and putting the row back would discard it unseen.
  if (seen && seen !== g.state.headSha) {
    const commits = compared.commits ?? [];
    const at = commits.findIndex((commit) => commit.sha === seen);
    const sinceNamesRow = commits.slice(at + 1).some((commit) => {
      const row = rowOfCommit(commit.commit.message);
      return row?.collection === c.id && row.key === key;
    });
    if (at < 0 || sinceNamesRow) {
      throw new HttpError(
        409,
        words(
          "Цей рядок хтось змінив після того, як ви відкрили список змін. Оновіть список і подивіться ще раз.",
          "Someone changed this row after you opened the list of changes. Refresh the list and look again.",
        ),
      );
    }
  }
  const broughtFile = fileSaves(compared.commits ?? []).has(touchId(c.id, key));
  const wasTable = decodeText(await g.gh.readFile(c.file, ref), c.file);
  const was = wasTable === null ? null : rowAt(wasTable, c, key);
  // The row's files then: per registry entry of its own, the path and (inside the folder) the bytes.
  const media = c.fields.flatMap((f) =>
    f.registry && f.folder && (f.type === "asset" || f.type === "recording")
      ? [{ registry: f.registry, folder: f.folder, column: f.type === "asset" ? f.column : null }]
      : [],
  );
  const registriesThen = new Map<string, Promise<string | null>>();
  const registryThen = (file: string) => {
    let reading = registriesThen.get(file);
    if (!reading) {
      reading = g.gh.readFile(file, ref).then((bytes) => decodeText(bytes, file));
      registriesThen.set(file, reading);
    }
    return reading;
  };
  const then = await Promise.all(
    media.map(async (m) => {
      const id = m.column === null ? key : was?.[m.column] || null;
      const target = id ? registryEntry(await registryThen(m.registry), id) : null;
      const inFolder = !!target && target.startsWith(`${m.folder}/`);
      const blob = target && inFolder ? await g.gh.blobSha(target, ref) : null;
      // A file of the folder that the older commit does not hold cannot come back: its entry stays as it is.
      return { ...m, id, target, blob, skip: inFolder && !blob };
    }),
  );
  let row: Row | null = null;
  const result = await commitEdit(g.gh, g.game.base, g.state, {
    message: was ? `content(${c.id}): restore ${key} as of ${ref}` : `content(${c.id}): delete ${key}`,
    author: authorOf(ctx),
    build: async (read, parent) => {
      const source = await mustRead(read, c.file);
      const table = openTable(source, c);
      const now = table.find(key);
      if (!was && !now) throw noSuchRow();
      if (!was) {
        table.remove(key);
      } else if (!now) {
        // Back where it stood: before the first row that followed it then and is still there.
        const order = openTable(wasTable as string, { file: c.file, format: c.format, key: c.key, fields: [] })
          .rows()
          .map((r) => r.key);
        const next = order.slice(order.indexOf(key) + 1).find((k) => table.find(k));
        table.add(key, was, next);
      } else {
        table.update(
          key,
          Object.fromEntries(Object.entries(was).filter(([col, value]) => col !== c.key && (now[col] ?? "") !== value)),
        );
      }
      row = was ? { key, values: table.find(key) as Values } : null;
      const files = changed(c.file, source, table.text());
      const registries = new Map<string, { before: string | null; text: string | null }>();
      // The assets the table's rows name once this row is back, in any of its asset columns.
      const assetColumns = media.flatMap((m) => (m.column === null ? [] : [m.column]));
      const named = new Set(table.rows().flatMap((other) => assetColumns.map((column) => other.values[column])));
      // And whether a row of another table names an asset: every table whose pictures or sounds are
      // in the same registry is read. With too many of them to read, the asset is said to be named.
      const namedElsewhere = async (asset: string, registry: string): Promise<boolean> => {
        const others = g.config.collections.filter(
          (o) => o.file !== c.file && o.fields.some((f) => f.type === "asset" && f.registry === registry),
        );
        if (others.length > REVERT_TABLES) return true;
        for (const o of others) {
          const text = decodeText(await read(o.file), o.file);
          if (text === null) continue;
          const columns = o.fields.flatMap((f) => (f.type === "asset" && f.registry === registry ? [f.column] : []));
          const rows = openTable(text, { file: o.file, format: o.format, key: o.key, fields: [] }).rows();
          if (rows.some((other) => columns.some((column) => other.values[column] === asset))) return true;
        }
        return false;
      };
      for (const m of then) {
        // A picture or a sound goes back only when this row's own save brought a file; the line's take always.
        if (m.column !== null && !broughtFile) continue;
        let r = registries.get(m.registry);
        if (!r) {
          const before = decodeText(await read(m.registry), m.registry);
          r = { before, text: before };
          registries.set(m.registry, r);
        }
        const ids = new Set<string>();
        if (m.id && !m.skip) ids.add(m.id);
        // An asset the row was given since goes too, unless the game had it then or a row still names it.
        const given = m.column === null ? null : now?.[m.column] || null;
        if (
          given &&
          given !== m.id &&
          !named.has(given) &&
          registryEntry(await registryThen(m.registry), given) === null &&
          !(await namedElsewhere(given, m.registry))
        )
          ids.add(given);
        for (const id of ids) {
          const own = id === m.id;
          const back = await entryBack(g.gh, parent, r.text, id, m.folder, own ? m.target : null, own ? m.blob : null);
          r.text = back.text;
          files.push(...back.files);
        }
      }
      for (const [file, r] of registries)
        if (r.text !== null && r.text !== r.before) files.push({ path: file, text: r.text });
      // Two fields may name one file: each path once, a write before a removal.
      const once = new Map<string, FileChange>();
      for (const f of files) if (!once.has(f.path) || once.get(f.path)?.remove) once.set(f.path, f);
      return [...once.values()];
    },
  });
  return json({ row, ...written(result) });
}

/**
 * POST /api/games/:game/publish  body {head}
 * Publishes the pending edits into the game: squash-merges the edit branch's pull request, when its
 * head is still the commit the person looked at (`head`). Only for a person whose EDITORS entry
 * says `"publish": true`; GitHub's own rules for the base branch (the game's checks) still decide
 * whether it may merge.
 */
export async function publish(ctx: ApiContext): Promise<Response> {
  if (!ctx.user.publish)
    throw new HttpError(
      403,
      words("Публікувати зміни може лише адміністратор.", "Only an administrator can publish the changes."),
    );
  const body = await readJson(ctx.request);
  if (typeof body.head !== "string" || !SHA.test(body.head))
    throw new HttpError(400, words("Не вказано, які зміни публікувати.", "It does not say which changes to publish."));
  const g = await openGame(ctx);
  if (!g.state.pr || !g.state.headSha)
    throw new HttpError(409, words("Змін, що чекають на схвалення, немає.", "No changes are waiting for approval."));
  // The branch the games once shared holds every game's edits in one pull request: publishing it
  // would publish games this person may not even reach. Its last pull request is merged on GitHub.
  if (g.state.branch === SHARED_BRANCH) {
    throw new HttpError(
      409,
      words(
        "Ці зміни ще в старій спільній чернетці всіх ігор. Її публікує адміністратор на GitHub; наступні зміни вже можна буде публікувати тут.",
        "These changes are still in the old draft all the games shared. An administrator publishes it on GitHub; the next changes can be published here.",
      ),
    );
  }
  const moved = new HttpError(
    409,
    words(
      "Хтось щойно зберіг ще зміни. Перегляньте їх і опублікуйте ще раз.",
      "Someone has just saved more changes. Look at them and publish again.",
    ),
  );
  if (g.state.headSha !== body.head) throw moved;
  try {
    await g.gh.mergePull(g.state.pr.number, body.head, squashMessage(await g.gh.pullCommits(g.state.pr.number)));
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    if (e.status === 409) throw moved;
    if (e.status === 405) {
      // GitHub refuses for the base branch's rules: mostly checks not passed yet, sometimes a
      // conflict, which waiting never mends. Its own words follow, for the owner.
      const conflict =
        publishState((await g.gh.pull(g.state.pr.number).catch(() => null))?.mergeable_state) === "conflict";
      throw new HttpError(
        409,
        conflict
          ? words(
              `Ці зміни не сходяться з тим, що вже є в грі, тож опублікувати їх звідси не вийде. Потрібен розробник. (GitHub: ${e.message})`,
              `These changes clash with what the game already has, so they cannot be published from here. A developer is needed. (GitHub: ${e.message})`,
            )
          : words(
              `Гра ще не може прийняти ці зміни: її перевірки ще йдуть або не пройшли. Спробуйте за кілька хвилин. (GitHub: ${e.message})`,
              `The game cannot take these changes yet: its checks are still running or did not pass. Try again in a few minutes. (GitHub: ${e.message})`,
            ),
      );
    }
    throw e;
  }
  const state = await editState(g.gh, g.game.base, g.id);
  return json({ published: true, ref: readRef(state), edits: editsInfo(state) });
}

// The check of the stand-in takes (review.ts) ---------------------------------------------------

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

/**
 * GET /api/games/:game/file?path=<path>&ref=<commit sha, optional>
 * Raw bytes of a picture or sound for previews: only inside an asset or recording field's folder
 * or listed in their registries. With a commit SHA the answer never changes, so the browser may
 * keep it.
 */
export async function getFile(ctx: ApiContext): Promise<Response> {
  const path = ctx.url.searchParams.get("path") ?? "";
  if (!isSafePath(path)) throw new HttpError(400, words("Неправильний шлях до файлу.", "Wrong path to the file."));
  const media = MEDIA[extOf(path)];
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
