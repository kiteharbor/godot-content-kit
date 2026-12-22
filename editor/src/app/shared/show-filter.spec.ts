import { TestBed } from "@angular/core/testing";
import { ALL, chooseVersion, chosenVersion } from "../core/versions";
import { ShowFilter } from "./show-filter";

const GAME = {
  game: "g",
  versions: [
    { id: "1", title: "Версія 1: рівні 1–10", hint: "Перша версія в магазині" },
    { id: "2", title: "Версія 2: рівні 11–20" },
  ],
};

async function show(game: { game: string; versions?: typeof GAME.versions }) {
  const fixture = TestBed.createComponent(ShowFilter);
  fixture.componentRef.setInput("game", game);
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe("the Показати filter", () => {
  afterEach(() => chooseVersion("g", ALL));

  it("is not there for a game that lists no parts", async () => {
    const { el } = await show({ game: "g" });
    expect(el.querySelector(".ce-show")).toBeNull();
  });

  it("offers everything, then the game's own parts by their names", async () => {
    const { el } = await show(GAME);
    const options = [...el.querySelectorAll("option")].map((o) => o.textContent!.trim());
    expect(options).toEqual(["Усе", "Версія 1: рівні 1–10", "Версія 2: рівні 11–20"]);
    expect(el.querySelector(".ce-show")!.classList.contains("ce-show--on")).toBe(false);
    expect(el.querySelector(".ce-show")!.getAttribute("title")).toBe("Показати все або лише частину гри");
  });

  it("chooses a part for the game, stands out while it hides anything, and gives everything back", async () => {
    const { el, fixture } = await show(GAME);
    const select = el.querySelector("select")!;
    select.value = "1";
    select.dispatchEvent(new Event("change"));
    await fixture.whenStable();
    expect(chosenVersion(GAME)).toBe("1");
    expect(el.querySelector(".ce-show")!.classList.contains("ce-show--on")).toBe(true);
    expect(el.querySelector(".ce-show")!.getAttribute("title")).toBe("Перша версія в магазині");
    select.value = ALL;
    select.dispatchEvent(new Event("change"));
    await fixture.whenStable();
    expect(chosenVersion(GAME)).toBe(ALL);
    expect(el.querySelector(".ce-show")!.classList.contains("ce-show--on")).toBe(false);
  });
});
