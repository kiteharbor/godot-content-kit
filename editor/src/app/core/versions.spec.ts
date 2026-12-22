import { ALL, chooseVersion, chosenVersion, fieldShows, rowVersion, shows } from "./versions";

const VERSIONS = [
  { id: "1", title: "Версія 1: рівні 1–10" },
  { id: "2", title: "Версія 2: рівні 11–20" },
  { id: "3", title: "Версія 3: рівні 21–30" },
];

describe("game versions", () => {
  afterEach(() => localStorage.clear());

  it("shows a version's own things and those of the versions before it", () => {
    expect(shows(VERSIONS, "1", undefined)).toBe(true);
    expect(shows(VERSIONS, "1", "1")).toBe(true);
    expect(shows(VERSIONS, "1", "2")).toBe(false);
    expect(shows(VERSIONS, "2", "1")).toBe(true);
    expect(shows(VERSIONS, "2", "3")).toBe(false);
    expect(shows(VERSIONS, "3", "3")).toBe(true);
  });

  it("hides nothing with every version, with no versions, or with a version the game does not list", () => {
    expect(shows(VERSIONS, ALL, "3")).toBe(true);
    expect(shows(undefined, "1", "3")).toBe(true);
    expect(shows(VERSIONS, "9", "3")).toBe(true);
    expect(shows(VERSIONS, "1", "unknown")).toBe(true);
  });

  it("gives a row the version of the first rule that matches, else the table's", () => {
    const c = {
      version: "1",
      row_versions: [
        { column: "where", match: "11[-–](20|30)", version: "2" },
        { column: "where", match: "21[-–]30", version: "3" },
      ],
    };
    expect(rowVersion(c, { where: "Головний екран" })).toBe("1");
    expect(rowVersion(c, { where: "«Режим А» (рівні 11-20)" })).toBe("2");
    expect(rowVersion(c, { where: "«Режим Б» (рівні 11–20 і 21–30)" })).toBe("2");
    expect(rowVersion(c, { where: "«Режим В» (рівні 21-30)" })).toBe("3");
    expect(rowVersion({}, { where: "(рівні 21-30)" })).toBeUndefined();
    expect(rowVersion({ version: "2" }, {})).toBe("2");
  });

  it("hides a field of a later version", () => {
    expect(fieldShows(VERSIONS, "1", { version: "2" })).toBe(false);
    expect(fieldShows(VERSIONS, "2", { version: "2" })).toBe(true);
    expect(fieldShows(VERSIONS, "1", {})).toBe(true);
  });

  it("keeps the choice per game on this device", () => {
    const game = { game: "g", versions: VERSIONS };
    expect(chosenVersion(game)).toBe(ALL);
    chooseVersion("g", "1");
    expect(chosenVersion(game)).toBe("1");
    expect(localStorage.getItem("ce.version.g")).toBe("1");
    expect(chosenVersion({ game: "other", versions: VERSIONS })).toBe(ALL);
    expect(chosenVersion({ game: "g", versions: [] })).toBe(ALL);
    chooseVersion("g", ALL);
    expect(chosenVersion(game)).toBe(ALL);
    expect(localStorage.getItem("ce.version.g")).toBeNull();
  });
});
