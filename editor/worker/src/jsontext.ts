// Edits JSON text in place: finds an object's members with their positions, then replaces,
// inserts or removes one member. All other bytes stay (key order, tabs, spacing, escapes), so a
// commit changes only the lines it means to change. Callers check the text with JSON.parse first.

export interface Member {
  key: string;
  /** Index of the key's opening quote. */
  keyStart: number;
  /** Index after the key's closing quote. */
  keyEnd: number;
  valueStart: number;
  valueEnd: number;
}

/** An object in the text: `start` is at "{", `end` after "}". */
export interface ObjectSpan {
  start: number;
  end: number;
  members: Member[];
}

const LITERAL = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;

function fail(text: string, i: number): never {
  throw new SyntaxError(`unexpected ${i < text.length ? JSON.stringify(text[i]) : "end"} at ${i}`);
}

function skipWs(text: string, i: number): number {
  while (i < text.length) {
    const c = text.charCodeAt(i);
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13) break;
    i++;
  }
  return i;
}

function skipString(text: string, i: number): number {
  if (text[i] !== '"') fail(text, i);
  for (i++; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') return i + 1;
  }
  return fail(text, i);
}

/** Index after the value that starts at `i`. */
function skipValue(text: string, i: number): number {
  const c = text[i];
  if (c === '"') return skipString(text, i);
  if (c === "{") return objectAt(text, i).end;
  if (c === "[") {
    i = skipWs(text, i + 1);
    if (text[i] === "]") return i + 1;
    for (;;) {
      i = skipWs(text, skipValue(text, i));
      if (text[i] === "]") return i + 1;
      if (text[i] !== ",") fail(text, i);
      i = skipWs(text, i + 1);
    }
  }
  LITERAL.lastIndex = i;
  const m = LITERAL.exec(text);
  if (!m) fail(text, i);
  return i + m[0].length;
}

/** The object that starts at `start` (after optional whitespace). */
export function objectAt(text: string, start: number): ObjectSpan {
  let i = skipWs(text, start);
  if (text[i] !== "{") fail(text, i);
  const objStart = i;
  const members: Member[] = [];
  i = skipWs(text, i + 1);
  if (text[i] === "}") return { start: objStart, end: i + 1, members };
  for (;;) {
    const keyStart = i;
    const keyEnd = skipString(text, i);
    i = skipWs(text, keyEnd);
    if (text[i] !== ":") fail(text, i);
    const valueStart = skipWs(text, i + 1);
    const valueEnd = skipValue(text, valueStart);
    members.push({ key: JSON.parse(text.slice(keyStart, keyEnd)), keyStart, keyEnd, valueStart, valueEnd });
    i = skipWs(text, valueEnd);
    if (text[i] === "}") return { start: objStart, end: i + 1, members };
    if (text[i] !== ",") fail(text, i);
    i = skipWs(text, i + 1);
  }
}

/** Index after the string whose opening quote is at `i`. */
function endOfString(text: string, i: number): number {
  for (let from = i + 1; ;) {
    const q = text.indexOf('"', from);
    if (q < 0) fail(text, text.length);
    let slashes = 0;
    while (text.charCodeAt(q - 1 - slashes) === 92) slashes++;
    if (slashes % 2 === 0) return q + 1;
    from = q + 1;
  }
}

/** Index after the value at `i`; an object or array is skipped by its brackets, its parts unread. */
function skipFast(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c === 34) return endOfString(text, i);
  if (c !== 123 && c !== 91) return skipValue(text, i);
  let depth = 0;
  for (; i < text.length; i++) {
    const d = text.charCodeAt(i);
    if (d === 34) i = endOfString(text, i) - 1;
    else if (d === 123 || d === 91) depth++;
    else if ((d === 125 || d === 93) && --depth === 0) return i + 1;
  }
  return fail(text, i);
}

/**
 * Where the value of `key` is in the object at `start`, or null: the last one, as JSON.parse keeps.
 * Other members' values are skipped unread, so one entry of a big object costs a scan, not a parse.
 */
