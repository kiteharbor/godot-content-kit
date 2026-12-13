import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
  type OnInit,
} from "@angular/core";
import { NgTemplateOutlet } from "@angular/common";
import { Router, RouterLink } from "@angular/router";
import { Api, ApiError, enc } from "../core/api";
import { localCheck } from "../core/checks";
import { EditorStore } from "../core/editor-store";
import { Head } from "../core/head";
import {
  ID_RE,
  labelOf,
  NEW_ROW,
  recordingOf,
  titleOf,
  type AssetWritten,
  type Field,
  type RowWritten,
  type Values,
  type Written,
} from "../core/models";
import { autoplay, setAutoplay } from "../core/autoplay";
import { Toasts } from "../core/toasts";
import { RowHistory } from "../history/row-history";
import { Player } from "../recording/player";
import { RecordingPanel } from "../recording/recording-panel";
import { StandInCheck } from "../recording/stand-in-check";
import { recordingAssets } from "../core/recording-state";
import { checkable } from "../core/review-state";
import { CopyButton } from "../shared/copy-button";
import { FreshNote } from "../shared/fresh-note";
import { Icon } from "../shared/icon";
import { media } from "../shared/media";
import { confirmDialog } from "../shared/wb/dialog.js";
import { AssetField } from "./asset-field";
import { CollectionContext } from "./collection-context";
import { keyTarget, rowAction } from "./row-keys";
import { hintOf, nameOf, t } from "../core/i18n";

const pick = (values: Values, keys: string[]): Values => Object.fromEntries(keys.map((k) => [k, values[k] ?? ""]));

