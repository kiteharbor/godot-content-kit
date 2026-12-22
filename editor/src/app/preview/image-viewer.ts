import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  resource,
  signal,
  untracked,
  viewChild,
} from "@angular/core";
import { MediaFiles } from "../core/media-files";
import { Icon } from "../shared/icon";
import { wireDialog } from "../shared/wb/dialog.js";
import { ImagePreview, PICTURE_COLUMN, PICTURE_ROW, type PreviewRequest } from "./image-preview";
import { viewerAction, wrapTab } from "./keys";
import { extOf, fileName, formatBytes, svgSize, type Picture } from "./pictures";
import {
  STEP,
  canPan,
  centre,
  clampView,
  fitView,
  limits,
  panBy,
  pinchView,
  resizeView,
  toggleZoom,
  wheelFactor,
  zoomBy,
  zoomTo,
  type Point,
  type Size,
  type View,
} from "./zoom";
import { t } from "../core/i18n";

/** Two taps this close in time and place are a double tap. */
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_PX = 30;
/** A press that moves less than this is a tap, not a drag. */
const TAP_SLOP_PX = 6;

/** Safari's trackpad pinch. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * The picture viewer: a thumbnail's picture over the editor, on a checkerboard so transparent
 * parts read, with zoom (wheel, pinch, buttons, keys, double click) and pan (drag). One in the
 * page's frame; ImagePreview opens it. A native modal <dialog> in Workbench UI's look: the page
 * behind is inert, Tab goes round the viewer's controls, Esc closes, and focus goes back to the
 * thumbnail of the picture on screen (or to the one that opened it).
 */
@Component({
  selector: "app-image-viewer",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  templateUrl: "./image-viewer.html",
  host: { "(document:keydown)": "onKey($event)" },
})
export class ImageViewer {
  protected readonly t = t;
  private readonly preview = inject(ImagePreview);
  private readonly media = inject(MediaFiles);
  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>("dialog");
  private readonly stageRef = viewChild.required<ElementRef<HTMLElement>>("stage");

  protected readonly step = STEP;
  protected readonly request = this.preview.request;
  /** The picture on screen: the requested one, then where the arrows went. */
  protected readonly index = linkedSignal(() => this.request()?.index ?? 0);
  protected readonly count = computed(() => this.request()?.pictures.length ?? 0);
  protected readonly picture = computed(() => this.request()?.pictures[this.index()] ?? null);

  protected readonly file = resource({
    params: () => {
      const r = this.request();
      const p = this.picture();
      return r && p ? { game: r.game, ref: r.ref, path: p.path } : undefined;
    },
    loader: async ({ params }) => {
      const m = await this.media.get(params.game, params.ref, params.path);
      // An SVG's size is in its text; the browser's natural size of one with only a viewBox varies.
      const svg = extOf(params.path) === "svg" ? svgSize(await m.blob.text()) : null;
      return { url: m.url, bytes: m.blob.size, svg };
    },
  });

  /** The file once it has loaded; undefined while it loads or when it failed (value() would throw). */
  protected readonly loaded = computed(() => (this.file.hasValue() ? this.file.value() : undefined));
  /** Sizes of the pictures already drawn once, by URL. */
  private readonly sizes = signal<Record<string, Size>>({});
  /** The picture's own size: from the SVG, or from the image once it has loaded. */
  protected readonly natural = computed<Size | null>(() => {
    const f = this.loaded();
    return f ? (f.svg ?? this.sizes()[f.url] ?? null) : null;
  });
  protected readonly stage = signal<Size | null>(null);
  /** The view the person zoomed or dragged to; null is the fit, as every picture opens. */
  private readonly chosen = linkedSignal<Picture | null, View | null>({
    source: this.picture,
    computation: () => null,
  });
  protected readonly view = computed<View | null>(() => {
    const image = this.natural();
    const stage = this.stage();
    if (!image || !stage) return null;
    const v = this.chosen();
    return v ? clampView(v, image, stage) : fitView(image, stage);
  });

  protected readonly percent = computed(() => Math.round((this.view()?.scale ?? 0) * 100));
  protected readonly pannable = computed(() => {
    const v = this.view();
    return !!v && canPan(v, this.natural()!, this.stage()!);
  });
  protected readonly atMin = computed(() => {
    const v = this.view();
    return !v || v.scale <= limits(this.natural()!, this.stage()!).min * 1.0001;
  });
  protected readonly atMax = computed(() => {
    const v = this.view();
    return !v || v.scale >= limits(this.natural()!, this.stage()!).max * 0.9999;
  });

  /** The picture drawn at its size on screen, its corner on whole pixels. */
  protected readonly box = computed(() => {
    const v = this.view();
    const image = this.natural();
    if (!v || !image) return null;
    return { w: image.w * v.scale, h: image.h * v.scale, translate: `${Math.round(v.x)}px ${Math.round(v.y)}px` };
  });

  protected readonly about = computed(() => {
    const p = this.picture();
    if (!p) return "";
    const parts = [fileName(p.path)];
    const image = this.natural();
    if (image) parts.push(`${Math.round(image.w)} × ${Math.round(image.h)} px`);
    const f = this.loaded();
    if (f) parts.push(formatBytes(f.bytes));
    return parts.join(" · ");
  });

