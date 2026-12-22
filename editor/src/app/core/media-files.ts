import { Injectable, inject } from "@angular/core";
import { Api, enc } from "./api";

/** A file fetched for a preview, with the URL the page shows it by. */
export interface MediaFile {
  blob: Blob;
  url: string;
}

/**
 * Pictures and sounds of the game, fetched through the API a few at a time and once per page:
 * each becomes a blob: URL, which the page's CSP allows.
 */
@Injectable({ providedIn: "root" })
export class MediaFiles {
  private readonly api = inject(Api);
  private readonly files = new Map<string, Promise<MediaFile>>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  get(game: string, ref: string, path: string): Promise<MediaFile> {
    return this.fetch(`${game}:${path}`, game, ref, path);
  }

  /**
   * A file as it was at commit `ref`, for an earlier version of a take: kept apart from the file as
   * it is now, by its commit, whose files never change.
   */
  at(game: string, ref: string, path: string): Promise<MediaFile> {
    return this.fetch(`${game}:${path}@${ref}`, game, ref, path);
  }

  private fetch(id: string, game: string, ref: string, path: string): Promise<MediaFile> {
    let file = this.files.get(id);
    if (!file) {
      file = this.queued(() => this.api.blob(`/api/games/${enc(game)}/file?path=${enc(path)}&ref=${enc(ref)}`)).then(
        (blob) => ({ blob, url: URL.createObjectURL(blob) }),
      );
      const started = file;
      started.catch(() => {
        // Only this fetch's own entry: a newer one may have taken its place.
        if (this.files.get(id) === started) this.files.delete(id);
      });
      this.files.set(id, file);
    }
    return file;
  }

  forget(game: string, path: string): void {
    const id = `${game}:${path}`;
    this.files.get(id)?.then(
      (m) => URL.revokeObjectURL(m.url),
      () => {},
    );
    this.files.delete(id);
  }

  forgetAll(): void {
    for (const file of this.files.values())
      file.then(
        (m) => URL.revokeObjectURL(m.url),
        () => {},
      );
    this.files.clear();
  }

  private queued<T>(job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = () => {
        this.active++;
        job()
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            this.waiting.shift()?.();
          });
      };
      if (this.active < 4) run();
      else this.waiting.push(run);
    });
  }
}
