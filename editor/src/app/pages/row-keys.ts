// The open row's keyboard, as a plain function so it is tested without a browser.

export type RowAction = "previous" | "next" | "play" | "right" | "wrong";

type Keys = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey"> & {
  code?: string;
  repeat?: boolean;
};

/** Where the key was pressed: the focused element, as much of it as the choice needs. */
export interface KeyTarget {
  /** The element's tag, in any case: "INPUT", "button". */
  tag: string;
  /** An input's type ("radio", "text"), else "". */
  type?: string;
  /** contenteditable is on. */
  editable?: boolean;
  /** Its role attribute, if any. */
  role?: string | null;
}

/** Inputs that are pressed, not typed in: Space presses them, the arrows are free. */
const PRESSED_INPUTS = new Set(["button", "submit", "reset", "checkbox", "file", "image", "color"]);
/** Roles whose own keys include the arrows (a radio group, a slider, a list). */
const TYPING_ROLES = new Set([
  "textbox",
  "searchbox",
  "combobox",
  "spinbutton",
  "slider",
  "radio",
  "listbox",
  "option",
  "tab",
  "menuitem",
  "grid",
]);
/** Roles Space presses. */
const PRESSED_ROLES = new Set(["button", "switch", "checkbox"]);

/** Typing or choosing: the element needs every key it gets. */
function typing(t: KeyTarget): boolean {
  const tag = t.tag.toLowerCase();
  if (tag === "input") return !PRESSED_INPUTS.has((t.type ?? "").toLowerCase());
  return (
    tag === "textarea" ||
    tag === "select" ||
    tag === "audio" ||
    tag === "video" ||
    !!t.editable ||
    TYPING_ROLES.has(t.role ?? "")
  );
}

/** Space presses the element. */
function pressed(t: KeyTarget): boolean {
  const tag = t.tag.toLowerCase();
  return tag === "button" || tag === "summary" || tag === "input" || PRESSED_ROLES.has(t.role ?? "");
}

/**
 * What a key does on an open row: the left and right arrows go to the previous and next row, Space
 * and K listen to the line's take (or pause it). Nothing with Alt, Ctrl, Cmd or Shift, nothing
 * while a dialog is open, nothing in a field, a select or a segmented control (their keys are
 * their own), and no Space on a button (Space presses it). `canPlay` is false on a table without
 * recordings, where Space stays the browser's scroll. Where the line's stand-in take is checked
 * (`canCheck`), 1 marks it right and 2 wrong; a held key marks once, since a mark of right also
 * opens the next line, and its repeats would mark lines nobody heard.
 */
export function rowAction(
  e: Keys,
  target: KeyTarget | null,
  { dialogOpen = false, canPlay = false, canCheck = false } = {},
): RowAction | null {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || dialogOpen) return null;
  if (target && typing(target)) return null;
  if (e.code === "KeyK") return canPlay ? "play" : null;
  // The digit itself (the number row, or the keypad with Num Lock on), or the number row's key in a
  // layout whose row types other signs; never a keypad arrow with Num Lock off.
  if (e.key === "1" || e.code === "Digit1") return canCheck && !e.repeat ? "right" : null;
  if (e.key === "2" || e.code === "Digit2") return canCheck && !e.repeat ? "wrong" : null;
  switch (e.key) {
    case "ArrowLeft":
      return "previous";
    case "ArrowRight":
      return "next";
    case " ":
      return canPlay && !(target && pressed(target)) ? "play" : null;
    // K in any layout: its place on the keyboard, so the Ukrainian layout's key there works too.
    case "k":
    case "K":
      return canPlay ? "play" : null;
  }
  return null;
}

export type CardAction = "right" | "wrong" | "play" | "undo";

/**
 * What a key does on the check's cards (pages/check-cards.ts): the arrows are the swipe's ways
 * (right "Правильно", left "Неправильно"), 1 and 2 as on a row, Space and K listen, and Backspace
 * brings back the card marked last. The same exceptions as rowAction: a field, a dialog, Alt, Ctrl,
 * Cmd or Shift; a held key does nothing, since each mark moves on to the next card.
 */
export function cardAction(e: Keys, target: KeyTarget | null, { dialogOpen = false } = {}): CardAction | null {
  if (e.repeat) return null;
  if (e.key === "Backspace") {
    return e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || dialogOpen || (target && typing(target)) ? null : "undo";
  }
  const action = rowAction(e, target, { dialogOpen, canPlay: true, canCheck: true });
  return action === "next" ? "right" : action === "previous" ? "wrong" : action;
}

/** The focused element as rowAction reads it; null for the page itself. */
export function keyTarget(el: Element | null): KeyTarget | null {
  if (!el || el === document.body || el === document.documentElement) return null;
  return {
    tag: el.tagName,
    type: el instanceof HTMLInputElement ? el.type : "",
    editable: el instanceof HTMLElement && !!el.isContentEditable,
    role: el.getAttribute("role"),
  };
}
