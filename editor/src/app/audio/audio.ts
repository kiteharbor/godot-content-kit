// Voice takes, prepared in the browser before upload: mono mix, the silence at both ends trimmed,
// loudness evened out, resampled and written as a 16-bit PCM WAV, which Godot plays as it is.
// Pure functions on Float32Array samples with no DOM, so the tests run them on synthetic signals.

import { decimal, t } from "../core/i18n";

/** Loudness the spoken part is brought to, in dB (an RMS approximation of LUFS). */
export const TARGET_LOUDNESS = -16;
/** The highest sample after normalising, in dBFS. */
export const PEAK_LIMIT = -1;
/** A take whose spoken part is quieter than this before normalising gets a "too quiet" hint. */
export const QUIET_BELOW = -38;
/** A take with no 10 ms frame louder than this is silence. */
export const SILENCE_BELOW = -60;

/** Linear amplitude to dB (floor at -240 dB, so silence stays a number). */
export const toDb = (x: number): number => 20 * Math.log10(Math.max(x, 1e-12));
/** dB to linear amplitude. */
export const fromDb = (db: number): number => 10 ** (db / 20);
const powerDb = (p: number): number => 10 * Math.log10(Math.max(p, 1e-24));

/** The average of the channels (an AudioBuffer's getChannelData for each), as one channel. */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i];
  if (channels.length > 1) for (let i = 0; i < n; i++) out[i] /= channels.length;
  return out;
}

/** The samples with their mean (a DC offset some microphones add) taken out. */
export function removeDc(samples: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i];
  const mean = samples.length ? sum / samples.length : 0;
  return samples.map((x) => x - mean);
}

/** The largest absolute sample. */
export function peakOf(samples: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  return peak;
}

/** RMS level of each frame of `size` samples, in dB. */
function frameLevels(samples: Float32Array, size: number): Float64Array {
  const count = Math.ceil(samples.length / size);
  const out = new Float64Array(count);
  for (let f = 0; f < count; f++) {
    const end = Math.min(samples.length, (f + 1) * size);
    let sum = 0;
    for (let i = f * size; i < end; i++) sum += samples[i] * samples[i];
    out[f] = powerDb(sum / Math.max(1, end - f * size));
  }
  return out;
}

/**
 * Where the speech is: from the first to the last stretch of sound, with a short pad on both
 * sides. Sound is a run of 10 ms frames above a threshold that adapts to the take: 10 dB over the
 * noise floor (the quietest tenth of the frames), but never more than 40 dB under the loudest
 * frame and always at least 15 dB under it. A run must last `minSound` seconds, so the click of
 * the Record or Stop button is not taken for speech. Returns sample indexes, end exclusive; equal
 * when it is silence. `pad` and `minSound` are in seconds.
 */
export function findSpeech(
  samples: Float32Array,
  sampleRate: number,
  { pad = 0.15, minSound = 0.04 }: { pad?: number; minSound?: number } = {},
): { start: number; end: number } {
  const size = Math.max(1, Math.round(sampleRate * 0.01));
  const levels = frameLevels(samples, size);
  if (levels.length === 0) return { start: 0, end: 0 };
  // Not Math.max(...levels): a long file has more frames than a call takes arguments.
  const loudest = levels.reduce((a, b) => Math.max(a, b), -Infinity);
  if (loudest < SILENCE_BELOW) return { start: 0, end: 0 };
  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.1)];
  const threshold = Math.min(Math.max(floor + 10, loudest - 40), loudest - 15);
  const run = Math.max(1, Math.round(minSound / 0.01));
  const loud = (f: number) => levels[f] > threshold;
  /** First frame of the first run of `run` loud frames, scanning in `step` direction. */
  const scan = (from: number, step: number) => {
    let count = 0;
    for (let f = from; f >= 0 && f < levels.length; f += step) {
      count = loud(f) ? count + 1 : 0;
      if (count >= run) return f - step * (run - 1);
    }
    return -1;
  };
  const first = scan(0, 1);
  // Only clicks and other short sounds: nothing was said.
  if (first < 0) return { start: 0, end: 0 };
  const last = scan(levels.length - 1, -1);
  const padding = Math.round(pad * sampleRate);
  return {
    start: Math.max(0, first * size - padding),
    end: Math.min(samples.length, (last + 1) * size + padding),
  };
}

