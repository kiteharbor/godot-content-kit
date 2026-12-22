import { ChangeDetectionStrategy, Component, computed, inject } from "@angular/core";
import { RouterLink } from "@angular/router";
import { Head } from "../core/head";
import { CHECK_CARDS, NEW_ROW, recordingOf } from "../core/models";
import { nextToRecord, progressOf, recordingAssets } from "../core/recording-state";
import { checkProgress, checksStandIns, nextToCheck } from "../core/review-state";
import { Reviews } from "../core/reviews";
import { Player } from "../recording/player";
import { Icon } from "../shared/icon";
import { CollectionContext } from "./collection-context";
import { nameOf, t } from "../core/i18n";

/**
 * Beside the list when no row is open (wide screens only): how far the recording is, with the
 * first line still to record (no file, or only a stand-in take), or a hint to pick a row.
 */
@Component({
  selector: "app-collection-home",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, RouterLink],
  template: `
    <section class="wb-panel ce-card">
      <div class="wb-empty">
        @if (rec() && total()) {
          <svg appIcon="mic"></svg>
          <strong>{{ t("Записано {done} з {total}", { done: progress().recorded, total: total() }) }}</strong>
          @if (standIn() && progress().standIn) {
            <p>
              {{
                t("Поки що {name}: {n}. Ваш запис замінить його.", { name: nameOf(standIn()!), n: progress().standIn })
              }}
            </p>
          }
          @if (checks() && checked().total) {
            <p>
              {{
                t("{name}: перевірено {done} з {total}, залишилось {left}.", {
                  done: checked().ok + checked().wrong,
                  total: checked().total,
                  left: checked().unchecked + checked().remade,
                  name: nameOf(standIn()!),
                })
              }}
            </p>
            @if (firstToCheck(); as first) {
              <div class="wb-btn-row">
                <a
                  class="wb-btn wb-btn--primary"
                  [routerLink]="['/', game(), c().id, CHECK_CARDS]"
                  (click)="player.prime()"
                >
                  <svg appIcon="cards"></svg><span>{{ t("Перевіряти картками") }}</span>
                </a>
                <a class="wb-btn" [routerLink]="['/', game(), c().id, first]">
                  <span>{{ t("Перевіряти далі") }}</span>
                </a>
              </div>
            }
          }
          @if (firstToRecord(); as first) {
            <p>{{ t("Відкрийте фразу зліва або почніть з першої, яку ще не записано.") }}</p>
            <a class="wb-btn wb-btn--primary" [routerLink]="['/', game(), c().id, first]">
              <svg appIcon="mic"></svg><span>{{ t("Почати з першої незаписаної") }}</span>
            </a>
          } @else {
            <p>{{ t("Усі фрази мають запис. Можна переслухати будь-яку і, якщо треба, записати ще раз.") }}</p>
          }
          <p>{{ t("Запис стане частиною гри. Перед першим записом потрібна письмова згода того, хто говорить.") }}</p>
        } @else {
          <svg appIcon="table"></svg>
          <strong>{{ total() ? t("Оберіть рядок зліва") : t("Тут ще немає рядків") }}</strong>
          <p>
            {{
              total()
                ? t("Тут з’явиться рядок, щоб переглянути і змінити його.")
                : t("Додайте перший рядок, і він з’явиться в списку.")
            }}
          </p>
          @if (c().canAdd) {
            <a class="wb-btn wb-btn--primary" [routerLink]="['/', game(), c().id, NEW_ROW]">
              <svg appIcon="plus"></svg><span>{{ t("Додати рядок") }}</span>
            </a>
          }
        }
      </div>
    </section>
  `,
})
export class CollectionHome {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  private readonly context = inject(CollectionContext);
  protected readonly NEW_ROW = NEW_ROW;
  protected readonly CHECK_CARDS = CHECK_CARDS;
  /** Primed by the press that opens the check's cards, so the first card's take plays at once. */
  protected readonly player = inject(Player);
  protected readonly game = computed(() => this.context.game()!.game);
  protected readonly c = computed(() => this.context.table()!.collection);
  protected readonly rec = computed(() => recordingOf(this.c()));
  protected readonly standIn = computed(() => this.rec()?.stand_in ?? null);
  private readonly has = computed(() => {
    this.context.version();
    const rec = this.rec();
    return rec ? recordingAssets(this.context.table()!, rec) : {};
  });
  protected readonly total = computed(() => this.context.rows().length);
  protected readonly progress = computed(() => progressOf(this.rec() ?? {}, this.has(), this.context.rows()));
  protected readonly firstToRecord = computed(() => nextToRecord(this.rec() ?? {}, this.has(), this.context.rows()));
  private readonly reviews = inject(Reviews);
  protected readonly checks = computed(() => checksStandIns(this.rec()));
  private readonly marks = computed(() => {
    this.reviews.revision();
    this.context.version();
    return this.context.table()!.reviews ?? {};
  });
  protected readonly checked = computed(() =>
    checkProgress(this.rec() ?? {}, this.has(), this.context.rows(), this.marks()),
  );
  protected readonly firstToCheck = computed(() =>
    nextToCheck(this.rec() ?? {}, this.has(), this.context.rows(), this.marks()),
  );

  constructor() {
    this.context.current.set(undefined);
    const game = this.context.game()!;
    inject(Head).set(() => ({
      title: nameOf(this.c()),
      subtitle: nameOf(game),
      home: `/${game.game}`,
      back: `/${game.game}`,
      backTitle: t("До всіх таблиць гри"),
    }));
  }
}
