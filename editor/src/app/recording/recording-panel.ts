import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api, enc } from "../core/api";
import { EditorStore } from "../core/editor-store";
import { MediaFiles } from "../core/media-files";
import type { AssetWritten, RecordingField } from "../core/models";
import { lineState, nextToRecord, recordingAssets } from "../core/recording-state";
import { CollectionContext } from "../pages/collection-context";
import { TakeHistory } from "../history/take-history";
import { CopyButton } from "../shared/copy-button";
import { Icon } from "../shared/icon";
import { clock, encodeWav, prepareTake, seconds, waveform } from "../audio/audio";
import { ACCEPT, BARS, MAX_FILE, MIMES, canRecord, decode, maxSeconds, micProblem, type Take } from "./take";
import { Player } from "./player";
import { Wave } from "./wave";
import { Waveforms } from "./waveforms";
import { hintOf, nameOf, t } from "../core/i18n";

type Mode = "idle" | "preparing" | "recording" | "processing" | "saving";
type Tone = "bad" | "good" | "";

const SILENCE_WARNING_MS = 3000;
/** The level meter's context, made inside a press as Safari wants, and kept for the page. */
let liveContext: AudioContext | null = null;

/**
 * The recording panel of a line to be spoken: the text to read, how and where it is heard, the
 * recording the game has (a person's, or a stand-in take such as a TTS voice that a person's
 * recording replaces), and Record, Stop, Listen, Record again and Upload a file. A take is
 * prepared in the browser (audio/audio.ts) and saved as <folder>/<key>.wav through the API. Until
 * it is saved it waits in memory with the row's other edits, so moving to another line, or this
 * panel closing mid-take, never loses it.
 */
@Component({
  selector: "app-recording-panel",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopyButton, Icon, RouterLink, TakeHistory, Wave],
  templateUrl: "./recording-panel.html",
})
export class RecordingPanel {
  protected readonly t = t;
  protected readonly hintOf = hintOf;
  protected readonly nameOf = nameOf;
  protected readonly context = inject(CollectionContext);
  private readonly store = inject(EditorStore);
  private readonly api = inject(Api);
  private readonly media = inject(MediaFiles);
  private readonly waveforms = inject(Waveforms);
  private readonly player = inject(Player);

  readonly field = input.required<RecordingField>();
  readonly rowKey = input.required<string>();
  /** The line to read, as the form has it now. */
  readonly text = input.required<string>();
  /** How and where it is said. */
  readonly notes = input.required<{ title: string; value: string }[]>();
  /** Why nothing can be recorded for this row, or null. */
  readonly blocked = input<string | null>(null);
  readonly saved = output<AssetWritten>();

  protected readonly mode = signal<Mode>("idle");
  protected readonly status = signal<{ message: string; tone: Tone }>({ message: "", tone: "" });
  protected readonly justSaved = signal(false);
  protected readonly elapsed = signal(0);
  protected readonly level = signal(0);
  protected readonly loudness = signal<"" | "hot" | "clip">("");
  protected readonly canRecord = canRecord();
  protected readonly ACCEPT = ACCEPT;

  protected readonly limit = computed(() => maxSeconds(this.field().sample_rate));
  private readonly draftKey = computed(
    () => `${this.context.game()!.game}/${this.context.table()!.collection.id}/${this.rowKey()}`,
  );
  /** What the player holds for this line: the unsaved take, else the file the game plays. */
  private readonly playId = computed(() => {
    const take = this.take();
    const current = this.current();
    return take ? `${this.draftKey()}#take` : current ? `${this.draftKey()}#file:${current}` : "";
  });
  /** The line's take is playing (in this panel or from the bar under the row). */
  readonly playing = computed(
    () => this.player.playing() && this.playId() !== "" && this.player.loaded() === this.playId(),
  );
  protected readonly progress = computed(() =>
    this.playId() !== "" && this.player.loaded() === this.playId() ? this.player.progress() : 0,
  );
  /** There is a take to listen to and nothing else is going on. */
  readonly canPlay = computed(() => this.mode() === "idle" && this.playId() !== "");
  protected readonly take = computed(() => {
    this.store.unsaved();
    return this.store.take(this.draftKey()) ?? null;
  });
  private readonly assets = computed(() => {
    this.context.version();
    return recordingAssets(this.context.table()!, this.field());
  });
  protected readonly current = computed(() => this.assets()[this.rowKey()] ?? null);
  /** The line has only a stand-in take (a TTS voice): its name, else null. */
  protected readonly standIn = computed(() => {
    const standIn = this.field().stand_in;
    return standIn && lineState(this.field(), this.assets(), this.rowKey()) === "stand_in" ? nameOf(standIn) : null;
  });
  protected readonly wave = computed(() => {
    const current = this.current();
    return current ? this.waveforms.get(current) : undefined;
  });
  protected readonly shownNotes = computed(() => this.notes().filter((n) => n.value.trim()));
  /**
   * The next line (round the end) of the game version chosen in the head that still waits for a
   * person's recording (none, or a stand-in only), after this one is saved.
   */
  protected readonly nextLine = computed(() =>
    nextToRecord(this.field(), this.assets(), this.context.rows(), this.rowKey()),
  );