/**
 * Loudness of a take: an RMS approximation of integrated LUFS (ITU-R BS.1770 gating on 400 ms
 * blocks every 100 ms, absolute gate -70, relative gate -10 dB) without the K-weighting filter.
 * A full-scale 1 kHz sine reads -3 dB, as it does in LUFS. -Infinity for silence.
 */
export function loudness(samples: Float32Array, sampleRate: number): number {
  const sums = new Float64Array(samples.length + 1);
  for (let i = 0; i < samples.length; i++) sums[i + 1] = sums[i] + samples[i] * samples[i];
  const block = Math.round(0.4 * sampleRate);
  const hop = Math.round(0.1 * sampleRate);
  const powers: number[] = [];
  if (samples.length <= block) {
    if (samples.length) powers.push(sums[samples.length] / samples.length);
  } else {
    for (let s = 0; s + block <= samples.length; s += hop) powers.push((sums[s + block] - sums[s]) / block);
  }
  const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
  const gated = powers.filter((p) => powerDb(p) > -70);
  if (gated.length === 0) return -Infinity;
  const relative = powerDb(mean(gated)) - 10;
  const kept = gated.filter((p) => powerDb(p) > relative);
  return powerDb(mean(kept));
}

/** What normalize did: the samples and the levels before and after, in dB. */
export interface Levelled {
  samples: Float32Array;
  gain: number;
  before: number;
  after: number;
  peak: number;
}

/**
 * The take brought to `target` loudness, with the gain capped so the peak stays at or under
 * `peakLimit` dBFS and never raised by more than `maxGain` dB (that would mostly raise noise).
 */
