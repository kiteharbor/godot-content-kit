import type { Table } from "../core/models";
import { fileName, formatBytes, svgSize, tablePictures } from "./pictures";

/** A quiz table: a right picture and a wrong one per row, and a sound that is not a picture. */
function quiz(): Table {
  const edits = { branch: "content/edits", exists: false, pending: false, pr: null };
  const asset = (column: string, title: string, accept: string[]) => ({
    column,
    title,
    type: "asset" as const,
    registry: "data/assets.json",
    folder: "assets/quiz",
    accept,
  });
  return {
    collection: {
      id: "quiz",
      title: "Вікторина",
      file: "data/quiz.csv",
      format: "csv",
      key: "id",
      label: "question",
      canAdd: true,
      canDelete: true,
      fields: [
        { column: "id", title: "Код", type: "id" },
        { column: "question", title: "Питання", type: "text" },
        asset("answer", "Правильна картинка", ["svg", "png"]),
        asset("wrong", "Неправильна картинка", ["svg", "png"]),
        asset("sound", "Звук", ["ogg"]),
      ],
    },
    ref: "a".repeat(40),
    source: "main",
    columns: ["id", "question", "answer", "wrong", "sound"],
    rows: [
      {
        key: "flag",
        values: { id: "flag", question: "Де прапор?", answer: "quiz_flag", wrong: "quiz_sun", sound: "sfx_flag" },
      },
      { key: "pie", values: { id: "pie", question: "", answer: "missing_id", wrong: "quiz_pie", sound: "" } },
    ],
    registries: {
      "data/assets.json": {
        quiz_flag: "assets/quiz/flag.svg",
        quiz_sun: "assets/quiz/sun.png",
        quiz_pie: "assets/quiz/pie.webp",
        sfx_flag: "assets/quiz/flag.ogg",
      },
    },
    edits,
  };
}

describe("the pictures of a table", () => {
  it("lists them row by row and field by field, the order the arrows follow", () => {
    const t = quiz();
    expect(tablePictures(t, t.rows).map((p) => `${p.rowKey}.${p.column} ${p.path}`)).toEqual([
      "flag.answer assets/quiz/flag.svg",
      "flag.wrong assets/quiz/sun.png",
      "pie.wrong assets/quiz/pie.webp",
    ]);
  });

  it("names each by its row's label, or its key when the label is empty, and its field", () => {
    const t = quiz();
    const [first, , last] = tablePictures(t, t.rows);
    expect(first).toEqual({
      path: "assets/quiz/flag.svg",
      assetId: "quiz_flag",
      rowKey: "flag",
      column: "answer",
      title: "Де прапор?",
      field: "Правильна картинка",
    });
    expect(last.title).toBe("pie");
  });

  it("takes the open row as the form has it, unsaved IDs included", () => {
    const t = quiz();
    const pictures = tablePictures(t, t.rows, { key: "pie", values: { ...t.rows[1].values, answer: " quiz_flag " } });
    expect(pictures.filter((p) => p.rowKey === "pie").map((p) => `${p.assetId} ${p.path}`)).toEqual([
      "quiz_flag assets/quiz/flag.svg",
      "quiz_pie assets/quiz/pie.webp",
    ]);
  });

  it("follows only the rows given, as the list shows them", () => {
    const t = quiz();
    expect(tablePictures(t, [t.rows[1]]).map((p) => p.rowKey)).toEqual(["pie"]);
  });
});

describe("what the viewer says about a file", () => {
  it("reads an SVG's size from its width and height, else from its viewBox", () => {
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480px" viewBox="0 0 10 10"/>')).toEqual(
      { w: 640, h: 480 },
    );
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0, 0, 1024 768"/>')).toEqual({
      w: 1024,
      h: 768,
    });
    expect(
      svgSize('<svg xmlns="http://www.w3.org/2000/svg" width="20mm" height="10mm" viewBox="0 0 200 100"/>'),
    ).toEqual({ w: 200, h: 100 });
  });

  it("says nothing of an SVG with no size at all or of a file that is not one", () => {
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>')).toBeNull();
    expect(svgSize("<html></html>")).toBeNull();
  });

  it("writes sizes in bytes, kilobytes and megabytes, the Ukrainian way", () => {
    expect([820, 34 * 1024 + 300, 1.25 * 1024 * 1024].map(formatBytes)).toEqual(["820 Б", "34 КБ", "1,3 МБ"]);
    expect(formatBytes(1024 * 1024 - 100)).toBe("1,0 МБ");
  });

  it("names the file by the end of its path", () => {
    expect(fileName("assets/quiz/flag.svg")).toBe("flag.svg");
  });
});