  /** The bars of the waveform shown now: the take's, else the saved recording's. */
  protected readonly peaks = computed(() => {
    const take = this.take();
    if (take) return { peaks: take.peaks, duration: take.duration };
    const wave = this.wave();
    return wave && "peaks" in wave ? wave : null;
  });
  protected readonly seconds = seconds;
  protected readonly clock = clock;

  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private frame = 0;
  private startedAt = 0;
  private lastSound = 0;
  private destroyed = false;

  constructor() {
    // A saved recording is decoded once for its waveform.
    effect(() => {
      const current = this.current();
      if (current && !this.wave()) untracked(() => this.waveforms.load(current, () => this.loadFile(current)));
    });
    // Moved here with autoplay on (the bar under the row, or its keys): the take plays at once.
    afterNextRender(() => {
      if (this.player.takeArmed(this.rowKey()) && this.canPlay()) void this.play();
    });
    // The output stays awake while lines are recorded and checked one by one: the next line's take
    // starts from its first word, also after a long recording (recording/player.ts).
    const release = this.player.keepAwake();
    inject(DestroyRef).onDestroy(() => {
      // The panel leaves the screen: a running take is finished and kept for its row.
      release();
      this.destroyed = true;
      this.stop();
      this.stopAudio();
      cancelAnimationFrame(this.frame);
    });
  }

  protected setStatus(message: string, tone: Tone = ""): void {
    this.status.set({ message, tone });
  }

  private async loadFile(path: string): Promise<Blob> {
    return (await this.media.get(this.context.game()!.game, this.context.table()!.ref, path)).blob;
  }

