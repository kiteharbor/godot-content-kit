import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { RowEditor } from "./row-editor";

/**
 * The open row from the address. Each row gets its own editor (the @for re-creates it when the
 * address names another row), so one row's form never carries into the next.
 */
@Component({
  selector: "app-row-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RowEditor],
  template: `
    @for (key of keys(); track key) {
      <app-row-editor [rowKey]="key" />
    }
  `,
})
export class RowPage {
  /** From the address: the row's key, or "+" for a new row. */
  readonly row = input.required<string>();
  protected readonly keys = computed(() => [this.row()]);
}