export function memberSpan(text: string, start: number, key: string): { valueStart: number; valueEnd: number } | null {
  const needle = JSON.stringify(key);
  let i = skipWs(text, start);
  if (text.charCodeAt(i) !== 123) fail(text, i);
  i = skipWs(text, i + 1);
  if (text.charCodeAt(i) === 125) return null;
  let found: { valueStart: number; valueEnd: number } | null = null;
  for (;;) {
    if (text.charCodeAt(i) !== 34) fail(text, i);
    const keyEnd = endOfString(text, i);
    const raw = text.slice(i, keyEnd);
    const same = raw === needle || (raw.includes("\\") && JSON.parse(raw) === key);
    i = skipWs(text, keyEnd);
    if (text.charCodeAt(i) !== 58) fail(text, i);
    const valueStart = skipWs(text, i + 1);
    const valueEnd = skipFast(text, valueStart);
    if (same) found = { valueStart, valueEnd };
    i = skipWs(text, valueEnd);
    if (text.charCodeAt(i) === 125) return found;
    if (text.charCodeAt(i) !== 44) fail(text, i);
    i = skipWs(text, i + 1);
  }
}

/** The top-level object of a JSON text. */
export function rootObject(text: string): ObjectSpan {
  const root = objectAt(text, 0);
  if (skipWs(text, root.end) !== text.length) fail(text, root.end);
  return root;
}

/** Leading whitespace of the line that holds `pos`. */
export function lineIndent(text: string, pos: number): string {
  const lineStart = pos > 0 ? text.lastIndexOf("\n", pos - 1) + 1 : 0;
  return /^[ \t]*/.exec(text.slice(lineStart, pos))?.[0] ?? "";
}

/** One level of indentation as the file uses it (the first indented line), tab by default. */
export function indentUnit(text: string): string {
  return /\n([ \t]+)\S/.exec(text)?.[1] ?? "\t";
}

function newline(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** Indentation of the members of `obj` (existing, or one level deeper than its line). */
export function memberIndent(text: string, obj: ObjectSpan): string {
  return obj.members.length
    ? lineIndent(text, obj.members[0].keyStart)
    : lineIndent(text, obj.start) + indentUnit(text);
}

/** A value as JSON text for a member at `indent`, nested objects indented like the file. */
export function formatValue(value: unknown, indent: string, unit: string, eol = "\n"): string {
  return JSON.stringify(value, null, unit).replace(/\n/g, eol + indent);
}

/**
 * Sets `key` of `obj` to `valueText` (JSON). An existing member keeps its place; a new one goes
 * before the first greater key when `sorted`, else at the end.
 */
export function setMember(text: string, obj: ObjectSpan, key: string, valueText: string, sorted: boolean): string {
  const found = obj.members.find((m) => m.key === key);
  if (found) return text.slice(0, found.valueStart) + valueText + text.slice(found.valueEnd);
  const ms = obj.members;
  if (ms.length === 0) {
    const eol = newline(text);
    const entry = `${JSON.stringify(key)}: ${valueText}`;
    const inner = `{${eol}${memberIndent(text, obj)}${entry}${eol}${lineIndent(text, obj.start)}}`;
    return text.slice(0, obj.start) + inner + text.slice(obj.end);
  }
  const entry = JSON.stringify(key) + text.slice(ms[0].keyEnd, ms[0].valueStart) + valueText;
  const between =
    ms.length > 1 ? text.slice(ms[0].valueEnd, ms[1].keyStart) : "," + text.slice(obj.start + 1, ms[0].keyStart);
  const next = sorted ? ms.find((m) => m.key > key) : undefined;
  if (next) return text.slice(0, next.keyStart) + entry + between + text.slice(next.keyStart);
  const last = ms[ms.length - 1];
  return text.slice(0, last.valueEnd) + between + entry + text.slice(last.valueEnd);
}

/** Removes `key` from `obj` together with its separator. */
export function removeMember(text: string, obj: ObjectSpan, key: string): string {
  const ms = obj.members;
  const i = ms.findIndex((m) => m.key === key);
  if (i < 0) return text;
  if (ms.length === 1) return text.slice(0, obj.start) + "{}" + text.slice(obj.end);
  if (i < ms.length - 1) return text.slice(0, ms[i].keyStart) + text.slice(ms[i + 1].keyStart);
  return text.slice(0, ms[i - 1].valueEnd) + text.slice(ms[i].valueEnd);
}
