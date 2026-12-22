// Uploaded pictures and sounds: the types the editor accepts, a check that the bytes match the
// extension, a strict safety check for SVG (an uploaded picture ships in the game as it is), and the asset registry edit.

import { HttpError, isObject, type Words, words } from "./http.ts";
import { memberSpan, objectAt, removeMember, rootObject, setMember } from "./jsontext.ts";

export const MAX_ASSET_BYTES = 5 * 1024 * 1024;

/** A media type and the word for commits. */
export interface Media {
  type: string;
  kind: "picture" | "sound";
}

/** The format of a whole WAV file, from its RIFF chunks. */
export interface WavInfo {
  format: number;
  channels: number;
  sampleRate: number;
  bits: number;
  dataBytes: number;
}

/** Where an upload goes and which old file it replaces. */
export interface UploadPlan {
  path: string;
  remove: string | null;
}

/** Extensions a game may list in a field's `accept`: media type and the word for commits. */
export const MEDIA: Record<string, Media> = {
  svg: { type: "image/svg+xml", kind: "picture" },
  png: { type: "image/png", kind: "picture" },
  jpg: { type: "image/jpeg", kind: "picture" },
  jpeg: { type: "image/jpeg", kind: "picture" },
  webp: { type: "image/webp", kind: "picture" },
  ogg: { type: "audio/ogg", kind: "sound" },
  mp3: { type: "audio/mpeg", kind: "sound" },
  wav: { type: "audio/wav", kind: "sound" },
};

/** Lower-case extension without the dot, or "". */
export function extOf(path: string): string {
  return /\.([A-Za-z0-9]+)$/.exec(path)?.[1].toLowerCase() ?? "";
}

const ascii = (b: Uint8Array, at: number, s: string): boolean =>
  [...s].every((ch, i) => b[at + i] === ch.charCodeAt(0));

const SIGNATURES: Record<string, (b: Uint8Array) => boolean> = {
  png: (b) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v),
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  webp: (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP"),
  ogg: (b) => ascii(b, 0, "OggS"),
  wav: (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE"),
  mp3: (b) => ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0),
};

/** Numeric character references decoded, so `&#106;avascript:` is caught too. */
const codePoint = (n: number): string => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "");

function decodeRefs(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);?/gi, (_, h: string) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d: string) => codePoint(parseInt(d, 10)));
}

/** CSS reads `\75 rl(` and `u\rl(` as url(: its escapes are undone before the links are checked. */
function decodeCss(text: string): string {
  return text.replace(/\\(?:([0-9a-f]{1,6})[ \t\r\n\f]?|(.))/gi, (_, h?: string, c?: string) =>
    h ? codePoint(parseInt(h, 16)) : (c as string),
  );
}

