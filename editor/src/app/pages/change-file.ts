import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from "@angular/core";
import { t } from "../core/i18n";
import { MediaFiles } from "../core/media-files";
import { Toasts } from "../core/toasts";
import { extOf, PICTURES } from "../preview/pictures";
import { Player } from "../recording/player";
import { Icon } from "../shared/icon";

/** Extensions the page plays as sounds. */
const SOUNDS = ["ogg", "mp3", "wav", "m4a"];

/**
 * One file of a pending change as it was at a commit (the game's own, or the one with the edits):
 * a picture, fetched when it scrolls near the screen, or a sound behind a button that fetches it
 * on the press and plays it through the page's one player, so only one sounds at a time. Any other
 * file shows its path.
 */
@Component({
  selector: "app-change-file",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: "ce-change-file" },
  template: `
    @switch (kind()) {
      @case ("picture") {
        <span class="ce-change-file__picture">
          @if (url(); as url) {
            <img [src]="url" [alt]="label()" />
          } @else if (failed(); as message) {
            <span class="ce-error">{{ message }}</span>
          } @else {
            <span class="wb-spinner" role="status" [attr.aria-label]="t('Завантажую')"></span>
          }
        </span>
      }
      @case ("sound") {
        @if (playing()) {
          <button type="button" class="wb-btn" (click)="pause()">
            <svg appIcon="pause"></svg><span>{{ t("Пауза") }}</span>
          </button>
        } @else if (fetching()) {
          <button type="button" class="wb-btn" disabled>
            <span class="wb-spinner" aria-hidden="true"></span><span>{{ t("Завантажую…") }}</span>
          </button>
        } @else {
          <button type="button" class="wb-btn" (click)="play()">
            <svg appIcon="play"></svg><span>{{ label() }}</span>
          </button>
        }
      }
      @default {
        <code class="ce-asset__path">{{ path() }}</code>
      }
    }
  `,
})
export class ChangeFile {
  protected readonly t = t;
  private readonly media = inject(MediaFiles);
  private readonly player = inject(Player);
  private readonly toasts = inject(Toasts);
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly game = input.required<string>();
  /** The commit the file is read at. */
  readonly gitRef = input.required<string>();
  /** The file's path in the game. */
  readonly path = input.required<string>();
  /** What the file is here: the picture's words for a screen reader, the name of the sound's button ("Було", "Стало"). */
  readonly label = input.required<string>();

  protected readonly kind = computed(() => {
    const ext = extOf(this.path());
    return PICTURES.includes(ext) ? "picture" : SOUNDS.includes(ext) ? "sound" : "file";
  });
  protected readonly url = signal<string | null>(null);
  /** The file the picture on screen is of. */
  private shown = "";
  protected readonly failed = signal<string | null>(null);
  protected readonly fetching = signal(false);
  /** What the player knows this sound by: the same file at another commit is another sound. */
  private readonly id = computed(() => `change:${this.gitRef()}:${this.path()}`);
  protected readonly playing = computed(() => this.player.loaded() === this.id() && this.player.playing());

  constructor() {
    // A picture waits until it is near the screen (at once where the browser cannot tell), and
    // again when the row is drawn for another commit or file. The same file at a newer commit (the
    // edits moved on) keeps its picture on screen until the new one is here.
    effect((onCleanup) => {
      const game = this.game();
      const ref = this.gitRef();
      const path = this.path();
      if (this.kind() !== "picture") return;
      if (path !== this.shown) this.url.set(null);
      this.failed.set(null);
      let current = true;
      const show = () =>
        this.media.at(game, ref, path).then(
          (file) => {
            if (!current) return;
            this.shown = path;
            this.url.set(file.url);
          },
          (error: Error) => {
            if (!current) return;
            this.url.set(null);
            this.failed.set(error.message);
          },
        );
      let observer: IntersectionObserver | null = null;
      if (typeof IntersectionObserver === "undefined") void show();
      else {
        observer = new IntersectionObserver(
          (entries) => {
            if (!entries.some((e) => e.isIntersecting)) return;
            observer?.disconnect();
            void show();
          },
          { rootMargin: "200px" },
        );
        observer.observe(this.el.nativeElement);
      }
      onCleanup(() => {
        current = false;
        observer?.disconnect();
      });
    });
    // The sound of a row that leaves the page stops with it.
    inject(DestroyRef).onDestroy(() => this.player.stop(untracked(this.id)));
  }

  protected async play(): Promise<void> {
    const id = this.id();
    this.fetching.set(true);
    try {
      const file = await this.media.at(this.game(), this.gitRef(), this.path());
      const played = await this.player.play(id, async () => file.blob);
      if (played === "failed" || played === "blocked") this.toasts.error(t("Цей браузер не може відтворити запис."));
    } catch (error) {
      this.toasts.error((error as Error).message);
    } finally {
      this.fetching.set(false);
    }
  }

  protected pause(): void {
    this.player.pause();
  }
}
