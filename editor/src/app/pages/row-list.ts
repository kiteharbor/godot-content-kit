import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import { type CheckFilter, EditorStore, type RecordingFilter } from "../core/editor-store";
import { checkable, checkProgress, checkState, checksStandIns, type CheckState } from "../core/review-state";
import { Reviews } from "../core/reviews";
import { Toasts } from "../core/toasts";
import { CHECK_CARDS, labelOf, NEW_ROW, recordingOf, type Row } from "../core/models";
import { lineState, type LineState, percent, progressOf, recordingAssets } from "../core/recording-state";
import { ImagePreview } from "../preview/image-preview";
import { Player } from "../recording/player";
import { pictureFields, pictureOf, tablePictures } from "../preview/pictures";
import { UnsentMarks } from "../recording/unsent-marks";
import { FreshNote } from "../shared/fresh-note";
import { Icon } from "../shared/icon";
import { ShowFilter } from "../shared/show-filter";
import { CollectionContext } from "./collection-context";
import { Thumb } from "./thumb";
import { nameOf, t } from "../core/i18n";

/** Which lines a filter shows: every one, or those in one state. */
const SHOWS: Record<RecordingFilter, LineState | null> = {
  all: null,
  missing: "missing",
  stand_in: "stand_in",
  done: "recorded",
};

/**
 * The rows of a table: how fresh the table is, a search, "add a row", and one line per row with its
 * picture, its label and key, a mark for unsaved changes, another for saved ones that wait for
 * approval and, in a table of lines to record, whether each has a recording (or only a stand-in
 * take, such as a TTS voice, where the game names a stand-in folder), how many do, and a filter by
 * that. A press on a row's picture opens it in the viewer, which steps through the pictures of the
 * rows the list shows.
 */
@Component({
  selector: "app-row-list",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FreshNote, Icon, RouterLink, ShowFilter, Thumb, UnsentMarks],
  host: { class: "ce-pane ce-list", "[attr.aria-label]": "t('Рядки таблиці')", role: "region" },
  templateUrl: "./row-list.html",
})
export class RowList {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly context = inject(CollectionContext);
  private readonly store = inject(EditorStore);
  private readonly preview = inject(ImagePreview);
  private readonly reviews = inject(Reviews);
  private readonly toasts = inject(Toasts);
  /** Primed by the press that opens the check's cards, so the first card's take plays at once. */
  protected readonly player = inject(Player);
  private readonly list = viewChild<ElementRef<HTMLElement>>("list");
  protected readonly NEW_ROW = NEW_ROW;
  protected readonly CHECK_CARDS = CHECK_CARDS;

  protected readonly game = computed(() => this.context.game()!.game);
  protected readonly table = computed(() => this.context.table()!);
  protected readonly c = computed(() => this.table().collection);
  private readonly id = computed(() => `${this.game()}/${this.c().id}`);
  protected readonly rec = computed(() => recordingOf(this.c()));
  /** The recording's stand-in takes, when the game has them. */
  protected readonly standIn = computed(() => this.rec()?.stand_in ?? null);
  private readonly assets = computed(() => {
    this.context.version();
    const rec = this.rec();
    return rec ? recordingAssets(this.table(), rec) : {};
  });
  /** The filter's options: a stand-in's only when the game has one. */
  protected readonly filters = computed(() => {
    const standIn = this.standIn();
    return [
      { value: "all" as const, label: t("Усі") },
      { value: "missing" as const, label: t("Без запису") },
      ...(standIn ? [{ value: "stand_in" as const, label: nameOf(standIn) }] : []),
      { value: "done" as const, label: t("Записані") },
    ];
  });
  private readonly thumbField = computed(() => pictureFields(this.c())[0] ?? null);
  protected readonly thumbColumn = computed(() => this.thumbField()?.column ?? "");

  protected readonly search = signal(this.store.searches.get(this.id()) ?? "");
  protected readonly filter = signal<RecordingFilter>(this.store.filters.get(this.id()) ?? "all");
  protected readonly checkFilter = signal<CheckFilter>(this.store.checkFilters.get(this.id()) ?? "all");
  protected readonly filtered = computed(
    () => this.search().trim() !== "" || this.filter() !== "all" || this.checkFilter() !== "all",
  );

  /** The table checks its stand-in takes (a TTS voice): the check's marks, counts and filter show. */
  protected readonly checks = computed(() => checksStandIns(this.rec()));
  /** Line key -> its check, as the page has it now. */
  private readonly checkMarks = computed(() => {
    this.reviews.revision();
    this.context.version();
    return this.table().reviews ?? {};
  });
  protected readonly checked = computed(() =>
    checkProgress(this.rec() ?? {}, this.assets(), this.context.rows(), this.checkMarks()),
  );
  protected readonly checkFilters = computed(() => {
    const p = this.checked();
    return [
      { value: "all" as const, label: t("Усі фрази") },
      { value: "unchecked" as const, label: t("Не перевірені ({n})", { n: p.unchecked }) },
      { value: "wrong" as const, label: t("Неправильні ({n})", { n: p.wrong }) },
      { value: "remade" as const, label: t("Перероблені, послухати ще раз ({n})", { n: p.remade }) },
      { value: "ok" as const, label: t("Правильні ({n})", { n: p.ok }) },
    ];
  });

