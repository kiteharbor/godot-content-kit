import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from "@angular/core";
import { Api, enc } from "../core/api";
import { EditorStore } from "../core/editor-store";
import { nameOf, t } from "../core/i18n";
import type { Row, RowWritten } from "../core/models";
import { Toasts } from "../core/toasts";
import { CollectionContext } from "../pages/collection-context";
import { Icon } from "../shared/icon";
import { confirmDialog } from "../shared/wb/dialog.js";
import { madeText, when, type RowHistoryData, type RowVersion } from "./history";

/**
 * "Попередні версії" under a row's form: the row's earlier texts from git, newest first, each with
 * what differed from now and "Повернути цю версію", which saves it as a new change (so it can be
 * undone the same way). Read when it opens, and again after the row is written while it is open.
 */
@Component({
  selector: "app-row-history",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  templateUrl: "./row-history.html",
})
export class RowHistory {
  protected readonly t = t;
  protected readonly madeText = madeText;
  private readonly context = inject(CollectionContext);
  private readonly store = inject(EditorStore);
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);

  /** The row as it is saved now. */
  readonly row = input.required<Row>();
  /** The form has unsaved edits: a version cannot come back over them. */
  readonly unsaved = input(false);

  protected readonly open = signal(false);
  protected readonly data = signal<RowHistoryData | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The commit being brought back. */
  protected readonly restoring = signal<string | null>(null);

  private readonly c = computed(() => this.context.table()!.collection);
  private readonly path = computed(
    () => `/api/games/${enc(this.context.game()!.game)}/collections/${enc(this.c().id)}/rows/${enc(this.row().key)}`,
  );

  constructor() {
    // Saved again while open (here or by "Зберегти все"): read the history again.
    let seen = "";
    effect(() => {
      const now = JSON.stringify(this.row().values);
      if (seen && now !== seen && untracked(this.open)) untracked(() => void this.load());
      seen = now;
    });
  }

  /** The fields that differ from now, by name, with their value then. */
  protected changes(v: RowVersion): { name: string; value: string }[] {
    const now = this.row().values;
    return this.c()
      .fields.filter((f) => Object.hasOwn(v.values, f.column) && v.values[f.column] !== (now[f.column] ?? ""))
      .map((f) => ({ name: nameOf(f), value: v.values[f.column] }));
  }

  protected onToggle(event: Event): void {
    this.open.set((event.target as HTMLDetailsElement).open);
    if (this.open() && !this.data() && !this.loading()) void this.load();
  }

  /** Which read is the newest: an older answer that arrives late is dropped. */
  private reads = 0;

  protected async load(): Promise<void> {
    const read = ++this.reads;
    this.loading.set(true);
    this.error.set(null);
    try {
      const data = await this.api.get<RowHistoryData>(`${this.path()}/history`);
      if (read === this.reads) this.data.set(data);
    } catch (e) {
      if (read === this.reads) this.error.set((e as Error).message);
    } finally {
      if (read === this.reads) this.loading.set(false);
    }
  }

  protected async restore(v: RowVersion): Promise<void> {
    const yes = await confirmDialog({
      title: t("Повернути цю версію рядка?"),
      body: v.date
        ? t(
            "Рядок стане таким, яким був {when}. Теперішній текст залишиться в історії, його теж можна буде повернути.",
            { when: when(v.date) },
          )
        : t(
            "Рядок стане таким, яким був раніше. Теперішній текст залишиться в історії, його теж можна буде повернути.",
          ),
      confirm: t("Так, повернути"),
      cancel: t("Ні"),
      close: t("Закрити"),
    });
    if (!yes) return;
    this.restoring.set(v.ref);
    try {
      const res = await this.api.post<RowWritten>(`${this.path()}/restore`, { ref: v.ref });
      const table = this.context.table()!;
      this.store.replaceRow(table, res.row);
      this.store.afterWrite(this.context.game()!.game, table, res, res.row.key);
      // The form and the list take the row as it is now.
      this.store.writes.update((n) => n + 1);
      this.toasts.ok(res.changed ? t("Версію повернуто. Зміни чекають на перевірку.") : t("Рядок уже такий."));
    } catch (e) {
      this.toasts.error((e as Error).message);
    } finally {
      this.restoring.set(null);
    }
  }
}
