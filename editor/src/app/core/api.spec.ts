import { HttpHeaders, provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { Api, ApiError, signedOut } from "./api";
import { setLang } from "./i18n";

/** Starts a GET of /api/me and returns the pending call and what it will settle to. */
function call() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  const result = TestBed.inject(Api)
    .get("/api/me")
    .then(
      (value) => ({ value, error: null }),
      (error: ApiError) => ({ value: null, error }),
    );
  const req = TestBed.inject(HttpTestingController).expectOne("/api/me");
  return { req, result };
}

describe("the API client", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it("asks Access for a 401 instead of a redirect once the sign-in ended", async () => {
    const { req, result } = call();
    expect(req.request.headers.get("X-Requested-With")).toBe("XMLHttpRequest");
    expect(req.request.headers.has("Authorization")).toBe(false);
    expect(req.request.headers.get("Accept-Language")).toBe("uk");
    req.flush({ name: "Оля" });
    expect((await result).value).toEqual({ name: "Оля" });
  });

  it("knows an ended sign-in by Access's own answer", async () => {
    const { req, result } = call();
    // What Access sends, measured on the live editor: an HTML page and this header.
    req.flush("<html><head><title>401 Unauthorized</title></head></html>", {
      status: 401,
      statusText: "Unauthorized",
      headers: new HttpHeaders({
        "WWW-Authenticate": 'Cloudflare-Access resource_metadata="https://editor.example.com/.well-known/x"',
      }),
    });
    const { error } = await result;
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, signedOut: true, message: signedOut() });
  });

  it("asks for the server's words in English while the page speaks English", async () => {
    setLang("en");
    try {
      const { req, result } = call();
      expect(req.request.headers.get("Accept-Language")).toBe("en");
      req.flush({ error: "The email sign-in could not be confirmed." }, { status: 401, statusText: "Unauthorized" });
      expect((await result).error?.message).toBe("The email sign-in could not be confirmed.");
    } finally {
      setLang("uk");
    }
  });

  it("keeps the editor's own words for a sign-in it could not confirm, and asks to sign in again", async () => {
    const { req, result } = call();
    req.flush({ error: "Вхід за поштою не підтверджено." }, { status: 401, statusText: "Unauthorized" });
    expect((await result).error).toMatchObject({
      status: 401,
      signedOut: true,
      message: "Вхід за поштою не підтверджено.",
    });
  });
});