/** A textarea as tall as its text. */
function grow(t: HTMLTextAreaElement): void {
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight + 2}px`;
}

/**
 * The open row: its recording (for lines to be spoken), its fields and the save bar. Edits wait in
 * memory per row until saved, so leaving and coming back finds them; the save bar shows while
 * there are any.
 */
@Component({
  selector: "app-row-editor",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AssetField,
    CopyButton,
    FreshNote,
    Icon,
    NgTemplateOutlet,
    RecordingPanel,
    RouterLink,
    RowHistory,
    StandInCheck,
  ],
  templateUrl: "./row-editor.html",
  host: { "(document:keydown)": "onKey($event)" },
})
export class RowEditor implements OnInit {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly hintOf = hintOf;
  protected readonly context = inject(CollectionContext);
  private readonly store = inject(EditorStore);
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly head = inject(Head);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly player = inject(Player);
  protected readonly autoplay = autoplay;
  protected readonly setAutoplay = setAutoplay;
  /** The recording panel, for the bar's "Слухати". */
  protected readonly panel = viewChild(RecordingPanel);
  /** The check of the line's stand-in take, for its keys. */
  protected readonly check = viewChild(StandInCheck);

  /** The list is beside the row, with its own note of how fresh the table is; a phone shows the note over the form. */
  protected readonly wide = media("(min-width: 900px)");

  /** The row's key, or "+" for a new row. */
  readonly rowKey = input.required<string>();

  protected readonly game = computed(() => this.context.game()!);
  protected readonly table = computed(() => this.context.table()!);
  protected readonly c = computed(() => this.table().collection);
  protected readonly isNew = computed(() => this.rowKey() === NEW_ROW);
  protected readonly row = computed(() => {
    this.context.version();
    return this.isNew() ? null : (this.table().rows.find((r) => r.key === this.rowKey()) ?? null);
  });
  private readonly draftKey = computed(() => `${this.game().game}/${this.c().id}/${this.rowKey()}`);
  protected readonly rec = computed(() => recordingOf(this.c()));
  protected readonly withPanel = computed(() => !!this.rec() && !this.isNew());
  /** The line plays a stand-in take that the table checks. */
  protected readonly checks = computed(() => {
    this.context.version();
    const rec = this.rec();
    return !!rec && !this.isNew() && checkable(rec, recordingAssets(this.table(), rec), this.rowKey());
  });
  protected readonly formFields = computed(() =>
    this.c().fields.filter((f) => f.type !== "recording" && this.context.fieldShows(f)),
  );
  private readonly writable = computed(() =>
    this.formFields()
      .filter((f) => f.type !== "readonly" && (f.type !== "id" || this.isNew()))
      .map((f) => f.column),
  );

  protected readonly original = signal<Values>({});
  protected readonly values = signal<Values>({});
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly restored = signal(false);
  protected readonly saving = signal(false);
  /** Someone else changed the row since it was read: the save was refused. */
  protected readonly conflict = signal<string | null>(null);

  protected readonly changed = computed(() =>
    this.writable().filter((col) => (this.values()[col] ?? "") !== (this.original()[col] ?? "")),
  );
  protected readonly showBar = computed(() => this.isNew() || this.changed().length > 0);

  /** Previous and next step through the rows of the chosen game version, or every row when this one is outside it. */
  protected readonly steps = computed(() => {
    const rows = this.context.rows();
    return this.row() && !rows.includes(this.row()!) ? this.table().rows : rows;
  });
  protected readonly index = computed(() => (this.row() ? this.steps().indexOf(this.row()!) : -1));
  protected readonly previous = computed(() => (this.index() > 0 ? this.steps()[this.index() - 1].key : null));
  protected readonly next = computed(() => (this.index() >= 0 ? (this.steps()[this.index() + 1]?.key ?? null) : null));

  /** A step to another row from the bar or the keys: with autoplay on, that row's take plays when it opens. */
  protected stepping(key: string): void {
    if (!this.rec() || !autoplay()) return;
    this.player.prime();
    this.player.arm(key);
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented || event.repeat || this.isNew()) return;
    const action = rowAction(event, keyTarget(document.activeElement), {
      dialogOpen: !!document.querySelector("dialog[open]"),
      canPlay: !!this.panel(),
      canCheck: !!this.check(),
    });
    if (!action) return;
    event.preventDefault();
    if (action === "play") {
      this.panel()?.toggle();
      return;
    }
    if (action === "right" || action === "wrong") {
      if (action === "right") this.check()?.right();
      else this.check()?.wrong();
      return;
    }
    const key = action === "previous" ? this.previous() : this.next();
    if (!key) return;
    this.stepping(key);
    void this.router.navigate(this.link(key));
  }

  protected readonly blocked = computed(() =>
    ID_RE.test(this.rowKey())
      ? null
      : t("Код цього рядка має символи, яких не може бути в імені файлу, тож запис для нього додати не можна."),
  );
  protected readonly notes = computed(() => {
    const rec = this.rec();
    return rec
      ? rec.note_columns.map((col) => ({ title: titleOf(this.c(), col), value: this.values()[col] ?? "" }))
      : [];
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    // A toast shown while the save bar is up sits above it.
    effect(() => document.body.classList.toggle("ce-has-savebar", this.showBar()));
    destroyRef.onDestroy(() => document.body.classList.remove("ce-has-savebar"));
    // On a phone Back returns to the list; wide, the list is beside the row and Back leaves the table.
    const wide = window.matchMedia("(min-width: 900px)");
    const setHead = () => this.setHead(wide.matches);
    wide.addEventListener("change", setHead);
    destroyRef.onDestroy(() => wide.removeEventListener("change", setHead));
    afterNextRender(() => {
      setHead();
      for (const area of document.querySelectorAll<HTMLTextAreaElement>(".ce-detail textarea")) grow(area);
    });
    // The row was written from outside this form ("Зберегти все", a version brought back): the form
    // takes the saved values, and keeps edits that still wait unsaved.
    let seen = this.store.writes();
    effect(() => {
      const writes = this.store.writes();
      if (writes === seen) return;
      seen = writes;
      untracked(() => this.resync());
    });
  }

  ngOnInit(): void {
    const saved = this.row()?.values ?? Object.fromEntries(this.formFields().map((f) => [f.column, ""]));
    const draft = this.store.draft(this.draftKey());
    // Edits kept from an earlier visit start where they started then: the table may have been read
    // again since, and the row may hold someone else's change now (takeSaved tells the two apart).
    const origin = (draft && this.store.draftOrigin(this.draftKey())) || saved;
    this.original.set(origin);
    this.values.set({ ...origin, ...draft });
    if (draft && origin !== saved) this.takeSaved(saved);
    this.restored.set(!!this.store.draft(this.draftKey()));
    this.context.current.set(this.isNew() ? undefined : this.rowKey());
    if (!this.isNew()) this.context.lastRow.set(this.rowKey());
  }

  /**
   * The form takes the row as it is saved now. Of the edits that wait unsaved it keeps what the
   * person changed: a field they left alone shows what is saved, which someone else may have
   * changed since (the edits are kept as whole rows, so the rest of one would undo that). A field
   * they are editing keeps the value they started from, so a save still says when someone else
   * changed that very field meanwhile; `settle`: the person asked for the saved row after such a
   * refusal, and their edit now starts from it.
   */
  private takeSaved(saved: Values, settle = false): void {
    const before = this.original();
    const draft = this.store.draft(this.draftKey());
    // What the person changed, but for a field that is saved with their very value now (someone
    // else's save, or their own upload).
    const mine = Object.fromEntries(
      Object.entries(draft ?? {}).filter(
        ([col, value]) => value !== (before[col] ?? "") && value !== (saved[col] ?? ""),
      ),
    );
    const started = settle ? {} : Object.fromEntries(Object.keys(mine).map((col) => [col, before[col] ?? ""]));
    this.original.set({ ...saved, ...started });
    this.values.set({ ...saved, ...mine });
    if (draft)
      this.store.setDraft(
        this.draftKey(),
        this.changed().length ? pick(this.values(), this.writable()) : null,
        this.original(),
      );
  }

  private resync(): void {
    const row = this.row();
    if (!row) return;
    this.takeSaved(row.values);
    const draft = this.store.draft(this.draftKey());
    if (!draft) {
      this.restored.set(false);
      this.errors.set({});
      this.conflict.set(null);
    }
    afterNextRender(
      () => {
        for (const area of document.querySelectorAll<HTMLTextAreaElement>(".ce-detail textarea")) grow(area);
      },
      { injector: this.injector },
    );
  }

  private setHead(wide: boolean): void {
    const game = this.game();
    const list = `/${game.game}/${this.c().id}`;
    this.head.set(() => ({
      title: nameOf(this.c()),
      subtitle: nameOf(game),
      home: `/${game.game}`,
      back: wide ? `/${game.game}` : list,
      backTitle: wide ? t("До всіх таблиць гри") : t("До таблиці «{name}»", { name: nameOf(this.c()) }),
    }));
  }

  protected label(): string {
    const row = this.row();
    return row ? labelOf(this.c(), row) : "";
  }

  protected link(key: string): string[] {
    return ["/", this.game().game, this.c().id, key];
  }

  protected set(column: string, value: string): void {
    this.values.update((v) => ({ ...v, [column]: value }));
    this.errors.update((e) => ({ ...e, [column]: "" }));
    this.store.setDraft(
      this.draftKey(),
      this.changed().length ? pick(this.values(), this.writable()) : null,
      this.original(),
    );
  }

  protected onTextarea(column: string, event: Event): void {
    const t = event.target as HTMLTextAreaElement;
    this.set(column, t.value);
    grow(t);
  }

  protected readOnly(f: Field): boolean {
    return f.type === "readonly" || (f.type === "id" && !this.isNew());
  }

  /** Fields of words get "Копіювати" beside their name (a read-only field too, when it has a value). */
  protected copyable(f: Field): boolean {
    return f.type === "text" || f.type === "longtext" || f.type === "url";
  }

  protected urlOk(value: string | undefined): boolean {
    return /^https?:\/\/\S+$/i.test((value ?? "").trim());
  }

  protected selectOptions(f: Field): string[] {
    const options = f.options ?? [];
    const value = this.values()[f.column];
    // The row's own value stays selectable even when it is not in the list.
    return value && !options.includes(value) ? [...options, value] : options;
  }

  private collPath(): string {
    return `/api/games/${enc(this.game().game)}/collections/${enc(this.c().id)}`;
  }

  /** `key`: the row written, which the list marks as waiting for approval; none for a row deleted. */
  private wrote(written: Written, key?: string): void {
    this.store.afterWrite(this.game().game, this.table(), written, key);
    this.store.setDraft(this.draftKey(), null);
    this.context.changed();
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.conflict.set(null);
    for (const f of this.formFields()) {
      if (!this.writable().includes(f.column)) continue;
      const problem = localCheck(f, (this.values()[f.column] ?? "").trim(), this.isNew());
      if (problem) {
        this.errors.set({ [f.column]: problem });
        document.getElementById(`f-${f.column}`)?.focus();
        return;
      }
    }
    this.saving.set(true);
    try {
      if (this.isNew()) {
        const res = await this.api.post<RowWritten>(`${this.collPath()}/rows`, {
          values: pick(this.values(), this.writable()),
        });
        this.table().rows.push(res.row);
        this.wrote(res, res.row.key);
        await this.router.navigate(this.link(res.row.key), { replaceUrl: true });
        this.toasts.ok(t("Рядок додано. Зміни чекають на перевірку."));
      } else {
        const changed = this.changed();
        if (!changed.length) {
          this.toasts.ok(t("Змін немає."));
          return;
        }
        const res = await this.api.put<RowWritten>(`${this.collPath()}/rows/${enc(this.rowKey())}`, {
          values: pick(this.values(), changed),
          original: pick(this.original(), changed),
        });
        this.store.replaceRow(this.table(), res.row);
        this.wrote(res, res.row.key);
        this.original.set(res.row.values);
        this.values.set({ ...res.row.values });
        this.restored.set(false);
        this.toasts.ok(res.changed ? t("Збережено. Зміни чекають на перевірку.") : t("Збережено."));
      }
    } catch (error) {
      const e = error as ApiError;
      if (e.status === 409) this.conflict.set(e.message);
      else this.toasts.error(e.message);
    } finally {
      this.saving.set(false);
    }
  }

  protected revert(): void {
    this.store.setDraft(this.draftKey(), null);
    if (this.isNew()) {
      void this.router.navigate(["/", this.game().game, this.c().id]);
      return;
    }
    // The row as it is saved now: where an edit started may be older (takeSaved), and is gone with the edit.
    const saved = this.row()?.values ?? this.original();
    this.original.set(saved);
    this.values.set({ ...saved });
    this.errors.set({});
    this.restored.set(false);
  }

  protected async reload(): Promise<void> {
    try {
      await this.context.reload();
    } catch (error) {
      // The table on the page stays, and the notice with it, for another try.
      this.toasts.error((error as Error).message);
      return;
    }
    this.conflict.set(null);
    const row = this.row();
    if (row) this.takeSaved(row.values, true);
  }

  protected async remove(): Promise<void> {
    const yes = await confirmDialog({
      title: t("Видалити рядок «{name}»?", { name: this.label() }),
      body: t("Видалення теж піде на перевірку, як і будь-яка інша зміна."),
      confirm: t("Так, видалити"),
      cancel: t("Ні, залишити"),
      close: t("Закрити"),
      danger: true,
    });
    if (!yes) return;
    try {
      const res = await this.api.delete<Written>(`${this.collPath()}/rows/${enc(this.rowKey())}`);
      const table = this.table();
      table.rows = table.rows.filter((r) => r.key !== this.rowKey());
      this.store.setTake(this.draftKey(), null);
      this.wrote(res);
      await this.router.navigate(["/", this.game().game, this.c().id], { replaceUrl: true });
      this.toasts.ok(t("Рядок видалено. Зміни чекають на перевірку."));
    } catch (error) {
      this.toasts.error((error as Error).message);
    }
  }

  /** A file was uploaded for one of the row's fields: the row as the server has it now. */
  protected onUploaded(column: string, res: AssetWritten): void {
    if (res.row) this.store.replaceRow(this.table(), res.row);
    this.store.afterWrite(this.game().game, this.table(), res, this.rowKey());
    this.context.changed();
    // The row as the server has it now may hold someone else's save too: the form takes it and
    // keeps the person's own edits (takeSaved), and the file's field is the one just saved.
    this.takeSaved(res.row?.values ?? { ...this.original(), [column]: res.asset.id });
    this.original.update((o) => ({ ...o, [column]: res.asset.id }));
    this.values.update((v) => ({ ...v, [column]: res.asset.id }));
    this.store.setDraft(
      this.draftKey(),
      this.changed().length ? pick(this.values(), this.writable()) : null,
      this.original(),
    );
    this.toasts.ok(t("Файл завантажено. Зміни чекають на перевірку."));
  }

  /** A line was checked: on to the next that waits for a check, or, with none left, say so. */
  protected onChecked(key: string | null): void {
    if (!key) {
      this.toasts.ok(t("Усі фрази з таким голосом перевірено."));
      return;
    }
    this.stepping(key);
    void this.router.navigate(this.link(key));
  }

  /** The recording was saved (the panel has noted it in the table): the list shows the line as recorded. */
  protected onRecordingSaved(written: AssetWritten): void {
    this.context.changed();
    this.toasts.ok(written.changed ? t("Запис збережено. Він чекає на перевірку.") : t("Запис збережено."));
  }
}
