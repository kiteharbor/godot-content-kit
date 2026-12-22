import { Injectable, computed, inject, signal } from "@angular/core";
import { EditorStore } from "../core/editor-store";
import { LOOK_AGAIN_AFTER_MS, movedSince } from "../core/freshness";
import { Reviews } from "../core/reviews";
import { MediaFiles } from "../core/media-files";
import type { Field, Game, Row, Table } from "../core/models";
import { ALL, chosenVersion, rowVersion, shows } from "../core/versions";
import { Waveforms } from "../recording/waveforms";

/**
 * The open table, shared by the list of rows and the page beside it. The table page provides it;
 * the row page and the table's home read it and tell it which row is open.
 */
@Injectable()
export class CollectionContext {
  private readonly store = inject(EditorStore);
  private readonly media = inject(MediaFiles);
  private readonly waveforms = inject(Waveforms);
  private readonly reviews = inject(Reviews);
  readonly game = signal<Game | null>(null);
  readonly table = signal<Table | null>(null);
  /** The open row's key; undefined when no row (or a new one) is open. */
  readonly current = signal<string | undefined>(undefined);
  /** The row opened last, which the list on a phone comes back to. */
  readonly lastRow = signal<string | undefined>(undefined);
  /** When the table was read from the server, by this device's clock (ms); null until it is. */
  readonly readAt = signal<number | null>(null);
  /**
   * Someone saved, or the edits were published, after the table was read: lookAgain found it, or a
   * save of this page came back standing on someone else's commit (the store keeps it with the table).
   */
  readonly moved = computed(() => {
    this.store.tableMoves();
    const game = this.game();
    const table = this.table();
    return !!game && !!table && (this.store.tableRead(game.game, table.collection.id)?.moved ?? false);
  });
  /** The table is being read again. */
  readonly reloading = signal(false);
  /** The load asked for last: an earlier one that answers late changes nothing. */
  private asked = 0;
  private looking: Promise<void> | null = null;
  private reloadingNow: Promise<void> | null = null;
  private readonly local = signal(0);
  /** Changes when a row was saved, added or deleted, here or by "Зберегти все", so the list draws again. */
  readonly version = computed(() => this.local() + this.store.writes());

  /** The game version chosen in the head, or ALL. */
  readonly gameVersion = computed(() => chosenVersion(this.game()));
  /** The rows of the chosen game version, in table order: every row with ALL. */
  readonly rows = computed<Row[]>(() => {
    this.version();
    const table = this.table();
    if (!table) return [];
    const choice = this.gameVersion();
    // A copy: a saved row is pushed into the same array, and the same array is no change.
    if (choice === ALL) return [...table.rows];
    const versions = this.game()?.versions;
    return table.rows.filter((r) => shows(versions, choice, rowVersion(table.collection, r.values)));
  });
  /** Rows the chosen game version hides. */
  readonly hidden = computed(() => {
    this.version();
    return (this.table()?.rows.length ?? 0) - this.rows().length;
  });

  /** Whether a field shows in the chosen game version. */
  fieldShows(f: Pick<Field, "version">): boolean {
    return shows(this.game()?.versions, this.gameVersion(), f.version);
  }

  async load(gameId: string, collectionId: string): Promise<void> {
    const mine = ++this.asked;
    // The head shows who works here, also when the page opens straight on a table.
    await this.store.loadMe();
    const game = await this.store.game(gameId);
    const table = await this.store.table(gameId, collectionId);
    if (mine !== this.asked) return;
    // Marks kept on this device and not sent yet show over the server's checks.
    this.reviews.applyUnsent(gameId, table);
    this.game.set(game);
    this.table.set(table);
    // A table the store already had keeps the time it was read, and what was found out since.
    this.readAt.set(this.store.tableRead(gameId, collectionId)?.at ?? Date.now());
  }

  /**
   * The person came back to the tab: once the table is a minute old, asks the game once whether
   * anyone has saved since (or the edits it came from were published), and remembers a yes until
   * the table is read again. A check that fails says nothing.
   */
  lookAgain(now = Date.now()): Promise<void> {
    const game = this.game();
    const table = this.table();
    const readAt = this.readAt();
    if (!game || !table || readAt === null || this.moved() || now - readAt < LOOK_AGAIN_AFTER_MS)
      return Promise.resolve();
    // The table as it is before the look, which brings the game's pending edits up to date.
    const was = { ref: table.ref, source: table.source, edits: table.edits };
    this.looking ??= this.store
      .gameNow(game.game)
      .then(
        (fresh) => {
          // Read again, or written by this page, while the answer was on its way: it is about an older table.
          if (this.table() !== table || table.ref !== was.ref) return;
          if (!movedSince(was, fresh, (made) => this.store.madeHere(game.game, made))) return;
          this.store.tableMoved(game.game, table.collection.id);
        },
        () => {},
      )
      .finally(() => (this.looking = null));
    return this.looking;
  }

  /** The table was written to: draw the list again. */
  changed(): void {
    this.local.update((n) => n + 1);
  }

  /** A file of the game was replaced: its copy and its waveform are read again next time. */
  forgetFile(path: string): void {
    this.media.forget(this.game()!.game, path);
    this.waveforms.forget(path);
  }

  /**
   * Someone else changed the table: read it again. The table on the page stays until the new one
   * is here (and when the read fails), then the list draws again and an open row takes the values
   * as they are saved now; edits not saved yet stay, they wait in the store.
   */
  reload(): Promise<void> {
    // Asked again while it reads: the same read, so whoever asked goes on only once the table is here.
    if (this.reloadingNow) return this.reloadingNow;
    const game = this.game();
    const table = this.table();
    if (!game || !table) return Promise.resolve();
    this.reloading.set(true);
    this.reloadingNow = (async () => {
      try {
        this.store.forgetTable(game.game, table.collection.id);
        await this.load(game.game, table.collection.id);
        this.store.writes.update((n) => n + 1);
      } finally {
        this.reloading.set(false);
        this.reloadingNow = null;
      }
    })();
    return this.reloadingNow;
  }
}
