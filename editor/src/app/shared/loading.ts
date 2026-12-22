import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { t } from "../core/i18n";

/** A line that says what is loading, with grey rows in the shape of what will come. */
@Component({
  selector: "app-loading",
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="ce-loading" role="status">
      <span class="wb-spinner" aria-hidden="true"></span>{{ text() ?? t("Завантажую…") }}
    </p>
    @if (rows() > 0) {
      <div class="ce-skeleton" aria-hidden="true">
        @for (row of placeholders(); track $index) {
          <i></i>
        }
      </div>
    }
  `,
})
export class Loading {
  protected readonly t = t;
  readonly text = input<string>();
  readonly rows = input(0);
  protected placeholders(): number[] {
    return Array.from({ length: this.rows() }, (_, i) => i);
  }
}
