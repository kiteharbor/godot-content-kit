// Small HTTP helpers shared by the handlers: an error that carries a status and a message for
// the person (in Ukrainian and in English), JSON responses, and the headers every API response gets.

/** Words for the person in both languages of the editor's page. */
export interface Words {
  uk: string;
  en: string;
}

export type Lang = keyof Words;

export const words = (uk: string, en: string): Words => ({ uk, en });

/**
 * The language of the person's messages: Ukrainian when the page asks for it (it sends
 * `Accept-Language: uk` while it shows Ukrainian, `en` while it shows English), else English, the
 * page's own first language, so nothing answers in Ukrainian before the person picks it.
 */
export function langOf(request: Request): Lang {
  return /^\s*uk\b/i.test(request.headers.get("Accept-Language") ?? "") ? "uk" : "en";
}

export class HttpError extends Error {
  readonly status: number;
  readonly words: Words;

  /** @param message Shown to the person as it is, in their language; `message` is the Ukrainian. */
  constructor(status: number, message: Words) {
    super(message.uk);
    this.status = status;
    this.words = message;
  }
}

/** API responses are data, never pages: no caching, no sniffing, no framing, no scripts. */
export const API_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...API_HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** Reads a JSON object from a request body. */
export async function readJson(request: Request, limit = 256 * 1024): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (text.length > limit) throw new HttpError(413, words("Забагато даних за один раз.", "Too much data at once."));
  try {
    const value: unknown = JSON.parse(text);
    if (isObject(value)) return value;
  } catch {
    // falls through to the error below
  }
  throw new HttpError(400, words("Запит має неправильний вигляд.", "The request is malformed."));
}

export function isObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
