// The page's language: English, unless the person picked Ukrainian in the head's switch, which
// this device then remembers (so a first visit, a new device or a private window starts in
// English, whoever opens it). The page's texts are written in Ukrainian in the code and looked up
// in EN (./en.ts) while the page speaks English, so a text with no English yet still shows, in
// Ukrainian; worker/test/page-text.test.ts finds such a gap before it ships. The language is a
// signal, so templates and computeds that read a text follow a switch at once, with nothing
// reloaded and nothing unsaved lost.

import { signal } from "@angular/core";
import { EN } from "./en";

export type Lang = "uk" | "en";

/** The switch in the head: each language by its own name. */
export const LANGS: readonly { lang: Lang; short: string; name: string }[] = [
  { lang: "uk", short: "УКР", name: "Українська" },
  { lang: "en", short: "EN", name: "English" },
];

const STORE = "ce.lang";

/**
 * The language this device keeps: Ukrainian only where the person picked it, English for anything
 * else (nothing kept yet, an unknown value, or no storage at all).
 */
export function savedLang(read: () => string | null = () => localStorage.getItem(STORE)): Lang {
  try {
    return read() === "uk" ? "uk" : "en";
  } catch {
    return "en";
  }
}

const current = signal<Lang>(savedLang());

export const lang = current.asReadonly();

/** Switches the page and keeps the choice on this device. */
export function setLang(next: Lang): void {
  current.set(next);
  document.documentElement.lang = next;
  try {
    localStorage.setItem(STORE, next);
  } catch {
    // A private window keeps the choice for this visit only.
  }
}

/** A text of the page in its language; `{name}` places take `values`. */
export function t(uk: string, values?: Readonly<Record<string, string | number>>): string {
  const text = current() === "en" ? (EN[uk] ?? uk) : uk;
  return values
    ? text.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all))
    : text;
}

/** A number's decimal point as the language writes it: "1,5" in Ukrainian, "1.5" in English. */
export const decimal = (n: string): string => (current() === "en" ? n : n.replace(".", ","));

/** Names in other languages from editor.json: {"en": {"title": ..., "hint": ...}} (worker/src/collections.ts). */
export type Translations = Record<string, { title?: string; hint?: string }>;

/** Something editor.json names: a game, a table or a field. */
export interface Named {
  title: string;
  hint?: string;
  i18n?: Translations;
}

/** The name of a game, a table or a field in the page's language, else its own. */
export const nameOf = (item: Named): string => item.i18n?.[current()]?.title || item.title;

/** A field's hint in the page's language, else its own. */
export const hintOf = (item: Named): string | undefined => item.i18n?.[current()]?.hint || item.hint;
