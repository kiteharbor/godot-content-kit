import { Injectable, computed, inject, signal, untracked } from "@angular/core";
import { Api, enc } from "./api";
import { MediaFiles } from "./media-files";
import {
  NEW_ROW,
  type Changes,
  type Edits,
  type Game,
  type Me,
  type Published,
  type Row,
  type Table,
  type Values,
  type Written,
} from "./models";
import type { Take } from "../recording/take";
import { Waveforms } from "../recording/waveforms";

/** Which lines of a recording table the list shows: all, without a file, with a stand-in only, recorded. */
export type RecordingFilter = "all" | "missing" | "stand_in" | "done";
/** Which lines the list shows by the check of their stand-in: all, or those in one check state. */
export type CheckFilter = "all" | "unchecked" | "wrong" | "remade" | "ok";

/** Something not saved yet: a row's edits (or a new row), a line's take, or a table's marks not sent (core/reviews.ts). */
export interface Unsaved {
  /** "game/collection/row", as drafts and takes are kept. */
  id: string;
  game: string;
  collection: string;
  /** The row's key, or "+" for a new row. */
  row: string;
  kind: "row" | "take" | "marks";
}

/**
 * What the page knows of a game's pending changes: the last answer read, and what this page wrote
 * since, which that answer cannot have.
 */
interface Pending {
  /** The last answer; null before the first read. */
  changes: Changes | null;
  /** Counts what made an answer old: this page's writes, a table read again, forgetChanges. */
  seq: number;
  /** `seq` when the answer was asked for: equal to `seq` while the answer is still true. */
  read: number;
  /** Rows this page wrote since the answer was asked for: collection -> row keys. */
  wrote: Readonly<Record<string, readonly string[]>>;
}

const UNREAD: Pending = { changes: null, seq: 0, read: -1, wrote: {} };
const NO_ROWS: ReadonlySet<string> = new Set();

/** When a table was read, and whether someone was found to have saved since (pages/collection-context.ts). */
export interface TableRead {
  /** By this device's clock, in ms. */
  at: number;
  moved: boolean;
}

/** "game/collection/row" in its parts; a row's key may hold "/" itself. */
export function splitId(id: string): { game: string; collection: string; row: string } {
  const [game, collection, ...row] = id.split("/");
  return { game, collection, row: row.join("/") };
}

/**
 * What the page knows and keeps while it is open: who the person is, the games and tables it has
 * read, and per row the edits and takes not saved yet (they wait in memory, so moving to another
 * row never loses them). A write updates the table in place and the pending-edits banner, and
 * makes what is known of the game's pending changes old (the banner's count, the lists' marks).
 */
@Injectable({ providedIn: "root" })
export class EditorStore {
  private readonly api = inject(Api);
  private readonly media = inject(MediaFiles);
  private readonly waveforms = inject(Waveforms);

  readonly me = signal<Me | null>(null);
  /** The open game's pending edits, for the banner under the head. */
  readonly edits = signal<Edits | null>(null);
  /** The open game, for the version switch in the head; null on the list of games. */
  readonly openGame = signal<Game | null>(null);
  /** Changes whenever a draft or a take is set or dropped, so the list redraws its marks. */
  readonly unsaved = signal(0);
  /** How many rows and takes wait unsaved, for "Зберегти все" in the head. */
  readonly unsavedCount = computed(() => {
    this.unsaved();
    return this.drafts.size + this.takes.size;
  });
  /**
   * Changes when rows were written from outside the open row's own form ("Зберегти все", a version
   * brought back), so the lists draw again and an open row takes the saved values.
   */
  readonly writes = signal(0);

  private readonly games = new Map<string, Game>();
  private readonly tables = new Map<string, Table>();
  /** "game/collection" -> when its table was read. */
  private readonly tableReads = new Map<string, TableRead>();
  /** Changes when a table read here is found to be older than the game (tableMoved), for the notes that say so. */
  readonly tableMoves = signal(0);
  /** Game -> its pending changes as this page knows them, for the banner's count and the lists' marks. */
  private readonly pending = signal<Readonly<Record<string, Pending>>>({});
  /** Game -> the read of its changes that is under way or still true. */
  private readonly changesReads = new Map<string, Promise<Changes>>();
  /** Game -> the commits this page's own writes made. */
  private readonly made = new Map<string, Set<string>>();
  private readonly drafts = new Map<string, Values>();
  /** "game/collection/row" -> the saved values that row's unsaved edits started from (setDraft). */
  private readonly draftOrigins = new Map<string, Values>();
  private readonly takes = new Map<string, Take>();
  /** "game/collection" -> search text, and which lines a recording list shows. */
  readonly searches = new Map<string, string>();
  readonly filters = new Map<string, RecordingFilter>();
  readonly checkFilters = new Map<string, CheckFilter>();