  // Recording -------------------------------------------------------------------------------------
  protected async record(): Promise<void> {
    if (this.mode() !== "idle") return;
    this.stopAudio();
    this.setStatus("");
    this.justSaved.set(false);
    // The level meter's context starts inside the press, as Safari wants.
    try {
      liveContext = liveContext ?? new AudioContext();
      liveContext.resume().catch(() => {});
    } catch {
      liveContext = null;
    }
    this.mode.set("preparing");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: false },
      });
    } catch (err) {
      this.mode.set("idle");
      this.setStatus(micProblem(err), "bad");
      return;
    }
    if (this.destroyed) {
      this.releaseMic();
      return;
    }
    const stream = this.stream;
    const mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m));
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
    } catch {
      rec = new MediaRecorder(stream);
    }
    this.recorder = rec;
    const chunks: Blob[] = [];
    // The take belongs to this panel's row, even if the person has moved on when it ends.
    const draftKey = this.draftKey();
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    rec.onstart = () => {
      this.startedAt = this.lastSound = performance.now();
      this.mode.set("recording");
      this.tick();
    };
    rec.onstop = () => void this.finish(new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" }), draftKey);
    rec.onerror = () => this.setStatus(t("Запис перервався. Спробуйте ще раз."), "bad");
    try {
      if (liveContext) {
        this.source = liveContext.createMediaStreamSource(stream);
        this.analyser = liveContext.createAnalyser();
        this.analyser.fftSize = 2048;
        this.source.connect(this.analyser);
      }
    } catch {
      this.analyser = null;
    }
    rec.start();
  }

  private tick(): void {
    const buffer = new Float32Array(this.analyser ? this.analyser.fftSize : 0);
    let shown = 0; // the bar falls back slowly, so short syllables stay visible
    const step = () => {
      if (this.mode() !== "recording") return;
      const now = performance.now();
      const elapsed = (now - this.startedAt) / 1000;
      this.elapsed.set(elapsed);
      if (this.analyser) {
        this.analyser.getFloatTimeDomainData(buffer);
        let peak = 0;
        for (let i = 0; i < buffer.length; i++) peak = Math.max(peak, Math.abs(buffer[i]));
        const level = Math.max(0, Math.min(1, (20 * Math.log10(Math.max(peak, 1e-6)) + 60) / 60));
        shown = Math.max(level, shown - 0.015);
        this.level.set(shown);
        this.loudness.set(peak > 0.97 ? "clip" : peak > 0.5 ? "hot" : "");
        if (peak > 0.02) this.lastSound = now;
        if (now - this.lastSound > SILENCE_WARNING_MS)
          this.setStatus(t("Майже нічого не чути. Перевірте, що мікрофон увімкнено і не вимкнено звук."), "bad");
        else if (this.status().tone === "bad") this.setStatus("");
      }
      if (elapsed >= this.limit()) {
        this.setStatus(t("Запис зупинено: найдовше {n} с.", { n: this.limit() }));
        this.stop();
        return;
      }
      this.frame = requestAnimationFrame(step);
    };
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(step);
  }

  protected stop(): void {
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
  }

  private releaseMic(): void {
    cancelAnimationFrame(this.frame);
    try {
      this.source?.disconnect();
    } catch {
      // already gone
    }
    this.source = null;
    this.analyser = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private async finish(blob: Blob, draftKey: string): Promise<void> {
    this.releaseMic();
    this.recorder = null;
    if (!this.destroyed) this.mode.set("processing");
    await this.prepare(blob, "mic", draftKey);
  }

  /** Decodes, prepares and keeps a take from the microphone or a file. */
  private async prepare(blob: Blob, from: "mic" | "file", draftKey: string): Promise<void> {
    await new Promise((r) => setTimeout(r, 30)); // let "Обробляю" paint
    const rate = this.field().sample_rate;
    let problem = "";
    try {
      const d = await decode(await blob.arrayBuffer());
      const prepared = prepareTake(d.channels, d.sampleRate, rate);
      if (prepared.silent)
        problem =
          from === "mic" ? t("Нічого не чути. Перевірте мікрофон і запишіть ще раз.") : t("У цьому файлі лише тиша.");
      else if (prepared.duration > this.limit())
        problem = t("Запис задовгий: {length}. Найдовше {n} с.", {
          length: seconds(prepared.duration),
          n: this.limit(),
        });
      else {
        const take: Take = {
          blob: new Blob([encodeWav(prepared.samples, rate)], { type: "audio/wav" }),
          peaks: waveform(prepared.samples, BARS),
          duration: prepared.duration,
          trimmed: prepared.trimmed,
          quiet: prepared.quiet,
          clipped: prepared.clipped,
          source: from,
        };
        this.store.setTake(draftKey, take);
      }
    } catch {
      problem =
        from === "mic"
          ? t("Не вдалося обробити запис. Спробуйте ще раз.")
          : t("Не вдалося прочитати цей файл. Спробуйте WAV, MP3 або M4A.");
    }
    if (this.destroyed) return;
    this.mode.set("idle");
    if (problem) this.setStatus(problem, "bad");
  }

  protected async onPick(event: Event): Promise<void> {
    const picker = event.target as HTMLInputElement;
    const file = picker.files?.[0];
    picker.value = "";
    if (!file || this.mode() !== "idle") return;
    if (file.size > MAX_FILE) {
      this.setStatus(t("Файл завеликий: найбільше 100 МБ."), "bad");
      return;
    }
    this.stopAudio();
    this.setStatus("");
    this.justSaved.set(false);
    this.mode.set("processing");
    await this.prepare(file, "file", this.draftKey());
  }

  protected dropTake(): void {
    this.stopAudio();
    this.store.setTake(this.draftKey(), null);
    this.justSaved.set(false);
    this.setStatus("");
  }

  // Listening -------------------------------------------------------------------------------------
  protected async play(at = -1): Promise<void> {
    const take = this.take();
    const current = this.current();
    const id = this.playId();
    if (!id) return;
    const played = await this.player.play(id, () => (take ? Promise.resolve(take.blob) : this.loadFile(current!)), at);
    if (played === "failed" && !this.destroyed) this.setStatus(t("Цей браузер не може відтворити запис."), "bad");
  }

  /** "Слухати" or "Пауза", for this panel's button and the bar under the row. */
  toggle(): void {
    if (this.playing()) this.pause();
    else if (this.canPlay()) void this.play();
  }

  protected pause(): void {
    this.player.pause();
  }

  /** Stops what this line plays, such as the take a version brought back replaced. */
  protected stopAudio(): void {
    const loaded = this.player.loaded();
    if (loaded.startsWith(`${this.draftKey()}#`)) this.player.stop(loaded);
  }

  // Saving ----------------------------------------------------------------------------------------
  protected async save(): Promise<void> {
    const take = this.take();
    if (!take || this.mode() !== "idle") return;
    this.stopAudio();
    this.mode.set("saving");
    this.setStatus("");
    const game = this.context.game()!;
    const table = this.context.table()!;
    try {
      const res = await this.api.put<AssetWritten>(
        `/api/games/${enc(game.game)}/collections/${enc(table.collection.id)}/recordings/${enc(this.rowKey())}`,
        take.blob,
      );
      this.store.recordingWritten(game.game, table, this.field().registry, this.rowKey(), res.asset.path, res, take);
      this.store.setTake(this.draftKey(), null);
      this.justSaved.set(true);
      this.saved.emit(res);
    } catch (err) {
      this.setStatus((err as Error).message, "bad");
    }
    this.mode.set("idle");
  }
}
