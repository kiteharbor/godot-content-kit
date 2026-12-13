import { provideHttpClient } from "@angular/common/http";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { ApiError, signedOut } from "../core/api";
import { Problem } from "./problem";

/** The problem panel for `error`, as text and its buttons and links. */
async function show(error: Error) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), provideHttpClient()] });
  const fixture = TestBed.createComponent(Problem);
  fixture.componentRef.setInput("error", error);
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const actions = [...el.querySelectorAll<HTMLElement>(".wb-btn")].map((b) => b.textContent!.trim());
  return { el, text: el.textContent ?? "", actions };
}

describe("the problem panel", () => {
  it("asks to sign in again, in another tab, when the sign-in ended", async () => {
    const { el, text, actions } = await show(new ApiError(signedOut(), 401, true));
    expect(text).toContain("Потрібно увійти знову");
    expect(actions).toEqual(["Увійти в новій вкладці", "Спробувати ще раз"]);
    const link = el.querySelector<HTMLAnchorElement>("a.wb-btn")!;
    expect(link.getAttribute("href")).toBe("/");
    expect(link.target).toBe("_blank");
    expect(link.rel).toBe("noopener");
  });

  it("offers to try again for anything else", async () => {
    const { actions } = await show(new ApiError("Немає зв’язку з сервером.", 0));
    expect(actions).toEqual(["Спробувати ще раз", "На початок"]);
  });
});
