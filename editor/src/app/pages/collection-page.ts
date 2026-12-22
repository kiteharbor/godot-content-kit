import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, resource, signal } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Router, RouterOutlet, Scroll } from "@angular/router";
import { filter, take } from "rxjs";
import { Loading } from "../shared/loading";
import { Problem } from "../shared/problem";
import { CheckCards } from "./check-cards";
import { CollectionContext } from "./collection-context";
import { RowList } from "./row-list";
import { RowPage } from "./row-page";
import { t } from "../core/i18n";

/**
 * A table: the list of rows and, beside it on wide screens, the open row or the table's home. On
 * a phone only one of them shows; the row's Back returns to the list.
 */
@Component({
  selector: "app-collection-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [CollectionContext],
  imports: [Loading, Problem, RouterOutlet, RowList],
  template: `
    @if (loaded.error(); as error) {
      <app-problem [error]="error" (retry)="loaded.reload()" />
    } @else if (loaded.hasValue()) {
      <div class="ce-split" [class.ce-has-row]="rowOpen()">
        <app-row-list />
        <section class="ce-pane ce-detail">
          <router-outlet (activate)="activated($event)" />
        </section>
      </div>
    } @else {
      <div class="ce-split" aria-busy="true">
        <aside class="ce-pane ce-list">
          <div class="ce-list__head"><app-loading [text]="t('Завантажую таблицю…')" [rows]="7" /></div>
        </aside>
      </div>
    }
  `,
})
export class CollectionPage {
  protected readonly t = t;
  private readonly context = inject(CollectionContext);
  protected readonly RowPage = RowPage;
  /** From the address. */
  readonly game = input.required<string>();
  readonly collection = input.required<string>();
  protected readonly rowOpen = signal(false);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  /**
   * A row opened, or the list came back. On a phone the list shows alone, so it comes back at the
   * row last open (marked), not at its top: the place is never lost going back and forth.
   */
  protected activated(page: unknown): void {
    // The check's cards take a phone's screen as a row does.
    const row = page instanceof RowPage || page instanceof CheckCards;
    this.rowOpen.set(row);
    const last = this.context.lastRow();
    if (row || !last || window.matchMedia("(min-width: 900px)").matches) return;
    // After the router's own scroll, which puts a new page at its top a moment after its Scroll event.
    this.router.events
      .pipe(
        filter((e) => e instanceof Scroll),
        take(1),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => {
        setTimeout(() =>
          document.querySelector(`.ce-row[data-key="${CSS.escape(last)}"]`)?.scrollIntoView({ block: "center" }),
        );
      });
  }

  protected readonly loaded = resource({
    params: () => ({ game: this.game(), collection: this.collection() }),
    loader: async ({ params }) => {
      await this.context.load(params.game, params.collection);
      return true;
    },
  });
}