  async loadMe(): Promise<Me> {
    const known = this.me();
    if (known) return known;
    const me = await this.api.get<Me>("/api/me");
    this.me.set(me);
    return me;
  }

  async game(id: string): Promise<Game> {
    let game = this.games.get(id);
    if (!game) {
      game = await this.api.get<Game>(`/api/games/${enc(id)}`);
      this.games.set(id, game);
      this.heardEdits(id, game.edits);
    }
    this.edits.set(game.edits);
    this.openGame.set(game);
    return game;
  }

  async table(gameId: string, collectionId: string): Promise<Table> {
    const id = `${gameId}/${collectionId}`;
    let table = this.tables.get(id);
    if (!table) {
      table = await this.api.get<Table>(`/api/games/${enc(gameId)}/collections/${enc(collectionId)}`);
      this.tables.set(id, table);
      this.tableReads.set(id, { at: Date.now(), moved: false });
      this.heardEdits(gameId, table.edits);
    }
    this.edits.set(table.edits);
    return table;
  }

  /**
   * Reads the game and the table again (someone else changed them), dropping cached files. What is
   * known of the pending changes is old then too.
   */
  forgetTable(gameId: string, collectionId: string): void {
    this.games.delete(gameId);
    this.tables.delete(`${gameId}/${collectionId}`);
    this.tableReads.delete(`${gameId}/${collectionId}`);
    this.media.forgetAll();
    this.changesMoved(gameId);
  }

  /** When a cached table was read, and whether someone has saved since; undefined for a table not read. */
  tableRead(gameId: string, collectionId: string): TableRead | undefined {
    return this.tableReads.get(`${gameId}/${collectionId}`);
  }

  /** Someone saved after the table was read: kept with the table until it is read again. */
  tableMoved(gameId: string, collectionId: string): void {
    const id = `${gameId}/${collectionId}`;
    this.tableReads.set(id, { at: this.tableReads.get(id)?.at ?? Date.now(), moved: true });
    this.tableMoves.update((n) => n + 1);
  }

  /** Someone saved into the game, in a table not known: every table of it read here may be old. */
  private gameMoved(gameId: string): void {
    for (const [id, read] of this.tableReads) {
      if (id.startsWith(`${gameId}/`)) read.moved = true;
    }
    this.tableMoves.update((n) => n + 1);
  }

  /**
   * The game as the server has it this moment, past the copy kept here: a look at whether anyone
   * has saved since. The copy stays as it was read but for its pending edits, which the banner
   * follows (someone's first save, or the owner's approval, shows at once). A newest commit this
   * page neither made nor counted means the pending changes it knows are old.
   */
  async gameNow(gameId: string): Promise<Game> {
    const now = await this.api.get<Game>(`/api/games/${enc(gameId)}`);
    this.heardEdits(gameId, now.edits);
    if (now.ref !== this.pendingOf(gameId).changes?.head && !this.madeHere(gameId, now.ref)) this.changesMoved(gameId);
    return now;
  }

  /** Whether commit `ref` is one of this page's own writes to the game. */
  madeHere(gameId: string, ref: string): boolean {
    return this.made.get(gameId)?.has(ref) ?? false;
  }

  /**
   * After a write: the table's new commit and the game's pending edits. `rowKey`: the row that was
   * written, which the lists mark as waiting for approval at once.
   */
  afterWrite(gameId: string, table: Table, written: Written, rowKey?: string): void {
    // The save stands on a commit this page neither read the table at nor made: someone else saved
    // in between. The table's own commit moves on with this save, so a later look would not see it.
    if (written.changed && written.parent && written.parent !== table.ref && !this.madeHere(gameId, written.parent))
      this.gameMoved(gameId);
    table.ref = written.ref;
    table.edits = written.edits;
    this.heardEdits(gameId, written.edits);
    this.edits.set(written.edits);
    if (!written.changed) return;
    table.source = written.edits.branch;
    this.madeRef(gameId, written.ref);
    this.changesMoved(gameId, table.collection.id, rowKey);
  }

  /**
   * The game's pending edits as the server last told them: for the game's copy here, for every
   * table of it kept here (the banner follows the table that opens, and one read before the first
   * save would say nothing waits), and for the banner while that game is open.
   */
  private heardEdits(gameId: string, edits: Edits): void {
    const game = this.games.get(gameId);
    if (game) game.edits = edits;
    for (const [id, table] of this.tables) {
      if (id.startsWith(`${gameId}/`)) table.edits = edits;
    }
    if (untracked(this.openGame)?.game === gameId) this.edits.set(edits);
  }

  private madeRef(gameId: string, ref: string): void {
    const refs = this.made.get(gameId) ?? new Set<string>();
    this.made.set(gameId, refs.add(ref));
  }

