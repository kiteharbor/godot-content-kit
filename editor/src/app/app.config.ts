import { provideHttpClient, withFetch } from "@angular/common/http";
import { ApplicationConfig, provideAppInitializer, provideBrowserGlobalErrorListeners } from "@angular/core";
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withRouterConfig } from "@angular/router";
import { routes } from "./app.routes";

/**
 * Before the first page: an address of the old page ("#/game/table/row") becomes the same path.
 * The editor had access keys before the email sign-in alone: an old key link's "#key=..." leaves
 * the address, and a key kept on the device is dropped.
 */
export function tidyAddress(): void {
  const old = /^#\/(.*)$/.exec(location.hash);
  if (old) history.replaceState(history.state, "", `/${old[1]}`);
  else if (/^#(.*&)?key=/.test(location.hash))
    history.replaceState(history.state, "", location.pathname + location.search);
  try {
    localStorage.removeItem("content-editor-key");
  } catch {
    // no storage: nothing kept
  }
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withFetch()),
    provideRouter(
      routes,
      withComponentInputBinding(),
      // The row page also gets the game and the table from the address.
      withRouterConfig({ paramsInheritanceStrategy: "always" }),
      // Back lands where the person was on that page.
      withInMemoryScrolling({ scrollPositionRestoration: "enabled" }),
    ),
    provideAppInitializer(tidyAddress),
  ],
};