  private readonly darkTheme = signal(false);
  protected readonly ground = computed(() => this.preview.ground() ?? (this.darkTheme() ? "dark" : "light"));
  protected readonly dragging = signal(false);

  private readonly pointers = new Map<number, Point>();
  private readonly starts = new Map<number, Point>();
  private pinch: { view: View; from: [Point, Point] } | null = null;
  private moved = false;
  private lastTap: { t: number; at: Point } | null = null;
  private pointerType = "mouse";
  private gestureStart: View | null = null;
  /** Measures the stage while the viewer is open. */
  private resizes: ResizeObserver | null = null;

  constructor() {
    // Open on a request, close when it is withdrawn.
    effect(() => {
      const r = this.request();
      // Read here, so the effect runs again once the view is there.
      const dialog = this.dialogRef()?.nativeElement;
      if (!dialog) return;
      untracked(() => {
        if (r && !dialog.open) {
          this.darkTheme.set(document.documentElement.getAttribute("data-theme") === "dark");
          dialog.showModal();
          this.resizes?.observe(this.stageRef().nativeElement);
        } else if (!r && dialog.open) {
          dialog.close();
        }
      });
    });
    // The pictures beside this one load now, so the arrows show them at once.
    effect(() => {
      const r = this.request();
      const i = this.index();
      if (!r) return;
      for (const p of [r.pictures[i - 1], r.pictures[i + 1]])
        if (p) this.media.get(r.game, r.ref, p.path).catch(() => {});
    });

    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const dialog = this.dialogRef()!.nativeElement;
      // The kit's dialog behaviour: the close (x) and a press on the backdrop close it.
      wireDialog(dialog);
      dialog.addEventListener("close", () => this.onClosed());
      if (typeof ResizeObserver !== "function") return;
      this.resizes = new ResizeObserver(([entry]) => this.onResize(entry.contentRect.width, entry.contentRect.height));
      destroyRef.onDestroy(() => this.resizes?.disconnect());
    });
  }

  protected close(): void {
    this.dialogRef()?.nativeElement.close();
  }

  protected go(delta: number): void {
    const i = this.index() + delta;
    if (i < 0 || i >= this.count()) return;
    this.index.set(i);
    this.pointers.clear();
    this.pinch = null;
  }

  protected zoom(factor: number, at?: Point): void {
    const v = this.view();
    if (!v) return;
    this.chosen.set(zoomBy(v, factor, at ?? centre(this.stage()!), this.natural()!, this.stage()!));
  }

  protected fit(): void {
    this.chosen.set(null);
  }

  /** 100%: one pixel of the picture to one pixel of the screen, around the middle. */
  protected actual(): void {
    const v = this.view();
    if (v) this.chosen.set(zoomTo(v, 1, centre(this.stage()!), this.natural()!, this.stage()!));
  }

  protected toggleGround(): void {
    this.preview.ground.set(this.ground() === "dark" ? "light" : "dark");
  }

  protected onLoad(event: Event): void {
    const img = event.target as HTMLImageElement;
    const url = this.loaded()?.url;
    if (!url || this.sizes()[url]) return;
    const size =
      img.naturalWidth > 0 && img.naturalHeight > 0
        ? { w: img.naturalWidth, h: img.naturalHeight }
        : { w: 300, h: 150 };
    this.sizes.update((s) => ({ ...s, [url]: size }));
  }

  private onResize(w: number, h: number): void {
    const before = this.stage();
    if (w <= 0 || h <= 0) return;
    const after = { w, h };
    const v = this.chosen();
    const image = this.natural();
    if (v && image && before) this.chosen.set(resizeView(clampView(v, image, before), image, before, after));
    this.stage.set(after);
  }

  /** The dialog closed, by any way: the request ends and the thumbnail gets the focus back. */
  private onClosed(): void {
    const r = this.request();
    const p = this.picture();
    this.pointers.clear();
    this.pinch = null;
    this.dragging.set(false);
    // The next opening measures afresh.
    this.resizes?.disconnect();
    this.stage.set(null);
    this.preview.close();
    if (r) this.focusThumb(r, p?.rowKey, p?.column);
  }

  /**
   * The thumbnail of the picture on screen when it is in the same part of the page as the one
   * that opened the viewer (the list, or the open row), else a thumbnail of its row there, else
   * the opener itself.
   */
  private focusThumb(r: PreviewRequest, row: string | undefined, column: string | undefined): void {
    const opener = r.opener?.isConnected ? r.opener : null;
    const scope: ParentNode = opener?.closest(".ce-pane") ?? document;
    const thumbs = [...scope.querySelectorAll<HTMLElement>(`[${PICTURE_ROW}]`)];
    const target =
      thumbs.find((t) => t.getAttribute(PICTURE_ROW) === row && t.getAttribute(PICTURE_COLUMN) === column) ??
      thumbs.find((t) => t.getAttribute(PICTURE_ROW) === row) ??
      opener;
    target?.focus();
  }

  protected onKey(event: KeyboardEvent): void {
    const dialog = this.dialogRef()?.nativeElement;
    if (!this.request() || !dialog || event.defaultPrevented) return;
    if (event.key === "Tab") {
      const controls = [...dialog.querySelectorAll<HTMLElement>("button")].filter(
        (b) => !(b as HTMLButtonElement).disabled && !b.closest("[hidden]"),
      );
      const next = wrapTab(controls, document.activeElement as HTMLElement | null, event.shiftKey);
      if (next) {
        event.preventDefault();
        next.focus();
      }
      return;
    }
    const action = viewerAction(event);
    if (!action) return;
    event.preventDefault();
    switch (action) {
      case "close":
        this.close();
        break;
      case "zoomIn":
        this.zoom(STEP);
        break;
      case "zoomOut":
        this.zoom(1 / STEP);
        break;
      case "fit":
        this.fit();
        break;
      case "previous":
        this.go(-1);
        break;
      case "next":
        this.go(1);
        break;
    }
  }

  /** A point of the event in the stage's pixels. */
  private local(event: { clientX: number; clientY: number }): Point {
    const r = this.stageRef().nativeElement.getBoundingClientRect();
    return { x: event.clientX - r.left, y: event.clientY - r.top };
  }

  /** Over the picture the wheel zooms; anywhere in the viewer Ctrl with the wheel never zooms the page. */
  protected onWheel(event: WheelEvent): void {
    const stage = this.stageRef().nativeElement;
    if (!(event.target instanceof Node && stage.contains(event.target))) {
      if (event.ctrlKey) event.preventDefault();
      return;
    }
    event.preventDefault();
    this.zoom(wheelFactor(event), this.local(event));
  }

  protected onPointerDown(event: PointerEvent): void {
    if (event.target instanceof Element && event.target.closest("button")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (!this.pointers.size) this.moved = false;
    this.pointerType = event.pointerType;
    const p = this.local(event);
    this.pointers.set(event.pointerId, p);
    this.starts.set(event.pointerId, p);
    this.stageRef().nativeElement.setPointerCapture?.(event.pointerId);
    const v = this.view();
    if (this.pointers.size === 2 && v) {
      const [a, b] = this.pointers.values();
      this.pinch = { view: v, from: [a, b] };
      this.moved = true;
    }
    this.dragging.set(this.pointers.size === 1 && this.pannable());
  }

  protected onPointerMove(event: PointerEvent): void {
    const before = this.pointers.get(event.pointerId);
    if (!before) return;
    const p = this.local(event);
    this.pointers.set(event.pointerId, p);
    const start = this.starts.get(event.pointerId)!;
    if (Math.hypot(p.x - start.x, p.y - start.y) > TAP_SLOP_PX) this.moved = true;
    const v = this.view();
    const image = this.natural();
    const stage = this.stage();
    if (!v || !image || !stage) return;
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = this.pointers.values();
      this.chosen.set(pinchView(this.pinch.view, this.pinch.from, [a, b], image, stage));
    } else if (this.pointers.size === 1 && canPan(v, image, stage)) {
      this.chosen.set(panBy(v, p.x - before.x, p.y - before.y, image, stage));
    }
  }

  protected onPointerUp(event: PointerEvent): void {
    if (!this.pointers.delete(event.pointerId)) return;
    this.starts.delete(event.pointerId);
    if (this.pointers.size < 2) this.pinch = null;
    // A third finger lifted: the two left pinch on from where they are.
    const v = this.view();
    if (this.pointers.size === 2 && v) {
      const [a, b] = this.pointers.values();
      this.pinch = { view: v, from: [a, b] };
    }
    this.dragging.set(false);
    // A double tap on a touch screen or with a pen; a mouse has the dblclick event.
    if (event.type !== "pointerup" || event.pointerType === "mouse" || this.moved || this.pointers.size) return;
    const at = this.local(event);
    const last = this.lastTap;
    if (
      last &&
      event.timeStamp - last.t < DOUBLE_TAP_MS &&
      Math.hypot(at.x - last.at.x, at.y - last.at.y) < DOUBLE_TAP_PX
    ) {
      this.lastTap = null;
      this.toggle(at);
    } else {
      this.lastTap = { t: event.timeStamp, at };
    }
  }

  protected onDoubleClick(event: MouseEvent): void {
    if (this.pointerType !== "mouse" || (event.target instanceof Element && event.target.closest("button"))) return;
    this.toggle(this.local(event));
  }

  private toggle(at: Point): void {
    const v = this.view();
    if (v) this.chosen.set(toggleZoom(v, at, this.natural()!, this.stage()!));
  }

  protected onGestureStart(event: Event): void {
    event.preventDefault();
    this.gestureStart = this.pointers.size ? null : this.view();
  }

  protected onGestureChange(event: Event): void {
    event.preventDefault();
    const start = this.gestureStart;
    if (!start || this.pointers.size) return;
    const e = event as GestureEvent;
    this.chosen.set(zoomTo(start, start.scale * e.scale, this.local(e), this.natural()!, this.stage()!));
  }
}
