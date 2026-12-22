// CSV as the games keep it: a header row, LF line endings, quotes only where a field has a
// comma, a quote or a line break, quotes inside doubled, a final newline. Every record keeps its
// original text, so an unchanged table serialises to the same bytes even where a row is quoted
// in another style; only a changed record is written in the style above.

export interface CsvRecord {
  cells: string[];
  /** The record's original text without its line ending; null once changed. */
  raw: string | null;
}

export interface CsvDoc {
  header: CsvRecord;
  rows: CsvRecord[];
  /** "\n", or "\r\n" when the file uses it. */
  eol: string;
  /** The text ends with a line ending. */
  finalEol: boolean;
  /** The text starts with a byte order mark. */
  bom: boolean;
}

/** Parses CSV text. Throws on an empty text or a quoted field that is never closed. */
export function parseCsv(text: string): CsvDoc {
  const bom = text.startsWith("\uFEFF");
  if (bom) text = text.slice(1);
  const records: CsvRecord[] = [];
  let eol = "";
  let cells: string[] = [];
  let field = "";
  let fieldStart = true;
  let quoted = false;
  let recordStart = 0;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }
      if (c === '"') quoted = false;
      else field += c;
      i++;
      continue;
    }
    if (c === '"' && fieldStart) {
      quoted = true;
      fieldStart = false;
      i++;
      continue;
    }
    if (c === ",") {
      cells.push(field);
      field = "";
      fieldStart = true;
      i++;
      continue;
    }
    const crlf = c === "\r" && text[i + 1] === "\n";
    if (c === "\n" || crlf) {
      cells.push(field);
      records.push({ cells, raw: text.slice(recordStart, i) });
      if (!eol) eol = crlf ? "\r\n" : "\n";
      cells = [];
      field = "";
      fieldStart = true;
      i += crlf ? 2 : 1;
      recordStart = i;
      continue;
    }
    field += c;
    fieldStart = false;
    i++;
  }
  if (quoted) throw new Error("a quoted field is not closed");
  const finalEol = records.length > 0 && recordStart === text.length;
  if (recordStart < text.length) {
    cells.push(field);
    records.push({ cells, raw: text.slice(recordStart) });
  }
  if (records.length === 0) throw new Error("the table is empty");
  const [header, ...rows] = records;
  return { header, rows, eol: eol || "\n", finalEol, bom };
}

/**
 * The header's cells and the first record whose cell in column `keyColumn` is `key`, or null.
 * Only the header and the records that hold the key's text are parsed; the rest is crossed by
 * jumping from quote to quote and line to line (`indexOf`), by the same rules as parseCsv (a quote
 * opens a field only at its start). A row's history reads a big table at several commits, and a
 * Worker has little CPU time per request.
 */
export function findCsvRecord(
  text: string,
  keyColumn: string,
  key: string,
): { header: string[]; cells: string[] } | null {
  const n = text.length;
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let header: string[] | null = null;
  let headerText = "";
  let keyAt = -1;
  let recordStart = start;
  let pos = start;
  let quote = -2;
  let newline = -2;
  let mention = -2;
  for (;;) {
    if (quote < pos && quote !== -1) quote = text.indexOf('"', pos);
    if (newline < pos && newline !== -1) newline = text.indexOf("\n", pos);
    if (quote !== -1 && (newline === -1 || quote < newline)) {
      const atFieldStart =
        quote === recordStart || text.charCodeAt(quote - 1) === 44 || text.charCodeAt(quote - 1) === 10;
      if (!atFieldStart) {
        pos = quote + 1;
        continue;
      }
      // Inside a quoted field: "" is a quote, a lone " closes it.
      let close = text.indexOf('"', quote + 1);
      while (close !== -1 && text.charCodeAt(close + 1) === 34) close = text.indexOf('"', close + 2);
      if (close === -1) throw new Error("a quoted field is not closed");
      pos = close + 1;
      continue;
    }
    // A record ends here, or at the end of the text.
    const end = newline === -1 ? n : newline;
    const recordEnd = end > recordStart && text.charCodeAt(end - 1) === 13 && newline !== -1 ? end - 1 : end;
    if (recordStart < n || newline !== -1) {
      const record = text.slice(recordStart, recordEnd);
      if (!header) {
        header = parseCsv(record).header.cells;
        headerText = record;
        keyAt = header.indexOf(keyColumn);
        if (keyAt < 0) return null;
      } else {
        // A key with a quote is written with "" in the file: every record is read then.
        if (key.includes('"')) mention = recordStart;
        else if (mention < recordStart && mention !== -1) mention = text.indexOf(key, recordStart);
        if (mention !== -1 && mention < recordEnd) {
          const cells = parseCsv(`${headerText}\n${record}`).rows[0]?.cells ?? [];
          if (cells[keyAt] === key) return { header, cells };
        }
      }
    }
    if (newline === -1) return null;
    recordStart = pos = newline + 1;
  }
}

/** Quotes a field only when it has a comma, a quote or a line break. */
export function formatCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

export function formatRecord(cells: string[]): string {
  return cells.map(formatCell).join(",");
}

export function serializeCsv(doc: CsvDoc): string {
  const lines = [doc.header, ...doc.rows].map((r) => r.raw ?? formatRecord(r.cells));
  return (doc.bom ? "\uFEFF" : "") + lines.join(doc.eol) + (doc.finalEol ? doc.eol : "");
}
