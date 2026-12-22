import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  viewChild,
  type AfterViewInit,
} from "@angular/core";
import { Router } from "@angular/router";
import { EditorStore } from "../core/editor-store";
import { Reviews } from "../core/reviews";
import { t } from "../core/i18n";
import { NEW_ROW } from "../core/models";
import { Toasts } from "../core/toasts";
import { Icon } from "../shared/icon";
import { SaveAll, type SaveItem } from "./save-all";

/**
 * "Зберегти все" in the head, with how many rows and takes wait unsaved, while any do. A press saves
 * them all at once; a dialog lists them with how each went, and stays open when one failed, with a
 * way to that row and another try. With everything saved it closes and says so.
 */
@Component({
  selector: "app-save-all",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  templateUrl: "./save-all-button.html",
})
export class SaveAllButton implements AfterViewInit {
  protected readonly t = t;
  protected readonly store = inject(EditorStore);
  protected readonly saveAll = inject(SaveAll);
  private readonly toasts = inject(Toasts);
  private readonly router = inject(Router);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>("dialog");

  private readonly reviews = inject(Reviews);
  /** Rows, takes, and lines whose marks wait to be sent. */
  protected readonly count = computed(() => this.store.unsavedCount() + this.reviews.unsent());
  protected readonly total = computed(() => this.saveAll.items().length);
  protected readonly percent = computed(() =>
    this.total() ? Math.round((this.saveAll.saved() / this.total()) * 100) : 0,
  );
  protected readonly failedPercent = computed(() =>
    this.total() ? Math.round((this.saveAll.failed() / this.total()) * 100) : 0,
  );
  /** What the button says to a screen reader and in its tooltip. */
  protected readonly what = computed(() =>
    t("Незбережені зміни і записи: {n}. Зберегти все одразу.", { n: this.count() }),
  );

  ngAfterViewInit(): void {
    // While saving, Esc leaves it open: the run goes on and its list matters. A press beside the
    // dialog never closes it either.
    this.dialog().nativeElement.addEventListener("cancel", (event) => {
      if (this.saveAll.running()) event.preventDefault();
    });
  }

  protected close(): void {
    if (!this.saveAll.running()) this.dialog().nativeElement.close();
  }

  protected async start(): Promise<void> {
    const dialog = this.dialog().nativeElement;
    if (!dialog.open) dialog.showModal();
    await this.saveAll.run();
    if (this.saveAll.failed() === 0 && !this.saveAll.stopped()) {
      dialog.close();
      this.toasts.ok(t("Збережено все: {n}. Зміни чекають на перевірку.", { n: this.saveAll.saved() }));
    }
  }

  protected kind(item: SaveItem): string {
    if (item.kind === "take") return t("Запис");
    if (item.kind === "marks") return t("Перевірка");
    return item.row === NEW_ROW ? t("Новий рядок") : t("Текст");
  }

  /** The row the item belongs to, where it can be fixed by hand. */
  protected async open(item: SaveItem): Promise<void> {
    this.dialog().nativeElement.close();
    await this.router.navigate(
      item.kind === "marks" ? ["/", item.game, item.collection] : ["/", item.game, item.collection, item.row],
    );
  }
}
