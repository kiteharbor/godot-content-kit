// What every handler shares: the request's context, opening a game for one request (its GitHub
// client, its edit state and its editor schema) and the small helpers of a save.

import { type Env, type Game, reachableGame, type User } from "../auth.ts";
import { type EditorConfig, parseEditorConfig } from "../collections.ts";
import { editsInfo, type EditsInfo, type EditState, editState, type FileReader, readRef } from "../edits.ts";
import { type FetchLike, type FileChange, GitHub } from "../github.ts";
import { HttpError, words } from "../http.ts";

/** Commit author email when the AUTHOR_EMAIL variable is not set. */
export const DEFAULT_AUTHOR_EMAIL = "editor@example.com";
export const SHA = /^[0-9a-f]{40}$/;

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
export interface OpenGame {
  id: string;
  game: Game;
  gh: GitHub;
  state: EditState;
  config: EditorConfig;
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** UTF-8 bytes to text (a byte order mark is kept, so it is written back). */
export function decodeText(bytes: Uint8Array | null, path: string): string | null {
  if (bytes === null) return null;
  try {
    return decoder.decode(bytes);
  } catch {
    throw new HttpError(500, words(`Файл ${path} не в кодуванні UTF-8.`, `The file ${path} is not in UTF-8.`));
  }
}

/** A table file that must exist. */
export async function mustRead(read: FileReader, path: string): Promise<string> {
  const text = decodeText(await read(path), path);
  if (text === null)
    throw new HttpError(
      404,
      words(`Файлу ${path} немає в репозиторії гри.`, `The file ${path} is not in the game's repository.`),
    );
  return text;
}

/** Files to commit: the table, unless it came out the same. */
export function changed(path: string, before: string, after: string): FileChange[] {
  return before === after ? [] : [{ path, text: after }];
}

/**
 * Finds the game (one the person may reach), then reads the edit state and its editor schema.
 * With `ref`, reads the schema at that commit and skips the edit state (file previews).
 */
export async function openGame(ctx: ApiContext, ref: string | null = null): Promise<OpenGame> {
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
export function textReader(gh: GitHub, ref: string): (path: string) => Promise<string | null> {
  return async (path) => decodeText(await gh.readFile(path, ref), path);
}

export function authorOf(ctx: ApiContext): { name: string; email: string } {
  const email = ctx.env.AUTHOR_EMAIL;
  return { name: ctx.user.name, email: typeof email === "string" && email ? email : DEFAULT_AUTHOR_EMAIL };
}

export function written(result: { state: EditState; commit: string | null; parent: string | null }): {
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

export const noSuchRow = () =>
  new HttpError(
    404,
    words("Такого рядка немає. Можливо, його вже видалили.", "There is no such row. Maybe it was deleted already."),
  );

/** The `ref` of a restore: a full commit SHA. */
export function versionRef(body: Record<string, unknown>): string {
  if (typeof body.ref !== "string" || !SHA.test(body.ref))
    throw new HttpError(
      400,
      words("Не вказано, яку версію повернути.", "It does not say which version to bring back."),
    );
  return body.ref;
}
