import { checkable, checkProgress, checksStandIns, checkState, nextToCheck, waitsForCheck } from "./review-state";

const CHECKED = {
  stand_in: {
    folder: "assets/voice/tts",
    title: "TTS-голос",
    review: { file: "voice-review/review.csv", folder: "voice-review" },
  },
};
const UNCHECKED = { stand_in: { folder: "assets/voice/tts", title: "TTS-голос" } };
const ASSETS = {
  hello: "assets/voice/hello.wav",
  bye: "assets/voice/tts/bye.ogg",
  sun: "assets/voice/tts/sun.ogg",
  moon: "assets/voice/tts/moon.ogg",
  star: "assets/voice/tts/star.ogg",
};
const rows = (...keys: string[]) => keys.map((key) => ({ key, values: {} }));
const review = (verdict: string) => ({ verdict, note: "", reference: "", reply: "" });
const REVIEWS = { bye: review("ok"), sun: review("wrong"), moon: review("remade"), hello: review("wrong") };

describe("a line's check", () => {
  it("reads the verdict, anything else as not checked", () => {
    expect(checkState(review("ok"))).toBe("ok");
    expect(checkState(review("wrong"))).toBe("wrong");
    expect(checkState(review("remade"))).toBe("remade");
    expect(checkState(review(""))).toBe("unchecked");
    expect(checkState(review("maybe"))).toBe("unchecked");
    expect(checkState(null)).toBe("unchecked");
    expect(checkState(undefined)).toBe("unchecked");
  });

  it("waits for the ear when never checked or made again", () => {
    expect(["unchecked", "ok", "wrong", "remade"].map((s) => waitsForCheck(s as never))).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it("exists only where the table checks its stand-ins, and only for a line that plays one", () => {
    expect(checksStandIns(CHECKED)).toBe(true);
    expect(checksStandIns(UNCHECKED)).toBe(false);
    expect(checksStandIns(null)).toBe(false);
    expect(checkable(CHECKED, ASSETS, "bye")).toBe(true);
    expect(checkable(CHECKED, ASSETS, "hello")).toBe(false);
    expect(checkable(CHECKED, ASSETS, "pie")).toBe(false);
    expect(checkable(UNCHECKED, ASSETS, "bye")).toBe(false);
  });
});

describe("the check's progress and the next line", () => {
  it("counts only lines that play a stand-in now", () => {
    expect(checkProgress(CHECKED, ASSETS, rows("hello", "bye", "sun", "moon", "star", "pie"), REVIEWS)).toEqual({
      total: 4,
      unchecked: 1,
      ok: 1,
      wrong: 1,
      remade: 1,
    });
    expect(checkProgress(UNCHECKED, ASSETS, rows("bye"), REVIEWS)).toEqual({
      total: 0,
      unchecked: 0,
      ok: 0,
      wrong: 0,
      remade: 0,
    });
  });

  it("goes to the next line not checked or made again, round the end, never the same", () => {
    const all = rows("hello", "bye", "sun", "moon", "star");
    expect(nextToCheck(CHECKED, ASSETS, all, REVIEWS)).toBe("moon");
    expect(nextToCheck(CHECKED, ASSETS, all, REVIEWS, "moon")).toBe("star");
    expect(nextToCheck(CHECKED, ASSETS, all, REVIEWS, "star"), "round the end").toBe("moon");
    expect(nextToCheck(CHECKED, ASSETS, rows("bye", "moon"), REVIEWS, "moon")).toBeNull();
    expect(nextToCheck(CHECKED, ASSETS, all, { ...REVIEWS, moon: review("ok"), star: review("ok") })).toBeNull();
    expect(nextToCheck(UNCHECKED, ASSETS, all, {})).toBeNull();
  });
});
