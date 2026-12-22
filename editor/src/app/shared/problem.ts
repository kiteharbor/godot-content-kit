import { ChangeDetectionStrategy, Component, computed, input, output } from "@angular/core";
import { RouterLink } from "@angular/router";
import { ApiError } from "../core/api";
import { Icon } from "./icon";
import { t } from "../core/i18n";

/**
 * Why a page could not open, and what to do: an ended sign-in is renewed in another tab, so
 * nothing open here is lost; anything else can be tried again.
 */
@Component({
  selector: "app-problem",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, RouterLink],
  template: `
    <section class="wb-panel ce-card ce-state" role="alert">
      <div class="wb-empty">
        <svg [appIcon]="signedOut() ? 'key' : 'alert'"></svg>
        <strong>{{ signedOut() ? t("Потрібно увійти знову") : t("Не вдалося відкрити") }}</strong>
        <p>{{ error().message }}</p>
        <div class="wb-btn-row">
          @if (signedOut()) {
            <a class="wb-btn wb-btn--primary" href="/" target="_blank" rel="noopener"
              ><span>{{ t("Увійти в новій вкладці") }}</span></a
            >
            <button type="button" class="wb-btn" (click)="retry.emit()">
              <svg appIcon="refresh"></svg><span>{{ t("Спробувати ще раз") }}</span>
            </button>
          } @else {
            <button type="button" class="wb-btn wb-btn--primary" (click)="retry.emit()">
              <svg appIcon="refresh"></svg><span>{{ t("Спробувати ще раз") }}</span>
            </button>
            <a class="wb-btn wb-btn--ghost" routerLink="/"
              ><span>{{ t("На початок") }}</span></a
            >
          }
        </div>
      </div>
    </section>
  `,
})
export class Problem {
  protected readonly t = t;
  readonly error = input.required<Error>();
  readonly retry = output();
  private readonly apiError = computed(() => (this.error() instanceof ApiError ? (this.error() as ApiError) : null));
  protected readonly signedOut = computed(() => this.apiError()?.signedOut === true);
}
