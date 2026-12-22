import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import { clock, encodeWav, prepareTake } from "../audio/audio";
import { hintOf, nameOf, t } from "../core/i18n";
import { MediaFiles } from "../core/media-files";
import { CHECK_CARDS, type RecordingField, type Table } from "../core/models";
import { recordingAssets } from "../core/recording-state";
import { checkProgress, checkState, nextToCheck } from "../core/review-state";
import { Reviews } from "../core/reviews";
import { CollectionContext } from "../pages/collection-context";
import { Icon } from "../shared/icon";
import { Player } from "./player";
import { UnsentMarks } from "./unsent-marks";
import { ACCEPT, MAX_FILE, MIMES, canRecord, decode, maxSeconds, micProblem } from "./take";

type Mode = "idle" | "preparing" | "recording" | "processing" | "saving";

interface Target {
  game: string;
  table: Table;
  key: string;
  rate: number;
  limit: number;
}

/** The player's name for a line's sample. */
const playIdOf = (game: string, table: string, key: string): string => `${game}/${table}/${key}#reference`;

/**
 * The check of a line's stand-in take (a TTS voice): "Правильно" and on to the next line that waits
 * for a check, or "Неправильно" with a note on what is wrong and, if the person likes, their own
 * take of how it should sound. That take is a reference for whoever makes the stand-in again, never
 * the game's take: it goes to the check's own folder (core/reviews.ts). A mark shows at once and is
 * saved behind; the note is saved with "Зберегти й далі", or when the person leaves the line. In the
 * sheet of the check's cards (`sheet`, pages/check-cards.ts) the swipe made the mark: only what is
 * wrong and the sample show, and the sheet's foot holds "Зберегти й далі".
 */
@Component({
  selector: "app-stand-in-check",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, RouterLink, UnsentMarks],
  templateUrl: "./stand-in-check.html",
})
export class StandInCheck {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly hintOf = hintOf;
  protected readonly clock = clock;
  protected readonly ACCEPT = ACCEPT;
  private readonly context = inject(CollectionContext);
  private readonly reviews = inject(Reviews);
  private readonly media = inject(MediaFiles);
  private readonly player = inject(Player);

  readonly field = input.required<RecordingField>();
  readonly rowKey = input.required<string>();
  /** In the sheet of the check's cards: no head, no marks, no button of its own to go on. */
  readonly sheet = input(false);
  /** The next line to check, or null when none is left; after a mark of right, or a note saved. */
  readonly next = output<string | null>();

  private readonly noteArea = viewChild<ElementRef<HTMLTextAreaElement>>("noteArea");
  protected readonly canRecord = canRecord();
  protected readonly name = computed(() => nameOf(this.field().stand_in!));
  protected readonly game = computed(() => this.context.game()!.game);
  protected readonly table = computed(() => this.context.table()!);
  protected readonly review = computed(() => this.reviews.review(this.table(), this.rowKey()));
  protected readonly state = computed(() => checkState(this.review()));
  /** "Неправильно" was pressed on this visit, so the note shows before the mark is saved. */
  private readonly opened = signal(false);
  protected readonly showNote = computed(() => this.sheet() || this.state() === "wrong" || this.opened());
  /** How far the check of the table is: lines checked, and lines that still wait for the ear. */
  protected readonly counts = computed(() => {
    this.reviews.revision();
    this.context.version();
    const p = checkProgress(
      this.field(),
      recordingAssets(this.table(), this.field()),
      this.context.rows(),
      this.table().reviews ?? {},
    );
    return { done: p.ok + p.wrong, total: p.total, left: p.unchecked + p.remade };
  });
  /** The note as typed; null while it is the saved one. */
  protected readonly typed = signal<string | null>(null);
  protected readonly note = computed(() => this.typed() ?? this.review()?.note ?? "");
  protected readonly noteChanged = computed(
    () => this.typed() !== null && this.typed()!.trim() !== (this.review()?.note ?? ""),
  );
  protected readonly reference = computed(() => this.review()?.reference ?? "");

  protected readonly mode = signal<Mode>("idle");
  /** A sample is being recorded, prepared or saved: the line cannot be left yet. */
  readonly busy = computed(() => this.mode() !== "idle");
  protected readonly elapsed = signal(0);
  protected readonly level = signal(0);
  protected readonly problem = signal("");
  private readonly playId = computed(() => playIdOf(this.game(), this.table().collection.id, this.rowKey()));
  protected readonly playing = computed(() => this.player.playing() && this.player.loaded() === this.playId());
  protected readonly limit = computed(() => maxSeconds(this.field().sample_rate));

  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private context2: AudioContext | null = null;
  private frame = 0;
  private destroyed = false;
  /** The person's take just saved, so it plays without being fetched again. */
  private saved: { key: string; blob: Blob } | null = null;

