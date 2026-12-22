import { cardAction, keyTarget, rowAction } from "./row-keys";

const key = (k: string, mods: Partial<Record<"altKey" | "ctrlKey" | "metaKey" | "shiftKey", boolean>> = {}) => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...mods,
});

describe("the open row's keys", () => {
  it("steps with the arrows from the page itself", () => {
    expect(rowAction(key("ArrowLeft"), null)).toBe("previous");
    expect(rowAction(key("ArrowRight"), null)).toBe("next");
    expect(rowAction(key("ArrowUp"), null)).toBeNull();
    expect(rowAction(key("Enter"), null)).toBeNull();
  });

  it("listens with Space and with K, in either layout, only where a line has a take", () => {
    const presses = [key(" "), key("k"), key("K"), { ...key("л"), code: "KeyK" }, { ...key("Л"), code: "KeyK" }];
    for (const press of presses) {
      expect(rowAction(press, null, { canPlay: true }), press.key).toBe("play");
      expect(rowAction(press, null, { canPlay: false }), press.key).toBeNull();
    }
    expect(rowAction({ ...key("л"), code: "KeyL" }, null, { canPlay: true })).toBeNull();
  });

  it("marks a stand-in right with 1 and wrong with 2, by the key's place too, only where a line is checked", () => {
    const right = [key("1"), { ...key("&"), code: "Digit1" }, { ...key("1"), code: "Numpad1" }];
    const wrong = [key("2"), { ...key("é"), code: "Digit2" }, { ...key("2"), code: "Numpad2" }];
    for (const press of right) {
      expect(rowAction(press, null, { canCheck: true }), press.key).toBe("right");
      expect(rowAction(press, null, { canCheck: false }), press.key).toBeNull();
    }
    for (const press of wrong) expect(rowAction(press, null, { canCheck: true }), press.key).toBe("wrong");
    expect(rowAction(key("1"), { tag: "TEXTAREA" }, { canCheck: true }), "typing a note").toBeNull();
    expect(rowAction(key("1", { ctrlKey: true }), null, { canCheck: true })).toBeNull();
    expect(rowAction(key("3"), null, { canCheck: true })).toBeNull();
    expect(rowAction({ ...key("1"), repeat: true }, null, { canCheck: true }), "a held key marks one line").toBeNull();
    expect(rowAction({ ...key("2"), repeat: true }, null, { canCheck: true })).toBeNull();
    expect(rowAction({ ...key("ArrowRight"), repeat: true }, null), "a held arrow still steps").toBe("next");
    expect(
      rowAction({ ...key("End"), code: "Numpad1" }, null, { canCheck: true }),
      "a keypad key with Num Lock off",
    ).toBeNull();
    expect(rowAction({ ...key("ArrowDown"), code: "Numpad2" }, null, { canCheck: true })).toBeNull();
  });

  it("leaves every key with Alt, Ctrl, Cmd or Shift to the browser", () => {
    for (const mod of ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const) {
      expect(rowAction(key("ArrowRight", { [mod]: true }), null, { canPlay: true })).toBeNull();
      expect(rowAction(key(" ", { [mod]: true }), null, { canPlay: true })).toBeNull();
    }
  });

  it("does nothing while a dialog is open", () => {
    expect(rowAction(key("ArrowRight"), null, { dialogOpen: true, canPlay: true })).toBeNull();
    expect(rowAction(key(" "), null, { dialogOpen: true, canPlay: true })).toBeNull();
  });

  it("leaves a field, a select and a segmented control their own keys", () => {
    const typing = [
      { tag: "INPUT", type: "text" },
      { tag: "input", type: "search" },
      { tag: "INPUT", type: "radio" },
      { tag: "INPUT", type: "range" },
      { tag: "TEXTAREA" },
      { tag: "SELECT" },
      { tag: "AUDIO" },
      { tag: "DIV", editable: true },
      { tag: "DIV", role: "slider" },
      { tag: "DIV", role: "radio" },
      { tag: "LI", role: "option" },
    ];
    for (const target of typing) {
      expect(rowAction(key("ArrowRight"), target, { canPlay: true }), JSON.stringify(target)).toBeNull();
      expect(rowAction(key("k"), target, { canPlay: true }), JSON.stringify(target)).toBeNull();
    }
  });

  it("lets Space press a focused button, while the arrows and K still work there", () => {
    const pressed = [
      { tag: "BUTTON" },
      { tag: "A", role: "button" },
      { tag: "SUMMARY" },
      { tag: "INPUT", type: "checkbox" },
      { tag: "SPAN", role: "switch" },
    ];
    for (const target of pressed) {
      expect(rowAction(key(" "), target, { canPlay: true }), JSON.stringify(target)).toBeNull();
      expect(rowAction(key("ArrowLeft"), target), JSON.stringify(target)).toBe("previous");
      expect(rowAction(key("K"), target, { canPlay: true }), JSON.stringify(target)).toBe("play");
    }
    // A link is not pressed by Space: there it listens.
    expect(rowAction(key(" "), { tag: "A" }, { canPlay: true })).toBe("play");
  });

  it("reads the focused element", () => {
    expect(keyTarget(null)).toBeNull();
    expect(keyTarget(document.body)).toBeNull();
    const input = document.createElement("input");
    input.type = "radio";
    expect(keyTarget(input)).toEqual({ tag: "INPUT", type: "radio", editable: false, role: null });
    const div = document.createElement("div");
    div.setAttribute("role", "slider");
    expect(keyTarget(div)).toEqual({ tag: "DIV", type: "", editable: false, role: "slider" });
  });
});

describe("the keys of the check's cards", () => {
  it("swipes with the arrows and the digits, listens with Space and K, brings back with Backspace", () => {
    expect(cardAction(key("ArrowRight"), null)).toBe("right");
    expect(cardAction(key("1"), null)).toBe("right");
    expect(cardAction(key("ArrowLeft"), null)).toBe("wrong");
    expect(cardAction(key("2"), null)).toBe("wrong");
    expect(cardAction(key(" "), null)).toBe("play");
    expect(cardAction({ ...key("л"), code: "KeyK" }, null)).toBe("play");
    expect(cardAction(key("Backspace"), null)).toBe("undo");
    expect(cardAction(key("Enter"), null)).toBeNull();
  });

  it("does nothing while typing, in a dialog, with a modifier, or for a held key", () => {
    for (const k of ["ArrowRight", "2", "Backspace"]) {
      expect(cardAction(key(k), { tag: "TEXTAREA" }), k).toBeNull();
      expect(cardAction(key(k), null, { dialogOpen: true }), k).toBeNull();
      expect(cardAction(key(k, { ctrlKey: true }), null), k).toBeNull();
      expect(cardAction({ ...key(k), repeat: true }, null), `held ${k}`).toBeNull();
    }
    expect(cardAction(key(" "), { tag: "BUTTON" }), "Space presses a button").toBeNull();
  });
});
