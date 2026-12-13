import { Injectable, signal } from "@angular/core";
import { encodeWav } from "../audio/audio";

/** How a press of "Слухати" ended. */
export type Played = "playing" | "blocked" | "failed" | "superseded";

/**
 * What keepAwake() plays: a steady level of 2^-14 (-84 dBFS), which no ear hears (it does not
 * move) and no meter of a tab counts as sound, yet is no silence: a browser and a phone let an
 * output that plays only zeros fall asleep, even a 16-bit one, where this is two steps.
 */
export const HUM = 2 ** -14;
/** How long the output stays awake after the last screen let it go, in ms. */
export const AWAKE_LINGER_MS = 2000;
/**
 * After this long with no press, key or take the held output sleeps until the next one, in ms: a
 * page left open on a laptop lets the computer sleep, a phone saves its battery. Longer than a
 * note typed or a sample recorded, whose keys and presses count anyway.
 */
export const AWAKE_IDLE_MS = 3 * 60_000;

/**
 * The page's one audio player for takes. One element for the whole page, not one per line: a
 * phone (Safari above all) lets a page play sound only from a press, and an element that has
 * played once from a press may play again later without one. So the press on "next" primes it,
 * and the next line's take starts by itself when autoplay is on (core/autoplay.ts).
 */
@Injectable({ providedIn: "root" })
export class Player {
  /** What is loaded: an id the caller chose, such as "file:assets/voice/a.wav"; "" for nothing. */
  readonly loaded = signal("");
  readonly playing = signal(false);
  /** How far it has played, 0 to 1. */
  readonly progress = signal(0);

  private element: HTMLAudioElement | null = null;
  private url = "";
  private frame = 0;
  /** Counts the calls of play(), so a slow load never starts after a newer press. */
  private turn = 0;
  /** The row whose take plays as soon as its page is up, armed by a step with autoplay on. */
  private armedFor: string | null = null;
  private primed = false;
  /** How many screens hold the output awake (keepAwake), and the context that does it. */
  private holds = 0;
  private awake: AudioContext | null = null;
  /** The browser has no Web Audio to keep the output awake with: no more tries. */
  private noWebAudio = false;
  private asleep: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private readonly onVisibility = () => {
    if (document.visibilityState !== "hidden") return this.wake();
    clearTimeout(this.idle);
    void this.awake?.suspend().catch(() => {});
  };
  /** Any press or key while the output is held: inside it Safari lets the context start. */
  private readonly onPress = () => this.wake();

  private audio(): HTMLAudioElement {
    if (this.element) return this.element;
    const a = new Audio();
    a.preload = "auto";
    const follow = () => {
      this.progress.set(a.duration ? a.currentTime / a.duration : 0);
      cancelAnimationFrame(this.frame);
      if (!a.paused) this.frame = requestAnimationFrame(follow);
    };
    a.addEventListener("play", () => {
      if (!this.loaded()) return;
      this.playing.set(true);
      follow();
    });
    a.addEventListener("pause", () => {
      this.playing.set(false);
      if (this.loaded()) follow();
    });
    a.addEventListener("ended", () => {
      this.playing.set(false);
      this.progress.set(0);
    });
    this.element = a;
    return a;
  }

  /**
   * Plays `id`, loading it with `load` when something else is loaded, from `at` (0 to 1) when
   * given, else from where it stopped. "blocked": the browser wants a press first.
   */
  async play(id: string, load: () => Promise<Blob>, at = -1): Promise<Played> {
    const turn = ++this.turn;
    this.wake();
    const a = this.audio();
    if (this.loaded() !== id) {
      this.unload();
      let blob: Blob;
      try {
        blob = await load();
      } catch {
        return turn === this.turn ? "failed" : "superseded";
      }
      if (turn !== this.turn) return "superseded";
      this.url = URL.createObjectURL(blob);
      this.loaded.set(id);
      a.src = this.url;
    }
    if (at >= 0) {
      const seek = () => {
        if (a.duration) a.currentTime = at * a.duration;
      };
      if (a.readyState >= 1) seek();
      else a.addEventListener("loadedmetadata", seek, { once: true });
    }
    try {
      await a.play();
      this.primed = true;
      return "playing";
    } catch (err) {
      if (turn !== this.turn) return "superseded";
      return (err as DOMException)?.name === "NotAllowedError" ? "blocked" : "failed";
    }
  }

  pause(): void {
    this.element?.pause();
  }

