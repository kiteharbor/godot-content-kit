import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from "@angular/core";
import { Api, enc } from "../core/api";
import { EditorStore } from "../core/editor-store";
import { nameOf, t } from "../core/i18n";
import { MediaFiles } from "../core/media-files";
import type { AssetWritten, RecordingField } from "../core/models";
import { Toasts } from "../core/toasts";
import { CollectionContext } from "../pages/collection-context";
import { Icon } from "../shared/icon";
import { confirmDialog } from "../shared/wb/dialog.js";
import { madeText, type TakeHistoryData, type TakeState, type TakeVersion } from "./history";

/** What a restore answers: the line's file now, or null when it has none. */
type Restored = Omit<AssetWritten, "asset"> & { asset: { id: string; path: string | null } };

/**
 * "Попередні версії запису" in the recording panel: the line's takes from git, newest first, then
 * what played before the first (the stand-in, such as a TTS voice, or nothing), each with "Слухати"
 * and "Повернути цю версію". Bringing one back is a new change on the edit branch, like a save, so it
 * can be undone the same way. Read when it opens, and again after the table is written while open.
 */
@Component({
  selector: "app-take-history",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  templateUrl: "./take-history.html",
})
export class TakeHistory {
  protected readonly t = t;
  protected readonly madeText = madeText;
  private readonly context = inject(CollectionContext);
  private readonly store = inject(EditorStore);
  private readonly api = inject(Api);
  private readonly media = inject(MediaFiles);
  private readonly toasts = inject(Toasts);

  readonly field = input.required<RecordingField>();
  readonly rowKey = input.required<string>();
  /** A new take waits unsaved: a version cannot come back over it. */
  readonly takeWaiting = input(false);
  /** The panel records, prepares or saves just now. */
  readonly busy = input(false);
  /** A version came back: the panel stops playing the take it replaced. */
  readonly restored = output<void>();

  protected readonly open = signal(false);
  protected readonly data = signal<TakeHistoryData | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly restoring = signal<string | null>(null);
  /** The version heard now, by its commit, and whether its file is still on the way. */
  protected readonly playing = signal<string | null>(null);
  protected readonly fetching = signal<string | null>(null);

  private readonly game = computed(() => this.context.game()!.game);
  private readonly path = computed(
    () =>
      `/api/games/${enc(this.game())}/collections/${enc(this.context.table()!.collection.id)}/recordings/${enc(this.rowKey())}`,
  );
  private audio: HTMLAudioElement | null = null;

  constructor() {
    // The table was written while open (a take saved, a version brought back): read it again.
    let seen = -1;
    effect(() => {
      const version = this.context.version();
      if (seen >= 0 && version !== seen && untracked(this.open)) untracked(() => void this.load());
      seen = version;
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** What a version is: a person's take, the stand-in's name, or no recording. */
  protected title(state: TakeState): string {
    if (state === "missing") return t("Без запису");
    const standIn = this.field().stand_in;
    return state === "stand_in" && standIn ? nameOf(standIn) : t("Запис");
  }

  protected restoreLabel(v: TakeVersion): string {
    const standIn = this.field().stand_in;
    if (v.state === "stand_in" && standIn) return t("Повернути: {name}", { name: nameOf(standIn) });
    return v.state === "missing" ? t("Повернути: без запису") : t("Повернути цю версію");
  }

  protected onToggle(event: Event): void {
    this.open.set((event.target as HTMLDetailsElement).open);
    if (!this.open()) this.stop();
    else if (!this.data() && !this.loading()) void this.load();
  }

  /** Which read is the newest: an older answer that arrives late is dropped. */
  private reads = 0;

  protected async load(): Promise<void> {
    const read = ++this.reads;
    this.loading.set(true);
    this.error.set(null);
    try {
      const data = await this.api.get<TakeHistoryData>(`${this.path()}/history`);
      if (read === this.reads) this.data.set(data);
    } catch (e) {
      if (read === this.reads) this.error.set((e as Error).message);
    } finally {
      if (read === this.reads) this.loading.set(false);
    }
  }

  // Listening ---------------------------------------------------------------------------------------
  protected async play(v: TakeVersion): Promise<void> {
    this.stop();
    if (!v.path) return;
    this.fetching.set(v.ref);
    try {
      const file = await this.media.at(this.game(), v.ref, v.path);
      if (this.fetching() !== v.ref) return;
      const audio = new Audio(file.url);
      this.audio = audio;
      this.playing.set(v.ref);
      audio.addEventListener("ended", () => this.stop());
      audio.addEventListener("error", () => {
        this.stop();
        this.toasts.error(t("Цей браузер не може відтворити запис."));
      });
      // A browser that refuses to play leaves no "Пауза" behind.
      await audio.play().catch(() => {
        if (this.audio === audio) this.stop();
      });
    } catch (e) {
      this.toasts.error((e as Error).message);
    } finally {
      if (this.fetching() === v.ref) this.fetching.set(null);
    }
  }

  protected stop(): void {
    this.audio?.pause();
    this.audio?.removeAttribute("src");
    this.audio = null;
    this.playing.set(null);
    this.fetching.set(null);
  }

  // Bringing a version back -------------------------------------------------------------------------
  protected async restore(v: TakeVersion): Promise<void> {
    const standIn = this.field().stand_in;
    const yes = await confirmDialog({
      title: t("Повернути цю версію запису?"),
      body:
        v.state === "missing"
          ? t("У цієї фрази знову не буде запису. Теперішній запис залишиться в історії, його можна буде повернути.")
          : v.state === "stand_in" && standIn
            ? t("У грі знову звучатиме {name}. Теперішній запис залишиться в історії, його можна буде повернути.", {
                name: nameOf(standIn),
              })
            : t("У грі звучатиме ця версія. Теперішній запис залишиться в історії, його можна буде повернути."),
      confirm: t("Так, повернути"),
      cancel: t("Ні"),
      close: t("Закрити"),
    });
    if (!yes) return;
    this.stop();
    this.restoring.set(v.ref);
    try {
      const res = await this.api.post<Restored>(`${this.path()}/restore`, { ref: v.ref });
      this.store.recordingWritten(
        this.game(),
        this.context.table()!,
        this.field().registry,
        this.rowKey(),
        res.asset.path,
        res,
      );
      this.restored.emit();
      this.context.changed();
      this.toasts.ok(
        res.changed ? t("Запис повернуто. Зміни чекають на перевірку.") : t("Ця версія вже звучить у грі."),
      );
    } catch (e) {
      this.toasts.error((e as Error).message);
    } finally {
      this.restoring.set(null);
    }
  }
}