  // The pending changes -----------------------------------------------------------------------------
  private pendingOf(gameId: string): Pending {
    return untracked(this.pending)[gameId] ?? UNREAD;
  }

  /**
   * Everything saved in the editor that the game does not have yet. Read once and kept until a
   * write (or forgetChanges) makes it old; the next call reads it again. Whoever shows it decides
   * when: nothing is read by a write itself.
   */
  changes(gameId: string): Promise<Changes> {
    const known = this.changesReads.get(gameId);
    if (known) return known;
    const seq = this.pendingOf(gameId).seq;
    const read: Promise<Changes> = this.api.get<Changes>(`/api/games/${enc(gameId)}/changes`).then((changes) => {
      // After a write meanwhile the answer may miss that write: whoever asked gets it, nothing keeps it.
      if (this.changesReads.get(gameId) === read) this.keepChanges(gameId, changes, seq);
      return changes;
    });
    read.catch(() => {
      if (this.changesReads.get(gameId) === read) this.changesReads.delete(gameId);
    });
    this.changesReads.set(gameId, read);
    return read;
  }

  private keepChanges(gameId: string, changes: Changes, seq: number): void {
    this.heardEdits(gameId, changes.edits);
    this.pending.update((all) => ({ ...all, [gameId]: { changes, seq, read: seq, wrote: {} } }));
  }

  /** What is known of the game's changes is old: by a write here (of row `rowKey`, when it names one) or by someone else's. */
  private changesMoved(gameId: string, collectionId?: string, rowKey?: string): void {
    this.changesReads.delete(gameId);
    this.pending.update((all) => {
      const now = all[gameId] ?? UNREAD;
      const wrote =
        collectionId && rowKey
          ? { ...now.wrote, [collectionId]: [...(now.wrote[collectionId] ?? []), rowKey] }
          : now.wrote;
      return { ...all, [gameId]: { ...now, seq: now.seq + 1, wrote } };
    });
  }

  /** The next changes() reads the game's changes again; until then the last answer shows, as old. */
  forgetChanges(gameId: string): void {
    this.changesMoved(gameId);
  }

  /** The last answer about the game's changes is still true: nothing was written since it was asked for. */
  changesFresh(gameId: string): boolean {
    const p = this.pending()[gameId];
    return !!p && p.read === p.seq;
  }

  /** Changes with every write to the game, so whoever shows its changes can read them again after the last of a run. */
  changesSeq(gameId: string): number {
    return this.pending()[gameId]?.seq ?? 0;
  }

  /**
   * How many rows wait for approval, as last read (`more`: and others the answer left out); null
   * while nothing was read, so a failed read shows no count.
   */
  changesCount(gameId: string): { rows: number; more: boolean } | null {
    const changes = this.pending()[gameId]?.changes;
    return changes ? { rows: changes.collections.reduce((n, c) => n + c.rows.length, 0), more: changes.more } : null;
  }

  /** Read, still true, and empty: the game has everything, even while its edits are open for review. */
  nothingWaits(gameId: string): boolean {
    const changes = this.pending()[gameId]?.changes;
    return (
      !!changes &&
      this.changesFresh(gameId) &&
      !changes.more &&
      !changes.other.length &&
      changes.collections.every((c) => !c.rows.length)
    );
  }

  /**
   * The rows of a table with saved edits that wait for approval: those of the last answer, and the
   * ones this page wrote since. Empty while nothing is known.
   */
  waitingRows(gameId: string, collectionId: string): ReadonlySet<string> {
    const p = this.pending()[gameId];
    if (!p) return NO_ROWS;
    const read = p.changes?.collections.find((c) => c.id === collectionId)?.rows ?? [];
    const wrote = p.wrote[collectionId] ?? [];
    return read.length || wrote.length ? new Set([...read.map((r) => r.key), ...wrote]) : NO_ROWS;
  }

  /**
   * A row was put back as the game has it (the changes page): its table is read again when next
   * opened, and what is known of the game's changes is old.
   */
  reverted(gameId: string, collectionId: string, written: Written): void {
    this.forgetTable(gameId, collectionId);
    this.heardEdits(gameId, written.edits);
    if (written.changed) this.madeRef(gameId, written.ref);
  }

  /**
   * The game took its pending edits: nothing waits now, and every table read from the edits is
   * read again from the game. Answers the changes as they are now, none.
   */
  published(gameId: string, done: Published): Changes {
    for (const id of [...this.tables.keys()]) {
      if (!id.startsWith(`${gameId}/`)) continue;
      this.tables.delete(id);
      this.tableReads.delete(id);
    }
    this.games.delete(gameId);
    this.media.forgetAll();
    if (untracked(this.openGame)?.game === gameId) this.edits.set(done.edits);
    const changes: Changes = {
      base: done.ref,
      head: done.ref,
      edits: done.edits,
      collections: [],
      other: [],
      more: false,
    };
    const seq = this.pendingOf(gameId).seq + 1;
    this.changesReads.set(gameId, Promise.resolve(changes));
    this.pending.update((all) => ({ ...all, [gameId]: { changes, seq, read: seq, wrote: {} } }));
    return changes;
  }

