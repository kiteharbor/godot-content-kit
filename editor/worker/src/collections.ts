// The game's editor schema (content/editor.json) and the row logic on top of its tables. A table
// is CSV (header row, one record per line) or JSON (an object of rows keyed by ID); both are
// edited in place, so untouched rows keep their exact bytes.

import { MEDIA } from "./assets.ts";
import { type CsvRecord, findCsvRecord, parseCsv, serializeCsv } from "./csv.ts";
import { HttpError, isObject, type Words, words } from "./http.ts";
import { formatValue, indentUnit, memberIndent, objectAt, removeMember, rootObject, setMember } from "./jsontext.ts";

export const ID_PATTERN = /^[a-z0-9_]+$/;
export const FIELD_TYPES = ["id", "text", "longtext", "number", "url", "select", "asset", "recording", "readonly"];
/** Sample rate of a recording when the schema does not set one. */
export const DEFAULT_SAMPLE_RATE = 24000;

/**
 * A label in other languages, for the editor's page when it speaks one: {"en": {"title": ...,
 * "hint": ...}}. Both keys are optional; what is missing falls back to the label's own text.
 */
export type Translations = Record<string, { title?: string; hint?: string }>;

export interface Field {
  /** The table column; "" for a recording, whose asset ID is the row's key. */
  column: string;
  title: string;
  /** The title and the hint in other languages. */
  i18n?: Translations;
  /** One of FIELD_TYPES. */
  type: string;
  /** A line under the input. */
  hint?: string;
  /** select: fixed values. */
  options?: string[];
  /** select: values of a column in another table. */
  options_from?: { file: string; column: string };
  /** asset, recording: registry JSON path. */
  registry?: string;
  /** asset, recording: folder for uploads, no trailing slash. */
  folder?: string;
  /** asset: allowed extensions. */
  accept?: string[];
  /** recording: the column with the text to read. */
  text_column?: string;
  /** recording: columns shown beside it (how, where). */
  note_columns?: string[];
  /** recording: sample rate of the saved WAV. */
  sample_rate?: number;
  /** recording: where stand-in takes live (a generated voice that waits for a person's), and their name. */
  stand_in?: StandIn;
  /** The game version the field first comes in (an ID of `versions`); hidden while an earlier one is chosen. */
  version?: string;
}

/**
 * Takes that only stand in for a person's recording, such as a generated voice: a line whose
 * registry path is inside `folder` counts as not recorded yet, and a recording replaces it.
 */
export interface StandIn {
  /** Inside the recording's folder, no trailing slash. */
  folder: string;
  /** What the page calls such a take: "TTS voice". */
  title: string;
  i18n?: Translations;
  /** Where a person's check of the stand-ins is kept (review.ts), when the game wants one. */
  review?: StandInReview;
}

/**
 * The check of the stand-in takes: marks in a CSV of their own (`file`), and the person's takes of
 * how a line should sound in `folder` as <key>.wav. Neither is in the registry or the recording's
 * folder, so the game never plays them.
 */
export interface StandInReview {
  file: string;
  folder: string;
}

/**
 * A rule that gives a row its version: the first rule whose `match` (a regular expression) finds
 * something in the row's `column` decides. A row no rule matches has the table's version.
 */
export interface RowVersionRule {
  column: string;
  match: string;
  version: string;
}

/**
 * A version of the game, such as the first one in the store: the page can show only what it
 * carries. Versions are listed in order, and each carries everything of the ones before it.
 */
export interface Version {
  id: string;
  title: string;
  hint?: string;
  i18n?: Translations;
}

export interface Collection {
  id: string;
  title: string;
  /** The title in other languages. */
  i18n?: Translations;
  file: string;
  format: "csv" | "json";
  /** Column with the row ID. */
  key: string;
  /** Column shown in the list of rows. */
  label: string;
  fields: Field[];
  /** Rows can be added: "add" is not false and the key column has an `id` field. */
  canAdd: boolean;
  /** Rows can be deleted: "delete" is not false. */
  canDelete: boolean;
  /** The game version the table first comes in (an ID of `versions`). */
  version?: string;
  /** Rules that give each row its own version. */
  row_versions?: RowVersionRule[];
}

export interface EditorConfig {
  title: string;
  /** The game's title in other languages. */
  i18n?: Translations;
  /** The game's versions in order, for the page's version switch; none: no switch. */
  versions: Version[];
  collections: Collection[];
}

