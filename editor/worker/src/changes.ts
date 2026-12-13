// What a game's edit branch holds that the game does not have yet, row by row: the page's list of
// changes waiting for approval ("У грі зараз" beside "Після схвалення"), and who made them. Pure
// functions here; handlers/changes.ts reads the comparison and the files from GitHub.

import { type Collection, type Field, openTable, type Translations, type Values } from "./collections.ts";
import type { CommitInfo } from "./github.ts";
import { subject, takeState, type TakeState } from "./history.ts";

/** One field of a row that differs between the game and the edit branch. */
export interface FieldChange {
  /** The table column; "" for the recording. */
  column: string;
  title: string;
  i18n?: Translations;
  type: string;
  /** Cell text on each side; null where the row does not exist. Both null for a recording. */
  before: string | null;
  after: string | null;
  /** An asset or a recording: the file on each side (a game path), null when there is none. */
  files?: { before: string | null; after: string | null };
  /** A recording: what the take is on each side. */
  takes?: { before: TakeState; after: TakeState };
  /** A recording with stand-in takes: what the table calls them ("TTS voice"). */
  stand_in?: { title: string; i18n?: Translations };
}

export interface RowChange {
  key: string;
  kind: "added" | "changed" | "deleted";
  /** The row's label, as the list of rows shows it; "" when it has none. */
  label: string;
  /** The people whose saves named the row, oldest first; none when no commit of the editor did. */
  authors: string[];
  /** When the newest of those saves was made. */
  date: string | null;
  fields: FieldChange[];
}

export interface CollectionChanges {
  id: string;
  title: string;
  i18n?: Translations;
  rows: RowChange[];
}

/** Who saved a row, and when last. */
export interface Touch {
  authors: string[];
  date: string | null;
}

const SHA = "[0-9a-f]{40}";
/** The subjects of the editor's commits that name one row (the handlers write them). */
const ROW_SUBJECTS = [
  /^content\(([^)]+)\): (?:edit|add|delete) (.+)$/,
  new RegExp(`^content\\(([^)]+)\\): restore recording for (.+) as of ${SHA}$`),
  new RegExp(`^content\\(([^)]+)\\): restore (.+) as of ${SHA}$`),
  /^content\(([^)]+)\): (?:picture|sound|recording) for (.+)$/,
];

/** The row a commit of the editor is about, from its subject; null for any other commit. */
export function rowOfCommit(message: string): { collection: string; key: string } | null {
  const line = subject(message);
  for (const pattern of ROW_SUBJECTS) {
    const m = pattern.exec(line);
    if (m) return { collection: m[1], key: m[2] };
  }
  return null;
}

/** How `touches` names a row. */
export const touchId = (collection: string, key: string): string => `${collection}\n${key}`;

/** Per row (touchId), the people whose commits named it, oldest first, and the newest date. */
export function touches(commits: CommitInfo[]): Map<string, Touch> {
  const time = (c: CommitInfo) => Date.parse(c.commit.author?.date ?? "") || 0;
  const out = new Map<string, Touch>();
  for (const commit of [...commits].sort((a, b) => time(a) - time(b))) {
    const row = rowOfCommit(commit.commit.message);
    if (!row) continue;
    const id = touchId(row.collection, row.key);
    const touch = out.get(id) ?? { authors: [], date: null };
    const name = commit.commit.author?.name;
    if (name && !touch.authors.includes(name)) touch.authors.push(name);
    touch.date = commit.commit.author?.date ?? touch.date;
    out.set(id, touch);
  }
  return out;
}

const FILE_SUBJECT = /^content\(([^)]+)\): (?:picture|sound) for (.+)$/;

/**
 * The rows (touchId) whose own save brought a picture or a sound: "content(<collection>): picture
 * for <row>". A picture many rows show (a quiz's wrong answers, one word in two tables) changes in
 * all of them when one row gets a new file for it; only such a row is listed with that change, and
 * only putting such a row back takes the file back.
 */
export function fileSaves(commits: CommitInfo[]): Set<string> {
  const out = new Set<string>();
  for (const commit of commits) {
    const m = FILE_SUBJECT.exec(subject(commit.commit.message));
    if (m) out.add(touchId(m[1], m[2]));
  }
  return out;
}

/** A registry on each side: asset ID -> file path. */
export interface RegistrySides {
  before: Record<string, string>;
  after: Record<string, string>;
}

const describe = (f: Pick<Field, "title" | "i18n" | "type">, column: string) => ({
  column,
  title: f.title,
  ...(f.i18n ? { i18n: f.i18n } : {}),
  type: f.type,
});

/** Rows by key, in file order. Read with the key column only, so a side that lacks a newer column still opens. */
function rowsOf(text: string | null, c: Collection): Map<string, Values> {
  if (text === null) return new Map();
  return new Map(
    openTable(text, { file: c.file, format: c.format, key: c.key, fields: [] })
      .rows()
      .map((r) => [r.key, r.values]),
  );
}