  /** Stops `id` when it is what is loaded (any when not given), and lets its file go. */
  stop(id?: string): void {
    if (id !== undefined && this.loaded() !== id) return;
    this.turn++;
    this.unload();
  }

  private unload(): void {
    const a = this.element;
    if (a) {
      a.pause();
      a.removeAttribute("src");
      a.load();
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = "";
    this.loaded.set("");
    this.playing.set(false);
    this.progress.set(0);
    cancelAnimationFrame(this.frame);
  }

  /**
   * Call inside a press that leads to a take playing later on its own: plays a moment of silence
   * once, which is what lets a phone play the next take without another press.
   */
  prime(): void {
    // A press is where Safari lets the output that keepAwake() holds start, or start again.
    this.wake();
    if (this.primed) return;
    this.primed = true;
    const a = this.audio();
    // A take loaded and never played: the browser kept it from playing without a press (a page
    // opened by its address). Only a play inside this press unlocks the element, and the press
    // leads to another take anyway, so that one goes.
    if (this.loaded()) this.stop();
    const silence = URL.createObjectURL(new Blob([encodeWav(new Float32Array(240), 24000)], { type: "audio/wav" }));
    a.src = silence;
    a.play()
      .then(
        () => a.pause(),
        () => (this.primed = false),
      )
      .finally(() => {
        if (!this.loaded()) {
          a.removeAttribute("src");
          a.load();
        }
        URL.revokeObjectURL(silence);
      });
  }

  /**
   * Keeps the sound output awake until the returned release is called, for a screen where one take
   * follows another: a sound no one hears (HUM) plays through Web Audio meanwhile. After some
   * seconds of silence a phone lets its output sleep (Chrome's stream after about ten, Android's
   * soon after), and waking it, through Bluetooth headphones above all, swallows the first part of
   * the next take, often a whole second: a note typed or a sample recorded on a line takes longer
   * than that. The output sleeps while the page is hidden and after AWAKE_IDLE_MS with no press,
   * key or take; the next one wakes it. Several screens may hold it at once.
   */
  keepAwake(): () => void {
    clearTimeout(this.asleep);
    if (this.holds++ === 0) this.listen(true);
    this.wake();
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--this.holds > 0) return;
      this.listen(false);
      // A moment later: a screen that gives way to the next (the row page's next line) holds the
      // same output on, rather than a new one that a phone may keep from starting.
      clearTimeout(this.asleep);
      this.asleep = setTimeout(() => {
        if (this.holds) return;
        clearTimeout(this.idle);
        const context = this.awake;
        this.awake = null;
        void context?.close().catch(() => {});
      }, AWAKE_LINGER_MS);
    };
  }

  private listen(on: boolean): void {
    const method = on ? "addEventListener" : "removeEventListener";
    document[method]("visibilitychange", this.onVisibility);
    // pointerup and keydown are presses that let a page start sound, Safari's included.
    document[method]("pointerup", this.onPress, true);
    document[method]("keydown", this.onPress, true);
  }

  /**
   * Starts, or starts again, the output keepAwake() holds, and counts the idle time from now;
   * nothing when no screen holds it or the page is hidden.
   */
  private wake(): void {
    if (!this.holds || this.noWebAudio || document.visibilityState === "hidden") return;
    if (!this.awake || this.awake.state === "closed") {
      let context: AudioContext | null = null;
      try {
        context = new AudioContext();
        const hum = context.createConstantSource();
        hum.offset.value = HUM;
        hum.connect(context.destination);
        hum.start();
      } catch {
        // No Web Audio, or an old one: the takes play as before, their start perhaps cut after a
        // long pause.
        void context?.close().catch(() => {});
        this.noWebAudio = true;
        this.awake = null;
        return;
      }
      this.awake = context;
    }
    // "suspended", or Safari's "interrupted" after the microphone or a call.
    if (this.awake.state !== "running") void this.awake.resume().catch(() => {});
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.rest(), AWAKE_IDLE_MS);
  }

  /** No press, key or take for AWAKE_IDLE_MS: the output sleeps until the next one wakes it. */
  private rest(): void {
    if (this.playing()) {
      this.idle = setTimeout(() => this.rest(), AWAKE_IDLE_MS);
      return;
    }
    void this.awake?.suspend().catch(() => {});
  }

  /** The take of row `key` plays as soon as that row's page is up. */
  arm(key: string): void {
    this.armedFor = key;
  }

  /** Whether row `key` was armed; disarms it either way, so it plays once. */
  takeArmed(key: string): boolean {
    const armed = this.armedFor === key;
    this.armedFor = null;
    return armed;
  }
}
