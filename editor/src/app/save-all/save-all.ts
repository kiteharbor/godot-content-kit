import { Injectable, computed, inject, signal } from "@angular/core";
import { Api, ApiError, enc } from "../core/api";
import { localCheck } from "../core/checks";
import { EditorStore, type Unsaved } from "../core/editor-store";
import { Reviews } from "../core/reviews";
import { nameOf, t } from "../core/i18n";
import {
  labelOf,
  NEW_ROW,
  recordingOf,
  type AssetWritten,
  type RowWritten,
  type Table,
  type Values,
} from "../core/models";

export type SaveStatus = "waiting" | "saving" | "saved" | "failed";

/** One thing "Зберегти все" saves, as its list shows it. */
export interface SaveItem extends Unsaved {
  /** The row's label, or "Новий рядок". */
  label: string;
  /** The table's name. */
  table: string;
  status: SaveStatus;
  /** Why it failed, in the server's or the page's words. */
  message: string;
}

/**
 * "Зберегти все": sends the marks of the check that wait on this device (each table's in one
 * commit), then saves every row's edits and every take that wait unsaved, one at a time (each is
 * its own commit, as a save on its own would be), and says how far it got and what failed. A
 * failure moves on to the next; a lost connection or an ended sign-in stops, since the rest would
 * fail the same way. Whatever failed stays unsaved, in memory, for another try.
 */
@Injectable({ providedIn: "root" })
export class SaveAll {
  private readonly api = inject(Api);
  private readonly store = inject(EditorStore);
  private readonly reviews = inject(Reviews);

  readonly items = signal<SaveItem[]>([]);
  readonly running = signal(false);
  /** Why the run stopped before the end, or "". */
  readonly stopped = signal("");
  readonly saved = computed(() => this.items().filter((i) => i.status === "saved").length);
  readonly failed = computed(() => this.items().filter((i) => i.status === "failed").length);

  /** Saves everything unsaved; resolves when the run is over. */
  async run(): Promise<void> {
    if (this.running()) return;
    this.running.set(true);
    this.stopped.set("");
    const marks = this.reviews.unsentTables().map((m) => ({
      ...this.describe({
        id: `${m.game}/${m.collection}/`,
        game: m.game,
        collection: m.collection,
        row: "",
        kind: "marks",
      }),
      label: t("Позначки перевірки: {n}", { n: m.lines }),
    }));
    this.items.set([...marks, ...this.store.unsavedItems().map((u) => this.describe(u))]);
    try {
      for (const item of this.items()) {
        this.set(item.id, item.kind, { status: "saving", message: "" });
        try {
          await this.save(item);
          this.set(item.id, item.kind, { status: "saved" });
        } catch (error) {
          const e = error as ApiError;
          this.set(item.id, item.kind, {
            status: "failed",
            message: e.message || t("Щось пішло не так. Спробуйте ще раз."),
          });
          if (e instanceof ApiError && (e.status === 0 || e.signedOut)) {
            this.stopped.set(e.message);
            break;
          }
        }
      }
    } finally {
      // The lists and an open row take what was saved.
      this.store.writes.update((n) => n + 1);
      this.running.set(false);
    }
  }

  private set(id: string, kind: Unsaved["kind"], change: Partial<SaveItem>): void {
    this.items.update((items) => items.map((i) => (i.id === id && i.kind === kind ? { ...i, ...change } : i)));
  }

  private describe(u: Unsaved): SaveItem {
    const table = this.store.cachedTable(u.game, u.collection);
    const row = table?.rows.find((r) => r.key === u.row);
    return {
      ...u,
      label: u.row === NEW_ROW ? t("Новий рядок") : table && row ? labelOf(table.collection, row) : u.row,
      table: table ? nameOf(table.collection) : u.collection,
      status: "waiting",
      message: "",
    };
  }

  private async save(item: SaveItem): Promise<void> {
    if (item.kind === "marks") return this.reviews.send(`${item.game}/${item.collection}`, true);
    const table = await this.store.table(item.game, item.collection);
    const path = `/api/games/${enc(item.game)}/collections/${enc(item.collection)}`;
    if (item.kind === "take") return this.saveTake(item, table, path);
    const draft = this.store.draft(item.id);
    if (!draft) return;
    if (item.row === NEW_ROW) return this.addRow(item, table, path, draft);
    const row = table.rows.find((r) => r.key === item.row);
    if (!row) throw new ApiError(t("Такого рядка немає. Можливо, його вже видалили."), 404);
    // What the person changed is what differs from where their edits started (the table may have
    // been read again since, with someone else's change to the row): a field they left alone is
    // not sent, and a field they changed goes with the value they started from, so the server
    // refuses it when someone else changed that very field meanwhile.
    const origin = this.store.draftOrigin(item.id) ?? row.values;
    const changed = Object.keys(draft).filter(
      (col) => draft[col] !== (origin[col] ?? "") && draft[col] !== (row.values[col] ?? ""),
    );
    this.check(table, draft, changed, false);
    if (changed.length) {
      const res = await this.api.put<RowWritten>(`${path}/rows/${enc(item.row)}`, {
        values: Object.fromEntries(changed.map((col) => [col, draft[col]])),
        original: Object.fromEntries(changed.map((col) => [col, origin[col] ?? ""])),
      });
      this.store.replaceRow(table, res.row);
      this.store.afterWrite(item.game, table, res, res.row.key);
    }
    this.store.setDraft(item.id, null);
  }

  private async addRow(item: SaveItem, table: Table, path: string, draft: Values): Promise<void> {
    this.check(table, draft, Object.keys(draft), true);
    const res = await this.api.post<RowWritten>(`${path}/rows`, { values: draft });
    table.rows.push(res.row);
    this.store.afterWrite(item.game, table, res, res.row.key);
    this.store.setDraft(item.id, null);
  }

  private async saveTake(item: SaveItem, table: Table, path: string): Promise<void> {
    const take = this.store.take(item.id);
    const rec = recordingOf(table.collection);
    if (!take || !rec) return;
    const res = await this.api.put<AssetWritten>(`${path}/recordings/${enc(item.row)}`, take.blob);
    this.store.recordingWritten(item.game, table, rec.registry, item.row, res.asset.path, res, take);
    this.store.setTake(item.id, null);
  }

  /** The checks the row's form makes before a save, so a value the server would refuse is named. */
  private check(table: Table, values: Values, columns: string[], isNew: boolean): void {
    for (const f of table.collection.fields) {
      if (!columns.includes(f.column) && !(isNew && f.type === "id")) continue;
      const problem = localCheck(f, (values[f.column] ?? "").trim(), isNew);
      if (problem) throw new ApiError(`${nameOf(f)}: ${problem}`, 400);
    }
  }
}
