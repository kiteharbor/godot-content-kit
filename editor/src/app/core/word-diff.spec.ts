import { MAX_PAIRS, wordDiff, type DiffPart } from "./word-diff";

/** The runs as text, the ones only this side has in [brackets]. */
const show = (parts: DiffPart[]) => parts.map((p) => (p.changed ? `[${p.text}]` : p.text)).join("");
const text = (parts: DiffPart[]) => parts.map((p) => p.text).join("");

describe("wordDiff", () => {
  it("marks nothing in two equal texts, and gives an empty text no runs", () => {
    const same = wordDiff("Жовте поле", "Жовте поле");
    expect(same.before).toEqual([{ text: "Жовте поле", changed: false }]);
    expect(same.after).toEqual(same.before);
    expect(wordDiff("", "")).toEqual({ before: [], after: [] });
  });

  it("marks the word taken out on the old side and the word put in on the new one", () => {
    const d = wordDiff("Прапор синій і білий", "Прапор блакитний і білий");
    expect(show(d.before)).toBe("Прапор [синій] і білий");
    expect(show(d.after)).toBe("Прапор [блакитний] і білий");
  });

  it("marks only the side that has more: words added, words removed", () => {
    const added = wordDiff("Дерево росте", "Дерево росте в полі");
    expect(show(added.before)).toBe("Дерево росте");
    expect(show(added.after)).toBe("Дерево росте [в полі]");
    const removed = wordDiff("Дуже великий пиріг", "великий пиріг");
    expect(show(removed.before)).toBe("[Дуже] великий пиріг");
    expect(show(removed.after)).toBe("великий пиріг");
  });

  it("joins neighbouring marked words with the space between them into one run", () => {
    const d = wordDiff("один два три чотири", "один сім вісім чотири");
    expect(d.before).toEqual([
      { text: "один ", changed: false },
      { text: "два три", changed: true },
      { text: " чотири", changed: false },
    ]);
    expect(show(d.after)).toBe("один [сім вісім] чотири");
  });

  it("takes a word with its punctuation, and keeps every space and line break of both texts", () => {
    const before = "Привіт,  світе!\nЯк справи?";
    const after = "Привіт, світе!\n\nЯк ти?";
    const d = wordDiff(before, after);
    expect(text(d.before)).toBe(before);
    expect(text(d.after)).toBe(after);
    expect(show(d.before)).toBe("Привіт,  світе!\nЯк [справи?]");
    expect(show(d.after)).toBe("Привіт, світе!\n\nЯк [ти?]");
    expect(show(wordDiff("слово", "слово,").after)).toBe("[слово,]");
  });

  it("marks the whole of the side that has text when the other is empty", () => {
    const d = wordDiff("", "Новий текст");
    expect(d.before).toEqual([]);
    expect(d.after).toEqual([{ text: "Новий текст", changed: true }]);
    expect(show(wordDiff("Був текст", "").before)).toBe("[Був текст]");
  });

  it("marks both texts whole when only their white space differs", () => {
    const d = wordDiff("два  слова", "два слова");
    expect(show(d.before)).toBe("[два  слова]");
    expect(show(d.after)).toBe("[два слова]");
  });

  it("finds a change in the middle of a long text by what the ends share", () => {
    const words = Array.from({ length: 4000 }, (_, i) => `слово${i}`);
    const changed = [...words];
    changed[2000] = "інше";
    const d = wordDiff(words.join(" "), changed.join(" "));
    expect(d.before.filter((p) => p.changed).map((p) => p.text)).toEqual(["слово2000"]);
    expect(d.after.filter((p) => p.changed).map((p) => p.text)).toEqual(["інше"]);
  });

  it("marks everything between the shared ends when two long texts are too different to compare", () => {
    const side = Math.ceil(Math.sqrt(MAX_PAIRS)) + 1;
    const a = Array.from({ length: side }, (_, i) => `а${i}`).join(" ");
    const b = Array.from({ length: side }, (_, i) => `б${i}`).join(" ");
    const d = wordDiff(`початок ${a} спільне кінець`, `початок ${b} спільне кінець`);
    expect(d.before).toEqual([
      { text: "початок ", changed: false },
      { text: a, changed: true },
      { text: " спільне кінець", changed: false },
    ]);
    expect(d.after[1]).toEqual({ text: b, changed: true });
  });
});
