import { AGING_MINUTES, clock, freshness, freshNote, minutesSince, movedSince, OLD_MINUTES } from "./freshness";
import { setLang } from "./i18n";

const MIN = 60_000;
/** A table read at noon by this device's clock. */
const READ = new Date(2026, 10, 11, 12, 0, 0).getTime();
const EDITS = { branch: "content/edits", exists: true, pending: true, pr: null };
const NONE = { ...EDITS, exists: false, pending: false };
const A = "a".repeat(40);
const B = "b".repeat(40);

describe("how old a table is", () => {
  it("counts whole minutes, and none when the clock went back", () => {
    expect(minutesSince(READ, READ)).toBe(0);
    expect(minutesSince(READ, READ + 59_999)).toBe(0);
    expect(minutesSince(READ, READ + 7 * MIN + 30_000)).toBe(7);
    expect(minutesSince(READ, READ - 5 * MIN)).toBe(0);
  });

  it("is fresh under 5 minutes, aging from 5 and old from 10", () => {
    expect([AGING_MINUTES, OLD_MINUTES]).toEqual([5, 10]);
    expect([0, 4, 5, 9, 10, 300].map(freshness)).toEqual(["fresh", "fresh", "aging", "aging", "old", "old"]);
  });
});

describe("the note about a table's freshness", () => {
  afterEach(() => setLang("uk"));

  it("says quietly when a fresh table was read", () => {
    expect(clock(READ)).toBe("12:00");
    expect(freshNote(READ, READ + 4 * MIN + 59_000, false)).toEqual({
      text: "Дані завантажено о 12:00.",
      highlighted: false,
      urgent: false,
    });
  });

  it("stands out from 5 minutes on, with the minutes, and asks to reload before editing", () => {
    expect(freshNote(READ, READ + 5 * MIN, false)).toEqual({
      text: "Дані завантажено о 12:00, це 5 хв тому. Перед правками оновіть: хтось міг уже щось змінити.",
      highlighted: true,
      urgent: false,
    });
    expect(freshNote(READ, READ + 9 * MIN + 59_000, false).urgent).toBe(false);
  });

  it("makes the reload urgent from 10 minutes on, and counts hours after an hour", () => {
    const ten = freshNote(READ, READ + 10 * MIN, false);
    expect(ten).toEqual({
      text: "Дані завантажено о 12:00, це 10 хв тому. Перед правками оновіть: хтось міг уже щось змінити.",
      highlighted: true,
      urgent: true,
    });
    expect(freshNote(READ, READ + 59 * MIN, false).text).toContain("це 59 хв тому");
    expect(freshNote(READ, READ + 150 * MIN, false).text).toBe(
      "Дані завантажено о 12:00, це понад 2 год тому. Перед правками оновіть: хтось міг уже щось змінити.",
    );
  });

  it("says at once that someone saved, however fresh the table is", () => {
    expect(freshNote(READ, READ + MIN, true)).toEqual({
      text: "Після 12:00 хтось зберіг зміни. Оновіть, перш ніж правити.",
      highlighted: true,
      urgent: true,
    });
  });

  it("speaks English when the page does", () => {
    setLang("en");
    expect(freshNote(READ, READ, false).text).toBe("Data loaded at 12:00.");
    expect(freshNote(READ, READ + 6 * MIN, false).text).toBe(
      "Data loaded at 12:00, 6 min ago. Reload before you edit: someone may have changed something already.",
    );
    expect(freshNote(READ, READ, true).text).toBe("Someone saved changes after 12:00. Reload before you edit.");
  });
});

describe("movedSince", () => {
  const table = { ref: A, source: "content/edits", edits: EDITS };

  it("finds a newer commit while edits wait, unless this page made it", () => {
    expect(movedSince(table, { ref: A, edits: EDITS })).toBe(false);
    expect(movedSince(table, { ref: B, edits: EDITS })).toBe(true);
    expect(movedSince(table, { ref: B, edits: EDITS }, (ref) => ref === B)).toBe(false);
  });

  it("finds that the edits a table came from were published", () => {
    expect(movedSince(table, { ref: B, edits: NONE })).toBe(true);
  });

  it("leaves a table read from the game alone while nothing waits, whatever the game's newest commit", () => {
    expect(movedSince({ ref: A, source: "main", edits: NONE }, { ref: B, edits: NONE })).toBe(false);
    expect(movedSince({ ref: A, source: "main", edits: NONE }, { ref: B, edits: EDITS })).toBe(true);
  });
});
