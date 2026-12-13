import { Injectable, signal } from "@angular/core";
import type { Picture } from "./pictures";

/** What the viewer opens: the pictures it can step through, the one to show first, and who asked. */
export interface PreviewRequest {
  game: string;
  /** The commit the files are read at. */
  ref: string;
  pictures: Picture[];
  index: number;
  /** The thumbnail that opened the viewer: focus goes back to it on close. */
  opener: HTMLElement | null;
}

/**
 * Opens the picture viewer (app-image-viewer, once in the page's frame) from any thumbnail. The
 * ground the viewer chose, light or dark, stays for the next picture while the page is open.
 */
@Injectable({ providedIn: "root" })
export class ImagePreview {
  readonly request = signal<PreviewRequest | null>(null);
  /** The person's own choice of ground; null follows the theme. */
  readonly ground = signal<"light" | "dark" | null>(null);

  open(request: PreviewRequest): void {
    if (request.pictures.length)
      this.request.set({ ...request, index: Math.max(0, Math.min(request.index, request.pictures.length - 1)) });
  }

  close(): void {
    this.request.set(null);
  }
}

/** The attributes a thumbnail carries, so the viewer finds it again to give it the focus. */
export const PICTURE_ROW = "data-picture-row";
export const PICTURE_COLUMN = "data-picture-column";
