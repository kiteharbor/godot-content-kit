import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Api, enc } from "../core/api";
import { EditorStore } from "../core/editor-store";
import { Head } from "../core/head";
import { nameOf, t } from "../core/i18n";
import {
  recordingOf,
  type Changes,
  type CollectionChanges,
  type FieldChange,
  type Published,
  type RowChange,
  type RowReverted,
} from "../core/models";
import { Toasts } from "../core/toasts";
import { when } from "../history/history";
import { Icon } from "../shared/icon";
import { Loading } from "../shared/loading";
import { Problem } from "../shared/problem";
import { confirmDialog } from "../shared/wb/dialog.js";
import { ChangeField } from "./change-field";

/** Whether a field has anything on the one side a new or a deleted row shows. */
function filled(f: FieldChange, side: "before" | "after"): boolean {
  return !!(f[side] ?? "").trim() || !!f.files?.[side] || (!!f.takes && f.takes[side] !== "missing");
}

/**
 * Everything saved in the editor that the game does not have yet, table by table and row by row:
 * what each row has in the game now beside what it gets once the owner approves, who saved it and
 * when, and a button that puts the row back as the game has it (a new change, like any save). The
 * owner also gets the way to the same changes on GitHub and, when the server says they may,
 * "Опублікувати в гру", which sends everything listed into the game.
 */
@Component({
  selector: "app-changes-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChangeField, Icon, Loading, Problem, RouterLink],
  templateUrl: "./changes-page.html",
})
export class ChangesPage {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  private readonly store = inject(EditorStore);
  private readonly api = inject(Api);
  private readonly toasts = inject(Toasts);
  private readonly head = inject(Head);
  /** From the address. */
  readonly game = input.required<string>();

  protected readonly data = resource({
    params: () => this.game(),
    loader: async ({ params }) => {
      const [me, game, changes] = await Promise.all([
        this.store.loadMe(),
        this.store.game(params),
        this.store.changes(params),
      ]);
      return { me, game, changes };
    },
  });
  /** What was read, while there is anything: a resource that failed has no value to ask for. */
  private readonly loaded = computed(() => (this.data.hasValue() ? this.data.value() : undefined));
  /** The row being put back, as "table/key". */
  protected readonly reverting = signal<string | null>(null);
  protected readonly publishing = signal(false);

  /** How many rows are listed. */
  protected readonly count = computed(
    () => this.loaded()?.changes.collections.reduce((n, c) => n + c.rows.length, 0) ?? 0,
  );
  /** Nothing waits: no row, no other file, nothing left out. */
  protected readonly empty = computed(() => {
    const changes = this.loaded()?.changes;
    return !!changes && !this.count() && !changes.other.length && !changes.more;
  });
  /**
   * Whether the game would take the edits now, for a person who may publish them: the server says
   * so only to such a person, and refuses anyone else's try anyway. Null for everyone else, and
   * when nothing waits.
   */
  protected readonly publishState = computed(() => {
    const d = this.loaded();
    return d && d.me.publish && !this.empty() ? (d.changes.publish ?? null) : null;
  });

  constructor() {
    effect(() => {
      const d = this.loaded();
      if (!d) return;
      this.head.set(() => ({
        title: t("Зміни, що чекають на схвалення"),
        subtitle: nameOf(d.game),
        home: `/${d.game.game}`,
        back: `/${d.game.game}`,
        backTitle: t("До всіх таблиць гри"),
      }));
    });
  }

  /** Reads the changes again. */
  protected refresh(): void {
    this.store.forgetChanges(this.game());
    this.data.reload();
  }

  protected id(c: CollectionChanges, row: RowChange): string {
    return `${c.id}/${row.key}`;
  }

  protected label(row: RowChange): string {
    return row.label.trim() || row.key;
  }

  /** When and by whom: "7 лист., 21:14 · Ольга, Тарас"; "" when the server knows neither. */
  protected made(row: RowChange): string {
    return [row.date ? when(row.date) : "", row.authors.join(", ")].filter(Boolean).join(" · ");
  }

