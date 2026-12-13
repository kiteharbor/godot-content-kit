import { ChangeDetectionStrategy, Component, computed, effect, inject, input, resource } from "@angular/core";
import { RouterLink } from "@angular/router";
import { EditorStore } from "../core/editor-store";
import { Head, toolName } from "../core/head";
import { Icon } from "../shared/icon";
import { Loading } from "../shared/loading";
import { Problem } from "../shared/problem";
import { ShowFilter } from "../shared/show-filter";
import { nameOf, t } from "../core/i18n";
import { ALL, chosenVersion, rowVersion, shows } from "../core/versions";
import { recordingOf, type Table } from "../core/models";
import { addProgress, percent, type Progress, progressOf, recordingAssets } from "../core/recording-state";

/**
 * A game's tables, one tile each. A table with lines to record says how far the recording is (a
 * person's recordings, and the lines still in a stand-in take such as a TTS voice), and with more
 * than one such table the whole game's count is above them. The counts follow the "Показати"
 * filter beside it, like the lists.
 */
@Component({
  selector: "app-game-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon, Loading, Problem, RouterLink, ShowFilter],
  template: `
    @if (data.error(); as error) {
      <app-problem [error]="error" (retry)="data.reload()" />
    } @else if (data.value(); as d) {
      <div class="ce-home">
        <h2 class="ce-title">{{ t("Що будемо редагувати?") }}</h2>
        <p class="wb-lead">
          {{ t("Оберіть таблицю. Кожне збереження спершу йде на перевірку, а потім з’являється в грі.") }}
        </p>
        @if (d.game.versions?.length || overall()) {
          <div class="ce-home__bar">
            @if (overall(); as all) {
              <p class="ce-overall">
                {{ t("Усього записано {done} з {total}", { done: all.recorded, total: all.total }) }}
              </p>
            }
            <app-show-filter [game]="d.game" />
          </div>
        }
        @if (chosen(); as v) {
          <p class="ce-show-note" role="status">
            {{ t("Показано лише те, що є в «{part}». Решту сховано, нічого не видалено.", { part: nameOf(v) }) }}
          </p>
        }
        <ul class="ce-tiles">
          @for (c of collections(); track c.id) {
            <li>
              <a class="ce-tile" [routerLink]="['/', d.game.game, c.id]">
                <span class="ce-tile__icon"><svg [appIcon]="c.recording ? 'mic' : 'table'"></svg></span>
                <span class="ce-tile__text">
                  <span class="ce-tile__title">{{ nameOf(c) }}</span>
                  @if (c.recording) {
                    @if (progress()[c.id]?.total ? progress()[c.id] : null; as p) {
                      <span class="ce-tile__sub">{{ tileLine(c.id, p) }}</span>
                      <span class="wb-bar ce-tile__bar" aria-hidden="true">
                        <span data-status="ok" [style.--value]="percent(p.recorded, p.total) + '%'"></span>
                        <span class="ce-bar-stand-in" [style.--value]="percent(p.standIn, p.total) + '%'"></span>
                      </span>
                    } @else {
                      <span class="ce-tile__sub">{{ t("Тексти і запис голосу") }}</span>
                    }
                  }
                </span>
                <svg appIcon="right"></svg>
              </a>
            </li>
          }
        </ul>
      </div>
    } @else {
      <app-loading [rows]="4" />
    }
  `,
})
export class GamePage {
  protected readonly t = t;
  protected readonly nameOf = nameOf;
  protected readonly percent = percent;
  private readonly store = inject(EditorStore);
  private readonly head = inject(Head);
  /** From the address. */
  readonly game = input.required<string>();

  protected readonly data = resource({
    params: () => this.game(),
    loader: async ({ params }) => {
      const [me, game] = await Promise.all([this.store.loadMe(), this.store.game(params)]);
      return { me, game };
    },
  });

  /**
   * The tables with lines to record, read for their counts (the store keeps them, so opening one
   * then costs nothing). A table that cannot be read just shows no count.
   */
  private readonly recordingTables = resource({
    params: () => this.data.value()?.game,
    loader: async ({ params: game }) => {
      const tables = await Promise.all(
        game.collections.filter((c) => c.recording).map((c) => this.store.table(game.game, c.id).catch(() => null)),
      );
      return tables.filter((table): table is Table => table !== null);
    },
  });

  /** Collection ID -> its recording's progress, in the part of the game the filter shows. */
  protected readonly progress = computed(() => {
    const game = this.data.value()?.game;
    const out: Record<string, Progress> = {};
    if (!game) return out;
    const choice = chosenVersion(game);
    for (const table of this.recordingTables.value() ?? []) {
      const rec = recordingOf(table.collection);
      if (!rec) continue;
      const rows =
        choice === ALL
          ? table.rows
          : table.rows.filter((r) => shows(game.versions, choice, rowVersion(table.collection, r.values)));
      out[table.collection.id] = progressOf(rec, recordingAssets(table, rec), rows);
    }
    return out;
  });
  /** Collection ID -> what its stand-in takes are called, for the tiles. */
  protected readonly standInName = computed(() => {
    const out: Record<string, string> = {};
    for (const table of this.recordingTables.value() ?? []) {
      const standIn = recordingOf(table.collection)?.stand_in;
      if (standIn) out[table.collection.id] = nameOf(standIn);
    }
    return out;
  });
  /** A tile's count: "Записано 0 з 860", and how many lines are still stand-ins ("TTS voice: 860"). */
  protected tileLine(id: string, p: Progress): string {
    const line = t("Записано {done} з {total}", { done: p.recorded, total: p.total });
    const name = this.standInName()[id];
    return name && p.standIn ? `${line}, ${name}: ${p.standIn}` : line;
  }

  /** The whole game's count, when more than one table shown has lines to record. */
  protected readonly overall = computed(() => {
    const shown = this.collections()
      .map((c) => this.progress()[c.id])
      .filter((p): p is Progress => !!p);
    return shown.length > 1 ? addProgress(shown) : null;
  });

  /** The tables of the part of the game the filter shows. */
  protected readonly collections = computed(() => {
    const game = this.data.value()?.game;
    if (!game) return [];
    const choice = chosenVersion(game);
    return game.collections.filter((c) => shows(game.versions, choice, c.version));
  });
  /** The part the filter shows, when it hides anything. */
  protected readonly chosen = computed(() => {
    const game = this.data.value()?.game;
    const choice = chosenVersion(game ?? null);
    return choice === ALL ? null : (game?.versions?.find((v) => v.id === choice) ?? null);
  });

  constructor() {
    effect(() => {
      const d = this.data.value();
      if (!d) return;
      const several = d.me.games.length > 1;
      this.head.set(() => ({
        title: nameOf(d.game),
        subtitle: toolName(),
        home: `/${d.game.game}`,
        back: several ? "/" : null,
        backTitle: t("До всіх ігор"),
      }));
    });
  }
}