  /** A table already read, or undefined. */
  cachedTable(gameId: string, collectionId: string): Table | undefined {
    return this.tables.get(`${gameId}/${collectionId}`);
  }

  /**
   * A line's take was written (a recording saved, or a version brought back): the registry's entry
   * (none when `path` is null), the pending edits, and the copies and waveforms of the files that
   * changed. `take`: the take just saved, whose waveform is known already.
   */
  recordingWritten(
    gameId: string,
    table: Table,
    registry: string,
    key: string,
    path: string | null,
    written: Written,
    take?: Take,
  ): void {
    const entries = { ...table.registries[registry] };
    const old = entries[key];
    if (path) entries[key] = path;
    else delete entries[key];
    table.registries[registry] = entries;
    this.afterWrite(gameId, table, written, key);
    for (const file of new Set([old, path])) {
      if (!file) continue;
      this.media.forget(gameId, file);
      this.waveforms.forget(file);
    }
    if (path && take) this.waveforms.set(path, { peaks: take.peaks, duration: take.duration });
  }

  replaceRow(table: Table, row: Row): void {
    const i = table.rows.findIndex((r) => r.key === row.key);
    if (i >= 0) table.rows[i] = row;
    else table.rows.push(row);
  }

  draft(id: string): Values | undefined {
    return this.drafts.get(id);
  }

  /**
   * Keeps a row's edits that wait unsaved (the whole row as the form has it), or drops them (null).
   * `origin`: the saved values the edits started from. The table may be read again before they are
   * saved, with someone else's change to the same row: what the person changed is then what
   * differs from where they started, so a field they left alone is never sent back as their own,
   * and a field both changed still reaches the server with the value the person started from,
   * which it refuses instead of overwriting.
   */
  setDraft(id: string, values: Values | null, origin?: Values): void {
    if (values) {
      this.drafts.set(id, values);
      if (origin) this.draftOrigins.set(id, origin);
    } else {
      this.drafts.delete(id);
      this.draftOrigins.delete(id);
    }
    this.unsaved.update((n) => n + 1);
  }

  /** The saved values a row's unsaved edits started from; undefined when they were kept without. */
  draftOrigin(id: string): Values | undefined {
    return this.draftOrigins.get(id);
  }

  take(id: string): Take | undefined {
    return this.takes.get(id);
  }

  setTake(id: string, take: Take | null): void {
    if (take) this.takes.set(id, take);
    else this.takes.delete(id);
    this.unsaved.update((n) => n + 1);
  }

  hasUnsaved(id: string): boolean {
    return this.drafts.has(id) || this.takes.has(id);
  }

  /** Any row has edits or a take not saved yet. */
  anyUnsaved(): boolean {
    return this.drafts.size > 0 || this.takes.size > 0;
  }

  /** Every row's edits and every take not saved yet, a row's edits before its take. */
  unsavedItems(): Unsaved[] {
    this.unsaved();
    const items: Unsaved[] = [
      ...[...this.drafts.keys()].map((id) => ({ id, ...splitId(id), kind: "row" as const })),
      ...[...this.takes.keys()].map((id) => ({ id, ...splitId(id), kind: "take" as const })),
    ];
    // Table by table, in the order of its rows, so the list reads like the page.
    // A new row goes last, where it will be added.
    const at = (item: Unsaved) =>
      item.row === NEW_ROW
        ? Number.MAX_SAFE_INTEGER
        : (this.tables.get(`${item.game}/${item.collection}`)?.rows.findIndex((r) => r.key === item.row) ?? -1);
    return items.sort(
      (a, b) =>
        a.game.localeCompare(b.game) ||
        a.collection.localeCompare(b.collection) ||
        at(a) - at(b) ||
        (a.row === b.row ? (a.kind === "row" ? -1 : 1) : a.row.localeCompare(b.row)),
    );
  }

  /** Forgets everything read and everything unsaved, before signing out on this device. */
  forget(): void {
    this.me.set(null);
    this.edits.set(null);
    this.openGame.set(null);
    this.games.clear();
    this.tables.clear();
    this.tableReads.clear();
    this.pending.set({});
    this.changesReads.clear();
    this.made.clear();
    this.drafts.clear();
    this.draftOrigins.clear();
    this.takes.clear();
    this.unsaved.update((n) => n + 1);
    this.searches.clear();
    this.filters.clear();
    this.checkFilters.clear();
    this.media.forgetAll();
  }
}