/** Column -> cell text. */
export type Values = Record<string, string>;

export interface Row {
  key: string;
  values: Values;
}

export interface Table {
  columns: string[];
  rows: () => Row[];
  find: (key: string) => Values | null;
  update: (key: string, changes: Values) => void;
  /** Adds a row at the end, or (a CSV table) right before the row `before` when there is one. */
  add: (key: string, values: Values, before?: string) => void;
  remove: (key: string) => void;
  /**
   * Puts a row back as another text of the same table has it. A JSON table only: its cells are
   * text, so a row built from them would lose its numbers, booleans and nested values.
   */
  restore?: (key: string, from: string) => void;
  text: () => string;
}

function configError(detail: string): HttpError {
  return new HttpError(
    500,
    words(`У налаштуваннях редактора гри помилка: ${detail}.`, `The game's editor settings have an error: ${detail}.`),
  );
}

/** A repository path: forward slashes, no leading "/", no "." or ".." segments. */
export function isSafePath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    !path.includes("\\") &&
    !path.startsWith("/") &&
    path.split("/").every((s) => s !== "" && s !== "." && s !== "..")
  );
}

function path(value: unknown, at: string): string {
  const p = typeof value === "string" ? value.replace(/\/+$/, "") : value;
  if (!isSafePath(p)) throw configError(`${at} must be a path inside the repository`);
  return p;
}

function text(value: unknown, at: string): string {
  if (typeof value !== "string" || value === "") throw configError(`${at} must be a non-empty string`);
  return value;
}

/** The optional "i18n" of a label: language codes to {title, hint}, nothing else. */
function translations(value: unknown, at: string): Translations | undefined {
  if (value === undefined) return undefined;
  if (!isObject(value)) throw configError(`${at}.i18n must be an object of languages, like {"en": {"title": "..."}}`);
  const out: Translations = {};
  for (const [lang, labels] of Object.entries(value)) {
    if (!/^[a-z]{2}$/.test(lang) || !isObject(labels))
      throw configError(`${at}.i18n.${lang} must be a two-letter language with an object`);
    const entry: { title?: string; hint?: string } = {};
    for (const [key, text] of Object.entries(labels)) {
      if ((key !== "title" && key !== "hint") || typeof text !== "string")
        throw configError(`${at}.i18n.${lang} may have only "title" and "hint", as strings`);
      entry[key] = text;
    }
    out[lang] = entry;
  }
  return out;
}

/** Parses and checks content/editor.json. */
export function parseEditorConfig(source: string): EditorConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (e) {
    throw configError(`not valid JSON (${(e as Error).message})`);
  }
  if (!isObject(raw) || !Array.isArray(raw.collections)) throw configError('"collections" must be a list');
  const versions = parseVersions(raw.versions);
  const collections = raw.collections.map((c: unknown, i: number) => parseCollection(c, `collections[${i}]`));
  const ids = collections.map((c) => c.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw configError(`collection "${dup}" is listed twice`);
  const known = new Set(versions.map((v) => v.id));
  const check = (version: string | undefined, at: string) => {
    if (version !== undefined && !known.has(version))
      throw configError(`${at}.version "${version}" is not one of "versions"`);
  };
  collections.forEach((c, i) => {
    check(c.version, `collections[${i}]`);
    c.fields.forEach((f, j) => check(f.version, `collections[${i}].fields[${j}]`));
    c.row_versions?.forEach((r, j) => check(r.version, `collections[${i}].row_versions[${j}]`));
  });
  const i18n = translations(raw.i18n, "editor.json");
  return { title: typeof raw.title === "string" ? raw.title : "", ...(i18n ? { i18n } : {}), versions, collections };
}

