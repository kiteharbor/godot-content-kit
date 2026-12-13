import { Injectable, signal } from "@angular/core";
import { mixToMono, waveform } from "../audio/audio";
import { BARS, decode } from "./take";

/** A saved recording's waveform, or why there is none yet. */
export type Wave = { loading: true } | { failed: true } | { peaks: Float32Array; duration: number };

/** Waveforms of the game's saved recordings by path, so each file is decoded once per page. */
@Injectable({ providedIn: "root" })
export class Waveforms {
  private readonly waves = new Map<string, Wave>();
  /** Files that did not come (the network), unlike those that came and did not decode: tried again. */
  private readonly missed = new Set<string>();
  /** Changes whenever a waveform arrives or is forgotten. */
  readonly version = signal(0);

  get(path: string): Wave | undefined {
    this.version();
    return this.waves.get(path);
  }

  set(path: string, wave: Wave): void {
    this.waves.set(path, wave);
    this.version.update((n) => n + 1);
  }

  /**
   * Decodes the file at `path` for its waveform, once per page: `fetch` gets its bytes. A file that
   * did not come is fetched again on the next call.
   */
  load(path: string, fetch: () => Promise<Blob>): void {
    if (this.waves.has(path) && !this.missed.has(path)) return;
    this.missed.delete(path);
    this.set(path, { loading: true });
    void (async () => {
      let bytes: ArrayBuffer;
      try {
        bytes = await (await fetch()).arrayBuffer();
      } catch {
        this.missed.add(path);
        this.set(path, { failed: true });
        return;
      }
      try {
        const d = await decode(bytes);
        this.set(path, { peaks: waveform(mixToMono(d.channels), BARS), duration: d.duration });
      } catch {
        this.set(path, { failed: true });
      }
    })();
  }

  /** The file was replaced: decode it again next time. */
  forget(path: string): void {
    this.waves.delete(path);
    this.version.update((n) => n + 1);
  }
}
