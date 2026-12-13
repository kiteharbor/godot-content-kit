import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { RouterLink } from "@angular/router";
import { seconds } from "../audio/audio";
import { Head } from "../core/head";
import { MediaFiles } from "../core/media-files";
import { recordingOf, titleOf, type Review } from "../core/models";
import { recordingAssets } from "../core/recording-state";
import { checkProgress, checkState, checksStandIns, nextToCheck } from "../core/review-state";
import { Reviews } from "../core/reviews";
import { swipeMark, swipeStrength, type SwipeMark } from "../core/swipe";
import { Player } from "../recording/player";
import { StandInCheck } from "../recording/stand-in-check";
import { Wave } from "../recording/wave";
import { UnsentMarks } from "../recording/unsent-marks";
import { Waveforms } from "../recording/waveforms";
import { CopyButton } from "../shared/copy-button";
import { Icon } from "../shared/icon";
import { wireDialog } from "../shared/wb/dialog.js";
import { CollectionContext } from "./collection-context";
import { cardAction, keyTarget } from "./row-keys";
import { nameOf, t } from "../core/i18n";

/** How long a card takes to fly off, in ms (none with reduced motion). */
const FLY_MS = 220;
/** A finger that stopped this long before it let go flicked nothing. */
const STILL_MS = 90;

interface Drag {
  pointer: number;
  x: number;
  lastX: number;
  lastT: number;
  /** px per ms, smoothed. */
  velocity: number;
  width: number;
}

/**
 * The check of a table's stand-in takes (a TTS voice) as a deck of cards, for a phone above all:
 * one line at a time, its take playing as the card opens. A swipe right marks it right, left wrong;
 * the buttons under the card, the arrows, 1 and 2 do the same. A wrong line opens a sheet for what
 * is wrong and the person's own sample, as the row's check has (recording/stand-in-check.ts). The
 * deck walks the lines that wait for a check in table order (core/review-state.ts), says how many
 * are checked and how many are left, and "Повернути" brings back the card marked last.
 */
@Component({
  selector: "app-check-cards",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CopyButton, Icon, RouterLink, StandInCheck, UnsentMarks, Wave],
  templateUrl: "./check-cards.html",
  host: { "(document:keydown)": "onKey($event)" },
})
export class CheckCards {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly seconds = seconds;
  protected readonly context = inject(CollectionContext);
  private readonly reviews = inject(Reviews);
  private readonly player = inject(Player);
  private readonly media = inject(MediaFiles);
  private readonly waveforms = inject(Waveforms);
  private readonly sheetDialog = viewChild<ElementRef<HTMLDialogElement>>("sheet");
  /** The check in the sheet, for the foot's "Зберегти й далі". */
  protected readonly sheetCheck = viewChild(StandInCheck);

  protected readonly game = computed(() => this.context.game()!.game);
  protected readonly table = computed(() => this.context.table()!);
  protected readonly c = computed(() => this.table().collection);
  protected readonly rec = computed(() => recordingOf(this.c()));
  /** The table checks its stand-in takes; else the page says so and leads back. */
  protected readonly checks = computed(() => checksStandIns(this.rec()));
  protected readonly standIn = computed(() => {
    const standIn = this.rec()?.stand_in;
    return standIn ? nameOf(standIn) : "";
  });
  private readonly assets = computed(() => {
    this.context.version();
    const rec = this.rec();
    return rec ? recordingAssets(this.table(), rec) : {};
  });
  private readonly marks = computed(() => {
    this.reviews.revision();
    this.context.version();
    return this.table().reviews ?? {};
  });
  protected readonly progress = computed(() =>
    checkProgress(this.rec() ?? {}, this.assets(), this.context.rows(), this.marks()),
  );
  protected readonly done = computed(() => this.progress().ok + this.progress().wrong);
  protected readonly left = computed(() => this.progress().unchecked + this.progress().remade);
  protected readonly okPercent = computed(() => this.share(this.progress().ok));
  protected readonly wrongPercent = computed(() => this.share(this.progress().wrong));

  /** The card on top, a line's key; null when no line waits for a check. */
  protected readonly key = signal<string | null>(null);
  /** Lines marked on this visit, the last one last: "Повернути" brings it back. */
  private readonly marked = signal<string[]>([]);
  protected readonly count = computed(() => this.marked().length);
  protected readonly canUndo = computed(() => this.marked().length > 0);

