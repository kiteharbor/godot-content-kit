import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from "@angular/core";
import { seconds } from "../audio/audio";
import { fractionAt } from "../core/swipe";

/**
 * A take's waveform, the part played so far in the accent colour. A press listens from that point;
 * a finger (or the mouse) held on it and moved picks the point first: the played part and the time
 * follow it, and the take plays from where it is let go. A press here never reaches what is around
 * it, so the check's card (pages/check-cards.ts) does not swipe from the waveform.
 */
@Component({
  selector: "app-wave",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: "ce-wave",
    role: "img",
    "[attr.aria-label]": "label() || null",
    "[attr.data-scrub]": "at() === null ? null : ''",
    "(pointerdown)": "down($event)",
    "(pointermove)": "move($event)",
    "(pointerup)": "up($event)",
    "(pointercancel)": "cancel()",
    "(lostpointercapture)": "cancel()",
  },
  template: `
    <svg [attr.viewBox]="'0 0 ' + peaks().length * 3 + ' 100'" preserveAspectRatio="none" aria-hidden="true">
      <path class="rest" [attr.d]="restPath()" />
      <path class="played" [attr.d]="playedPath()" />
    </svg>
    @if (at() !== null) {
      <span class="ce-wave__head" aria-hidden="true" [style.left.%]="at()! * 100"></span>
      <span
        class="ce-wave__time"
        aria-hidden="true"
        [style.left]="'clamp(1.75rem, ' + at()! * 100 + '%, calc(100% - 1.75rem))'"
        >{{ seconds(at()! * duration()) }}</span
      >
    }
  `,
})
export class Wave {
  protected readonly seconds = seconds;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Peaks from 0 to 1, one bar each. */
  readonly peaks = input.required<Float32Array>();
  /** Seconds, for the time shown while a point is picked. */
  readonly duration = input.required<number>();
  /** How far it has played, 0 to 1. */
  readonly progress = input(0);
  readonly label = input("");
  /** Listen from here, 0 to 1. */
  readonly seek = output<number>();

  /** The point being picked, 0 to 1; null when no finger is on the waveform. */
  protected readonly at = signal<number | null>(null);
  private pointer: number | null = null;

  private readonly bars = computed(() =>
    Array.from(this.peaks(), (p, i) => {
      const height = Math.max(2, Math.min(96, p * 96));
      return `M${i * 3} ${(50 - height / 2).toFixed(1)}h2v${height.toFixed(1)}h-2z`;
    }),
  );
  /** Bars up to the point being picked, else up to where it has played. */
  private readonly split = computed(() => Math.round((this.at() ?? this.progress()) * this.bars().length));
  protected readonly playedPath = computed(() => this.bars().slice(0, this.split()).join(""));
  protected readonly restPath = computed(() => this.bars().slice(this.split()).join(""));

  protected down(event: PointerEvent): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    // No text selected and no page dragged while the finger picks a point.
    event.preventDefault();
    this.pointer = event.pointerId;
    try {
      this.host.nativeElement.setPointerCapture(event.pointerId);
    } catch {
      // no capture (an old browser, a test): the moves still come while over the waveform
    }
    this.at.set(this.fraction(event));
  }

  protected move(event: PointerEvent): void {
    if (this.at() === null || event.pointerId !== this.pointer) return;
    this.at.set(this.fraction(event));
  }

  protected up(event: PointerEvent): void {
    if (this.at() === null || event.pointerId !== this.pointer) return;
    const at = this.fraction(event);
    this.cancel();
    this.seek.emit(at);
  }

  protected cancel(): void {
    this.pointer = null;
    this.at.set(null);
  }

  private fraction(event: PointerEvent): number {
    const r = this.host.nativeElement.getBoundingClientRect();
    return fractionAt(event.clientX, r.left, r.width);
  }
}