  /** The fields a row shows: every changed one, or those a new (or deleted) row has anything in. */
  protected fields(row: RowChange): FieldChange[] {
    if (row.kind === "changed") return row.fields;
    const side = row.kind === "added" ? "after" : "before";
    return row.fields.filter((f) => filled(f, side));
  }

  /** What the table calls its stand-in takes, when the page has read the table; null otherwise. */
  protected standIn(collection: string): string | null {
    const table = this.store.cachedTable(this.game(), collection);
    const standIn = table && recordingOf(table.collection)?.stand_in;
    return standIn ? nameOf(standIn) : null;
  }

  protected kindName(kind: RowChange["kind"]): string {
    return kind === "added" ? t("новий рядок") : kind === "deleted" ? t("видалено") : t("змінено");
  }

  protected backName(kind: RowChange["kind"]): string {
    return kind === "added"
      ? t("Прибрати новий рядок")
      : kind === "deleted"
        ? t("Повернути рядок")
        : t("Повернути як у грі");
  }

  /** Puts one row back as the game has it, after a yes: saved as a new change, like any other. */
  protected async putBack(changes: Changes, c: CollectionChanges, row: RowChange): Promise<void> {
    const name = this.label(row);
    const yes = await confirmDialog(
      row.kind === "added"
        ? {
            title: t("Прибрати новий рядок «{name}»?", { name }),
            body: t(
              "Рядок зникне з редактора і в гру не потрапить. Якщо він знадобиться, його доведеться додати заново.",
            ),
            confirm: t("Так, прибрати"),
            cancel: t("Ні"),
            close: t("Закрити"),
            danger: true,
          }
        : row.kind === "deleted"
          ? {
              title: t("Повернути рядок «{name}»?", { name }),
              body: t(
                "Рядок знову буде в редакторі, такий самий, як у грі. Це збережеться як нова зміна: якщо треба, рядок можна видалити ще раз.",
              ),
              confirm: t("Так, повернути"),
              cancel: t("Ні"),
              close: t("Закрити"),
            }
          : {
              title: t("Повернути рядок «{name}» як у грі?", { name }),
              body: t(
                "Рядок стане таким, як у грі зараз, і зникне з цього списку. Це збережеться як нова зміна: теперішній текст залишиться в «Попередніх версіях» рядка, його можна буде повернути.",
              ),
              confirm: t("Так, повернути"),
              cancel: t("Ні"),
              close: t("Закрити"),
            },
    );
    if (!yes) return;
    const game = this.game();
    this.reverting.set(this.id(c, row));
    try {
      const res = await this.api.post<RowReverted>(
        `/api/games/${enc(game)}/collections/${enc(c.id)}/rows/${enc(row.key)}/revert`,
        { ref: changes.base, head: changes.head },
      );
      this.store.reverted(game, c.id, res);
      this.toasts.ok(
        !res.changed
          ? t("Рядок уже такий.")
          : row.kind === "added"
            ? t("Новий рядок прибрано.")
            : row.kind === "deleted"
              ? t("Рядок повернуто.")
              : t("Рядок знову такий, як у грі."),
      );
      this.data.reload();
    } catch (error) {
      this.toasts.error((error as Error).message);
    } finally {
      this.reverting.set(null);
    }
  }

  /** Sends everything listed into the game, after a yes; the server refuses anyone but the owner. */
  protected async publish(changes: Changes): Promise<void> {
    const yes = await confirmDialog({
      title: t("Опублікувати зміни в гру?"),
      body: t(
        "Усі зміни з цього списку потраплять у гру, яка вже є в людей на телефонах. Забрати їх назад звідси не вийде.",
      ),
      confirm: t("Так, опублікувати"),
      cancel: t("Ні"),
      close: t("Закрити"),
    });
    if (!yes) return;
    const game = this.game();
    this.publishing.set(true);
    try {
      const res = await this.api.post<Published>(`/api/games/${enc(game)}/publish`, { head: changes.head });
      const now = this.store.published(game, res);
      this.data.update((d) => d && { ...d, changes: now });
      this.toasts.ok(t("Опубліковано. Гра отримає зміни за кілька хвилин."));
    } catch (error) {
      this.toasts.error((error as Error).message);
    } finally {
      this.publishing.set(false);
    }
  }
}