  // The card on top ---------------------------------------------------------------------------------
  protected readonly row = computed(() => {
    const key = this.key();
    this.context.version();
    return key ? (this.table().rows.find((r) => r.key === key) ?? null) : null;
  });
  protected readonly text = computed(() => (this.row()?.values[this.rec()?.text_column ?? ""] ?? "").trim());
  /** How and where the line is said, the table's notes that have a value. */
  protected readonly notes = computed(() => {
    const row = this.row();
    const rec = this.rec();
    if (!row || !rec) return [];
    return rec.note_columns
      .map((col) => ({ title: titleOf(this.c(), col), value: (row.values[col] ?? "").trim() }))
      .filter((n) => n.value);
  });
  /** "Фраза 15 з 844": the line's place among the rows of the chosen game version. */
  protected readonly place = computed(() => {
    const key = this.key();
    const rows = this.context.rows();
    return { n: rows.findIndex((r) => r.key === key) + 1, total: rows.length };
  });
  protected readonly review = computed<Review | null>(() => {
    const key = this.key();
    return key ? (this.marks()[key] ?? null) : null;
  });
  protected readonly state = computed(() => checkState(this.review()));
  private readonly path = computed(() => {
    const key = this.key();
    return key ? (this.assets()[key] ?? null) : null;
  });
  private readonly playId = computed(() => {
    const key = this.key();
    const path = this.path();
    return key && path ? `${this.game()}/${this.c().id}/${key}#file:${path}` : "";
  });
  protected readonly playing = computed(
    () => this.player.playing() && this.playId() !== "" && this.player.loaded() === this.playId(),
  );
  protected readonly played = computed(() =>
    this.playId() !== "" && this.player.loaded() === this.playId() ? this.player.progress() : 0,
  );
  protected readonly wave = computed(() => {
    const path = this.path();
    return path ? this.waveforms.get(path) : undefined;
  });
  protected readonly peaks = computed(() => {
    const wave = this.wave();
    return wave && "peaks" in wave ? wave : null;
  });
  protected readonly problem = signal("");
  /** The browser kept the take from playing by itself (a page opened by its address): "Слухати" plays it. */
  protected readonly blocked = signal(false);

  // The swipe -----------------------------------------------------------------------------------------
  /** How far the finger has moved the card, px; right is positive. */
  protected readonly dx = signal(0);
  protected readonly dragging = signal(false);
  /** The card flying off after a mark, and which way. */
  protected readonly leaving = signal<SwipeMark | null>(null);
  private drag: Drag | null = null;
  private readonly width = signal(360);
  protected readonly lean = computed<SwipeMark | null>(
    () => this.leaving() ?? (this.sheetKey() ? "wrong" : this.dx() > 0 ? "ok" : this.dx() < 0 ? "wrong" : null),
  );
  /** How strongly the card's word shows, 0 to 1. */
  protected readonly strength = computed(() =>
    this.leaving() || this.sheetKey() ? 1 : swipeStrength(this.dx(), this.width()),
  );
  protected readonly transform = computed(() => {
    const leaving = this.leaving();
    if (leaving) return `translateX(${leaving === "ok" ? 130 : -130}vw) rotate(${leaving === "ok" ? 18 : -18}deg)`;
    const dx = this.dx();
    return dx ? `translateX(${dx}px) rotate(${Math.max(-14, Math.min(14, dx / 20))}deg)` : null;
  });

  /**
   * The line whose sheet is open, or null. The sheet marks the line wrong as it closes and moves
   * on, so "Скасувати" has nothing to take back.
   */
  protected readonly sheetKey = signal<string | null>(null);
  /** How the sheet closes: "next" moves on (also Esc, the cross and the backdrop), "back" returns to the card. */
  private sheetEnd: "next" | "back" = "next";
  /** The line's check as the sheet opened: a sample saved in the sheet marks it wrong (core/reviews.ts). */
  private readonly sheetFrom = signal<Review | null>(null);
  /** A sample is being recorded or saved in the sheet: it stays open until that is done. */
  protected readonly sheetBusy = computed(() => !!this.sheetCheck()?.busy());
  /** "Скасувати" returns to the card while the sheet has changed nothing; a saved sample has. */
  protected readonly canCancel = computed(() => {
    const now = this.review();
    const from = this.sheetFrom();
    return (
      !this.sheetBusy() &&
      (now?.verdict ?? "") === (from?.verdict ?? "") &&
      (now?.reference ?? "") === (from?.reference ?? "")
    );
  });

