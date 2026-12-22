import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import type { Game } from "../core/models";
import { hintOf, nameOf, t } from "../core/i18n";
import { ALL, chooseVersion, chosenVersion } from "../core/versions";
import { Icon } from "./icon";

/**
 * "Показати": everything, or only what one of the parts the game lists carries (editor.json's
 * "versions", named by the game, such as "Версія 1: рівні 1–10"). A filter, so it sits where it
 * filters: over a game's tables and beside a table's search, never in a menu. It shows only when
 * the game lists parts, and stands out while it hides anything.
 */
@Component({
  selector: "app-show-filter",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    @if (game().versions?.length) {
      <label class="ce-show" [class.ce-show--on]="chosen() !== ALL" [title]="hint()">
        <svg appIcon="filter"></svg>
        <span class="ce-show__label">{{ t("Показати") }}</span>
        <select class="wb-input wb-select" (change)="chooseVersion(game().game, $any($event.target).value)">
          <option [value]="ALL" [selected]="chosen() === ALL">{{ t("Усе") }}</option>
          @for (v of game().versions; track v.id) {
            <option [value]="v.id" [selected]="chosen() === v.id">{{ nameOf(v) }}</option>
          }
        </select>
      </label>
    }
  `,
})
export class ShowFilter {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly ALL = ALL;
  protected readonly chooseVersion = chooseVersion;
  readonly game = input.required<Pick<Game, "game" | "versions">>();
  protected readonly chosen = computed(() => chosenVersion(this.game()));
  /** The chosen part's own hint ("Перша версія в Google Play…"), else what the filter does. */
  protected readonly hint = computed(() => {
    const part = this.game().versions?.find((v) => v.id === this.chosen());
    return part ? (hintOf(part) ?? nameOf(part)) : t("Показати все або лише частину гри");
  });
}
