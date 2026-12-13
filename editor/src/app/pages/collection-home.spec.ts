import { TestBed } from "@angular/core/testing";
import { CollectionHome } from "./collection-home";
import { setUpTable, withStandIn } from "./testing";

async function open(registry?: Record<string, string>) {
  const { context } = setUpTable();
  withStandIn(context.table()!);
  if (registry) context.table()!.registries["data/voice.json"] = registry;
  const fixture = TestBed.createComponent(CollectionHome);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe("the table's home beside the list", () => {
  it("counts a person's recordings, says how many lines are still TTS and starts with the first of those", async () => {
    const el = await open();
    expect(el.querySelector("strong")?.textContent?.trim()).toBe("Записано 1 з 3");
    expect(el.textContent).toContain("Поки що TTS-голос: 1. Ваш запис замінить його.");
    const start = el.querySelector<HTMLAnchorElement>("a.wb-btn")!;
    expect(start.textContent?.trim()).toBe("Почати з першої незаписаної");
    expect(start.getAttribute("href")).toBe("/g/facts/flag");
  });

  it("starts with a line with no file when no TTS line comes before it, and says nothing of TTS when none is left", async () => {
    const el = await open({ flag: "assets/voice/flag.wav", sun: "assets/voice/sun.wav" });
    expect(el.textContent).not.toContain("TTS-голос");
    expect(el.querySelector("a.wb-btn")?.getAttribute("href")).toBe("/g/facts/pie");
  });

  it("says every line is recorded once a person recorded them all", async () => {
    const el = await open({ flag: "assets/voice/flag.wav", sun: "assets/voice/sun.wav", pie: "assets/voice/pie.wav" });
    expect(el.querySelector("strong")?.textContent?.trim()).toBe("Записано 3 з 3");
    expect(el.textContent).toContain("Усі фрази мають запис.");
    expect(el.querySelector("a.wb-btn")).toBeNull();
  });
});
