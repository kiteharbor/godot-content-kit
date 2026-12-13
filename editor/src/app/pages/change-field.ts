import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { nameOf, t } from "../core/i18n";
import type { FieldChange, RowChange } from "../core/models";
import { wordDiff, type DiffPart } from "../core/word-diff";
import type { TakeState } from "../history/history";
import { ChangeFile } from "./change-file";

/** One side of a field: what the game has now, or what it gets once the edits are approved. */
interface Side {
  which: "before" | "after";
  caption: string;
  /** The commit this side's file is read at. */
  ref: string;
  /** The cell's text (an asset field's ID). */
  text: string;
  /** The text in runs, the ones only this side has marked. */
  parts: DiffPart[];
  file: string | null;
  take: TakeState | null;
  /** The name of this side's picture, and of the button that plays its sound. */
  listen: string;
}

/**
 * One field of a row with pending edits, on the changes page: its name, then the game's side and
 * the edits' side by side (one under the other on a phone). A text shows word by word what was
 * taken out and what was put in; a picture or a sound shows the file of each side; a recording
 * says what each take is, with a button to hear it. A new row has only the edits' side, a deleted
 * one only the game's.
 */
@Component({
  selector: "app-change-field",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChangeFile],
  host: { class: "ce-change__field" },
  templateUrl: "./change-field.html",
})
export class ChangeField {
  protected readonly t = t;
  protected readonly nameOf = nameOf;

  readonly field = input.required<FieldChange>();
  /** What happened to the row. */
  readonly kind = input.required<RowChange["kind"]>();
  readonly game = input.required<string>();
  /** The commit the game has, and the one with the edits. */
  readonly base = input.required<string>();
  readonly head = input.required<string>();
  /** What the table calls its stand-in takes (a TTS voice), when the page knows. */
  readonly standIn = input<string | null>(null);

  protected readonly shape = computed(() => {
    const type = this.field().type;
    return type === "recording" || type === "asset" ? type : "text";
  });
  /** An asset field names another file now: each side says which. */
  protected readonly idChanged = computed(() => (this.field().before ?? "") !== (this.field().after ?? ""));

  protected readonly sides = computed<Side[]>(() => {
    const f = this.field();
    const kind = this.kind();
    const diff = kind === "changed" && this.shape() === "text" ? wordDiff(f.before ?? "", f.after ?? "") : null;
    const side = (which: Side["which"]): Side => {
      const text = f[which] ?? "";
      return {
        which,
        caption: which === "before" ? t("У грі зараз") : t("Після схвалення"),
        ref: which === "before" ? this.base() : this.head(),
        text,
        parts: diff ? diff[which] : [{ text, changed: false }],
        file: f.files?.[which] ?? null,
        take: f.takes?.[which] ?? null,
        listen: which === "before" ? t("Було") : t("Стало"),
      };
    };
    return [...(kind === "added" ? [] : [side("before")]), ...(kind === "deleted" ? [] : [side("after")])];
  });

  /** What a take is: nothing, the table's stand-in by its name, or a person's recording. */
  protected takeName(state: TakeState | null): string {
    if (state === "recorded") return t("Запис людини");
    if (state === "stand_in")
      return this.standIn() ?? (this.field().stand_in ? nameOf(this.field().stand_in!) : t("Тимчасовий запис"));
    return t("Немає запису");
  }
}
