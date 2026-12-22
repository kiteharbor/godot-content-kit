import {
  encodeWav,
  fadeEdges,
  findSpeech,
  isClipped,
  loudness,
  mixToMono,
  normalize,
  peakOf,
  prepareTake,
  removeDc,
  resample,
  toDb,
  waveform,
} from "./audio";

// Synthetic signals ----------------------------------------------------------------------------
/** A sine of `seconds` at `freq` Hz and amplitude `amp`. */
function sine(rate: number, seconds: number, freq = 1000, amp = 1): Float32Array {
  return Float32Array.from(
    { length: Math.round(rate * seconds) },
    (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / rate),
  );
}
/** Repeatable white noise at `amp` (a small LCG, so tests do not depend on Math.random). */
function noise(rate: number, seconds: number, amp: number): Float32Array {
  let x = 12345;
  return Float32Array.from({ length: Math.round(rate * seconds) }, () => {
    x = (x * 1103515245 + 12345) % 2147483648;
    return amp * (x / 1073741824 - 1);
  });
}
/** Something like a voice: a 150 Hz tone with harmonics and a syllable rhythm, never silent. */
function voice(rate: number, seconds: number, amp = 0.3): Float32Array {
  return Float32Array.from({ length: Math.round(rate * seconds) }, (_, i) => {
    const t = i / rate;
    const tone =
      Math.sin(2 * Math.PI * 150 * t) + 0.5 * Math.sin(2 * Math.PI * 300 * t) + 0.33 * Math.sin(2 * Math.PI * 450 * t);
    return (amp / 1.83) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 4 * t)) * tone;
  });
}
const join = (...parts: Float32Array[]): Float32Array => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};
const add = (a: Float32Array, b: Float32Array) => a.map((x, i) => x + (b[i] ?? 0));
/** Largest difference between two signals over [from, to). */
const maxError = (a: Float32Array, b: Float32Array, from: number, to: number) => {
  let e = 0;
  for (let i = from; i < to; i++) e = Math.max(e, Math.abs(a[i] - b[i]));
  return e;
};
const rms = (a: Float32Array, from = 0, to = a.length) => {
  let s = 0;
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / (to - from));
};

