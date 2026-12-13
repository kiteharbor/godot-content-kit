import { HttpClient, HttpErrorResponse, HttpHeaders } from "@angular/common/http";
import { Injectable, inject } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { lang, t } from "./i18n";

/**
 * A failed call, with the server's words for the person and its status (0: no connection).
 * `signedOut`: the email sign-in ended or could not be confirmed, so signing in again helps.
 */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly signedOut = false,
  ) {
    super(message);
  }
}

const noConnection = (): string => t("Немає зв’язку з сервером. Перевірте інтернет і спробуйте ще раз.");
const somethingWrong = (): string => t("Щось пішло не так. Спробуйте ще раз.");
export const signedOut = (): string =>
  t(
    "Вхід у редактор закінчився. Відкрийте редактор у новій вкладці, увійдіть і поверніться сюди: незбережене нікуди не дінеться, спробуйте ще раз.",
  );

export const enc = encodeURIComponent;

/** The editor's JSON API. Cloudflare Access signs every call in with the browser's sign-in cookie. */
@Injectable({ providedIn: "root" })
export class Api {
  private readonly http = inject(HttpClient);

  get<T>(path: string): Promise<T> {
    return this.call<T>("GET", path);
  }

  post<T>(path: string, body: unknown): Promise<T> {
    return this.call<T>("POST", path, body);
  }

  put<T>(path: string, body: unknown): Promise<T> {
    return this.call<T>("PUT", path, body);
  }

  delete<T>(path: string): Promise<T> {
    return this.call<T>("DELETE", path);
  }

  /** A picture or a sound, fetched through the API. */
  async blob(path: string): Promise<Blob> {
    try {
      return await firstValueFrom(this.http.get(path, { headers: this.headers(), responseType: "blob" }));
    } catch (error) {
      throw await this.problem(error);
    }
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let headers = this.headers();
    if (body instanceof Blob) headers = headers.set("Content-Type", body.type || "application/octet-stream");
    try {
      return await firstValueFrom(this.http.request<T>(method, path, { body, headers, responseType: "json" }));
    } catch (error) {
      throw await this.problem(error);
    }
  }

  // With X-Requested-With, Access answers a call after the sign-in ended with 401 instead of a
  // redirect to its sign-in page, which a call cannot follow and would show as no connection.
  // Accept-Language picks the language of the server's messages.
  private headers(): HttpHeaders {
    return new HttpHeaders({
      "X-Requested-With": "XMLHttpRequest",
      "Accept-Language": lang(),
    });
  }

  /** The server's own message where it sent one. */
  private async problem(error: unknown): Promise<ApiError> {
    if (!(error instanceof HttpErrorResponse)) return new ApiError(somethingWrong(), 500);
    if (error.status === 0) return new ApiError(noConnection(), 0);
    if (error.status === 401 && error.headers.get("WWW-Authenticate")?.startsWith("Cloudflare-Access")) {
      return new ApiError(signedOut(), 401, true);
    }
    let data: unknown = error.error;
    if (data instanceof Blob) {
      try {
        data = JSON.parse(await data.text());
      } catch {
        data = null;
      }
    }
    const message =
      data && typeof data === "object" && "error" in data && typeof data.error === "string"
        ? data.error
        : somethingWrong();
    // The editor's own 401: Access let the call through, but its sign-in did not check out.
    return new ApiError(message, error.status, error.status === 401);
  }
}
