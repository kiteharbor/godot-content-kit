// The check of a recording's stand-in takes (a TTS voice): a person listens to each line's
// stand-in and marks it right or wrong, with a note on what is wrong and, if they like, a take of
// their own of how it should sound (a reference for whoever makes the stand-in again, never the
// game's take). The marks live in a CSV of their own, outside the game's tables, one row per line
// checked:
//
//   id,verdict,note,reference,reply
//
// - verdict: "ok" (the stand-in is right), "wrong" (it is not; the note says why) or "remade"
//   (whoever makes the stand-ins made it again after a note, so it waits to be heard again);
//   a line with no row has not been checked;
// - note: the person's words; reference: the game path of their take, <folder>/<key>.wav;
// - reply: what the maker of the stand-ins did, written by them in git, read-only on the page.
//
// The page may set verdict ("", "ok", "wrong"), note and reference; "remade" and reply come from
// the maker's own commits. A row with nothing left in it is removed, and every other record keeps
// its bytes (see csv.ts).

import { type CsvDoc, parseCsv, serializeCsv } from "./csv.ts";
import { HttpError, words } from "./http.ts";

export const REVIEW_COLUMNS = ["id", "verdict", "note", "reference", "reply"] as const;
export type ReviewColumn = (typeof REVIEW_COLUMNS)[number];
export const VERDICTS = ["ok", "wrong", "remade"] as const;
/** What the page may set a verdict to: nothing (not checked), right or wrong. */
export const PAGE_VERDICTS = ["", "ok", "wrong"] as const;
/** The longest note, in characters. */
export const MAX_NOTE = 2000;
/** The most lines one save of marks may carry (the page sends them in batches of fifty). */
export const MAX_BATCH = 200;

/** One line's check, every column but the ID; "" for what is not set. */
export interface Review {
  verdict: string;
  note: string;
  reference: string;
  reply: string;
}

const EMPTY: Review = { verdict: "", note: "", reference: "", reply: "" };

function reviewFileError(file: string, detail: string): HttpError {
  return new HttpError(
    500,
    words(
      `Файл перевірки ${file} не вдалося прочитати: ${detail}.`,
      `The check file ${file} could not be read: ${detail}.`,
    ),
  );
}

/** The CSV, or a new one with the header only when the file is not there yet. */
function open(text: string | null, file: string): CsvDoc {
  const doc = parseCsv(text ?? `${REVIEW_COLUMNS.join(",")}\n`);
  if (doc.header.cells.indexOf("id") < 0) throw reviewFileError(file, 'it has no column "id"');
  return doc;
}

/** Every line's check in the file, by line key; lines with no row (not checked) are absent. */
export function readReviews(text: string | null, file: string): Record<string, Review> {
  let doc: CsvDoc;
  try {
    doc = open(text, file);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw reviewFileError(file, (e as Error).message);
  }
  const at = (col: ReviewColumn) => doc.header.cells.indexOf(col);
  const out: Record<string, Review> = {};
  for (const r of doc.rows) {
    const key = r.cells[at("id")] ?? "";
    if (!key) continue;
    const cell = (col: ReviewColumn) => (at(col) < 0 ? "" : (r.cells[at(col)] ?? ""));
    out[key] = { verdict: cell("verdict"), note: cell("note"), reference: cell("reference"), reply: cell("reply") };
  }
  return out;
}

/**
 * The file with line `key`'s check changed by `changes`: its row updated (other cells kept), added
 * at the end, or removed when nothing is left in it. Columns the file lacks are added to its header
 * (every row stays as it was, a missing cell reads as empty). Returns the new text and the check.
 */
export function setReview(
  text: string | null,
  file: string,
  key: string,
  changes: Partial<Review>,
): { text: string; review: Review | null } {
  const out = setReviews(text, file, [[key, changes]]);
  return { text: out.text, review: out.reviews[key] ?? null };
}

/**
 * setReview for many lines at once, in their order (a later change of a line wins), with the file
 * parsed once: a batch of marks from the page. The text comes back as it was, byte for byte, when
 * no line changes.
 */
export function setReviews(
  text: string | null,
  file: string,
  lines: readonly (readonly [string, Partial<Review>])[],
): { text: string; reviews: Record<string, Review | null> } {
  let doc: CsvDoc;
  try {
    doc = open(text, file);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw reviewFileError(file, (e as Error).message);
  }
  const header = doc.header;
  for (const col of REVIEW_COLUMNS) {
    if (!header.cells.includes(col)) {
      header.cells.push(col);
      header.raw = null;
    }
  }
  const at = (col: string) => header.cells.indexOf(col);
  const reviews: Record<string, Review | null> = {};
  let dirty = false;
  for (const [key, changes] of lines) {
    const record = doc.rows.find((r) => (r.cells[at("id")] ?? "") === key);
    const before: Review = record
      ? {
          verdict: record.cells[at("verdict")] ?? "",
          note: record.cells[at("note")] ?? "",
          reference: record.cells[at("reference")] ?? "",
          reply: record.cells[at("reply")] ?? "",
        }
      : { ...EMPTY };
    const after: Review = { ...before, ...changes };
    const empty = !after.verdict && !after.note && !after.reference && !after.reply;
    reviews[key] = empty ? null : after;
    const same = REVIEW_COLUMNS.every((col) => col === "id" || before[col] === after[col]);
    if (same && record) continue;
    if (empty) {
      if (!record) continue;
      doc.rows.splice(doc.rows.indexOf(record), 1);
    } else if (record) {
      while (record.cells.length < header.cells.length) record.cells.push("");
      for (const col of REVIEW_COLUMNS) if (col !== "id") record.cells[at(col)] = after[col];
      record.raw = null;
    } else {
      doc.rows.push({
        cells: header.cells.map((col) => (col === "id" ? key : (after[col as keyof Review] ?? ""))),
        raw: null,
      });
    }
    dirty = true;
  }
  if (!dirty) return { text: text ?? "", reviews };
  if (text === null) doc.finalEol = true;
  return { text: serializeCsv(doc), reviews };
}

/**
 * The verdict and note the page sent, checked: a verdict of "", "ok" or "wrong", a note of one
 * text up to MAX_NOTE characters (line breaks as "\n", ends trimmed). Absent keys are left out.
 */
export function pageChanges(body: Record<string, unknown>): Partial<Review> {
  const out: Partial<Review> = {};
  if (Object.hasOwn(body, "verdict")) {
    const v = body.verdict;
    if (typeof v !== "string" || !(PAGE_VERDICTS as readonly string[]).includes(v)) {
      throw new HttpError(
        400,
        words("Оцінка може бути лише «правильно» або «неправильно».", 'The mark may only be "right" or "wrong".'),
      );
    }
    out.verdict = v;
  }
  if (Object.hasOwn(body, "note")) {
    if (typeof body.note !== "string")
      throw new HttpError(400, words("Примітка має бути текстом.", "The note must be text."));
    const note = body.note.replace(/\r\n?/g, "\n").trim();
    if (note.length > MAX_NOTE)
      throw new HttpError(
        400,
        words(
          `Примітка задовга: найбільше ${MAX_NOTE} знаків.`,
          `The note is too long: ${MAX_NOTE} characters at most.`,
        ),
      );
    out.note = note;
  }
  if (!Object.keys(out).length)
    throw new HttpError(400, words("Запит має неправильний вигляд.", "The request is malformed."));
  return out;
}
