import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { t } from "../core/i18n";
import { Reviews, SEND_AT } from "../core/reviews";
import { Icon } from "../shared/icon";

/**
 * "Не надіслано позначок: N" with "Надіслати", while marks of the table wait on this device
 * (core/reviews.ts): above the cards, in the list's check line and in the row's check. They go by
 * themselves every SEND_AT lines; the button sends them now, in one commit.
 */
@Component({
  selector: "app-unsent-marks",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    @if (count(); as n) {
      <div class="ce-unsent" role="status">
        <p class="ce-unsent__text">
          <strong>{{ t("Не надіслано позначок: {n}", { n }) }}</strong>
          <span class="ce-unsent__why">{{
            t("Вони збережені на цьому пристрої. Кожні {n} надсилаються самі.", { n: SEND_AT })
          }}</span>
        </p>
        <button type="button" class="wb-btn ce-unsent__send" [disabled]="reviews.sending()" (click)="send()">
          @if (reviews.sending()) {
            <span class="wb-spinner" aria-hidden="true"></span><span>{{ t("Надсилаю…") }}</span>
          } @else {
            <svg appIcon="upload"></svg><span>{{ t("Надіслати") }}</span>
          }
        </button>
      </div>
    }
  `,
})
export class UnsentMarks {
  protected readonly t = t;
  protected readonly SEND_AT = SEND_AT;
  protected readonly reviews = inject(Reviews);
  readonly game = input.required<string>();
  readonly collection = input.required<string>();
  protected readonly count = computed(() => this.reviews.unsentIn(this.game(), this.collection()));

  protected send(): void {
    void this.reviews.send(`${this.game()}/${this.collection()}`);
  }
}
