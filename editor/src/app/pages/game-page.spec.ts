import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { EditorStore } from "../core/editor-store";
import type { Game, Table } from "../core/models";
import { ALL, chooseVersion } from "../core/versions";
import { GamePage } from "./game-page";
import { facts, withStandIn } from "./testing";

/**
 * The game's tables, with a store that answers at once: the facts' table of lines to record (an
 * TTS voice on the flag, a person's recording of the sun, nothing for the pie), the same again as
 * "more" when asked, and a plain table.
 */
async function open(options: { more?: Table | "broken"; versions?: boolean } = {}) {
  const { game, table } = facts();
  withStandIn(table);
  game.collections.push({ id: "plain", title: "Прості" });
  if (options.more) game.collections.push({ id: "more", title: "Ще фрази", recording: true });
  if (options.versions) {
    game.versions = [
      { id: "1", title: "Перша" },
      { id: "2", title: "Друга" },
    ];
    table.collection.row_versions = [{ column: "age", match: "^5$", version: "2" }];
  }
  const store = {
    loadMe: async () => ({ name: "Dev", email: "dev@test", games: ["g"] }),
    game: async (): Promise<Game> => game,
    table: async (_: string, id: string): Promise<Table> => {
      if (id === "facts") return table;
      if (options.more && options.more !== "broken") return options.more;
      throw new Error("no connection");
    },
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: EditorStore, useValue: store }] });
  const fixture = TestBed.createComponent(GamePage);
  fixture.componentRef.setInput("game", "g");
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const tile = (title: string) =>
    [...el.querySelectorAll<HTMLElement>(".ce-tile")].find(
      (t) => t.querySelector(".ce-tile__title")?.textContent?.trim() === title,
    )!;
  return { fixture, el, tile };
}

describe("the game's tables", () => {
  afterEach(() => chooseVersion("g", ALL));

  it("says on a recording table's tile how many lines a person recorded and how many are still TTS", async () => {
    const { tile } = await open();
    const facts = tile("Факти");
    expect(facts.querySelector(".ce-tile__sub")?.textContent?.trim()).toBe("Записано 1 з 3, TTS-голос: 1");
    expect(
      [...facts.querySelectorAll<HTMLElement>(".ce-tile__bar > span")].map((s) => s.style.getPropertyValue("--value")),
    ).toEqual(["33%", "33%"]);
    expect(tile("Прості").querySelector(".ce-tile__sub")).toBeNull();
  });

  it("counts only the rows of the version chosen in the head", async () => {
    chooseVersion("g", "1");
    const { tile } = await open({ versions: true });
    expect(tile("Факти").querySelector(".ce-tile__sub")?.textContent?.trim()).toBe("Записано 1 з 2, TTS-голос: 1");
  });

  it("adds up every recording table for the whole game, and a table it cannot read keeps its plain line", async () => {
    const more = facts().table;
    more.collection = { ...more.collection, id: "more" };
    let page = await open({ more });
    expect(page.el.querySelector(".ce-overall")?.textContent?.trim()).toBe("Усього записано 2 з 6");
    expect(page.tile("Ще фрази").querySelector(".ce-tile__sub")?.textContent?.trim()).toBe("Записано 1 з 3");
    TestBed.resetTestingModule();
    page = await open({ more: "broken" });
    expect(page.el.querySelector(".ce-overall")).toBeNull();
    expect(page.tile("Ще фрази").querySelector(".ce-tile__sub")?.textContent?.trim()).toBe("Тексти і запис голосу");
    expect(page.tile("Факти").querySelector(".ce-tile__sub")?.textContent?.trim()).toBe("Записано 1 з 3, TTS-голос: 1");
  });
});
