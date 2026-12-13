import { t } from "../core/i18n";

/** A prepared take that is not saved yet; it waits in memory with the row's other edits. */
export interface Take {
  /** The WAV file to upload. */
  blob: Blob;
  /** Peaks for the waveform. */
  peaks: Float32Array;
  /** Seconds. */
  duration: number;
  /** Seconds of silence cut away. */
  trimmed: number;
  quiet: boolean;
  clipped: boolean;
  source: "mic" | "file";
}

/** MediaRecorder types in order of preference; iOS Safari only has audio/mp4. */
export const MIMES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
/** What "Upload a file" offers. */
export const ACCEPT = ".wav,.ogg,.oga,.opus,.mp3,.m4a,.mp4,.aac,.webm,.flac,audio/*";
/** Columns of the waveform. */
export const BARS = 160;
/** The largest file to read; it is cut and levelled before saving. */
export const MAX_FILE = 100 * 1024 * 1024;
const MAX_WAV = 5 * 1024 * 1024;

/** The longest take: a minute, or less where a WAV at `rate` would pass the 5 MB upload limit. */
export function maxSeconds(rate: number): number {
  return Math.min(60, Math.floor((MAX_WAV - 44) / (2 * rate)));
}

export const canRecord = (): boolean =>
  typeof window.MediaRecorder === "function" &&
  !!navigator.mediaDevices &&
  typeof navigator.mediaDevices.getUserMedia === "function";

/** Decodes an audio file (any type the browser plays) into its channels. */
export async function decode(
  bytes: ArrayBuffer,
): Promise<{ channels: Float32Array[]; sampleRate: number; duration: number }> {
  const ctx = new OfflineAudioContext(1, 1, 48000);
  const buffer = await ctx.decodeAudioData(bytes);
  const channels: Float32Array[] = [];
  for (let i = 0; i < buffer.numberOfChannels; i++) channels.push(buffer.getChannelData(i));
  return { channels, sampleRate: buffer.sampleRate, duration: buffer.duration };
}

/** Why the microphone did not open, in words the person can act on. */
export function micProblem(err: unknown): string {
  const name = err instanceof Error || err instanceof DOMException ? err.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return t(
      "Браузер не дав доступу до мікрофона. Дозвольте мікрофон для цього сайту (значок біля адреси) і спробуйте ще раз.",
    );
  }
  if (name === "NotFoundError" || name === "OverconstrainedError")
    return t("Мікрофон не знайдено. Під’єднайте його або завантажте готовий файл.");
  if (name === "NotReadableError") return t("Мікрофон зараз зайнятий іншою програмою. Закрийте її і спробуйте ще раз.");
  return t("Не вдалося увімкнути мікрофон. Спробуйте ще раз або завантажте готовий файл.");
}
