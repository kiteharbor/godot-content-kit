import { addProgress, lineState, nextToRecord, percent, progressOf, recordingAssets } from "./recording-state";

const TTS = { stand_in: { folder: "assets/voice/tts", title: "TTS-голос" } };
const ASSETS = {
  hello: "assets/voice/hello.wav",
  bye: "assets/voice/tts/bye.ogg",
  sun: "assets/voice/tts/sun.ogg",
  ttsx: "assets/voice/ttsx/ttsx.wav",
};
const rows = (...keys: string[]) => keys.map((key) => ({ key, values: {} }));

describe("a line's recording state", () => {
  it("is missing without a registry entry, a stand-in inside its folder, recorded otherwise", () => {
    expect(lineState(TTS, ASSETS, "hello")).toBe("recorded");
    expect(lineState(TTS, ASSETS, "bye")).toBe("stand_in");
    expect(lineState(TTS, ASSETS, "pie")).toBe("missing");
    expect(lineState(TTS, ASSETS, "ttsx")).toBe("recorded");
    expect(lineState(TTS, ASSETS, "toString")).toBe("missing");
  });

  it("without a stand-in folder every file is a recording, as before", () => {
    expect(lineState({}, ASSETS, "bye")).toBe("recorded");
    expect(progressOf({}, ASSETS, rows("hello", "bye", "pie"))).toEqual({
      total: 3,
      recorded: 2,
      standIn: 0,
      missing: 1,
    });
  });

  it("reads the recording's own registry from the table", () => {
    expect(recordingAssets({ registries: { "data/assets.json": ASSETS } }, { registry: "data/assets.json" })).toBe(
      ASSETS,
    );
    expect(recordingAssets({ registries: {} }, { registry: "data/assets.json" })).toEqual({});
  });
});

describe("the recording's progress", () => {
  it("counts recorded lines, stand-ins and missing ones", () => {
    expect(progressOf(TTS, ASSETS, rows("hello", "bye", "sun", "pie"))).toEqual({
      total: 4,
      recorded: 1,
      standIn: 2,
      missing: 1,
    });
    expect(progressOf(TTS, ASSETS, [])).toEqual({ total: 0, recorded: 0, standIn: 0, missing: 0 });
  });

  it("adds the tables up for the whole game", () => {
    const a = { total: 4, recorded: 1, standIn: 2, missing: 1 };
    expect(addProgress([a, { total: 10, recorded: 5, standIn: 5, missing: 0 }])).toEqual({
      total: 14,
      recorded: 6,
      standIn: 7,
      missing: 1,
    });
    expect(addProgress([])).toEqual({ total: 0, recorded: 0, standIn: 0, missing: 0 });
  });

  it("shows a share rounded down, so a line left never reads as done", () => {
    expect(percent(999, 1000)).toBe(99);
    expect(percent(1000, 1000)).toBe(100);
    expect(percent(1, 3)).toBe(33);
    expect(percent(0, 0)).toBe(0);
  });
});

describe("the next line to record", () => {
  const lines = rows("hello", "bye", "ttsx", "sun", "pie");

  it("is the first without a person's recording: a stand-in or a missing one", () => {
    expect(nextToRecord(TTS, ASSETS, lines)).toBe("bye");
    expect(nextToRecord({}, ASSETS, lines)).toBe("pie");
  });

  it("comes after the open line, round the end, never the open line itself", () => {
    expect(nextToRecord(TTS, ASSETS, lines, "bye")).toBe("sun");
    expect(nextToRecord(TTS, ASSETS, lines, "pie")).toBe("bye");
    expect(nextToRecord(TTS, ASSETS, rows("hello", "bye"), "bye")).toBeNull();
    expect(nextToRecord(TTS, ASSETS, lines, "gone")).toBe("bye");
  });

  it("is none when every line is recorded", () => {
    expect(nextToRecord(TTS, ASSETS, rows("hello", "ttsx"))).toBeNull();
    expect(nextToRecord(TTS, ASSETS, [])).toBeNull();
  });
});