  private timer = 0;
  private destroyed = false;
  private readonly still =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  constructor() {
    const game = this.context.game()!;
    const list = `/${game.game}/${this.c().id}`;
    inject(Head).set(() => ({
      title: nameOf(this.c()),
      subtitle: nameOf(game),
      home: `/${game.game}`,
      back: list,
      backTitle: t("До таблиці «{name}»", { name: nameOf(this.c()) }),
    }));
    // The press that opened the cards primed the player (row-list.html), so the first take plays too.
    this.show(nextToCheck(this.rec() ?? {}, this.assets(), this.context.rows(), this.marks()));
    // The card's waveform, and the file and waveform of the cards on either side: the next one and
    // the one "Повернути" brings back. So neither a swipe nor a step back waits for the network.
    effect(() => {
      const path = this.path();
      const key = this.key();
      untracked(() => {
        if (path) this.waveforms.load(path, () => this.file(path));
        if (!key) return;
        const next = nextToCheck(this.rec() ?? {}, this.assets(), this.context.rows(), this.marks(), key);
        for (const near of [next, this.marked().at(-1)]) {
          const nearPath = near ? this.assets()[near] : null;
          if (nearPath) this.waveforms.load(nearPath, () => this.file(nearPath));
        }
      });
    });
    // The output stays awake between cards: a card after a long sheet starts from its first word.
    const release = this.player.keepAwake();
    afterNextRender(() => {
      const dialog = this.sheetDialog()?.nativeElement;
      if (!dialog) return;
      // A press on the backdrop while a sample is recorded is a slip: it keeps the sheet open. Added
      // before the Workbench's own listener, so it comes first.
      dialog.addEventListener(
        "click",
        (event) => {
          if (this.sheetBusy() && event.target === dialog) event.stopImmediatePropagation();
        },
        { capture: true },
      );
      wireDialog(dialog);
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      release();
      clearTimeout(this.timer);
      const loaded = this.player.loaded();
      if (loaded.startsWith(`${this.game()}/${this.c().id}/`)) this.player.stop(loaded);
    });
  }

  private share(n: number): number {
    const total = this.progress().total;
    return total ? Math.round((n / total) * 1000) / 10 : 0;
  }

  private file(path: string): Promise<Blob> {
    return this.media.get(this.game(), this.table().ref, path).then((f) => f.blob);
  }

  /** Puts `key` on top (null: the deck is done), and plays its take when `play`. */
  private show(key: string | null, play = true): void {
    this.key.set(key);
    this.dx.set(0);
    this.leaving.set(null);
    this.problem.set("");
    this.blocked.set(false);
    this.context.current.set(key ?? undefined);
    if (key) this.context.lastRow.set(key);
    if (!key) {
      const loaded = this.player.loaded();
      if (loaded.startsWith(`${this.game()}/${this.c().id}/`)) this.player.stop(loaded);
      return;
    }
    if (play) void this.play();
  }

  // Marks ---------------------------------------------------------------------------------------------
  /** A swipe, a button or a key: "ok" marks the card right and moves on; "wrong" opens the sheet. */
  protected mark(mark: SwipeMark): void {
    const key = this.key();
    if (!key || this.leaving() || this.sheetKey()) return;
    // Inside the press: the next card's take may then start by itself, a phone too.
    this.player.prime();
    if (mark === "ok") {
      void this.reviews.mark(this.game(), this.table(), key, { verdict: "ok" });
      this.fly("ok");
      return;
    }
    this.sheetFrom.set(this.review());
    this.dx.set(0);
    this.sheetEnd = "next";
    this.sheetKey.set(key);
    const dialog = this.sheetDialog()?.nativeElement;
    if (dialog && !dialog.open) dialog.showModal();
    // With a mouse the note takes the typing at once; a phone keeps its keyboard down, so the
    // sample's buttons stay in sight.
    if (window.matchMedia?.("(pointer: fine)").matches) setTimeout(() => dialog?.querySelector("textarea")?.focus());
  }

  /** The card flies off its way, and the next one comes. */
  private fly(mark: SwipeMark): void {
    const key = this.key()!;
    this.leaving.set(mark);
    this.marked.update((m) => [...m, key]);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(
      () => {
        if (this.destroyed || this.key() !== key) return;
        this.show(nextToCheck(this.rec() ?? {}, this.assets(), this.context.rows(), this.marks(), key));
      },
      this.still ? 0 : FLY_MS,
    );
  }

  /** "Повернути": the card marked last comes back on top, with its mark, to be swiped again. */
  protected undo(): void {
    const last = this.marked().at(-1);
    if (!last || this.leaving() || this.sheetKey()) return;
    this.player.prime();
    this.marked.update((m) => m.slice(0, -1));
    this.show(last);
  }

