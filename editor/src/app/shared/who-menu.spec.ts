import { Component } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { WhoMenu } from "./who-menu";

@Component({
  imports: [WhoMenu],
  template: `<app-who-menu name="Аліна" email="alina@example.com"
      ><button type="button" id="inside">Вийти</button></app-who-menu
    >
    <p id="outside">Сторінка</p>`,
})
class Host {}

async function open() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const menu = el.querySelector<HTMLDetailsElement>("details.ce-who")!;
  return { fixture, el, menu, summary: menu.querySelector("summary")! };
}

describe("the head's menu", () => {
  it("names the person on its chip and inside, with what the head gives it", async () => {
    const { el, summary } = await open();
    expect(summary.getAttribute("aria-label")).toBe("Меню. Ви працюєте як Аліна");
    expect(summary.querySelector(".ce-avatar")?.textContent).toBe("А");
    expect(el.querySelector(".ce-who__me")?.textContent).toContain("«Аліна»");
    expect(el.querySelector(".ce-who__email")?.textContent).toBe("alina@example.com");
    expect(el.querySelector(".ce-who__pop #inside")).not.toBeNull();
  });

  it("is the person's chip alone, with no burger, where the head shows the settings itself", async () => {
    TestBed.overrideTemplate(Host, `<app-who-menu name="Аліна" email="alina@example.com" [menu]="false" />`);
    const { el, summary } = await open();
    expect(summary.getAttribute("aria-label")).toBe("Ви працюєте як Аліна");
    expect(summary.getAttribute("title")).toBe("Ви працюєте як Аліна");
    expect(summary.querySelector(".ce-who__name")?.textContent).toBe("Аліна");
    // A chevron (one stroke), not the menu's three lines.
    expect(summary.querySelector("svg.wb-icon path")?.getAttribute("d")).toBe("M6 9.5 12 15.5 18 9.5");
    expect(el.querySelector(".ce-who__email")?.textContent).toBe("alina@example.com");
  });

  it("is just a menu where nobody is named", async () => {
    TestBed.overrideTemplate(Host, `<app-who-menu />`);
    const { el, summary } = await open();
    expect(summary.getAttribute("aria-label")).toBe("Меню");
    expect(el.querySelector(".ce-avatar")).toBeNull();
    expect(el.querySelector(".ce-who__me")).toBeNull();
  });

  it("closes on a press elsewhere, but not on one inside", async () => {
    const { el, menu } = await open();
    menu.open = true;
    el.querySelector<HTMLButtonElement>("#inside")!.click();
    expect(menu.open).toBe(true);
    el.querySelector<HTMLElement>("#outside")!.click();
    expect(menu.open).toBe(false);
  });

  it("closes on Esc and gives focus back to its chip, unless a dialog is open over it", async () => {
    const { menu, summary } = await open();
    menu.open = true;
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.append(dialog);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.open).toBe(true);
    dialog.remove();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(summary);
  });
});
