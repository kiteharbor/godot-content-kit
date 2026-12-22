import { ChangeDetectionStrategy, Component, inject, resource } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { EditorStore } from "../core/editor-store";
import { Head } from "../core/head";
import { Icon } from "../shared/icon";
import { Loading } from "../shared/loading";
import { Problem } from "../shared/problem";
import { t } from "../core/i18n";

/** The start: the games this editor serves. With one game it opens that game at once. */
@Component({
  selector: "app-games-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Loading, Problem, RouterLink],
  template: `
    @if (me.error(); as error) {
      <app-problem [error]="error" (retry)="me.reload()" />
    } @else if (me.value(); as me) {
      @if (me.games.length === 0) {
        <section class="wb-panel ce-card ce-state">
          <div class="wb-empty">
            <svg appIcon="games"></svg>
            <strong>{{ t("Поки що тут порожньо") }}</strong>
            <p>{{ t("У цьому редакторі ще немає жодної гри.") }}</p>
          </div>
        </section>
      } @else {
        <div class="ce-home">
          <h2 class="ce-title">{{ t("Оберіть гру") }}</h2>
          <ul class="ce-tiles">
            @for (game of me.games; track game) {
              <li>
                <a class="ce-tile" [routerLink]="['/', game]">
                  <span class="ce-tile__icon"><svg appIcon="games"></svg></span>
                  <span class="ce-tile__text"
                    ><span class="ce-tile__title">{{ game }}</span></span
                  >
                  <svg appIcon="right"></svg>
                </a>
              </li>
            }
          </ul>
        </div>
      }
    } @else {
      <app-loading [rows]="4" />
    }
  `,
})
export class GamesPage {
  protected readonly t = t;
  private readonly store = inject(EditorStore);
  private readonly router = inject(Router);
  protected readonly me = resource({
    loader: async () => {
      const me = await this.store.loadMe();
      if (me.games.length === 1) await this.router.navigate(["/", me.games[0]], { replaceUrl: true });
      return me;
    },
  });

  constructor() {
    inject(Head).home();
    this.store.edits.set(null);
    this.store.openGame.set(null);
  }
}
