import { ChangeDetectionStrategy, Component, ElementRef, computed, input, viewChild } from "@angular/core";
import { Icon } from "./icon";
import { t } from "../core/i18n";

/**
 * The person in the head: a chip with their initial and name that opens a panel with who is signed
 * in (the name signs the history) and their email. As the head's menu (`menu`, on a phone) it is a
 * round button with three lines, and its panel also holds what the head gives it: what is set once
 * and left for days (the page's language, the theme, "Вийти"), so the head keeps one line there
 * instead of three. A wider screen shows those in the head itself.
 */
@Component({
  selector: "app-who-menu",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  // The panel closes on a press anywhere else and on Esc, which gives focus back to the chip.
  host: { "(document:click)": "closeOutside($event)", "(document:keydown.escape)": "closeOnEscape()" },
  template: `
    <details class="ce-who" #details>
      <summary [attr.aria-label]="label()" [title]="menu() ? t('Меню') : label()">
        @if (name()) {
          <span class="ce-avatar" aria-hidden="true">{{ initial() }}</span>
          <span class="ce-who__name">{{ name() }}</span>
        }
        <svg [appIcon]="menu() ? 'menu' : 'down'"></svg>
      </summary>
      <div class="ce-who__pop">
        @if (name()) {
          <div class="ce-who__me">
            <p>
              {{ t("Ви працюєте як") }} <strong>{{ t("«{name}»", { name: name() }) }}</strong
              >. {{ t("Це ім’я видно в історії змін.") }}
            </p>
            <p class="ce-who__email">{{ email() }}</p>
          </div>
        }
        <ng-content />
      </div>
    </details>
  `,
})
export class WhoMenu {
  protected readonly t = t;
  private readonly details = viewChild.required<ElementRef<HTMLDetailsElement>>("details");
  readonly name = input("");
  readonly email = input("");
  /** The head's menu, with the settings inside; else the person's chip alone. */
  readonly menu = input(true);
  protected readonly initial = computed(() => (this.name().trim()[0] || "?").toUpperCase());
  protected readonly label = computed(() => {
    const name = this.name();
    if (!name) return t("Меню");
    return this.menu() ? t("Меню. Ви працюєте як {name}", { name }) : t("Ви працюєте як {name}", { name });
  });

  protected closeOutside(event: MouseEvent): void {
    const menu = this.details().nativeElement;
    if (menu.open && !menu.contains(event.target as Node)) menu.open = false;
  }

  protected closeOnEscape(): void {
    const menu = this.details().nativeElement;
    if (!menu.open || document.querySelector("dialog[open]")) return;
    menu.open = false;
    menu.querySelector("summary")?.focus();
  }

  /** Closes the panel, as a choice made in it that leaves the page does. */
  close(): void {
    this.details().nativeElement.open = false;
  }
}
