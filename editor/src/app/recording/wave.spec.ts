import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { Wave } from "./wave";

@Component({
  imports: [Wave],
  template: `<div (pointerdown)="outside = outside + 1">
    <app-wave [peaks]="peaks" [duration]="2" [progress]="progress()" (seek)="seeks.push($event)" />
  </div>`,
})
class Host {
  readonly peaks = new Float32Array(10).fill(0.5);
  readonly progress = signal(0);
  readonly seeks: number[] = [];
  outside = 0;
}

/** A pointer event as jsdom can make it: a MouseEvent of that name, with an id. */
const pointer = (type: string, clientX: number) =>
  Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 }), { pointerId: 1 });

async function open() {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const wave = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>("app-wave")!;
  // 200 px wide from x = 100.
  wave.getBoundingClientRect = () => ({
    left: 100,
    width: 200,
    top: 0,
    height: 76,
    right: 300,
    bottom: 76,
    x: 100,
    y: 0,
    toJSON: () => ({}),
  });
  const played = () => (wave.querySelector(".played")!.getAttribute("d")!.match(/M/g) ?? []).length;
  return { fixture, host: fixture.componentInstance, wave, played };
}

describe("a take's waveform", () => {
  it("colours the part played so far", async () => {
    const { fixture, host, played } = await open();
    expect(played()).toBe(0);
    host.progress.set(0.3);
    await fixture.whenStable();
    expect(played()).toBe(3);
  });

  it("follows a finger held on it, with the time, and listens from where it is let go", async () => {
    const { fixture, host, wave, played } = await open();
    wave.dispatchEvent(pointer("pointerdown", 120));
    await fixture.whenStable();
    expect(played(), "the point picked, not the playing").toBe(1);
    wave.dispatchEvent(pointer("pointermove", 250));
    await fixture.whenStable();
    expect(played()).toBe(8);
    expect(wave.querySelector(".ce-wave__time")?.textContent?.trim()).toBe("1,5 с");
    expect(host.seeks, "nothing plays while the finger moves").toEqual([]);
    wave.dispatchEvent(pointer("pointerup", 260));
    await fixture.whenStable();
    expect(host.seeks).toEqual([0.8]);
    expect(wave.querySelector(".ce-wave__time"), "the time goes with the finger").toBeNull();
    expect(host.outside, "a press here never reaches the card around it").toBe(0);
  });

  it("listens from a press that does not move, and forgets a press the browser took over", async () => {
    const { fixture, host, wave } = await open();
    wave.dispatchEvent(pointer("pointerdown", 150));
    wave.dispatchEvent(pointer("pointerup", 150));
    expect(host.seeks).toEqual([0.25]);
    wave.dispatchEvent(pointer("pointerdown", 150));
    wave.dispatchEvent(pointer("pointercancel", 150));
    wave.dispatchEvent(pointer("pointerup", 200));
    await fixture.whenStable();
    expect(host.seeks).toEqual([0.25]);
  });
});
