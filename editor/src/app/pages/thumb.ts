import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  signal,
  type OnDestroy,
  type OnInit,
} from "@angular/core";
import { MediaFiles } from "../core/media-files";

/** A row's picture in the list, fetched only when it scrolls near the screen. */
@Component({
  selector: "app-thumb",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "ce-thumb", "aria-hidden": "true" },
  template: `
    @if (url(); as url) {
      <img [src]="url" alt="" />
    }
  `,
})
export class Thumb implements OnInit, OnDestroy {
  private readonly media = inject(MediaFiles);
  private readonly el = inject(ElementRef<HTMLElement>);
  readonly game = input.required<string>();
  readonly gitRef = input.required<string>();
  readonly path = input.required<string>();
  protected readonly url = signal<string | null>(null);
  private observer: IntersectionObserver | null = null;

  ngOnInit(): void {
    this.observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        this.observer?.disconnect();
        this.media.get(this.game(), this.gitRef(), this.path()).then(
          (m) => this.url.set(m.url),
          () => {},
        );
      },
      { rootMargin: "200px" },
    );
    this.observer.observe(this.el.nativeElement);
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
}