  constructor() {
    // Another line in the same component (the row page reuses it): start that line afresh.
    let seen = "";
    effect(() => {
      const key = this.rowKey();
      if (key === seen) return;
      untracked(() => {
        if (seen) this.leave(seen);
        this.opened.set(false);
        this.typed.set(null);
        this.problem.set("");
      });
      seen = key;
    });
    // A note typed and not saved yet keeps the page from closing unasked.
    effect(() => this.reviews.typing.set(this.noteChanged()));
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.reviews.typing.set(false);
      this.leave(this.rowKey());
      // A sample being recorded is still prepared and saved for its line (record() keeps where).
      this.stopRecording();
      this.release();
      void this.context2?.close().catch(() => {});
      this.context2 = null;
    });
  }

  /** The sheet's "Скасувати": a note typed here is dropped, not saved as the check leaves. */
  discard(): void {
    this.typed.set(null);
  }

  /** Leaving a line: a note typed and not saved yet is saved now. */
  private leave(key: string): void {
    const typed = this.typed();
    if (typed === null || typed.trim() === (this.table().reviews?.[key]?.note ?? "")) return;
    void this.reviews.mark(this.game(), this.table(), key, { note: typed.trim() });
    this.typed.set(null);
  }

  // Marks ------------------------------------------------------------------------------------------
  /** "Правильно": saved behind, and on to the next line that waits for a check. */
  right(): void {
    if (this.mode() !== "idle") return;
    const changes: { verdict: string; note?: string } = { verdict: "ok" };
    if (this.noteChanged()) changes.note = this.typed()!.trim();
    this.typed.set(null);
    this.opened.set(false);
    void this.reviews.mark(this.game(), this.table(), this.rowKey(), changes);
    this.goNext();
  }

  /** "Неправильно": saved behind; the note opens for what is wrong. */
  wrong(): void {
    if (this.mode() !== "idle") return;
    this.opened.set(true);
    if (this.state() !== "wrong")
      void this.reviews.mark(this.game(), this.table(), this.rowKey(), { verdict: "wrong" });
    setTimeout(() => this.noteArea()?.nativeElement.focus());
  }

  /** "Перевіряти картками": the table's check as cards (pages/check-cards.ts). */
  protected readonly cards = computed(() => ["/", this.game(), this.table().collection.id, CHECK_CARDS]);

  /** The press that opens the cards primes the player, so their first take plays by itself. */
  protected toCards(): void {
    this.player.prime();
  }

  /** Back to not checked, the note kept. */
  protected clear(): void {
    this.opened.set(false);
    void this.reviews.mark(this.game(), this.table(), this.rowKey(), { verdict: "" });
  }

  protected onNote(event: Event): void {
    this.typed.set((event.target as HTMLTextAreaElement).value);
  }

  protected onNoteKey(event: KeyboardEvent): void {
    // Ctrl+Enter (Cmd+Enter): save the note and go on, as the button does.
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.saveNote();
    }
  }

  /** "Зберегти й далі": the note (the mark is saved already), then the next line to check. */
  saveNote(): void {
    if (this.mode() !== "idle") return;
    const changes: { verdict: string; note?: string } = { verdict: "wrong" };
    if (this.noteChanged()) changes.note = this.typed()!.trim();
    this.typed.set(null);
    void this.reviews.mark(this.game(), this.table(), this.rowKey(), changes);
    this.goNext();
  }

  private goNext(): void {
    const table = this.table();
    const assets = recordingAssets(table, this.field());
    this.next.emit(nextToCheck(this.field(), assets, this.context.rows(), table.reviews ?? {}, this.rowKey()));
  }

  /** Opens the line's earlier takes in the recording panel: one of them may have been right. */
  protected showHistory(): void {
    const details = document.getElementById("take-history") as HTMLDetailsElement | null;
    if (!details) return;
    details.open = true;
    details.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // The person's own take ----------------------------------------------------------------------------
  protected async play(): Promise<void> {
    if (this.playing()) {
      this.player.pause();
      return;
    }
    const key = this.rowKey();
    const path = this.reference();
    if (!path) return;
    const played = await this.player.play(this.playId(), async () =>
      this.saved?.key === key ? this.saved.blob : (await this.media.get(this.game(), this.table().ref, path)).blob,
    );
    if (played === "failed") this.problem.set(t("Цей браузер не може відтворити запис."));
  }

  protected async record(): Promise<void> {
    if (this.mode() !== "idle") return;
    this.problem.set("");
    this.stopPlaying();
    this.mode.set("preparing");
    try {
      this.context2 = this.context2 ?? new AudioContext();
      this.context2.resume().catch(() => {});
    } catch {
      this.context2 = null;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: false },
      });
    } catch (err) {
      this.mode.set("idle");
      this.problem.set(micProblem(err));
      return;
    }
    if (this.destroyed) {
      this.release();
      return;
    }
    const mime = MIMES.find((m) => MediaRecorder.isTypeSupported(m));
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(this.stream, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
    } catch {
      rec = new MediaRecorder(this.stream);
    }
    this.recorder = rec;
    const chunks: Blob[] = [];
    const target = this.target();
    let analyser: AnalyserNode | null = null;
    try {
      if (this.context2) {
        analyser = this.context2.createAnalyser();
        analyser.fftSize = 2048;
        this.context2.createMediaStreamSource(this.stream).connect(analyser);
      }
    } catch {
      analyser = null;
    }
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    rec.onstart = () => {
      const started = performance.now();
      const buffer = new Float32Array(analyser ? analyser.fftSize : 0);
      let shown = 0;
      this.mode.set("recording");
      const step = () => {
        if (this.mode() !== "recording") return;
        const elapsed = (performance.now() - started) / 1000;
        this.elapsed.set(elapsed);
        if (analyser) {
          analyser.getFloatTimeDomainData(buffer);
          let peak = 0;
          for (let i = 0; i < buffer.length; i++) peak = Math.max(peak, Math.abs(buffer[i]));
          shown = Math.max(Math.max(0, Math.min(1, (20 * Math.log10(Math.max(peak, 1e-6)) + 60) / 60)), shown - 0.015);
          this.level.set(shown);
        }
        if (elapsed >= this.limit()) {
          this.stopRecording();
          return;
        }
        this.frame = requestAnimationFrame(step);
      };
      this.frame = requestAnimationFrame(step);
    };
    rec.onstop = () => {
      this.release();
      void this.prepare(new Blob(chunks, { type: rec.mimeType || mime || "audio/webm" }), "mic", target);
    };
    rec.start();
  }

  protected stopRecording(): void {
    if (this.recorder && this.recorder.state !== "inactive") this.recorder.stop();
  }

  protected async onPick(event: Event): Promise<void> {
    const picker = event.target as HTMLInputElement;
    const file = picker.files?.[0];
    picker.value = "";
    if (!file || this.mode() !== "idle") return;
    if (file.size > MAX_FILE) {
      this.problem.set(t("Файл завеликий: найбільше 100 МБ."));
      return;
    }
    this.problem.set("");
    this.stopPlaying();
    await this.prepare(file, "file", this.target());
  }

  /** Where a sample goes, taken when it starts: the line may change, or close, before it is saved. */
  private target(): Target {
    return {
      game: this.game(),
      table: this.table(),
      key: this.rowKey(),
      rate: this.field().sample_rate,
      limit: this.limit(),
    };
  }

  /** Trims and levels the take as a recording's, then saves it for its line. */
  private async prepare(blob: Blob, from: "mic" | "file", { game, table, key, rate, limit }: Target): Promise<void> {
    this.mode.set("processing");
    let wav: Blob | null = null;
    try {
      const d = await decode(await blob.arrayBuffer());
      const prepared = prepareTake(d.channels, d.sampleRate, rate);
      if (prepared.silent)
        this.problem.set(
          from === "mic" ? t("Нічого не чути. Перевірте мікрофон і запишіть ще раз.") : t("У цьому файлі лише тиша."),
        );
      else if (prepared.duration > limit) this.problem.set(t("Запис задовгий: найдовше {n} с.", { n: limit }));
      else wav = new Blob([encodeWav(prepared.samples, rate)], { type: "audio/wav" });
    } catch {
      this.problem.set(
        from === "mic"
          ? t("Не вдалося обробити запис. Спробуйте ще раз.")
          : t("Не вдалося прочитати цей файл. Спробуйте WAV, MP3 або M4A."),
      );
    }
    if (!wav) {
      this.mode.set("idle");
      return;
    }
    this.mode.set("saving");
    try {
      await this.reviews.reference(game, table, key, wav);
      this.saved = { key, blob: wav };
      // The target's own player id: the check may have moved to another line meanwhile.
      const played = playIdOf(game, table.collection.id, key);
      if (this.player.loaded() === played) this.player.stop(played);
    } catch (err) {
      this.problem.set((err as Error).message);
    }
    this.mode.set("idle");
  }

  protected async remove(): Promise<void> {
    if (this.mode() !== "idle") return;
    this.stopPlaying();
    this.mode.set("saving");
    try {
      await this.reviews.removeReference(this.game(), this.table(), this.rowKey());
      this.saved = null;
    } catch (err) {
      this.problem.set((err as Error).message);
    }
    this.mode.set("idle");
  }

  private stopPlaying(): void {
    if (this.player.loaded() === this.playId()) this.player.stop(this.playId());
  }

  private release(): void {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.recorder = null;
  }
}
