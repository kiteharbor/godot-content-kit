import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from "@angular/core";
import { freshNote } from "../core/freshness";
import { t } from "../core/i18n";
import { Toasts } from "../core/toasts";
import { CollectionContext } from "../pages/collection-context";
import { Icon } from "./icon";

/** How often the note counts the minutes again, in ms. */
export const TICK_MS = 60_000;

/**
 * When the open table was read, over the list of rows and over a row's form: a quiet line while
 * that was a moment ago, and from five minutes on a notice that asks to read it again before
 * editing, with "Оновити" (the main button from ten minutes on). Coming back to the tab asks the
 * server whether anyone saved meanwhile (CollectionContext.lookAgain); a yes shows at once.
 * Reading again keeps the edits not saved yet: they wait in the store.
 */
@Component({
  selector: "app-fresh-note",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { "(document:visibilitychange)": "onVisibility()" },
  template: `
    @if (note(); as n) {
      @if (n.highlighted) {
        <div class="wb-notice ce-fresh" data-kind="warn" role="status">
          <p>{{ n.text }}</p>
          <button
            type="button"
            class="wb-btn"
            [class.wb-btn--primary]="n.urgent"
            [disabled]="context.reloading()"
            (click)="reload()"
          >
            @if (context.reloading()) {
              <span class="wb-spinner" aria-hidden="true"></span><span>{{ t("Оновлюю…") }}</span>
            } @else {
              <svg appIcon="refresh"></svg><span>{{ t("Оновити") }}</span>
            }
          </button>
        </div>
      } @else {
        <p class="ce-fresh">{{ n.text }}</p>
      }
    }
  `,
})
export class FreshNote {
  protected readonly t = t;
  protected readonly context = inject(CollectionContext);
  private readonly toasts = inject(Toasts);
  /** This device's clock, read again every minute and when the tab comes back. */
  private readonly now = signal(Date.now());

  protected readonly note = computed(() => {
    const readAt = this.context.readAt();
    return readAt === null ? null : freshNote(readAt, this.now(), this.context.moved());
  });

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  /** Back on the tab: a browser slows a hidden tab's timers, so the minutes are counted afresh, and the server is asked. */
  protected onVisibility(): void {
    if (document.visibilityState !== "visible") return;
    this.now.set(Date.now());
    void this.context.lookAgain();
  }

  protected async reload(): Promise<void> {
    try {
      await this.context.reload();
      this.now.set(Date.now());
    } catch (error) {
      this.toasts.error((error as Error).message);
    }
  }
}
