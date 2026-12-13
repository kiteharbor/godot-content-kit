import { provideHttpClient } from "@angular/common/http";
import { provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { afterAll, beforeAll, vi } from "vitest";
import type { Game, Table } from "../core/models";
import { Toasts } from "../core/toasts";
import { CollectionContext } from "./collection-context";

/** A game with one table of facts: an ID, a short text, a number and a recording of the text. */
export function facts(): { game: Game; table: Table } {
  const edits = { branch: "content/edits", exists: false, pending: false, pr: null };
  return {
    game: {
      game: "g",
      title: "Гра",
      collections: [{ id: "facts", title: "Факти", recording: true }],
      edits,
      ref: "a".repeat(40),
    },
    table: {
      collection: {
        id: "facts",
        title: "Факти",
        file: "data/facts.csv",
        format: "csv",
        key: "id",
        label: "text",
        canAdd: true,
        canDelete: true,
        fields: [
          { column: "id", title: "Код", type: "id" },
          { column: "text", title: "Текст", type: "text" },
          { column: "age", title: "Вік", type: "number" },
          {
            column: "",
            title: "Запис",
            type: "recording",
            registry: "data/voice.json",
            folder: "assets/voice",
            text_column: "text",
            note_columns: [],
            sample_rate: 24000,
          },
        ],
      },
      ref: "a".repeat(40),
      source: "main",
      columns: ["id", "text", "age"],
      rows: [
        { key: "flag", values: { id: "flag", text: "Прапор", age: "3" } },
        { key: "sun", values: { id: "sun", text: "Сонях", age: "4" } },
        { key: "pie", values: { id: "pie", text: "Пиріг", age: "5" } },
      ],
      registries: { "data/voice.json": { sun: "assets/voice/sun.wav" } },
      edits,
    },
  };
}

/**
 * Two picture fields in the table of facts: the flag has both pictures, the sun none, the pie the
 * first one only.
 */
export function withPictures(table: Table): void {
  const field = (column: string, title: string) => ({
    column,
    title,
    type: "asset" as const,
    registry: "data/assets.json",
    folder: "assets/pics",
    accept: ["svg", "png"],
  });
  table.collection.fields.push(field("pic", "Картинка"), field("pic2", "Ще картинка"));
  Object.assign(table.rows[0].values, { pic: "pic_flag", pic2: "pic_sun" });
  Object.assign(table.rows[2].values, { pic: "pic_pie", pic2: "" });
  table.registries["data/assets.json"] = {
    pic_flag: "assets/pics/flag.svg",
    pic_sun: "assets/pics/sun.png",
    pic_pie: "assets/pics/pie.png",
  };
}

/**
 * An TTS voice stands in for lines until a person records them: the flag has a TTS take, the sun
 * a person's recording and the pie nothing.
 */
export function withStandIn(table: Table): void {
  const rec = table.collection.fields.find((f) => f.type === "recording")!;
  rec.stand_in = { folder: "assets/voice/tts", title: "TTS-голос", i18n: { en: { title: "TTS voice" } } };
  table.registries["data/voice.json"] = { flag: "assets/voice/tts/flag.ogg", sun: "assets/voice/sun.wav" };
}

/** TestBed for a page under a table: the router, HttpClient against a test backend, quiet toasts. */
export function setUpTable(): {
  context: CollectionContext;
  toasts: { ok: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
} {
  // jsdom has no matchMedia: a narrow screen.
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  const toasts = { ok: vi.fn(), error: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      CollectionContext,
      { provide: Toasts, useValue: toasts },
    ],
  });
  const context = TestBed.inject(CollectionContext);
  const { game, table } = facts();
  context.game.set(game);
  context.table.set(table);
  return { context, toasts };
}

/**
 * jsdom has no modal dialogs: one that opens, and closes with a return value as the browser's does.
 * Call in a describe; it puts the native ones back after it.
 */
export function stubDialogs(): void {
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & Record<string, unknown>;
  const native = { showModal: proto.showModal, close: proto.close };
  beforeAll(() => {
    proto.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
    proto.close = function (this: HTMLDialogElement, value?: string) {
      if (!this.open) return;
      this.open = false;
      if (value !== undefined) this.returnValue = value;
      this.dispatchEvent(new Event("close"));
    };
  });
  afterAll(() => Object.assign(proto, native));
}

/** Answers the confirm dialog the page opened: yes or no. */
export function answerConfirm(yes: boolean): void {
  document.querySelector<HTMLButtonElement>(`dialog [data-wb-close="${yes ? "confirm" : "cancel"}"]`)!.click();
}
