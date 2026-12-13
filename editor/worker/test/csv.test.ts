import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { formatCell, parseCsv, serializeCsv } from "../src/csv.ts";
import { gameFile } from "./demo-game.ts";

// The tables of a real game (examples/demo-game, or CONTENT_GAME); the synthetic cases below
// cover what those tables do not have.
const REAL = ["data/planets.csv", "data/i18n/strings.csv", "data/voice/lines.csv"];
const decode = (b: Uint8Array) => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b);

for (const file of REAL) {
  test(`round trip is byte for byte: ${file}`, () => {
    const bytes = readFileSync(gameFile(file));
    const doc = parseCsv(decode(bytes));
    assert.ok(Buffer.from(serializeCsv(doc), "utf8").equals(bytes), "kept records");
    // The files follow the house style, so writing every record afresh gives the same bytes too.
    for (const r of [doc.header, ...doc.rows]) r.raw = null;
    assert.ok(Buffer.from(serializeCsv(doc), "utf8").equals(bytes), "re-quoted records");
  });
}

test("parses quotes, doubled quotes, commas, line breaks and empty cells", () => {
  const text =
    "id,text,params,note\n" +
    'a,"Вишиванку вишивають нитками, хрестик за хрестиком.","{""id"": ""petrykivka""}",\n' +
    'b,"two\nlines",{},x\n';
  const doc = parseCsv(text);
  assert.deepEqual(doc.header.cells, ["id", "text", "params", "note"]);
  assert.deepEqual(doc.rows[0].cells, [
    "a",
    "Вишиванку вишивають нитками, хрестик за хрестиком.",
    '{"id": "petrykivka"}',
    "",
  ]);
  assert.deepEqual(doc.rows[1].cells, ["b", "two\nlines", "{}", "x"]);
  assert.equal(serializeCsv(doc), text);
});

test("keeps a row quoted in another style while it is unchanged", () => {
  const text = 'id,name\n"a","quoted for no reason"\nb,plain\n';
  const doc = parseCsv(text);
  assert.equal(serializeCsv(doc), text);
  doc.rows[1].cells[1] = "changed";
  doc.rows[1].raw = null;
  assert.equal(serializeCsv(doc), 'id,name\n"a","quoted for no reason"\nb,changed\n');
});

test("keeps a missing final newline, CRLF endings and a byte order mark", () => {
  for (const text of ["id,name\na,b", "id,name\r\na,b\r\n", "\uFEFFid,name\na,b\n"]) {
    assert.equal(serializeCsv(parseCsv(text)), text);
  }
  const doc = parseCsv("id,name\r\na,b\r\n");
  doc.rows.push({ cells: ["c", "d"], raw: null });
  assert.equal(serializeCsv(doc), "id,name\r\na,b\r\nc,d\r\n");
});

test("quotes only where needed", () => {
  assert.equal(formatCell("plain text"), "plain text");
  assert.equal(formatCell("a, b"), '"a, b"');
  assert.equal(formatCell('say "hi"'), '"say ""hi"""');
  assert.equal(formatCell("two\nlines"), '"two\nlines"');
  assert.equal(formatCell(""), "");
});

test("rejects an unclosed quote and an empty text", () => {
  assert.throws(() => parseCsv('id,name\na,"open\n'), /not closed/);
  assert.throws(() => parseCsv(""), /empty/);
});
