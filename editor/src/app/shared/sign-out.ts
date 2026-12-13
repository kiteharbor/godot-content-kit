import { ChangeDetectionStrategy, Component, inject } from "@angular/core";
import { Router } from "@angular/router";
import { Reviews } from "../core/reviews";
import { EditorStore } from "../core/editor-store";
import { Icon } from "./icon";
import { confirmDialog } from "./wb/dialog.js";
import { t } from "../core/i18n";

/**
 * Where the browser goes after signing out: Cloudflare Access's own sign-out, which ends the email
 * sign-in on this device, so someone else can sign in here (docs/editor.md, Sign-in). The local
 * run (npm run dev) has no Access: there the page just goes to the start.
 */
export function signOutUrl(hostname: string): string | null {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname) ? null : "/cdn-cgi/access/logout";
}

/**
 * "Вийти" in the head, on every page: forgets everything read and unsaved on this device, then
 * ends the email sign-in. Its word shows on a phone too: an icon
 * alone was easy to miss.
 */
@Component({
  selector: "app-sign-out",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  template: `
    <button type="button" class="wb-btn ce-signout" (click)="signOut()">
      <svg appIcon="logout"></svg><span>{{ t("Вийти") }}</span>
    </button>
  `,
})
export class SignOut {
  protected readonly t = t;
  private readonly store = inject(EditorStore);
  private readonly reviews = inject(Reviews);
  private readonly router = inject(Router);

  protected async signOut(): Promise<void> {
    const unsaved = this.store.anyUnsaved();
    const yes = await confirmDialog({
      title: t("Вийти з редактора?"),
      body: unsaved
        ? t("Незбережені зміни і записи пропадуть. Вхід за поштою на цьому пристрої завершиться.")
        : t(
            "Вхід за поштою на цьому пристрої завершиться. Щоб повернутися, відкрийте редактор і введіть пошту ще раз.",
          ),
      confirm: t("Так, вийти"),
      danger: unsaved,
      cancel: t("Ні"),
      close: t("Закрити"),
    });
    if (!yes) return;
    // Marks kept on this device go first; when they cannot, they wait here for the same person.
    if (this.reviews.unsent()) await this.reviews.send();
    // Forgetting drops the unsaved rows and takes too, so the browser's "leave the page?" stays quiet.
    this.store.forget();
    const url = signOutUrl(location.hostname);
    if (url) location.assign(url);
    else await this.router.navigateByUrl("/");
  }
}