/** The optional "versions": a list of {id, title, hint?, i18n?}, IDs unique. */
function parseVersions(value: unknown): Version[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw configError('"versions" must be a list');
  const versions = value.map((v: unknown, i: number): Version => {
    const at = `versions[${i}]`;
    if (!isObject(v)) throw configError(`${at} must be an object`);
    const id = text(v.id, `${at}.id`);
    const i18n = translations(v.i18n, at);
    return {
      id,
      title: typeof v.title === "string" ? v.title : id,
      ...(typeof v.hint === "string" ? { hint: v.hint } : {}),
      ...(i18n ? { i18n } : {}),
    };
  });
  const ids = versions.map((v) => v.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw configError(`version "${dup}" is listed twice`);
  return versions;
}

/** A version reference on a table or a field: a non-empty string, or nothing. */
function versionOf(value: unknown, at: string): string | undefined {
  if (value === undefined) return undefined;
  return text(value, `${at}.version`);
}

/** The optional "row_versions" of a table: rules of {column, match (a regular expression), version}. */
function parseRowVersions(value: unknown, at: string): RowVersionRule[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw configError(`${at}.row_versions must be a list`);
  return value.map((r: unknown, i: number) => {
    const ruleAt = `${at}.row_versions[${i}]`;
    if (!isObject(r)) throw configError(`${ruleAt} must be an object`);
    const match = text(r.match, `${ruleAt}.match`);
    try {
      new RegExp(match, "u");
    } catch (e) {
      throw configError(`${ruleAt}.match is not a regular expression (${(e as Error).message})`);
    }
    return { column: text(r.column, `${ruleAt}.column`), match, version: text(r.version, `${ruleAt}.version`) };
  });
}

function parseCollection(c: unknown, at: string): Collection {
  if (!isObject(c)) throw configError(`${at} must be an object`);
  if (typeof c.id !== "string" || !/^[a-z0-9_-]+$/.test(c.id)) throw configError(`${at}.id must match [a-z0-9_-]+`);
  const file = path(c.file, `${at}.file`);
  const format = c.format ?? (file.endsWith(".json") ? "json" : "csv");
  if (format !== "csv" && format !== "json") throw configError(`${at}.format must be "csv" or "json"`);
  const key = text(c.key, `${at}.key`);
  if (!Array.isArray(c.fields) || c.fields.length === 0) throw configError(`${at}.fields must be a non-empty list`);
  const fields = c.fields.map((f: unknown, j: number) => parseField(f, `${at}.fields[${j}]`));
  const columns = fields.filter((f) => f.type !== "recording").map((f) => f.column);
  const dup = columns.find((col, i) => columns.indexOf(col) !== i);
  if (dup) throw configError(`${at}: column "${dup}" is listed twice`);
  if (fields.filter((f) => f.type === "recording").length > 1) throw configError(`${at} may have one recording field`);
  for (const flag of ["add", "delete"]) {
    if (c[flag] !== undefined && typeof c[flag] !== "boolean") throw configError(`${at}.${flag} must be true or false`);
  }
  const i18n = translations(c.i18n, at);
  const version = versionOf(c.version, at);
  const rowVersions = parseRowVersions(c.row_versions, at);
  return {
    id: c.id,
    title: typeof c.title === "string" ? c.title : c.id,
    ...(i18n ? { i18n } : {}),
    file,
    format,
    key,
    label: typeof c.label === "string" ? c.label : key,
    fields,
    canAdd: c.add !== false && fields.some((f) => f.type === "id" && f.column === key),
    canDelete: c.delete !== false,
    ...(version ? { version } : {}),
    ...(rowVersions ? { row_versions: rowVersions } : {}),
  };
}

function parseField(f: unknown, at: string): Field {
  if (!isObject(f)) throw configError(`${at} must be an object`);
  if (f.type === "recording") return parseRecording(f, at);
  const column = text(f.column, `${at}.column`);
  if (!FIELD_TYPES.includes(f.type)) throw configError(`${at}.type must be one of ${FIELD_TYPES.join(", ")}`);
  const field: Field = { column, title: typeof f.title === "string" ? f.title : column, type: f.type };
  if (typeof f.hint === "string") field.hint = f.hint;
  const version = versionOf(f.version, at);
  if (version) field.version = version;
  const i18n = translations(f.i18n, at);
  if (i18n) field.i18n = i18n;
  if (f.type === "select") {
    if (Array.isArray(f.options) && f.options.every((o) => typeof o === "string")) field.options = f.options;
    else if (isObject(f.options_from)) {
      field.options_from = {
        file: path(f.options_from.file, `${at}.options_from.file`),
        column: text(f.options_from.column, `${at}.options_from.column`),
      };
    } else throw configError(`${at} needs "options" (a list of strings) or "options_from"`);
  }
  if (f.type === "asset") {
    field.registry = path(f.registry, `${at}.registry`);
    field.folder = path(f.folder, `${at}.folder`);
    const accept: string[] = Array.isArray(f.accept)
      ? f.accept.map((e) => String(e).toLowerCase().replace(/^\./, ""))
      : [];
    if (accept.length === 0 || !accept.every((e) => Object.hasOwn(MEDIA, e))) {
      throw configError(`${at}.accept must list some of ${Object.keys(MEDIA).join(", ")}`);
    }
    field.accept = accept;
  }
  return field;
}

/**
 * A recording: lines to be spoken, recorded in the editor and saved as <folder>/<row key>.wav.
 * It has no column of its own; the row's key is the asset ID the game looks the line up by.
 */
function parseRecording(f: Record<string, any>, at: string): Field {
  if (f.column !== undefined) throw configError(`${at}: a recording has no "column", the row's key is its asset ID`);
  const notes = f.note_columns ?? [];
  if (!Array.isArray(notes) || !notes.every((n) => typeof n === "string" && n !== "")) {
    throw configError(`${at}.note_columns must be a list of column names`);
  }
  const rate = f.sample_rate ?? DEFAULT_SAMPLE_RATE;
  if (!Number.isInteger(rate) || rate < 8000 || rate > 48000)
    throw configError(`${at}.sample_rate must be a whole number from 8000 to 48000`);
  // Without a title of its own, a recording is called by the kit's word in both languages.
  const i18n =
    typeof f.title === "string"
      ? translations(f.i18n, at)
      : { en: { title: "Recording" }, ...translations(f.i18n, at) };
  const version = versionOf(f.version, at);
  const folder = path(f.folder, `${at}.folder`);
  const standIn = parseStandIn(f.stand_in, folder, `${at}.stand_in`);
  return {
    column: "",
    title: typeof f.title === "string" ? f.title : "Запис",
    ...(i18n ? { i18n } : {}),
    type: "recording",
    ...(typeof f.hint === "string" ? { hint: f.hint } : {}),
    registry: path(f.registry, `${at}.registry`),
    folder,
    text_column: text(f.text_column, `${at}.text_column`),
    note_columns: notes,
    sample_rate: rate,
    ...(standIn ? { stand_in: standIn } : {}),
    ...(version ? { version } : {}),
  };
}

/**
 * A recording's optional stand-in takes: {"folder": "<folder>/tts", "title": "TTS voice"}. The
 * folder must be inside the recording's own, so a recording may replace a stand-in's file.
 */
function parseStandIn(s: unknown, folder: string, at: string): StandIn | undefined {
  if (s === undefined) return undefined;
  if (!isObject(s)) throw configError(`${at} must be an object with "folder"`);
  const dir = path(s.folder, `${at}.folder`);
  if (!dir.startsWith(`${folder}/`))
    throw configError(`${at}.folder must be inside the recording's folder "${folder}"`);
  if (s.title !== undefined && (typeof s.title !== "string" || s.title === ""))
    throw configError(`${at}.title must be a non-empty string`);
  // Without a title of its own, a stand-in is called by the kit's word in both languages.
  const i18n =
    typeof s.title === "string" ? translations(s.i18n, at) : { en: { title: "Stand-in" }, ...translations(s.i18n, at) };
  const review = parseReview(s.review, folder, `${at}.review`);
  return {
    folder: dir,
    title: typeof s.title === "string" ? s.title : "Тимчасовий запис",
    ...(i18n ? { i18n } : {}),
    ...(review ? { review } : {}),
  };
}

/**
 * The optional check of the stand-ins: {"file": "voice-review/review.csv", "folder": "voice-review"}.
 * The folder must be outside the recording's own, so a reference is never taken for a take.
 */
function parseReview(r: unknown, recordingFolder: string, at: string): StandInReview | undefined {
  if (r === undefined) return undefined;
  if (!isObject(r)) throw configError(`${at} must be an object with "file" and "folder"`);
  const file = path(r.file, `${at}.file`);
  if (!file.endsWith(".csv")) throw configError(`${at}.file must be a .csv file`);
  const folder = path(r.folder, `${at}.folder`);
  const inside = (a: string, b: string) => a === b || a.startsWith(`${b}/`);
  if (inside(folder, recordingFolder) || inside(recordingFolder, folder))
    throw configError(`${at}.folder must be outside the recording's folder "${recordingFolder}"`);
  return { file, folder };
}

/** Every table column the fields read: their own, and a recording's text and notes. */
export function fieldColumns(c: Pick<Collection, "fields">): string[] {
  return [
    ...new Set(
      c.fields.flatMap((f) =>
        f.type === "recording" ? [f.text_column as string, ...(f.note_columns ?? [])] : [f.column],
      ),
    ),
  ];
}

export function findCollection(config: EditorConfig, id: string): Collection {
  const c = config.collections.find((x) => x.id === id);
  if (!c) throw new HttpError(404, words("Такої таблиці немає.", "There is no such table."));
  return c;
}

/**
 * What the page needs to know about a collection.
 * @param options Resolved values of select fields.
 */
export function describeCollection(c: Collection, options: Record<string, string[]>) {
  return {
    id: c.id,
    title: c.title,
    ...(c.i18n ? { i18n: c.i18n } : {}),
    file: c.file,
    format: c.format,
    key: c.key,
    label: c.label,
    canAdd: c.canAdd,
    canDelete: c.canDelete,
    ...(c.version ? { version: c.version } : {}),
    ...(c.row_versions ? { row_versions: c.row_versions } : {}),
    fields: c.fields.map((f) =>
      f.type === "recording"
        ? {
            title: f.title,
            ...(f.i18n ? { i18n: f.i18n } : {}),
            type: f.type,
            ...(f.hint ? { hint: f.hint } : {}),
            registry: f.registry,
            folder: f.folder,
            text_column: f.text_column,
            note_columns: f.note_columns,
            sample_rate: f.sample_rate,
            ...(f.stand_in ? { stand_in: f.stand_in } : {}),
            ...(f.version ? { version: f.version } : {}),
          }
        : {
            column: f.column,
            title: f.title,
            ...(f.i18n ? { i18n: f.i18n } : {}),
            type: f.type,
            ...(f.hint ? { hint: f.hint } : {}),
            ...(f.version ? { version: f.version } : {}),
            ...(f.type === "select" ? { options: options[f.column] ?? [] } : {}),
            ...(f.type === "asset" ? { registry: f.registry, folder: f.folder, accept: f.accept } : {}),
          },
    ),
  };
}

/**
 * Values of every select field: its `options`, or the distinct non-empty values of the
 * `options_from` column, in file order.
 */
export async function resolveOptions(
  c: Collection,
  read: (path: string) => Promise<string | null>,
): Promise<Record<string, string[]>> {
  const files = new Map<string, Promise<string | null>>();
  for (const f of c.fields) {
    if (f.options_from && !files.has(f.options_from.file)) files.set(f.options_from.file, read(f.options_from.file));
  }
  const out: Record<string, string[]> = {};
  for (const f of c.fields) {
    if (f.type !== "select") continue;
    if (!f.options_from) {
      out[f.column] = f.options ?? [];
      continue;
    }
    const { file, column } = f.options_from;
    const source = await files.get(file);
    if (source === null || source === undefined) throw configError(`options_from file ${file} is missing`);
    const json = file.endsWith(".json");
    // A JSON table keys its rows by member name. The keys are read under a name no field has, so that
    // `column` means the field of each row, and the keys only when no row has such a field.
    const table = openTable(source, { file, format: json ? "json" : "csv", key: json ? "\0" : column, fields: [] });
    const byKey = json && !table.columns.includes(column) && (column === "id" || column === "key");
    if (!byKey && !table.columns.includes(column)) throw configError(`column "${column}" is not in ${file}`);
    out[f.column] = [
      ...new Set(
        table
          .rows()
          .map((r) => (byKey ? r.key : r.values[column]))
          .filter(Boolean),
      ),
    ];
  }
  return out;
}

/**
 * One row of a table text, or null when it has none with that key. A CSV table is scanned, not
 * parsed (see findCsvRecord); an old version of a table may lack columns the schema has now, so
 * nothing here asks for them.
 */
export function rowAt(source: string, c: Pick<Collection, "file" | "format" | "key">, key: string): Values | null {
  try {
    if (c.format === "json") return jsonTable(source, { key: c.key, fields: [] }).find(key);
    const found = findCsvRecord(source, c.key, key);
    if (found) return Object.fromEntries(found.header.map((col, i) => [col, found.cells[i] ?? ""]));
    if (!PLURAL_FORM.test(key)) return null;
    // A plural form has no key of its own in the file: the whole table is read for it, if it
    // has the key column then.
    try {
      return csvTable(source, { file: c.file, key: c.key, fields: [] }).find(key);
    } catch {
      return null;
    }
  } catch (e) {
    throw new HttpError(
      500,
      words(
        `Файл ${c.file} не вдалося прочитати: ${(e as Error).message}.`,
        `The file ${c.file} could not be read: ${(e as Error).message}.`,
      ),
    );
  }
}

/** The columns a restore writes: every field but the ID, read-only ones and the recording. */
export function restorableColumns(c: Pick<Collection, "fields">): string[] {
  return c.fields
    .filter((f) => f.type !== "id" && f.type !== "readonly" && f.type !== "recording")
    .map((f) => f.column);
}

/** Opens a table file for reading and editing. */
export function openTable(source: string, c: Pick<Collection, "file" | "format" | "key" | "fields">): Table {
  try {
    return c.format === "json" ? jsonTable(source, c) : csvTable(source, c);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(
      500,
      words(
        `Файл ${c.file} не вдалося прочитати: ${(e as Error).message}.`,
        `The file ${c.file} could not be read: ${(e as Error).message}.`,
      ),
    );
  }
}

/** The key the editor gives a plural form: its message's key and the form's number, "SPARKS#2". */
const PLURAL_FORM = /#[0-9]+$/;

function csvTable(source: string, c: Pick<Collection, "file" | "key" | "fields">): Table {
  const doc = parseCsv(source);
  const columns = doc.header.cells;
  for (const col of [c.key, ...fieldColumns(c)]) {
    if (!columns.includes(col)) throw configError(`column "${col}" is not in ${c.file}`);
  }
  const keyAt = columns.indexOf(c.key);
  // Godot's translation table (4.6): a row with text in "?plural" is a message with plural forms;
  // the rows below it with no key, "?plural" or "?context" are its next forms.
  const pluralAt = columns.findIndex((col) => col.toLowerCase() === "?plural");
  const contextAt = columns.findIndex((col) => col.toLowerCase() === "?context");
  const blank = (r: CsvRecord) => r.cells.every((cell) => cell === "");
  const cellOf = (r: CsvRecord, at: number) => (at < 0 ? "" : (r.cells[at] ?? ""));
  /** The rows that are not blank with their keys; a plural form gets its message's key and number. */
  let known: { r: CsvRecord; key: string; form: number }[] | null = null;
  const keyed = () => {
    if (known) return known;
    const out: { r: CsvRecord; key: string; form: number }[] = [];
    known = out;
    let message: string | null = null;
    let form = 1;
    for (const r of doc.rows) {
      if (blank(r)) continue;
      const key = cellOf(r, keyAt);
      if (key.toLowerCase() === "?pluralrule") {
        out.push({ r, key, form: 1 });
      } else if (message !== null && key === "" && cellOf(r, contextAt) === "" && cellOf(r, pluralAt) === "") {
        form++;
        out.push({ r, key: `${message}#${form}`, form });
      } else {
        message = cellOf(r, pluralAt) !== "" ? key : null;
        form = 1;
        out.push({ r, key, form: 1 });
      }
    }
    return out;
  };
  const record = (key: string) => keyed().find((e) => e.key === key)?.r;
  const values = (r: CsvRecord): Values => Object.fromEntries(columns.map((col, i) => [col, r.cells[i] ?? ""]));
  const notAlone = () =>
    new HttpError(
      409,
      words(
        "Форма множини йде разом зі своїм рядком: її не додають і не видаляють окремо.",
        "A plural form goes with its message's row: it is not added or deleted alone.",
      ),
    );
  return {
    columns,
    rows: () => keyed().map(({ r, key }) => ({ key, values: values(r) })),
    find: (key) => {
      const r = record(key);
      return r ? values(r) : null;
    },
    update(key, changes) {
      const r = record(key);
      if (!r)
        throw new HttpError(
          404,
          words(
            "Такого рядка немає. Можливо, його вже видалили.",
            "There is no such row. Maybe it was deleted already.",
          ),
        );
      for (const [col, value] of Object.entries(changes)) {
        const i = columns.indexOf(col);
        if (i < 0 || (r.cells[i] ?? "") === value) continue;
        while (r.cells.length < columns.length) r.cells.push("");
        r.cells[i] = value;
        r.raw = null;
        known = null;
      }
    },
    add(key, vals, before) {
      // A row that had no key in the file is a plural form, which comes back only with its message.
      if (pluralAt >= 0 && key !== "" && vals[c.key] === "") throw notAlone();
      const row = { cells: columns.map((col) => (col === c.key ? key : (vals[col] ?? ""))), raw: null };
      // Never between a message and its forms: after the last form instead.
      const order = keyed();
      let at = before === undefined ? -1 : order.findIndex((e) => e.key === before);
      while (at >= 0 && order[at].form > 1) at = at + 1 < order.length ? at + 1 : -1;
      known = null;
      if (at >= 0) doc.rows.splice(doc.rows.indexOf(order[at].r), 0, row);
      else doc.rows.push(row);
    },
    remove(key) {
      const order = keyed();
      const at = order.findIndex((e) => e.key === key);
      if (at < 0) return;
      if (order[at].form > 1) throw notAlone();
      // A message goes with its plural forms.
      let end = at + 1;
      while (end < order.length && order[end].form > 1) end++;
      known = null;
      for (const e of order.slice(at, end)) doc.rows.splice(doc.rows.indexOf(e.r), 1);
    },
    text: () => serializeCsv(doc),
  };
}

/** A JSON value as cell text. */
function cell(v: unknown): string {
  if (v === null || v === undefined) return "";
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** Cell text back to JSON, keeping numbers and booleans where the field or old value had them. */
function jsonValue(value: string, type: string | undefined, old: unknown): unknown {
  if (type === "number") return value === "" ? null : Number(value);
  if (typeof old === "number" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  if (typeof old === "boolean" && (value === "true" || value === "false")) return value === "true";
  return value;
}

function jsonTable(source: string, c: Pick<Collection, "key" | "fields">): Table {
  let current = source;
  const typeOf = (col: string) => c.fields.find((f) => f.column === col)?.type;
  const load = () => {
    const data: unknown = JSON.parse(current);
    if (!isObject(data) || !Object.values(data).every(isObject))
      throw new Error("the file must hold an object of rows");
    return { data: data as Record<string, Record<string, unknown>>, root: rootObject(current) };
  };
  const values = (key: string, obj: Record<string, unknown>): Values => {
    const out: Values = { [c.key]: key };
    for (const [col, v] of Object.entries(obj)) if (col !== c.key) out[col] = cell(v);
    return out;
  };
  const { data, root } = load();
  const columns = [c.key];
  for (const m of root.members)
    for (const col of Object.keys(data[m.key])) if (!columns.includes(col)) columns.push(col);
  for (const col of fieldColumns(c)) if (!columns.includes(col)) columns.push(col);
  return {
    columns,
    rows: () => {
      const { data: d, root: r } = load();
      return r.members.map((m) => ({ key: m.key, values: values(m.key, d[m.key]) }));
    },
    find: (key) => {
      const { data: d } = load();
      return Object.hasOwn(d, key) ? values(key, d[key]) : null;
    },
    update(key, changes) {
      for (const [col, value] of Object.entries(changes)) {
        if (col === c.key) continue;
        const member = rootObject(current).members.find((m) => m.key === key);
        if (!member)
          throw new HttpError(
            404,
            words(
              "Такого рядка немає. Можливо, його вже видалили.",
              "There is no such row. Maybe it was deleted already.",
            ),
          );
        const row = objectAt(current, member.valueStart);
        const old = row.members.find((m) => m.key === col);
        const oldValue: unknown = old ? JSON.parse(current.slice(old.valueStart, old.valueEnd)) : undefined;
        if (typeof oldValue === "object" && oldValue !== null)
          throw new HttpError(
            400,
            words(`Поле «${col}» тут змінити не можна.`, `The field "${col}" cannot be changed here.`),
          );
        const next = JSON.stringify(jsonValue(value, typeOf(col), oldValue));
        if (old && current.slice(old.valueStart, old.valueEnd) === next) continue;
        current = setMember(current, row, col, next, false);
      }
    },
    add(key, vals) {
      const obj: Record<string, unknown> = {};
      for (const [col, v] of Object.entries(vals)) if (col !== c.key) obj[col] = jsonValue(v, typeOf(col), undefined);
      const r = rootObject(current);
      current = setMember(current, r, key, formatValue(obj, memberIndent(current, r), indentUnit(current)), false);
    },
    remove(key) {
      current = removeMember(current, rootObject(current), key);
    },
    restore(key, from) {
      const old = rootObject(from).members.find((m) => m.key === key);
      if (!old) return;
      current = setMember(current, rootObject(current), key, from.slice(old.valueStart, old.valueEnd), false);
    },
    text: () => current,
  };
}

/**
 * Checks the values sent for a row and returns the ones that may be written, normalised: only
 * columns listed in `fields`, never `readonly`, and `id` only when the row is created. A select
 * also accepts the row's current value, so a value missing from the options is never lost.
 * @param current The row as it is now; null when it is being created.
 */
export function validateValues(
  c: Collection,
  values: unknown,
  options: Record<string, string[]>,
  current: Values | null,
): Values {
  const creating = current === null;
  if (!isObject(values)) throw new HttpError(400, words("Запит має неправильний вигляд.", "The request is malformed."));
  const out: Values = {};
  for (const f of c.fields) {
    if (
      f.type === "recording" ||
      !Object.hasOwn(values, f.column) ||
      f.type === "readonly" ||
      (f.type === "id" && !creating)
    )
      continue;
    const raw: unknown = values[f.column];
    const given = typeof raw === "number" ? String(raw) : raw;
    const bad = (message: Words) =>
      new HttpError(400, words(`«${f.title}»: ${message.uk}`, `"${f.i18n?.en?.title ?? f.title}": ${message.en}`));
    if (typeof given !== "string") throw bad(words("незрозуміле значення.", "a value it cannot read."));
    const v = given.replace(/\r\n?/g, "\n").trim();
    if (f.type !== "longtext" && v.includes("\n")) throw bad(words("має бути в один рядок.", "must be one line."));
    if (f.type === "id" && !ID_PATTERN.test(v))
      throw bad(words("лише малі латинські літери, цифри та _.", "only small Latin letters, digits and _."));
    if (f.type === "number" && v !== "" && !/^-?\d+(\.\d+)?$/.test(v)) {
      throw bad(
        /^-?\d+,\d+$/.test(v)
          ? words("число пишіть з крапкою, наприклад 1.5.", "write the number with a dot, for example 1.5.")
          : words("має бути числом.", "must be a number."),
      );
    }
    if (f.type === "url" && v !== "" && !isWebUrl(v))
      throw bad(words("має бути посиланням на сайт (https://...).", "must be a link to a website (https://...)."));
    if (f.type === "select" && v !== "" && !(options[f.column] ?? []).includes(v) && v !== current?.[f.column]) {
      throw bad(words("оберіть значення зі списку.", "pick a value from the list."));
    }
    if (f.type === "asset" && v !== "" && !ID_PATTERN.test(v))
      throw bad(
        words("ID файлу: лише малі латинські літери, цифри та _.", "file ID: only small Latin letters, digits and _."),
      );
    out[f.column] = v;
  }
  if (creating) {
    for (const f of c.fields) {
      if (f.type === "id" && !out[f.column])
        throw new HttpError(400, words(`«${f.title}»: вкажіть ID.`, `"${f.i18n?.en?.title ?? f.title}": give an ID.`));
    }
  }
  return out;
}

function isWebUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return (u.protocol === "https:" || u.protocol === "http:") && !/\s/.test(v);
  } catch {
    return false;
  }
}

/**
 * The changes to apply to a row as it is now. With `original` (the values the person started
 * from), a field someone else changed in the meantime to another value is a conflict.
 */
export function mergeChanges(current: Values, changes: Values, original: Record<string, unknown> | null): Values {
  const apply: Values = {};
  for (const [col, value] of Object.entries(changes)) {
    const now = current[col] ?? "";
    if (original && Object.hasOwn(original, col)) {
      const before = String(original[col] ?? "");
      if (now !== before && now !== value) {
        throw new HttpError(
          409,
          words(
            "Цей рядок щойно змінив хтось інший. Оновіть дані і внесіть зміни ще раз.",
            "Someone else has just changed this row. Reload the data and make your changes again.",
          ),
        );
      }
    }
    if (now !== value) apply[col] = value;
  }
  return apply;
}