/**
 * The rows of one table that differ between the game (`before`) and the edit branch (`after`):
 * changed and added rows in the table's order now, then the deleted ones. A row whose cells are
 * the same still counts as changed when a file of its own is not: another file under the same
 * asset ID or line, or the same path with new bytes (`changedFiles`: the paths the edit branch
 * changed). For a picture or a sound that holds only in a row whose save brought the file
 * (`brought`, see fileSaves); a line's take is the line's own, so it always counts.
 * @param tables The table's text on each side; null where the file is missing.
 * @param registries By registry file, for the collection's asset and recording fields.
 */
export function collectionChanges(
  c: Collection,
  tables: { before: string | null; after: string | null },
  registries: Record<string, RegistrySides>,
  changedFiles: ReadonlySet<string>,
  touched: ReadonlyMap<string, Touch>,
  brought: ReadonlySet<string>,
): RowChange[] {
  const before = rowsOf(tables.before, c);
  const after = rowsOf(tables.after, c);
  const plain = c.fields.filter((f) => f.type !== "recording");
  const recording = c.fields.find((f) => f.type === "recording");
  const known = new Set(plain.map((f) => f.column));
  const fileOf = (
    side: "before" | "after",
    registry: string | undefined,
    id: string | null | undefined,
  ): string | null => (id && registry ? registries[registry]?.[side][id] : null) ?? null;
  const differs = (was: string | null, now: string | null) => was !== now || (now !== null && changedFiles.has(now));

  /** The changes of one row; `b` or `a` null where the row does not exist. */
  const fieldsOf = (key: string, b: Values | null, a: Values | null): FieldChange[] => {
    const out: FieldChange[] = [];
    const cell = (row: Values | null, column: string) => (row ? (row[column] ?? "") : null);
    for (const f of plain) {
      if (f.column === c.key) continue;
      const was = cell(b, f.column);
      const now = cell(a, f.column);
      const files =
        f.type === "asset"
          ? { before: fileOf("before", f.registry, was), after: fileOf("after", f.registry, now) }
          : null;
      // A row on one side only shows what it holds; a row on both, what differs: another asset, or
      // the same asset with a new file that this row's own save brought.
      const newFile = files !== null && differs(files.before, files.after) && brought.has(touchId(c.id, key));
      const show = b && a ? was !== now || newFile : !!(was ?? now);
      if (show) out.push({ ...describe(f, f.column), before: was, after: now, ...(files ? { files } : {}) });
    }
    // Columns no field shows change only by a push from outside the editor; they are listed too.
    if (b && a) {
      for (const column of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (column === c.key || known.has(column) || (b[column] ?? "") === (a[column] ?? "")) continue;
        out.push({ column, title: column, type: "text", before: b[column] ?? "", after: a[column] ?? "" });
      }
    }
    if (recording) {
      const files = {
        before: b ? fileOf("before", recording.registry, key) : null,
        after: a ? fileOf("after", recording.registry, key) : null,
      };
      const standIn = recording.stand_in?.folder;
      if (b && a ? differs(files.before, files.after) : !!(files.before ?? files.after)) {
        out.push({
          ...describe(recording, ""),
          before: null,
          after: null,
          files,
          takes: { before: takeState(files.before, standIn), after: takeState(files.after, standIn) },
          ...(recording.stand_in
            ? {
                stand_in: {
                  title: recording.stand_in.title,
                  ...(recording.stand_in.i18n ? { i18n: recording.stand_in.i18n } : {}),
                },
              }
            : {}),
        });
      }
    }
    return out;
  };

  const row = (key: string, kind: RowChange["kind"], values: Values, fields: FieldChange[]): RowChange => ({
    key,
    kind,
    label: (values[c.label] ?? "").trim(),
    ...(touched.get(touchId(c.id, key)) ?? { authors: [], date: null }),
    fields,
  });
  const out: RowChange[] = [];
  for (const [key, a] of after) {
    const b = before.get(key) ?? null;
    const fields = fieldsOf(key, b, a);
    if (!b) out.push(row(key, "added", a, fields));
    else if (fields.length) out.push(row(key, "changed", a, fields));
  }
  for (const [key, b] of before) {
    if (!after.has(key)) out.push(row(key, "deleted", b, fieldsOf(key, b, null)));
  }
  return out;
}

/** The files the listed rows account for, on either side. */
export function filesOf(rows: RowChange[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    for (const f of r.fields) {
      if (f.files?.before) out.add(f.files.before);
      if (f.files?.after) out.add(f.files.after);
    }
  }
  return out;
}

/** Whether GitHub would merge a pull request now, from its `mergeable_state`. */
export function publishState(mergeable: string | undefined): "ready" | "waiting" | "conflict" {
  if (mergeable === "clean" || mergeable === "unstable" || mergeable === "has_hooks") return "ready";
  return mergeable === "dirty" ? "conflict" : "waiting";
}
