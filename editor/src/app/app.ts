import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  untracked,
  viewChild,
  type AfterViewInit,
} from "@angular/core";
import { toSignal } from "@angular/core/rxjs-interop";
import { NgTemplateOutlet } from "@angular/common";
import { NavigationEnd, Router, RouterLink, RouterOutlet } from "@angular/router";
import { filter, map } from "rxjs";
import { EditorStore } from "./core/editor-store";
import { CHANGES } from "./core/models";
import { Reviews } from "./core/reviews";
import { Head } from "./core/head";
import { ImageViewer } from "./preview/image-viewer";
import { SaveAllButton } from "./save-all/save-all-button";
import { Icon } from "./shared/icon";
import { media } from "./shared/media";
import { SignOut } from "./shared/sign-out";
import { wireStickyHead } from "./shared/wb/navigation.js";
import { WhoMenu } from "./shared/who-menu";
import { LANGS, lang, setLang, t } from "./core/i18n";

/**
 * After a save the banner reads the changes again this long after the last write (ms): one read
 * for a run of saves ("Зберегти все" saves one row after another, each some seconds apart). The
 * lists mark a saved row at once meanwhile.
 */
export const CHANGES_DELAY_MS = 3000;

/**
 * The frame of every page: Workbench UI's head ("Зберегти все" while anything waits unsaved, the
 * mark, the title, Back, the language and theme switches, the person and Sign out), the banner
 * about saved edits the game does not have yet (with the way to their list and how many rows it
 * has), the page, and the picture viewer that every thumbnail opens. On a phone, the switches and
 * Sign out (what is set once and left for days) go into one menu with the person, so the head
 * keeps one line.
 */
@Component({
  selector: "app-root",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, ImageViewer, NgTemplateOutlet, RouterLink, RouterOutlet, SaveAllButton, SignOut, WhoMenu],
  templateUrl: "./app.html",
  // The browser asks before closing the tab while edits, takes or marks wait unsaved or unsent.
  host: { "(window:beforeunload)": "keepUnsaved($event)" },
})
export class App implements AfterViewInit {
  protected readonly t = t;
  protected readonly LANGS = LANGS;
  protected readonly lang = lang;
  protected readonly setLang = setLang;
  protected readonly CHANGES = CHANGES;
  protected readonly head = inject(Head);
  protected readonly store = inject(EditorStore);
  private readonly reviews = inject(Reviews);
  private readonly router = inject(Router);
  /** The address the page is at, without what follows "?" or "#". */
  private readonly path = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => e.urlAfterRedirects.split(/[?#]/)[0]),
    ),
    { initialValue: this.router.url.split(/[?#]/)[0] },
  );
  private readonly headEl = viewChild.required<ElementRef<HTMLElement>>("headEl");
  /**
   * A phone's width (the head's 600 px breakpoint in styles.css), where the switches and "Вийти" go
   * into the menu. Measured in both languages: with Back they take 480 to 490 px (650 with
   * "Зберегти все"), one line under the title from 601 px up, while a 390 px phone has 335 px for
   * the whole head.
   */
  protected readonly phone = media("(max-width: 600px)");

  /**
   * The banner under the head while saved edits wait for the owner: the open game and how many
   * rows wait ("7", or "7+" when the list leaves some out; "" while that is not known). None on the
   * page that lists them, which says the same, and none once the changes are read and there are
   * none: edits whose every change was put back still wait for review, with nothing in them.
   */
  protected readonly banner = computed(() => {
    const game = this.store.openGame()?.game;
    if (!game || !this.store.edits()?.pending || this.path().endsWith(`/${CHANGES}`) || this.store.nothingWaits(game))
      return null;
    const count = this.store.changesCount(game);
    return { game, count: count?.rows ? `${count.rows}${count.more ? "+" : ""}` : "" };
  });

  /** The theme in use as the switch draws (in the head or in the menu); public/theme.js keeps it in step. */
  protected get dark(): boolean {
    return document.documentElement.getAttribute("data-theme") === "dark";
  }

  constructor() {
    document.documentElement.lang = lang();
    // The marks kept on this device for whoever signs in (core/reviews.ts), counted in the head.
    effect(() => {
      this.store.me();
      untracked(() => this.reviews.load());
    });
    // The banner's count and the lists' marks: the game's changes are read when a game with edits
    // waiting opens, and again a moment after the last write. A read that fails leaves the banner
    // without a count and the lists without marks; nothing else waits for it.
    effect((onCleanup) => {
      const game = this.store.openGame()?.game;
      if (!game || !this.store.edits()?.pending || this.store.changesFresh(game)) return;
      const timer = setTimeout(
        () => void this.store.changes(game).catch(() => {}),
        this.store.changesSeq(game) ? CHANGES_DELAY_MS : 0,
      );
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected keepUnsaved(event: BeforeUnloadEvent): void {
    if (!this.store.anyUnsaved() && !this.reviews.pending() && !this.reviews.typing() && !this.reviews.unsent()) return;
    event.preventDefault();
    // Older browsers ask only when returnValue is set.
    event.returnValue = "";
  }

  ngAfterViewInit(): void {
    // The kit's sticky head needs its height; a long title can wrap it.
    wireStickyHead(`#${this.headEl().nativeElement.id}`);
  }
}
