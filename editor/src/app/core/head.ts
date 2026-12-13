import { Injectable, computed, effect, signal } from "@angular/core";
import { t } from "./i18n";

/** What the head shows, set by the page under it. */
export interface HeadState {
  title: string;
  subtitle: string;
  /** Where the mark leads. */
  home: string;
  /** Back's address, or null on the home pages. */
  back: string | null;
  /** Where Back goes, in words, for its tooltip. */
  backTitle?: string;
}

export const toolName = (): string => t("Редактор вмісту");
const STUDIO = "Kite Harbor";

/**
 * The head of every page, as Workbench UI has it: on the home pages the tool's name with the game
 * under it; on a table, one line with the table's name, the game beside it and Back. A page gives
 * it as a function, so the head follows a switch of the page's language at once.
 */
@Injectable({ providedIn: "root" })
export class Head {
  private readonly source = signal<() => HeadState>(() => ({
    title: toolName(),
    subtitle: STUDIO,
    home: "/",
    back: null,
  }));
  readonly state = computed(() => this.source()());

  constructor() {
    effect(() => {
      const state = this.state();
      document.title = [state.title === toolName() ? null : state.title, state.back ? state.subtitle : null, toolName()]
        .filter(Boolean)
        .join(" · ");
    });
  }

  set(state: () => HeadState): void {
    this.source.set(state);
  }

  home(): void {
    this.set(() => ({ title: toolName(), subtitle: STUDIO, home: "/", back: null }));
  }
}
