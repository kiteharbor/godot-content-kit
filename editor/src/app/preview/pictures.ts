import { labelOf, type Collection, type Field, type Row, type Table, type Values } from "../core/models";
import type { Size } from "./zoom";
import { decimal, nameOf, t } from "../core/i18n";

/** Extensions the page shows as pictures. */
export const PICTURES = ["svg", "png", "jpg", "jpeg", "webp"];

export const extOf = (path: string): string => (/\.([a-z0-9]+)$/i.exec(path) ?? ["", ""])[1].toLowerCase();

/** One picture of a table, as the viewer shows it. */
export interface Picture {
  /** The file in the game's repository. */
  path: string;
  /** The asset ID the row names it by. */
  assetId: string;
  rowKey: string;
  column: string;
  /** The row's label. */
  title: string;
  /** The field's title. */
  field: string;
}

/** The asset fields of a table that can hold a picture. */
export function pictureFields(c: Collection): Field[] {
  return c.fields.filter(
    (f) => f.type === "asset" && !!f.registry && (f.accept ?? []).some((e) => PICTURES.includes(e)),
  );
}

/** The picture a row's field names, when the game has it and it is one the page can show. */
export function pictureOf(table: Table, f: Field, values: Values): string | null {
  const path = (table.registries[f.registry ?? ""] ?? {})[(values[f.column] ?? "").trim()];
  return path && PICTURES.includes(extOf(path)) ? path : null;
}

/**
 * Every picture of `rows`, row by row and field by field, the order the viewer's arrows follow.
 * `current` is the open row as the form has it now, unsaved IDs included.
 */
export function tablePictures(
  table: Table,
  rows: readonly Row[],
  current?: { key: string; values: Values },
): Picture[] {
  const c = table.collection;
  const fields = pictureFields(c);
  const out: Picture[] = [];
  for (const row of rows) {
    const values = current && row.key === current.key ? current.values : row.values;
    for (const f of fields) {
      const path = pictureOf(table, f, values);
      if (path)
        out.push({
          path,
          assetId: values[f.column].trim(),
          rowKey: row.key,
          column: f.column,
          title: labelOf(c, row),
          field: nameOf(f),
        });
    }
  }
  return out;
}

const LENGTH = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px)?\s*$/;

/**
 * An SVG's own size: its width and height when they are lengths in pixels, else its viewBox.
 * Null when it has neither (the browser then gives it 300 x 150).
 */
export function svgSize(text: string): Size | null {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const svg = doc.documentElement;
  if (svg.localName !== "svg") return null;
  const w = LENGTH.exec(svg.getAttribute("width") ?? "");
  const h = LENGTH.exec(svg.getAttribute("height") ?? "");
  if (w && h && Number(w[1]) > 0 && Number(h[1]) > 0) return { w: Number(w[1]), h: Number(h[1]) };
  const box = (svg.getAttribute("viewBox") ?? "")
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) return { w: box[2], h: box[3] };
  return null;
}

/** A file's size in the person's words: "820 Б", "34 КБ", "1,2 МБ", or "1.2 MB" in English. */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} ${t("Б")}`;
  // Rounded first: 1023.5 KB and more reads as 1 MB, not "1024 КБ".
  const kb = Math.round(n / 1024);
  if (kb < 1024) return `${kb} ${t("КБ")}`;
  return `${decimal((n / 1024 / 1024).toFixed(1))} ${t("МБ")}`;
}

/** The file's name at the end of its path. */
export const fileName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
