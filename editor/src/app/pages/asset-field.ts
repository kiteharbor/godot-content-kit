import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  resource,
  signal,
} from "@angular/core";
import { Api, enc } from "../core/api";
import { MediaFiles } from "../core/media-files";
import type { AssetWritten, Field, Values } from "../core/models";
import { ID_RE } from "../core/models";
import { Toasts } from "../core/toasts";
import { ImagePreview } from "../preview/image-preview";
import { extOf, tablePictures, type Picture } from "../preview/pictures";
import { Icon } from "../shared/icon";
import { CollectionContext } from "./collection-context";
import { nameOf, t } from "../core/i18n";

const MAX_BYTES = 5 * 1024 * 1024;
const AUDIO = ["ogg", "mp3", "wav"];

/**
 * A picture or a sound of the row: the file the game shows for its asset ID, the ID itself (one of
 * the game's files, or a new one), and an upload that puts a new file in the game. The upload
 * replaces the file everywhere the game shows that ID. A press on the picture opens it in the
 * viewer, which steps through the table's pictures from there.
 */
@Component({
  selector: "app-asset-field",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <span class="wb-label ce-field-label"
      >{{ nameOf(field()) }}<span class="wb-tag" data-kind="warn">{{ t("змінено") }}</span></span
    >
    <div class="ce-asset" [attr.data-sound]="sound() ? '' : null">
      <div class="ce-asset__preview">
        @if (!shown()) {
          <p>{{ t("Файлу ще немає") }}</p>
        } @else if (!path()) {
          <p>{{ t("Такого ID немає серед файлів гри") }}</p>
        } @else if (preview.error()) {
          <p class="ce-error">{{ preview.error()?.message }}</p>
        } @else if (preview.value(); as url) {
          @if (isAudio()) {
            <audio controls preload="metadata" [src]="url"></audio>
          } @else {
            <button
              type="button"
              class="ce-asset__zoom"
              [attr.aria-label]="t('Переглянути картинку: {name}', { name: nameOf(field()) })"
              [title]="t('Переглянути картинку')"
              [attr.data-picture-row]="rowKey()"
              [attr.data-picture-column]="field().column"
              (click)="openPicture($event)"
            >
              <img [src]="url" alt="" />
            </button>
          }
        } @else {
          <span class="wb-spinner" role="status" [attr.aria-label]="t('Завантажую')"></span>
        }
      </div>
      <div class="ce-asset__side">
        <div class="wb-btn-row">
          <button type="button" class="wb-btn" [disabled]="isNew() || uploading()" (click)="picker.click()">
            @if (uploading()) {
              <span class="wb-spinner" aria-hidden="true"></span><span>{{ t("Завантажую…") }}</span>
            } @else {
              <svg appIcon="upload"></svg><span>{{ t("Завантажити файл") }}</span>
            }
          </button>
        </div>
        <p class="wb-hint">{{ note() }}</p>
        <div>
          <label class="ce-sublabel" [for]="'f-' + field().column">{{ t("ID файлу в грі") }}</label>
          <input
            class="wb-input wb-input--code"
            type="text"
            [id]="'f-' + field().column"
            [attr.list]="'ids-' + field().column"
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            [value]="value()"
            (input)="type($any($event.target).value.trim())"
            (change)="shown.set($any($event.target).value.trim())"
          />
          <datalist [id]="'ids-' + field().column">
            @for (id of ids(); track id) {
              <option [value]="id"></option>
            }
          </datalist>
        </div>
        <div class="ce-asset__path">{{ path() }}</div>
      </div>
    </div>
    <p class="ce-error" role="alert">{{ error() || ownError() }}</p>
    <input #picker type="file" hidden [accept]="accept()" (change)="onPick($event)" />
  `,
})
export class AssetField {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  private readonly context = inject(CollectionContext);
  private readonly media = inject(MediaFiles);
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly imagePreview = inject(ImagePreview);

  readonly field = input.required<Field>();
  readonly value = input.required<string>();
  readonly rowKey = input.required<string>();
  readonly isNew = input.required<boolean>();
  /** The row as the form has it now, so the viewer shows the row's other pictures as they are typed. */
  readonly rowValues = input<Values>({});
  readonly changed = input(false);
  readonly error = input("");
  readonly valueChange = output<string>();
  readonly uploaded = output<AssetWritten>();

  /** The ID the preview shows: the value once the person leaves the field. */
  /** What the box last sent up: a value that differs from it came from outside. */
  private typed: string | null = null;
  /**
   * The ID whose file shows. It follows the box when a change is committed, and the row at once when
   * the change came from outside (another row, a cancel, a save of everything, a restored version).
   */
  protected readonly shown = linkedSignal<{ row: string; value: string }, string>({
    source: () => ({ row: this.rowKey(), value: this.value().trim() }),
    computation: ({ row, value }, previous) =>
      previous && previous.source.row === row && value === this.typed ? previous.value : value,
  });
  protected readonly uploading = signal(false);
  protected readonly ownError = signal("");
  /** Moves after an upload: a file replaced under the same path is read again, at the new commit. */
  private readonly replaced = signal(0);

  private readonly registry = computed(() => {
    this.context.version();
    return this.context.table()!.registries[this.field().registry ?? ""] ?? {};
  });
  protected readonly ids = computed(() => Object.keys(this.registry()).sort());
  protected readonly path = computed(() => this.registry()[this.shown()] ?? "");
  protected readonly sound = computed(() => (this.field().accept ?? []).every((e) => AUDIO.includes(e)));
  protected readonly isAudio = computed(() => AUDIO.includes(extOf(this.path())));
  protected readonly accept = computed(() => (this.field().accept ?? []).map((e) => `.${e}`).join(","));
  protected readonly note = computed(() => {
    if (this.isNew()) return t("Файл можна додати, коли рядок буде збережено.");
    const current = this.value().trim();
    return (
      t("Можна: {types}, до 5 МБ.", { types: (this.field().accept ?? []).join(", ") }) +
      (current && this.registry()[current]
        ? " " + t("Новий файл замінить «{id}» усюди, де гра його показує.", { id: current })
        : "")
    );
  });

  protected readonly preview = resource({
    params: () => {
      this.replaced();
      return this.path() ? { path: this.path(), ref: this.context.table()!.ref } : undefined;
    },
    loader: async ({ params }) => (await this.media.get(this.context.game()!.game, params.ref, params.path)).url,
  });

  protected type(value: string): void {
    this.typed = value;
    this.valueChange.emit(value);
  }

  /** This picture in the viewer, among the table's pictures, the open row's as the form has them. */
  protected openPicture(event: Event): void {
    const table = this.context.table()!;
    const f = this.field();
    const key = this.rowKey();
    const values = { ...this.rowValues(), [f.column]: this.shown() };
    const rows = table.rows.some((r) => r.key === key) ? table.rows : [{ key, values }];
    let pictures = tablePictures(table, rows, { key, values });
    let index = pictures.findIndex((p) => p.rowKey === key && p.column === f.column);
    if (index === -1) {
      // A picture the table's list would not count (another kind of file): shown alone.
      const alone: Picture = {
        path: this.path(),
        assetId: this.shown(),
        rowKey: key,
        column: f.column,
        title: nameOf(f),
        field: nameOf(f),
      };
      pictures = [alone];
      index = 0;
    }
    this.imagePreview.open({
      game: this.context.game()!.game,
      ref: table.ref,
      pictures,
      index,
      opener: event.currentTarget as HTMLElement,
    });
  }

  protected async onPick(event: Event): Promise<void> {
    const picker = event.target as HTMLInputElement;
    const file = picker.files?.[0];
    picker.value = "";
    if (!file) return;
    const f = this.field();
    const ext = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toLowerCase() : "";
    if (!(f.accept ?? []).includes(ext)) {
      this.toasts.error(t("Цей тип файлу тут не підходить. Можна: {types}.", { types: (f.accept ?? []).join(", ") }));
      return;
    }
    if (file.size > MAX_BYTES) {
      this.toasts.error(t("Файл завеликий. Найбільше 5 МБ."));
      return;
    }
    const assetId =
      this.value().trim() ||
      `${this.rowKey()}_${f.column}`
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
    if (!ID_RE.test(assetId)) {
      this.ownError.set(t("ID файлу: лише малі латинські літери, цифри та _."));
      document.getElementById(`f-${f.column}`)?.focus();
      return;
    }
    this.ownError.set("");
    this.uploading.set(true);
    const game = this.context.game()!;
    const table = this.context.table()!;
    try {
      const res = await this.api.put<AssetWritten>(
        `/api/games/${enc(game.game)}/collections/${enc(table.collection.id)}/assets/${enc(f.column)}/${enc(assetId)}?ext=${enc(ext)}&row=${enc(this.rowKey())}`,
        file,
      );
      const old = this.registry()[res.asset.id];
      table.registries[f.registry ?? ""] = { ...this.registry(), [res.asset.id]: res.asset.path };
      if (old) this.context.forgetFile(old);
      this.context.forgetFile(res.asset.path);
      this.shown.set(res.asset.id);
      this.uploaded.emit(res);
      this.replaced.update((n) => n + 1);
    } catch (error) {
      this.toasts.error((error as Error).message);
    } finally {
      this.uploading.set(false);
    }
  }
}
