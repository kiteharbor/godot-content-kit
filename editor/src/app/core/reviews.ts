import { Injectable, inject, signal } from "@angular/core";
import { Api, enc } from "./api";
import { EditorStore } from "./editor-store";
import { t } from "./i18n";
import { MediaFiles } from "./media-files";
import type { Review, ReviewWritten, ReviewsWritten, Table } from "./models";
import { Toasts } from "./toasts";

/** What the page may change of a line's check: the mark and the note. */
export type ReviewChanges = Partial<Pick<Review, "verdict" | "note">>;

/** Marks wait on the device until this many lines have one; then they are sent by themselves. */
export const SEND_AT = 50;
/** The most lines one send carries, as the API takes them. */
export const SEND_MAX = 200;
/** Where the marks not sent yet wait, by the person's email: they outlive a reload or a closed tab. */
export const UNSENT_KEY = "ce.unsent-marks";

/** A line's marks not sent yet, and its check on the server when the first of them was made. */
interface Unsent {
  changes: ReviewChanges;
  base: { verdict: string; note: string };
}
/** "game/collection" -> line key -> its marks not sent yet. */
type UnsentTables = Record<string, Record<string, Unsent>>;

interface Job {
  run: () => Promise<ReviewWritten>;
  done: (res: ReviewWritten) => void;
  failed: (error: Error) => void;
}

const EMPTY: Review = { verdict: "", note: "", reference: "", reply: "" };
const isEmpty = (r: Review) => !r.verdict && !r.note && !r.reference && !r.reply;
const sameChanges = (a: ReviewChanges, b: ReviewChanges) => a.verdict === b.verdict && a.note === b.note;
/** The line's check on the server once `line` is written. */
const reached = (line: Unsent) => ({
  verdict: line.changes.verdict ?? line.base.verdict,
  note: line.changes.note ?? line.base.note,
});

/**
 * The person's checks of the stand-in takes (core/review-state.ts). A mark or a note shows at once
 * and is kept on this device (localStorage, by the person's email), not sent: the marks go to the
 * server together, each table's in one commit, when "Надіслати" or "Зберегти все" is pressed, when
 * SEND_AT lines wait, before a sample is saved, and before signing out. So a check of a whole table
 * is a handful of commits, not one per line, and a reload or a closed tab loses nothing. A line
 * marked back to what the server has waits for nothing. A sample of how a line should sound is
 * sent at once (the file is too big to keep), after the marks that wait. Sends and samples go one
 * after another, so two never race on the edit branch. Every change of the kept marks is made on
 * top of what the device has at that moment, so two tabs of the editor keep each other's marks.
 */
@Injectable({ providedIn: "root" })
export class Reviews {
  private readonly api = inject(Api);
  private readonly store = inject(EditorStore);
  private readonly media = inject(MediaFiles);
  private readonly toasts = inject(Toasts);
  /** The last save in line: each new one runs after it. */
  private tail: Promise<unknown> = Promise.resolve();
  /** "collection/key" -> sample saves of that line still waiting: only the last one shows the server's answer. */
  private readonly waiting = new Map<string, number>();
  /** "collection/key" -> the line's check as the server last had it, while saves of it wait. */
  private readonly confirmed = new Map<string, Review | null>();
  /** The marks not sent yet, of the person they were read for. */
  private kept: UnsentTables = {};
  private keptFor: string | null = null;
  /** The device would not keep the marks (storage blocked or full): they wait in memory only. */
  private unstored = false;
  /** "game/collection" + "
" + key -> the line's marks being sent right now. */
  private readonly flying = new Map<string, Unsent>();
  /** How many lines wait when the marks go by themselves; moved on after each send. */
  private sendAt = SEND_AT;

  /** Changes whenever a check changes on the page, so lists and marks draw again. */
  readonly revision = signal(0);
  /** Saves running or waiting their turn; the page asks before it is closed while any do. */
  readonly pending = signal(0);
  /** A note is typed on the open line and not saved yet; the page asks before it is closed. */
  readonly typing = signal(false);
  /** How many lines have marks kept on this device and not sent yet. */
  readonly unsent = signal(0);
  /** The kept marks are being sent. */
  readonly sending = signal(false);

