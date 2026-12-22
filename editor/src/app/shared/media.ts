import { DestroyRef, inject, signal, type Signal } from "@angular/core";

/**
 * Whether a CSS media query matches, kept in step as the window is resized or turned; false where
 * the browser cannot tell (no matchMedia, as in the tests). Call it where inject() works: in a
 * field or a constructor.
 */
export function media(query: string): Signal<boolean> {
  const list = typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
  const matches = signal(list?.matches ?? false);
  if (list) {
    const change = (event: MediaQueryListEvent) => matches.set(event.matches);
    list.addEventListener("change", change);
    inject(DestroyRef).onDestroy(() => list.removeEventListener("change", change));
  }
  return matches.asReadonly();
}