  protected readonly total = computed(() => this.context.rows().length);
  protected readonly progress = computed(() => progressOf(this.rec() ?? {}, this.assets(), this.context.rows()));
  protected readonly done = computed(() => this.progress().recorded);
  protected readonly percent = computed(() => percent(this.done(), this.total()));
  /** The stand-ins' part of the bar: their share, at most what the recorded part leaves. */
  protected readonly standInPercent = computed(() =>
    Math.min(percent(this.progress().standIn, this.total()), 100 - this.percent()),
  );

  protected readonly rows = computed(() => {
    const q = this.search().trim().toLowerCase();
    const shows = SHOWS[this.filter()] ?? null;
    const check = this.checks() ? this.checkFilter() : "all";
    return this.context
      .rows()
      .filter(
        (r) =>
          (!q ||
            r.key.toLowerCase().includes(q) ||
            Object.values(r.values).some((v) => String(v).toLowerCase().includes(q))) &&
          (shows === null || this.state(r) === shows) &&
          (check === "all" || this.check(r) === check),
      );
  });

  constructor() {
    // The open row stays in sight inside the list on wide screens.
    effect(() => {
      const key = this.context.current();
      const list = this.list()?.nativeElement;
      if (!key || !list || !window.matchMedia("(min-width: 900px)").matches) return;
      requestAnimationFrame(() => {
        const item = list.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
        if (!item) return;
        const lr = list.getBoundingClientRect();
        const ir = item.getBoundingClientRect();
        if (ir.top < lr.top) list.scrollTop -= lr.top - ir.top + 8;
        else if (ir.bottom > lr.bottom) list.scrollTop += ir.bottom - lr.bottom + 8;
      });
    });
  }

  protected label(r: Row): string {
    return labelOf(this.c(), r);
  }

  /** Whether a line has no file, a stand-in only or a person's recording. */
  protected state(r: Row): LineState {
    return lineState(this.rec() ?? {}, this.assets(), r.key);
  }

  /** A stand-in line's check, or null for a line with nothing to check (a person's take, no file). */
  protected check(r: Row): CheckState | null {
    const rec = this.rec();
    if (!rec || !checkable(rec, this.assets(), r.key)) return null;
    return checkState(this.checkMarks()[r.key]);
  }

  protected unsaved(key: string): boolean {
    this.store.unsaved();
    return this.store.hasUnsaved(`${this.id()}/${key}`);
  }

  /**
   * The rows with saved edits the game does not have yet: those the store last read, and the ones
   * this page has saved since. None while the store knows nothing (the read failed, or nothing waits).
   */
  private readonly waitingRows = computed(() => this.store.waitingRows(this.game(), this.c().id));

  protected waits(key: string): boolean {
    return this.waitingRows().has(key);
  }

  /** The picture's path when the row has one the list can show. */
  protected thumbPath(r: Row): string | null {
    const f = this.thumbField();
    return f ? pictureOf(this.table(), f, r.values) : null;
  }

  /** The row's picture in the viewer, with the pictures of the rows in the list around it. */
  protected openPicture(r: Row, event: Event): void {
    const pictures = tablePictures(this.table(), this.rows());
    const index = pictures.findIndex((p) => p.rowKey === r.key && p.column === this.thumbColumn());
    if (index === -1) return;
    this.preview.open({
      game: this.game(),
      ref: this.table().ref,
      pictures,
      index,
      opener: event.currentTarget as HTMLElement,
    });
  }

  protected hasThumbs(): boolean {
    return !!this.thumbField();
  }

  protected setSearch(value: string): void {
    this.search.set(value);
    this.store.searches.set(this.id(), value);
  }

  protected setFilter(value: RecordingFilter): void {
    this.filter.set(value);
    this.store.filters.set(this.id(), value);
  }

  protected setCheckFilter(value: CheckFilter): void {
    this.checkFilter.set(value);
    this.store.checkFilters.set(this.id(), value);
  }

  /** Reads the table again; a read that fails says why and leaves the list as it is. */
  protected async reload(): Promise<void> {
    try {
      await this.context.reload();
    } catch (error) {
      this.toasts.error((error as Error).message);
    }
  }

  protected clear(event: Event): void {
    event.preventDefault();
    this.setSearch("");
    this.setFilter("all");
    this.setCheckFilter("all");
  }
}
