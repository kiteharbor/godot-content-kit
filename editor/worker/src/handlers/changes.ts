// The changes waiting for approval (../changes.ts), putting one back, and publishing.

import { registryAssets, registryEntry } from "../assets.ts";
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
} from "../changes.ts";
import { findCollection, openTable, type Row, rowAt, type Values } from "../collections.ts";
import { commitEdit, editsInfo, editState, readRef, SHARED_BRANCH, squashMessage } from "../edits.ts";
import { type FileChange, GitHubError } from "../github.ts";
import { HttpError, json, readJson, words } from "../http.ts";
import { entryBack } from "./history.ts";
import {
  type ApiContext,
  authorOf,
  changed,
  decodeText,
  mustRead,
  noSuchRow,
  openGame,
  SHA,
  versionRef,
  written,
} from "./shared.ts";

/** How many files the list of changes reads at most (a Worker has 50 requests; the rest go to the edit state). */
const CHANGE_READS = 34;
/**
 * How many other tables putting a row back reads at most, to see that no row of theirs names an
 * asset before it removes it.
 */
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
      } else if (table.restore) {
        table.restore(key, wasTable as string);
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
