import { AWAKE_IDLE_MS, AWAKE_LINGER_MS, HUM, Player } from "./player";

/** The one audio element the player makes, without a real one's sound. */
class FakeAudio extends EventTarget {
  static made: FakeAudio[] = [];
  /** The error name the next play() fails with, as a browser that wants a press first. */
  static refuse: string | null = null;
  preload = "";
  src = "";
  paused = true;
  currentTime = 0;
  duration = 2;
  readyState = 4;
  plays = 0;

  constructor() {
    super();
    FakeAudio.made.push(this);
  }

  play(): Promise<void> {
    this.plays++;
    if (FakeAudio.refuse) return Promise.reject(new DOMException("refused", FakeAudio.refuse));
    this.paused = false;
    this.dispatchEvent(new Event("play"));
    return Promise.resolve();
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.dispatchEvent(new Event("pause"));
  }

  load(): void {}

  removeAttribute(name: string): void {
    if (name === "src") this.src = "";
  }
}

const blob = () => new Blob(["RIFF"], { type: "audio/wav" });

describe("the page's audio player", () => {
  let urls = 0;
  const revoke = vi.fn();

  beforeEach(() => {
    FakeAudio.made = [];
    FakeAudio.refuse = null;
    urls = 0;
    revoke.mockReset();
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    Object.assign(URL, { createObjectURL: () => `blob:${++urls}`, revokeObjectURL: revoke });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("loads a take once, plays it and says so", async () => {
    const player = new Player();
    const load = vi.fn().mockResolvedValue(blob());
    expect(await player.play("a", load)).toBe("playing");
    expect(player.loaded()).toBe("a");
    expect(player.playing()).toBe(true);
    player.pause();
    expect(player.playing()).toBe(false);
    expect(await player.play("a", load)).toBe("playing");
    expect(load).toHaveBeenCalledTimes(1);
    expect(FakeAudio.made).toHaveLength(1);
  });

  it("lets the old file go when another take plays", async () => {
    const player = new Player();
    await player.play("a", () => Promise.resolve(blob()));
    await player.play("b", () => Promise.resolve(blob()));
    expect(player.loaded()).toBe("b");
    expect(revoke).toHaveBeenCalledWith("blob:1");
    expect(FakeAudio.made[0].src).toBe("blob:2");
  });

  it("never starts a slow load after a newer press", async () => {
    const player = new Player();
    let finish!: (b: Blob) => void;
    const slow = player.play("a", () => new Promise<Blob>((resolve) => (finish = resolve)));
    const fast = player.play("b", () => Promise.resolve(blob()));
    expect(await fast).toBe("playing");
    finish(blob());
    expect(await slow).toBe("superseded");
    expect(player.loaded()).toBe("b");
  });

  it("says when the browser wants a press first, and when the file cannot be read", async () => {
    const player = new Player();
    FakeAudio.refuse = "NotAllowedError";
    expect(await player.play("a", () => Promise.resolve(blob()))).toBe("blocked");
    FakeAudio.refuse = "NotSupportedError";
    expect(await player.play("a", () => Promise.resolve(blob()))).toBe("failed");
    FakeAudio.refuse = null;
    expect(await player.play("b", () => Promise.reject(new Error("404")))).toBe("failed");
  });

  it("stops only the take it is asked to", async () => {
    const player = new Player();
    await player.play("a", () => Promise.resolve(blob()));
    player.stop("b");
    expect(player.loaded()).toBe("a");
    player.stop("a");
    expect(player.loaded()).toBe("");
    expect(player.playing()).toBe(false);
    expect(revoke).toHaveBeenCalledWith("blob:1");
  });

  it("plays the next row's take once when a step armed it", () => {
    const player = new Player();
    player.arm("sun");
    expect(player.takeArmed("pie")).toBe(false);
    expect(player.takeArmed("sun")).toBe(false);
    player.arm("sun");
    expect(player.takeArmed("sun")).toBe(true);
    expect(player.takeArmed("sun")).toBe(false);
  });

  it("primes the element with a moment of silence once, inside the press", async () => {
    const player = new Player();
    player.prime();
    player.prime();
    await Promise.resolve();
    expect(FakeAudio.made).toHaveLength(1);
    expect(FakeAudio.made[0].plays).toBe(1);
    expect(player.playing()).toBe(false);
  });

  it("primes inside the press even over a take the browser kept from playing, letting that take go", async () => {
    const player = new Player();
    FakeAudio.refuse = "NotAllowedError";
    expect(await player.play("file:a.wav", async () => blob())).toBe("blocked");
    expect(player.loaded()).toBe("file:a.wav");
    FakeAudio.refuse = null;
    player.prime();
    await Promise.resolve();
    expect(FakeAudio.made[0].plays, "the blocked play, then the silence").toBe(2);
    expect(player.loaded()).toBe("");
    expect(await player.play("file:b.wav", async () => blob())).toBe("playing");
  });
});

/** A Web Audio context that only remembers what was asked of it. */
class FakeContext {
  static made: FakeContext[] = [];
  /** Whether new contexts start suspended, as a browser does before any press. */
  static startSuspended = false;
  /** createConstantSource() fails, as in a Safari before 14.1. */
  static noHum = false;
  state: "running" | "suspended" | "interrupted" | "closed" = FakeContext.startSuspended ? "suspended" : "running";
  readonly destination = {};
  hums: { offset: { value: number }; to: unknown; started: boolean }[] = [];
  resumes = 0;

  constructor() {
    FakeContext.made.push(this);
  }

  createConstantSource() {
    if (FakeContext.noHum) throw new TypeError("createConstantSource is not a function");
    const hum = {
      offset: { value: 1 },
      to: null as unknown,
      started: false,
      connect: (to: unknown) => (hum.to = to),
      start: () => (hum.started = true),
    };
    this.hums.push(hum);
    return hum;
  }

  resume(): Promise<void> {
    this.resumes++;
    this.state = "running";
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.state = "suspended";
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = "closed";
    return Promise.resolve();
  }
}

describe("the sound output kept awake between takes", () => {
  let hidden = false;

  beforeEach(() => {
    FakeAudio.made = [];
    FakeAudio.refuse = null;
    FakeContext.made = [];
    FakeContext.startSuspended = false;
    FakeContext.noHum = false;
    hidden = false;
    vi.useFakeTimers();
    vi.stubGlobal("Audio", FakeAudio);
    vi.stubGlobal("AudioContext", FakeContext);
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hidden ? "hidden" : "visible"));
    Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const turn = (to: "hidden" | "visible") => {
    hidden = to === "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  };

  it("plays a sound no one hears while a screen holds it, and lets it go a moment after the last one", () => {
    const player = new Player();
    const releaseCards = player.keepAwake();
    const releaseRow = player.keepAwake();
    expect(FakeContext.made, "one output for both screens").toHaveLength(1);
    const [context] = FakeContext.made;
    expect(context.hums).toHaveLength(1);
    expect(context.hums[0]).toMatchObject({ offset: { value: HUM }, to: context.destination, started: true });
    expect(HUM, "no silence, yet far below hearing").toBeGreaterThan(0);
    expect(HUM).toBeLessThan(1e-4);

    releaseCards();
    releaseCards();
    vi.advanceTimersByTime(AWAKE_LINGER_MS);
    expect(context.state, "the row still holds it, a release twice counts once").toBe("running");
    releaseRow();
    expect(context.state, "a moment more, for the screen that comes next").toBe("running");
    vi.advanceTimersByTime(AWAKE_LINGER_MS);
    expect(context.state).toBe("closed");
  });

  it("keeps the same output for the next screen when it comes within the moment", () => {
    const player = new Player();
    player.keepAwake()();
    vi.advanceTimersByTime(AWAKE_LINGER_MS / 2);
    const release = player.keepAwake();
    vi.advanceTimersByTime(AWAKE_LINGER_MS * 2);
    expect(FakeContext.made).toHaveLength(1);
    expect(FakeContext.made[0].state).toBe("running");
    release();
  });

  it("sleeps while the page is hidden and wakes when it shows again", () => {
    const player = new Player();
    const release = player.keepAwake();
    const [context] = FakeContext.made;
    turn("hidden");
    expect(context.state).toBe("suspended");
    turn("visible");
    expect(context.state).toBe("running");
    release();
    vi.advanceTimersByTime(AWAKE_LINGER_MS);
    turn("hidden");
    turn("visible");
    expect(FakeContext.made, "no screen holds it: nothing wakes").toHaveLength(1);
    expect(context.state).toBe("closed");
  });

  it("starts a held output that the browser kept waiting at the next press, key or take", async () => {
    FakeContext.startSuspended = true;
    const player = new Player();
    const release = player.keepAwake();
    const [context] = FakeContext.made;
    for (const press of [
      () => player.prime(),
      () => document.body.dispatchEvent(new Event("pointerup", { bubbles: true })),
      () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true })),
    ]) {
      context.state = "suspended";
      press();
      expect(context.state).toBe("running");
    }
    context.state = "interrupted";
    await player.play("a", async () => new Blob(["RIFF"]));
    expect(context.state, "Safari's state after the microphone").toBe("running");
    release();
    vi.advanceTimersByTime(AWAKE_LINGER_MS);
    context.state = "suspended";
    document.body.dispatchEvent(new Event("pointerup", { bubbles: true }));
    expect(context.state, "no screen holds it: a press wakes nothing").toBe("suspended");
  });

  it("sleeps after a long time with no press, key or take, and wakes at the next one", async () => {
    const player = new Player();
    const release = player.keepAwake();
    const [context] = FakeContext.made;
    vi.advanceTimersByTime(AWAKE_IDLE_MS - 1000);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    vi.advanceTimersByTime(AWAKE_IDLE_MS - 1000);
    expect(context.state, "a key, a note being typed, counts").toBe("running");
    await player.play("a", async () => new Blob(["RIFF"]));
    vi.advanceTimersByTime(AWAKE_IDLE_MS * 2);
    expect(context.state, "a take that plays counts").toBe("running");
    player.pause();
    vi.advanceTimersByTime(AWAKE_IDLE_MS);
    expect(context.state).toBe("suspended");
    document.dispatchEvent(new Event("pointerup"));
    expect(context.state).toBe("running");
    expect(FakeContext.made).toHaveLength(1);
    release();
  });

  it("makes no output when no screen holds it, and plays takes when the browser has no Web Audio", async () => {
    const player = new Player();
    player.prime();
    await player.play("a", async () => new Blob(["RIFF"]));
    expect(FakeContext.made).toHaveLength(0);

    let tries = 0;
    vi.stubGlobal(
      "AudioContext",
      class {
        constructor() {
          tries++;
          throw new Error("no Web Audio");
        }
      },
    );
    const release = player.keepAwake();
    expect(await player.play("b", async () => new Blob(["RIFF"]))).toBe("playing");
    player.prime();
    expect(tries, "tried once").toBe(1);
    release();
  });

  it("closes a context it cannot make a sound with, and tries no more", async () => {
    FakeContext.noHum = true;
    const player = new Player();
    const release = player.keepAwake();
    player.prime();
    expect(await player.play("a", async () => new Blob(["RIFF"]))).toBe("playing");
    expect(FakeContext.made).toHaveLength(1);
    expect(FakeContext.made[0].state).toBe("closed");
    release();
  });
});