export function normalize(
  samples: Float32Array,
  sampleRate: number,
  {
    target = TARGET_LOUDNESS,
    peakLimit = PEAK_LIMIT,
    maxGain = 30,
  }: { target?: number; peakLimit?: number; maxGain?: number } = {},
): Levelled {
  const before = loudness(samples, sampleRate);
  const peak = peakOf(samples);
  if (!Number.isFinite(before) || peak === 0) {
    return { samples: Float32Array.from(samples), gain: 0, before, after: before, peak: toDb(peak) };
  }
  const gain = Math.min(target - before, maxGain, peakLimit - toDb(peak));
  const k = fromDb(gain);
  return { samples: samples.map((x) => x * k), gain, before, after: before + gain, peak: toDb(peak) + gain };
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Changes the sample rate with a windowed-sinc filter (Blackman window, 16 zero crossings on each
 * side), cut at 94% of the lower Nyquist frequency so nothing folds back. Polyphase: the filter
 * for each fractional position is computed once (exact for the usual rates, else to 1/4096).
 */
export function resample(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  fromRate = Math.round(fromRate);
  toRate = Math.round(toRate);
  if (fromRate === toRate) return Float32Array.from(samples);
  const cutoff = 0.5 * Math.min(1, toRate / fromRate) * 0.94; // cycles per input sample
  const half = Math.ceil(16 / (2 * cutoff));
  const taps = 2 * half;
  const g = gcd(fromRate, toRate);
  const L = toRate / g;
  const M = fromRate / g;
  const phases = Math.min(L, 4096);
  const kernel = (t: number) => {
    if (Math.abs(t) >= half) return 0;
    const x = 2 * cutoff * t;
    const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
    const w = 0.42 + 0.5 * Math.cos((Math.PI * t) / half) + 0.08 * Math.cos((2 * Math.PI * t) / half);
    return 2 * cutoff * sinc * w;
  };
  const table = new Float32Array(phases * taps);
  for (let p = 0; p < phases; p++) {
    const frac = p / phases;
    let sum = 0;
    for (let j = 0; j < taps; j++) {
      const v = kernel(frac - (j - half + 1));
      table[p * taps + j] = v;
      sum += v;
    }
    for (let j = 0; j < taps; j++) table[p * taps + j] /= sum; // a DC gain of exactly 1
  }
  const n = samples.length;
  const out = new Float32Array(Math.floor((n * toRate) / fromRate));
  for (let i = 0; i < out.length; i++) {
    let base: number;
    let p: number;
    if (phases === L) {
      const pos = i * M;
      base = Math.floor(pos / L);
      p = pos - base * L;
    } else {
      const pos = (i * fromRate) / toRate;
      base = Math.floor(pos);
      p = Math.round((pos - base) * phases);
      if (p === phases) {
        base += 1;
        p = 0;
      }
    }
    const row = p * taps;
    const k0 = base - half + 1;
    let acc = 0;
    const jFrom = Math.max(0, -k0);
    const jTo = Math.min(taps, n - k0);
    for (let j = jFrom; j < jTo; j++) acc += samples[k0 + j] * table[row + j];
    out[i] = acc;
  }
  return out;
}

/** A short linear fade at both ends, so a cut never clicks. Changes the samples in place. */
export function fadeEdges(samples: Float32Array, sampleRate: number, seconds = 0.01): Float32Array {
  const n = Math.min(Math.round(seconds * sampleRate), Math.floor(samples.length / 2));
  for (let i = 0; i < n; i++) {
    const k = i / n;
    samples[i] *= k;
    samples[samples.length - 1 - i] *= k;
  }
  return samples;
}

/**
 * Whether the take clipped: at least two runs of three or more samples at full scale, the flat
 * tops a microphone that is too close leaves.
 */
export function isClipped(samples: Float32Array): boolean {
  let runs = 0;
  let run = 0;
  for (let i = 0; i < samples.length; i++) {
    run = Math.abs(samples[i]) >= 0.995 ? run + 1 : 0;
    if (run === 3) runs++;
  }
  return runs >= 2;
}

/** A mono 16-bit PCM WAV file; samples beyond [-1, 1] are clipped. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const n = samples.length;
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i);
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + n * 2, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  return bytes;
}

/** The peak of each of `columns` equal slices, for drawing a waveform. */
export function waveform(samples: Float32Array, columns: number): Float32Array {
  const out = new Float32Array(columns);
  if (samples.length === 0) return out;
  for (let c = 0; c < columns; c++) {
    const from = Math.floor((c * samples.length) / columns);
    const to = Math.max(from + 1, Math.floor(((c + 1) * samples.length) / columns));
    let peak = 0;
    for (let i = from; i < to && i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    out[c] = Math.min(1, peak);
  }
  return out;
}

/** A take prepared for saving. */
export interface PreparedTake {
  /** Nothing but silence: there is nothing to save. */
  silent: boolean;
  /** The prepared take, mono, at `sampleRate`. */
  samples: Float32Array;
  sampleRate: number;
  /** Seconds. */
  duration: number;
  /** Seconds of silence cut away. */
  trimmed: number;
  /** Loudness of the spoken part before normalising, dB. */
  before: number;
  /** Loudness after normalising, dB. */
  after: number;
  /** Peak after normalising, dBFS. */
  peak: number;
  /** The take was very quiet: noise was raised with it. */
  quiet: boolean;
  /** The take clipped. */
  clipped: boolean;
}

/**
 * The whole preparation of a take: mono, DC offset out, silence trimmed, resampled, faded at
 * the cuts, normalised. `channels` is the decoded audio at `sampleRate`, one array per channel;
 * `targetRate` is the rate of the file to save.
 */
export function prepareTake(channels: Float32Array[], sampleRate: number, targetRate: number): PreparedTake {
  const mono = removeDc(mixToMono(channels));
  const clipped = isClipped(mono);
  const { start, end } = findSpeech(mono, sampleRate);
  if (end <= start) {
    return {
      silent: true,
      samples: new Float32Array(0),
      sampleRate: targetRate,
      duration: 0,
      trimmed: mono.length / sampleRate,
      before: -Infinity,
      after: -Infinity,
      peak: -Infinity,
      quiet: false,
      clipped,
    };
  }
  const speech = fadeEdges(resample(mono.subarray(start, end), sampleRate, targetRate), targetRate);
  const level = normalize(speech, targetRate);
  return {
    silent: false,
    samples: level.samples,
    sampleRate: targetRate,
    duration: level.samples.length / targetRate,
    trimmed: (mono.length - (end - start)) / sampleRate,
    before: level.before,
    after: level.after,
    peak: level.peak,
    quiet: level.before < QUIET_BELOW,
    clipped,
  };
}

/** Seconds as "2,4 с" in Ukrainian or "2.4 s" in English; a minute and more as "1:05". */
export function seconds(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (value < 60) return `${decimal(value.toFixed(1))} ${t("с")}`;
  const whole = Math.round(value);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The timer while recording: "0:07". */
export function clock(value: number): string {
  const whole = Math.floor(value);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
