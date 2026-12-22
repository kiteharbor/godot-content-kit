import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from "@angular/core";
import { copyText } from "../core/clipboard";
import { t } from "../core/i18n";
import { Toasts } from "../core/toasts";
import { Icon } from "./icon";

/** How long the button says "Скопійовано". */
export const COPIED_MS = 2000;

/**
 * "Копіювати" beside a text: one press puts the whole text on the clipboard, so nobody selects a
 * long text by hand on a phone. The button says "Скопійовано" for two seconds; when the browser
 * refuses, a toast says to copy by hand.
 */
@Component({
  selector: "app-copy",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <button
      type="button"
      class="wb-btn ce-copy"
      [attr.data-done]="done() ? '' : null"
      [attr.aria-label]="what() && !done() ? t('Копіювати: {what}', { what: what() }) : null"
      (click)="copy()"
    >
      <svg [appIcon]="done() ? 'check' : 'copy'"></svg><span>{{ done() ? t("Скопійовано") : t("Копіювати") }}</span>
    </button>
    <span class="wb-visually-hidden" role="status">{{ done() ? t("Скопійовано") : "" }}</span>
  `,
})
export class CopyButton {
  protected readonly t = t;
  private readonly toasts = inject(Toasts);

  readonly text = input.required<string>();
  /** What is copied, for screen readers: "Копіювати: Питання". */
  readonly what = input("");

  protected readonly done = signal(false);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async copy(): Promise<void> {
    if (await copyText(this.text())) {
      this.done.set(true);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.done.set(false), COPIED_MS);
    } else {
      this.toasts.error(t("Не вдалося скопіювати. Виділіть текст і скопіюйте вручну."));
    }
  }
}