describe("audio: a take prepared in the browser", () => {
  it("writes a WAV with the RIFF header of 16-bit PCM mono and the samples in little endian", () => {
    const bytes = encodeWav(Float32Array.from([0, 0.25, -0.25, 1, -1, 2, -2]), 24000);
    const v = new DataView(bytes.buffer);
    const ascii = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
    expect(bytes.length).toBe(44 + 7 * 2);
    expect([ascii(0), ascii(8), ascii(12), ascii(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
    expect(v.getUint32(4, true)).toBe(36 + 14);
    expect([v.getUint32(16, true), v.getUint16(20, true), v.getUint16(22, true)]).toEqual([16, 1, 1]);
    expect([v.getUint32(24, true), v.getUint32(28, true), v.getUint16(32, true), v.getUint16(34, true)]).toEqual([
      24000, 48000, 2, 16,
    ]);
    expect(v.getUint32(40, true)).toBe(14);
    const samples = Array.from({ length: 7 }, (_, i) => v.getInt16(44 + i * 2, true));
    expect(samples, "rounded, and clipped beyond full scale").toEqual([0, 8192, -8192, 32767, -32767, 32767, -32767]);
  });

  it("averages channels into one and copies a single channel", () => {
    expect([...mixToMono([Float32Array.from([1, 0.5, 0.2]), Float32Array.from([0, 0.5])])]).toEqual([0.5, 0.5]);
    const one = Float32Array.from([0.1, -0.2]);
    const copy = mixToMono([one]);
    expect([...copy]).toEqual([...one]);
    expect(copy).not.toBe(one);
    expect(mixToMono([]).length).toBe(0);
  });

  it("takes a DC offset out", () => {
    const shifted = sine(24000, 1, 100, 0.5).map((x) => x + 0.2);
    const fixed = removeDc(shifted);
    expect(Math.abs(fixed.reduce((a, b) => a + b, 0) / fixed.length)).toBeLessThan(1e-6);
    expect(Math.abs(peakOf(fixed) - 0.5)).toBeLessThan(0.01);
  });

  it("trims silence and the button clicks at both ends, keeping a short pad", () => {
    const rate = 48000;
    const click = new Float32Array(Math.round(rate * 0.005)).fill(0.8);
    const lead = noise(rate, 1, 0.0005);
    lead.set(click, Math.round(rate * 0.1));
    const tail = noise(rate, 1.2, 0.0005);
    tail.set(click, Math.round(rate * 1.1));
    const take = join(lead, add(voice(rate, 1), noise(rate, 1, 0.0005)), tail);
    const { start, end } = findSpeech(take, rate);
    expect(Math.abs(start / rate - 0.85), `start ${start / rate}`).toBeLessThan(0.02);
    expect(Math.abs(end / rate - 2.15), `end ${end / rate}`).toBeLessThan(0.02);
  });

  it("keeps the speech of a quiet take; noise, clicks alone and digital silence count as nothing said", () => {
    const rate = 24000;
    const quiet = join(noise(rate, 0.5, 0.0002), voice(rate, 1, 0.01), noise(rate, 0.5, 0.0002));
    const q = findSpeech(quiet, rate);
    expect(Math.abs(q.start / rate - 0.35) < 0.03 && Math.abs(q.end / rate - 1.65) < 0.03, JSON.stringify(q)).toBe(
      true,
    );
    expect(findSpeech(noise(rate, 2, 0.0005), rate)).toEqual({ start: 0, end: 0 });
    expect(findSpeech(new Float32Array(rate), rate)).toEqual({ start: 0, end: 0 });
    const clicks = noise(rate, 2, 0.0005);
    clicks.fill(0.9, 1000, 1100);
    clicks.fill(-0.9, 30000, 30100);
    expect(findSpeech(clicks, rate)).toEqual({ start: 0, end: 0 });
  });

  it("fades the cut ends in and out", () => {
    const faded = fadeEdges(new Float32Array(1000).fill(1), 1000, 0.01);
    expect(faded[0]).toBe(0);
    expect(faded[5] > 0 && faded[5] < 1).toBe(true);
    expect(faded[500]).toBe(1);
    expect(faded[999]).toBeLessThan(0.2);
  });

  it("reads a full-scale 1 kHz sine at -3 dB and gates out silence", () => {
    const rate = 24000;
    expect(Math.abs(loudness(sine(rate, 2), rate) - -3.01)).toBeLessThan(0.05);
    expect(Math.abs(loudness(sine(rate, 2, 1000, 0.1), rate) - -23.01)).toBeLessThan(0.05);
    const withSilence = join(sine(rate, 1, 1000, 0.1), new Float32Array(rate * 3));
    // Only the blocks that overlap the edge of the tone count a little lower (about -0.7 dB).
    expect(Math.abs(loudness(withSilence, rate) - -23.01), "the silent blocks do not pull it down").toBeLessThan(1);
    expect(Math.abs(loudness(sine(rate, 0.2, 1000, 0.1), rate) - -23.01), "a take shorter than a block").toBeLessThan(
      0.1,
    );
    expect(loudness(new Float32Array(rate), rate)).toBe(-Infinity);
  });

  it("brings speech to -16 dB, never over -1 dBFS and never up by more than 30 dB", () => {
    const rate = 24000;
    const soft = normalize(sine(rate, 2, 1000, 0.05), rate);
    expect(Math.abs(soft.after - -16), `after ${soft.after}`).toBeLessThan(0.05);
    expect(Math.abs(loudness(soft.samples, rate) - -16)).toBeLessThan(0.05);

    const spiky = sine(rate, 2, 1000, 0.01);
    for (const at of [1000, 20000, 40000]) spiky[at] = 0.5;
    const capped = normalize(spiky, rate);
    expect(Math.abs(toDb(peakOf(capped.samples)) - -1), "the peak decides").toBeLessThan(1e-4);
    expect(capped.after).toBeLessThan(-16);

    const faint = normalize(sine(rate, 2, 1000, 0.0005), rate);
    expect(Math.abs(faint.gain - 30)).toBeLessThan(1e-9);
    const silent = normalize(new Float32Array(100), rate);
    expect(silent.gain).toBe(0);
  });

  it("keeps a tone in the passband when resampling down, up and at awkward ratios", () => {
    for (const [from, to] of [
      [48000, 24000],
      [44100, 24000],
      [16000, 24000],
      [22050, 24000],
      [44100, 23999],
    ]) {
      const out = resample(sine(from, 1, 1000, 0.8), from, to);
      expect(out.length, `${from} -> ${to}: length`).toBe(Math.floor(from * (to / from)));
      const ideal = sine(to, 1, 1000, 0.8);
      const edge = Math.round(to * 0.01);
      const error = maxError(out, ideal, edge, out.length - edge);
      expect(error, `${from} -> ${to}: error ${error}`).toBeLessThan(0.01);
    }
  });

  it("removes what the new rate cannot hold instead of folding it back", () => {
    const out = resample(sine(48000, 1, 15000, 0.8), 48000, 24000);
    const level = toDb(rms(out, 1000, out.length - 1000) / (0.8 / Math.SQRT2));
    expect(level, `15 kHz at 24 kHz: ${level.toFixed(1)} dB`).toBeLessThan(-50);
    const kept = resample(sine(48000, 1, 8000, 0.8), 48000, 24000);
    expect(Math.abs(toDb(rms(kept, 1000, kept.length - 1000) / (0.8 / Math.SQRT2))), "8 kHz stays").toBeLessThan(0.5);
    expect([...resample(Float32Array.from([0.1, 0.2]), 24000, 24000)]).toEqual([...Float32Array.from([0.1, 0.2])]);
  });

  it("sees clipping as flat tops; a loud clean take is not clipped", () => {
    const clipped = sine(24000, 0.5, 300, 1.3).map((x) => Math.max(-1, Math.min(1, x)));
    expect(isClipped(clipped)).toBe(true);
    expect(isClipped(sine(24000, 0.5, 300, 0.95))).toBe(false);
  });

  it("gives each column of the waveform its peak", () => {
    const w = waveform(Float32Array.from([0.1, -0.5, 0.2, 0.9, -0.3, 0]), 3);
    expect([...w].map((x) => Number(x.toFixed(2)))).toEqual([0.5, 0.9, 0.3]);
    expect(waveform(new Float32Array(0), 4).length).toBe(4);
  });

  it("makes a stereo 48 kHz take a trimmed, levelled mono WAV at 24 kHz", () => {
    const rate = 48000;
    const left = join(
      noise(rate, 0.8, 0.0005),
      add(voice(rate, 1.5), noise(rate, 1.5, 0.0005)),
      noise(rate, 1, 0.0005),
    );
    const right = left.map((x) => x * 0.5);
    const take = prepareTake([left, right], rate, 24000);
    expect(take.silent).toBe(false);
    expect(take.sampleRate).toBe(24000);
    expect(Math.abs(take.duration - 1.8), `duration ${take.duration}`).toBeLessThan(0.05);
    expect(Math.abs(take.trimmed - 1.5), `trimmed ${take.trimmed}`).toBeLessThan(0.05);
    expect(take.peak, `peak ${take.peak}`).toBeLessThanOrEqual(-1 + 1e-6);
    expect(
      Math.abs(take.after - -16) < 0.1 || Math.abs(take.peak - -1) < 0.01,
      `after ${take.after}, peak ${take.peak}`,
    ).toBe(true);
    expect(take.quiet).toBe(false);
    expect(take.clipped).toBe(false);
    expect(encodeWav(take.samples, take.sampleRate).length).toBe(44 + take.samples.length * 2);
    expect(Math.abs(take.samples[0]), "faded in").toBe(0);
  });

  it("flags a whispered take as quiet and silence as silent", () => {
    const rate = 24000;
    const whisper = prepareTake(
      [join(noise(rate, 0.5, 0.0001), voice(rate, 1, 0.008), noise(rate, 0.5, 0.0001))],
      rate,
      rate,
    );
    expect(whisper.quiet).toBe(true);
    expect(whisper.silent).toBe(false);
    const nothing = prepareTake([noise(rate, 2, 0.0003)], rate, 24000);
    expect(nothing.silent).toBe(true);
    expect(nothing.samples.length).toBe(0);
  });

  it("fits 30 seconds of mono 24 kHz WAV in the upload limit with room to spare", () => {
    const bytes = 44 + 30 * 24000 * 2;
    expect(bytes, `${bytes} bytes`).toBeLessThan(5 * 1024 * 1024);
  });
});