  // The sheet -----------------------------------------------------------------------------------------
  /** "Зберегти й далі" in the sheet's foot: the note, then on to the next card. */
  protected saveSheet(): void {
    this.sheetCheck()?.saveNote();
  }

  /** The sheet's check saved the note (its button, or Ctrl+Enter): on to the next card. */
  protected sheetSaved(): void {
    this.sheetEnd = "next";
    this.sheetDialog()?.nativeElement.close();
  }

  /** "Скасувати": the swipe was a slip; the card returns as it was, a note typed in the sheet dropped. */
  protected sheetBack(): void {
    if (!this.sheetKey() || !this.canCancel()) return;
    this.sheetEnd = "back";
    this.sheetCheck()?.discard();
    this.sheetDialog()?.nativeElement.close();
  }

  /** Esc while a sample is recorded or saved keeps the sheet open, as the backdrop does. */
  protected sheetCancel(event: Event): void {
    if (this.sheetBusy()) event.preventDefault();
  }

  /**
   * The sheet closed, by any way. Moving on marks the line wrong, unless its note's save did; a note
   * typed and not saved is saved as the sheet's check leaves (stand-in-check.ts).
   */
  protected sheetClosed(): void {
    const key = this.sheetKey();
    if (!key) return;
    this.sheetKey.set(null);
    this.sheetFrom.set(null);
    if (this.sheetEnd !== "next" || this.key() !== key) return;
    if (this.state() !== "wrong") void this.reviews.mark(this.game(), this.table(), key, { verdict: "wrong" });
    this.fly("wrong");
  }

  // The finger ------------------------------------------------------------------------------------------
  protected down(event: PointerEvent): void {
    if (event.button !== 0 || !this.key() || this.leaving() || this.sheetKey()) return;
    // Buttons and links keep their press; the waveform stops its own (recording/wave.ts).
    if ((event.target as Element).closest("button, a, input, textarea, select")) return;
    const card = event.currentTarget as HTMLElement;
    this.width.set(card.getBoundingClientRect().width || 360);
    this.drag = {
      pointer: event.pointerId,
      x: event.clientX,
      lastX: event.clientX,
      lastT: event.timeStamp,
      velocity: 0,
      width: this.width(),
    };
    try {
      card.setPointerCapture(event.pointerId);
    } catch {
      // no capture: the moves still come while over the card
    }
    this.dragging.set(true);
  }

  protected move(event: PointerEvent): void {
    const d = this.drag;
    if (!d || event.pointerId !== d.pointer) return;
    const dt = event.timeStamp - d.lastT;
    if (dt > 0) d.velocity = 0.7 * ((event.clientX - d.lastX) / dt) + 0.3 * d.velocity;
    d.lastX = event.clientX;
    d.lastT = event.timeStamp;
    this.dx.set(event.clientX - d.x);
  }

  protected up(event: PointerEvent): void {
    const d = this.drag;
    if (!d || event.pointerId !== d.pointer) return;
    this.drag = null;
    this.dragging.set(false);
    const velocity = event.timeStamp - d.lastT > STILL_MS ? 0 : d.velocity;
    const mark = swipeMark(event.clientX - d.x, velocity, d.width);
    if (mark) this.mark(mark);
    else this.dx.set(0);
  }

  protected cancel(): void {
    if (!this.drag) return;
    this.drag = null;
    this.dragging.set(false);
    this.dx.set(0);
  }

  // Listening -------------------------------------------------------------------------------------------
  protected async play(at = -1): Promise<void> {
    const id = this.playId();
    const path = this.path();
    if (!id || !path) return;
    const played = await this.player.play(id, () => this.file(path), at);
    if (this.destroyed || this.playId() !== id) return;
    if (played === "failed") this.problem.set(t("Цей браузер не може відтворити запис."));
    this.blocked.set(played === "blocked");
  }

  protected toggle(): void {
    if (this.playing()) this.player.pause();
    else void this.play();
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const action = cardAction(event, keyTarget(document.activeElement), {
      dialogOpen: !!document.querySelector("dialog[open]"),
    });
    if (!action) return;
    if (action === "undo") {
      if (!this.canUndo()) return;
      event.preventDefault();
      this.undo();
      return;
    }
    if (!this.key()) return;
    event.preventDefault();
    if (action === "play") this.toggle();
    else this.mark(action === "right" ? "ok" : "wrong");
  }
}