  constructor() {
    // Another tab of the editor kept or sent marks: count them here too, and show them on the tables open.
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (event) => {
        if (event.key !== UNSENT_KEY && event.key !== null) return;
        if (!this.fresh()) return;
        this.counted();
        for (const id of Object.keys(this.kept)) {
          const cut = id.indexOf("/");
          const table = this.store.cachedTable(id.slice(0, cut), id.slice(cut + 1));
          if (table) this.applyUnsent(id.slice(0, cut), table);
        }
      });
    }
  }

  /** A line's check as the page has it now, or null when it has not been checked. */
  review(table: Table, key: string): Review | null {
    this.revision();
    return table.reviews?.[key] ?? null;
  }

  /** How many lines of one table wait to be sent. */
  unsentIn(game: string, collection: string): number {
    this.revision();
    this.unsent();
    return Object.keys(this.kept[`${game}/${collection}`] ?? {}).length;
  }

  /** The tables with marks waiting, and how many lines each, for "Зберегти все". */
  unsentTables(): { game: string; collection: string; lines: number }[] {
    this.load();
    return Object.entries(this.kept).map(([id, lines]) => {
      const cut = id.indexOf("/");
      return { game: id.slice(0, cut), collection: id.slice(cut + 1), lines: Object.keys(lines).length };
    });
  }

  /**
   * Reads the marks kept for the signed-in person (another person's stay where they are). Called
   * when the person is known, and again whenever it changes.
   */
  load(): void {
    const user = this.store.me()?.email ?? "";
    if (this.keptFor === user) return;
    this.keptFor = user;
    this.kept = {};
    this.fresh();
    this.sendAt = SEND_AT;
    this.counted();
  }

  /** Marks a line (or changes its note) at once; the mark waits on the device to be sent. */
  mark(game: string, table: Table, key: string, changes: ReviewChanges): Promise<void> {
    this.load();
    const before = table.reviews?.[key] ?? null;
    if (before && Object.entries(changes).every(([k, v]) => before[k as keyof Review] === v)) return Promise.resolve();
    const after: Review = { ...EMPTY, ...before, ...changes };
    this.setLocal(table, key, isEmpty(after) ? null : after);
    const id = `${game}/${table.collection.id}`;
    const flying = this.flying.get(`${id}
${key}`);
    this.update((kept) => {
      const lines = (kept[id] ??= {});
      // While the line's marks are sent, the server will have them: a mark back is a mark to send.
      const own = lines[key] && !(flying && sameChanges(lines[key].changes, flying.changes)) ? lines[key] : undefined;
      const base =
        own?.base ?? (flying ? reached(flying) : { verdict: before?.verdict ?? "", note: before?.note ?? "" });
      const merged = { ...lines[key]?.changes, ...changes };
      // Marked back to what the server has (or will have): nothing of the line to send.
      if ((merged.verdict ?? base.verdict) === base.verdict && (merged.note ?? base.note) === base.note)
        delete lines[key];
      else lines[key] = { changes: merged, base };
      if (!Object.keys(lines).length) delete kept[id];
    });
    if (this.unsent() >= this.sendAt) {
      this.sendAt = this.unsent() + SEND_AT;
      void this.send();
    }
    return Promise.resolve();
  }

  /** Puts the marks kept for `table` over its checks as the server sent them: after a read of the table. */
  applyUnsent(game: string, table: Table): void {
    this.load();
    const lines = this.kept[`${game}/${table.collection.id}`];
    if (!lines) return;
    for (const key of Object.keys(lines)) this.overlay(game, table, key);
    this.revision.update((n) => n + 1);
  }

  /**
   * Sends the kept marks, of one table ("game/collection") or of all, each table's in one commit.
   * A failure keeps them for another try and says so in a toast; with `raise` the caller says it.
   */
  send(only?: string, raise = false): Promise<void> {
    this.load();
    const run = this.serial(async () => {
      this.sending.set(true);
      try {
        this.fresh();
        for (const id of Object.keys(this.kept)) if (!only || id === only) await this.sendTable(id);
      } finally {
        this.sending.set(false);
        this.sendAt = this.unsent() + SEND_AT;
      }
    });
    return run.catch((error: Error) => {
      if (raise) throw error;
      this.toasts.error(
        t("Позначки не надіслано, вони чекають на цьому пристрої. {message}", { message: error.message }),
      );
    });
  }

  /** Saves the person's take of how the line should sound; the line counts as wrong. */
  reference(game: string, table: Table, key: string, wav: Blob): Promise<void> {
    void this.send(`${game}/${table.collection.id}`);
    return this.enqueue(
      game,
      table,
      key,
      () => this.api.put<ReviewWritten>(`${this.path(game, table)}/${enc(key)}/reference`, wav),
      table.reviews?.[key] ?? null,
    );
  }

  /** Removes the person's take of the line. */
  removeReference(game: string, table: Table, key: string): Promise<void> {
    void this.send(`${game}/${table.collection.id}`);
    return this.enqueue(
      game,
      table,
      key,
      () => this.api.delete<ReviewWritten>(`${this.path(game, table)}/${enc(key)}/reference`),
      table.reviews?.[key] ?? null,
    );
  }

  private path(game: string, table: Table | string): string {
    return `/api/games/${enc(game)}/collections/${enc(typeof table === "string" ? table : table.collection.id)}/reviews`;
  }

  /**
   * One table's kept marks, in sends of up to SEND_MAX lines. A line marked again meanwhile waits
   * on; a line the API refused or whose row is gone is dropped, and a refusal is said in a toast.
   */
  private async sendTable(id: string): Promise<void> {
    const cut = id.indexOf("/");
    const game = id.slice(0, cut);
    const collection = id.slice(cut + 1);
    const keys = Object.keys(this.kept[id] ?? {});
    for (let i = 0; i < keys.length; i += SEND_MAX) {
      this.fresh();
      const lines = this.kept[id] ?? {};
      const part = keys.slice(i, i + SEND_MAX).filter((key) => lines[key]);
      if (!part.length) continue;
      const sent = new Map(part.map((key) => [key, lines[key]]));
      for (const [key, line] of sent)
        this.flying.set(
          `${id}
${key}`,
          line,
        );
      let res: ReviewsWritten;
      try {
        res = await this.api.put<ReviewsWritten>(this.path(game, collection), {
          lines: Object.fromEntries([...sent].map(([key, line]) => [key, line.changes])),
        });
      } catch (error) {
        // A line marked back to these marks while they were sent waits with them again.
        this.update((kept) => {
          const now = (kept[id] ??= {});
          for (const [key, line] of sent) now[key] ??= line;
        });
        throw error;
      } finally {
        for (const key of part)
          this.flying.delete(`${id}
${key}`);
      }
      const refused = res.refused;
      const settled: [string, Review | null][] = [];
      this.update((kept) => {
        const now = kept[id] ?? {};
        for (const [key, line] of sent) {
          const later = now[key] && !sameChanges(now[key].changes, line.changes);
          if (key in refused) {
            // Back to the server's check, with any later mark of the line on top.
            if (!later) delete now[key];
            settled.push([
              key,
              {
                ...EMPTY,
                ...this.store.cachedTable(game, collection)?.reviews?.[key],
                ...line.base,
                ...(later ? now[key].changes : {}),
              },
            ]);
            continue;
          }
          if (later) continue;
          delete now[key];
          settled.push([key, res.missing.includes(key) ? null : (res.reviews[key] ?? null)]);
        }
        if (!Object.keys(now).length) delete kept[id];
      });
      const table = this.store.cachedTable(game, collection);
      if (table) {
        for (const [key, review] of settled) this.setLocal(table, key, review && !isEmpty(review) ? review : null);
        this.store.afterWrite(game, table, res);
      } else {
        this.store.edits.set(res.edits);
      }
      const no = Object.keys(refused);
      if (no.length) {
        this.toasts.error(
          t("Не прийнято позначок: {n} ({keys}). {message}", {
            n: no.length,
            keys: no.join(", "),
            message: refused[no[0]],
          }),
        );
      }
    }
  }

  /** The line's check as the server has it, with the marks still kept for it on top. */
  private overlay(game: string, table: Table, key: string, server: Review | null = table.reviews?.[key] ?? null): void {
    const changes = this.kept[`${game}/${table.collection.id}`]?.[key]?.changes;
    const after: Review = { ...EMPTY, ...server, ...changes };
    this.setLocal(table, key, isEmpty(after) ? null : after);
  }

  private setLocal(table: Table, key: string, review: Review | null): void {
    const reviews = { ...table.reviews };
    if (review) reviews[key] = review;
    else delete reviews[key];
    table.reviews = reviews;
    this.revision.update((n) => n + 1);
  }

  /** Changes the kept marks on top of what the device has now, so marks another tab kept stay. */
  private update(edit: (kept: UnsentTables) => void): void {
    this.fresh();
    edit(this.kept);
    this.keep();
  }

  /** Reads the person's kept marks from the device again; false when it cannot (they stay as they are). */
  private fresh(): boolean {
    if (!this.keptFor || this.unstored) return false;
    try {
      const mine = (JSON.parse(localStorage.getItem(UNSENT_KEY) ?? "{}") as Record<string, unknown> | null)?.[
        this.keptFor
      ];
      this.kept = mine && typeof mine === "object" ? (mine as UnsentTables) : {};
      return true;
    } catch {
      return false; // storage blocked or broken
    }
  }

  /** Writes the kept marks to the device and counts them. */
  private keep(): void {
    try {
      const all = (JSON.parse(localStorage.getItem(UNSENT_KEY) ?? "{}") ?? {}) as Record<string, unknown>;
      if (Object.keys(this.kept).length) all[this.keptFor ?? ""] = this.kept;
      else delete all[this.keptFor ?? ""];
      if (Object.keys(all).length) localStorage.setItem(UNSENT_KEY, JSON.stringify(all));
      else localStorage.removeItem(UNSENT_KEY);
    } catch {
      // storage blocked or full: the marks wait in memory from now on, and the page asks before closing
      this.unstored = true;
    }
    this.counted();
  }

  private counted(): void {
    this.unsent.set(Object.values(this.kept).reduce((n, lines) => n + Object.keys(lines).length, 0));
    this.revision.update((n) => n + 1);
  }

  /** Runs `job` after every save before it; `pending` counts it until it ends. */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    this.pending.update((n) => n + 1);
    const run = this.tail.then(job);
    this.tail = run.catch(() => {}).finally(() => this.pending.update((n) => n - 1));
    return run;
  }

  /**
   * Runs a sample's save after the saves before it. `before`: the line's check before this save
   * showed on the page; with no other save of the line waiting, that is the server's. When the
   * line's last save fails, the line goes back to what the server last answered for it (with the
   * marks kept for it on top), and the caller shows the failure.
   */
  private enqueue(
    game: string,
    table: Table,
    key: string,
    run: () => Promise<ReviewWritten>,
    before: Review | null,
  ): Promise<void> {
    const id = `${table.collection.id}/${key}`;
    if (!this.waiting.has(id)) this.confirmed.set(id, before);
    this.waiting.set(id, (this.waiting.get(id) ?? 0) + 1);
    // True for the last save of the line in the queue, whose answer is what the page shows.
    const last = () => {
      const left = (this.waiting.get(id) ?? 1) - 1;
      if (left) this.waiting.set(id, left);
      else this.waiting.delete(id);
      return left === 0;
    };
    // The server's check of the line, to go back to; forgotten with the line's last save.
    const settle = (): Review | null => {
      const server = this.confirmed.get(id) ?? null;
      if (!this.waiting.has(id)) this.confirmed.delete(id);
      return server;
    };
    const job: Job = {
      run,
      done: (res) => {
        this.confirmed.set(id, res.review);
        if (last()) this.overlay(game, table, key, res.review);
        settle();
        this.store.afterWrite(game, table, res);
        const reference = res.review?.reference;
        if (reference) this.media.forget(game, reference);
      },
      failed: () => {
        if (last()) this.overlay(game, table, key, settle());
      },
    };
    return this.serial(async () => {
      try {
        job.done(await job.run());
      } catch (error) {
        job.failed(error as Error);
        throw error;
      }
    });
  }
}