const SVG_RULES: [RegExp, Words][] = [
  [/<\s*([\w.-]+:)?script\b/i, words("скрипт", "a script")],
  [/foreignObject/i, words("вставку HTML (foreignObject)", "embedded HTML (foreignObject)")],
  [/[\s"'/]on[a-z]+\s*=/i, words("обробник подій (on...)", "an event handler (on...)")],
  [/javascript:/i, words("посилання javascript:", "a javascript: link")],
  [/<!DOCTYPE|<!ENTITY/i, words("DOCTYPE або ENTITY", "a DOCTYPE or ENTITY")],
  [/<\?xml-stylesheet|@import/i, words("зовнішні стилі", "outside styles")],
  [/attributeName\s*=\s*["']\s*([\w.-]+:)?href/i, words("анімацію посилання", "an animated link")],
];

const OUTSIDE_LINK = words("посилання назовні", "a link to outside the file");

/**
 * Why an SVG is unsafe, in both languages, or null when it is fine. Strict on purpose: no scripts,
 * no event handlers, no HTML inside, no references outside the file except embedded pictures.
 */
export function svgProblem(text: string): Words | null {
  if (!/<svg[\s>]/i.test(text)) return words("це не SVG", "not an SVG");
  for (const source of [text, decodeRefs(text), decodeCss(decodeRefs(text))]) {
    for (const [re, what] of SVG_RULES) if (re.test(source)) return what;
    for (const m of source.matchAll(/(?:^|[\s"'<])(?:[\w.-]+:)?href\s*=\s*(["']?)([^"'\s>]*)/gi)) {
      const value = m[2].trim();
      if (!m[1] || !(value.startsWith("#") || /^data:image\/(png|jpe?g|webp);base64,/i.test(value))) {
        return OUTSIDE_LINK;
      }
    }
    for (const m of source.matchAll(/url\(\s*(['"]?)([^)'"]*)\1\s*\)/gi)) {
      const value = m[2].trim();
      if (!(value.startsWith("#") || /^data:image\/(png|jpe?g|webp);base64,/i.test(value))) return OUTSIDE_LINK;
    }
  }
  return null;
}

/** Checks an uploaded file; throws an HttpError the person can act on. */
export function checkAsset(ext: string, bytes: Uint8Array): void {
  if (bytes.length === 0) throw new HttpError(400, words("Файл порожній.", "The file is empty."));
  if (bytes.length > MAX_ASSET_BYTES)
    throw new HttpError(413, words("Файл завеликий. Найбільше 5 МБ.", "The file is too big. 5 MB at most."));
  if (ext === "svg") {
    let text;
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    } catch {
      throw new HttpError(
        422,
        words(
          "Файл не схожий на SVG. Перевірте, що обрали правильний файл.",
          "The file does not look like an SVG. Check that you picked the right file.",
        ),
      );
    }
    const problem = svgProblem(text);
    if (problem) {
      throw new HttpError(
        422,
        words(
          `Цю SVG-картинку не можна взяти: у ній є ${problem.uk}. Збережіть її як звичайну картинку і спробуйте ще раз.`,
          `This SVG picture cannot be used: it has ${problem.en}. Save it as a plain picture and try again.`,
        ),
      );
    }
    return;
  }
  if (!SIGNATURES[ext]?.(bytes)) {
    throw new HttpError(
      422,
      words(
        `Файл не схожий на ${ext.toUpperCase()}. Перевірте, що обрали правильний файл.`,
        `The file does not look like a ${ext.toUpperCase()}. Check that you picked the right file.`,
      ),
    );
  }
}

/** The format of a WAV file from its RIFF chunks, or null when it is not a whole WAV file. */
export function wavInfo(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 12 || !ascii(bytes, 0, "RIFF") || !ascii(bytes, 8, "WAVE")) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: Omit<WavInfo, "dataBytes"> | null = null;
  for (let at = 12; at + 8 <= bytes.length;) {
    const size = v.getUint32(at + 4, true);
    if (at + 8 + size > bytes.length) return null;
    if (ascii(bytes, at, "fmt ") && size >= 16) {
      fmt = {
        format: v.getUint16(at + 8, true),
        channels: v.getUint16(at + 10, true),
        sampleRate: v.getUint32(at + 12, true),
        bits: v.getUint16(at + 22, true),
      };
    } else if (ascii(bytes, at, "data")) {
      return fmt ? { ...fmt, dataBytes: size } : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/**
 * Checks a voice recording: the page sends 16-bit PCM mono WAV at the field's sample rate, so
 * anything else is refused (an old page, or not the editor at all).
 */
export function checkRecording(bytes: Uint8Array, sampleRate: number): WavInfo {
  checkAsset("wav", bytes);
  const info = wavInfo(bytes);
  if (
    !info ||
    info.format !== 1 ||
    info.channels !== 1 ||
    info.bits !== 16 ||
    info.sampleRate !== sampleRate ||
    info.dataBytes < 2 ||
    info.dataBytes % 2
  ) {
    throw new HttpError(
      422,
      words(
        `Запис має бути у WAV: моно, 16 біт, ${sampleRate} Гц. Оновіть сторінку і запишіть ще раз.`,
        `The recording must be a WAV: mono, 16 bit, ${sampleRate} Hz. Reload the page and record again.`,
      ),
    );
  }
  return info;
}

/**
 * Where an upload of asset `id` goes and which old file it replaces. Files outside `folder` are
 * never written or removed.
 * - The registry points at a file in `folder` with the same extension: overwrite that file,
 *   unless it is a stand-in's (inside `standIn`), which a recording never takes the place of.
 * - Otherwise: write `<folder>/<id>.<ext>`; the old file is removed when it is in `folder` and
 *   no other ID points at it.
 * @param assets Asset ID -> path, as registryAssets gives.
 * @param standIn A recording's stand-in folder (inside `folder`), if it has one.
 */
export function planUpload(
  assets: Record<string, string>,
  id: string,
  folder: string,
  ext: string,
  standIn?: string,
): UploadPlan {
  const old = Object.hasOwn(assets, id) ? assets[id] : null;
  const inFolder = old !== null && old.startsWith(`${folder}/`);
  const isStandIn = standIn !== undefined && old !== null && old.startsWith(`${standIn}/`);
  if (inFolder && !isStandIn && extOf(old) === ext) return { path: old, remove: null };
  const path = `${folder}/${id}.${ext}`;
  const shared = Object.entries(assets).some(([other, p]) => other !== id && p === old);
  return { path, remove: inFolder && old !== path && !shared ? old : null };
}

/**
 * Sets `"<id>": "<value>"` under `assets` in the registry text, keeping the key order and the
 * indentation; a new key goes in sorted position. A missing registry (null) is created.
 */
export function setRegistryEntry(text: string | null, id: string, value: string): string {
  const entry = JSON.stringify(value);
  if (text === null) return `{\n\t"assets": {\n\t\t${JSON.stringify(id)}: ${entry}\n\t}\n}\n`;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(
      500,
      words("Реєстр файлів гри має помилку в JSON.", "The game's file registry has a JSON error."),
    );
  }
  if (!isObject(data) || (data.assets !== undefined && !isObject(data.assets))) {
    throw new HttpError(
      500,
      words(
        'У реєстрі файлів гри "assets" має бути об’єктом.',
        'In the game\'s file registry, "assets" must be an object.',
      ),
    );
  }
  if (data.assets === undefined) text = setMember(text, rootObject(text), "assets", "{}", false);
  const member = rootObject(text).members.find((m) => m.key === "assets");
  return setMember(text, objectAt(text, (member as NonNullable<typeof member>).valueStart), id, entry, true);
}

/**
 * Removes `"<id>"` from `assets` in the registry text, keeping every other byte; the text as it was
 * when there is no such entry (or no registry, null).
 */
export function removeRegistryEntry(text: string | null, id: string): string | null {
  if (text === null || !Object.hasOwn(registryAssets(text), id)) return text;
  const member = rootObject(text).members.find((m) => m.key === "assets") as NonNullable<
    ReturnType<typeof rootObject>["members"][number]
  >;
  return removeMember(text, objectAt(text, member.valueStart), id);
}

/**
 * One asset's project path (without "res://"), as `registryAssets(text)[id]`, or null. Reads that
 * entry only: the history reads the registry at many commits, and a parse of a registry of 90 KB
 * costs nearly 1 ms of the Worker's 10.
 */
export function registryEntry(text: string | null, id: string): string | null {
  if (text === null) return null;
  try {
    const assets = memberSpan(text, 0, "assets");
    if (!assets || text.charCodeAt(assets.valueStart) !== 123) return null;
    const entry = memberSpan(text, assets.valueStart, id);
    const path: unknown = entry ? JSON.parse(text.slice(entry.valueStart, entry.valueEnd)) : null;
    return typeof path === "string" && path.startsWith("res://") ? path.slice("res://".length) : null;
  } catch {
    throw new HttpError(
      500,
      words("Реєстр файлів гри має помилку в JSON.", "The game's file registry has a JSON error."),
    );
  }
}

/** Asset ID -> project path (without "res://") from a registry text; {} for a missing registry. */
export function registryAssets(text: string | null): Record<string, string> {
  if (text === null) return {};
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new HttpError(
      500,
      words("Реєстр файлів гри має помилку в JSON.", "The game's file registry has a JSON error."),
    );
  }
  const out: Record<string, string> = {};
  for (const [id, path] of Object.entries(isObject(data) && isObject(data.assets) ? data.assets : {})) {
    if (typeof path === "string" && path.startsWith("res://")) out[id] = path.slice("res://".length);
  }
  return out;
}
