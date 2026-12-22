import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";

type Shape =
  | { tag: "path"; d: string; filled?: boolean }
  | { tag: "rect"; x: number; y: number; width: number; height: number; rx: number; filled?: boolean }
  | { tag: "circle"; cx: number; cy: number; r: number };

/** 24 x 24 line icons; "filled" marks the solid ones. */
const ICONS = {
  mic: [
    { tag: "rect", x: 9, y: 3, width: 6, height: 11, rx: 3 },
    { tag: "path", d: "M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" },
  ],
  stop: [{ tag: "rect", x: 6, y: 6, width: 12, height: 12, rx: 2, filled: true }],
  play: [{ tag: "path", d: "M8 5.5v13l11-6.5z", filled: true }],
  pause: [
    { tag: "rect", x: 6.5, y: 5, width: 4, height: 14, rx: 1, filled: true },
    { tag: "rect", x: 13.5, y: 5, width: 4, height: 14, rx: 1, filled: true },
  ],
  upload: [{ tag: "path", d: "M12 15V4M7 8.5 12 4l5 4.5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" }],
  save: [{ tag: "path", d: "M12 4v11M7 10.5 12 15l5-4.5M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3" }],
  undo: [{ tag: "path", d: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11" }],
  check: [{ tag: "path", d: "M5 12.5 10 17.5 19.5 7" }],
  redo: [{ tag: "path", d: "M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5" }],
  left: [{ tag: "path", d: "M15 5.5 8.5 12l6.5 6.5" }],
  right: [{ tag: "path", d: "M9 5.5 15.5 12 9 18.5" }],
  down: [{ tag: "path", d: "M6 9.5 12 15.5 18 9.5" }],
  back: [{ tag: "path", d: "M19 12H5M11 6l-6 6 6 6" }],
  next: [{ tag: "path", d: "M5 12h14M13 6l6 6-6 6" }],
  plus: [{ tag: "path", d: "M12 5v14M5 12h14" }],
  minus: [{ tag: "path", d: "M5 12h14" }],
  fit: [{ tag: "path", d: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" }],
  contrast: [
    { tag: "circle", cx: 12, cy: 12, r: 8.5 },
    { tag: "path", d: "M12 3.5a8.5 8.5 0 0 1 0 17z", filled: true },
  ],
  refresh: [{ tag: "path", d: "M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5" }],
  table: [
    { tag: "rect", x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 },
    { tag: "path", d: "M3.5 9.5h17M9.5 9.5v10" },
  ],
  info: [
    { tag: "circle", cx: 12, cy: 12, r: 8.5 },
    { tag: "path", d: "M12 11v5.5M12 7.6v.1" },
  ],
  alert: [
    { tag: "path", d: "M12 4 2.8 19.5h18.4z" },
    { tag: "path", d: "M12 10v4.5M12 17.3v.1" },
  ],
  clock: [
    { tag: "circle", cx: 12, cy: 12, r: 8.5 },
    { tag: "path", d: "M12 7.5V12l3 2" },
  ],
  key: [
    { tag: "circle", cx: 8, cy: 14, r: 4 },
    { tag: "path", d: "M11 11l8-8M16 6l2.5 2.5M14 8l2 2" },
  ],
  cards: [
    { tag: "rect", x: 8, y: 3.5, width: 11.5, height: 15, rx: 2 },
    { tag: "path", d: "M5 7v11.5a2 2 0 0 0 2 2h8.5" },
  ],
  copy: [
    { tag: "rect", x: 9, y: 9, width: 11, height: 11, rx: 2 },
    { tag: "path", d: "M15 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h3" },
  ],
  trash: [{ tag: "path", d: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" }],
  close: [{ tag: "path", d: "M6 6l12 12M18 6 6 18" }],
  menu: [{ tag: "path", d: "M4 7h16M4 12h16M4 17h16" }],
  filter: [{ tag: "path", d: "M4 5h16l-6.2 7.4V19l-3.6-1.8v-4.8z" }],
  logout: [{ tag: "path", d: "M13.5 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h7M10 12h10M16.5 8.5 20 12l-3.5 3.5" }],
  games: [
    { tag: "rect", x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.5 },
    { tag: "rect", x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.5 },
    { tag: "rect", x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.5 },
    { tag: "rect", x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.5 },
  ],
} satisfies Record<string, Shape[]>;

export type IconName = keyof typeof ICONS;

/**
 * A line icon in Workbench UI's size: <svg appIcon="mic"></svg>. Hidden from screen readers; the
 * control around it carries the words.
 */
@Component({
  selector: "svg[appIcon]",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: "wb-icon",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  },
  template: `
    @for (shape of shapes(); track $index) {
      @switch (shape.tag) {
        @case ("path") {
          <svg:path
            [attr.d]="shape.d"
            [attr.fill]="shape.filled ? 'currentColor' : null"
            [attr.stroke]="shape.filled ? 'none' : null"
          />
        }
        @case ("rect") {
          <svg:rect
            [attr.x]="shape.x"
            [attr.y]="shape.y"
            [attr.width]="shape.width"
            [attr.height]="shape.height"
            [attr.rx]="shape.rx"
            [attr.fill]="shape.filled ? 'currentColor' : null"
            [attr.stroke]="shape.filled ? 'none' : null"
          />
        }
        @case ("circle") {
          <svg:circle [attr.cx]="shape.cx" [attr.cy]="shape.cy" [attr.r]="shape.r" />
        }
      }
    }
  `,
})
export class Icon {
  readonly appIcon = input.required<IconName>();
  protected readonly shapes = computed<Shape[]>(() => ICONS[this.appIcon()]);
}
