import { Routes } from "@angular/router";
import { CHANGES, CHECK_CARDS } from "./core/models";
import { ChangesPage } from "./pages/changes-page";
import { CheckCards } from "./pages/check-cards";
import { CollectionHome } from "./pages/collection-home";
import { CollectionPage } from "./pages/collection-page";
import { GamePage } from "./pages/game-page";
import { GamesPage } from "./pages/games-page";
import { RowPage } from "./pages/row-page";

/**
 * The addresses: the games, a game's tables, its saved edits that wait for approval ("~changes"),
 * a table with its rows beside the open row ("+" is a new row, "~cards" the check of its TTS voice
 * as cards). Wide screens show the list and the row together; phones show one at a time.
 */
export const routes: Routes = [
  { path: "", component: GamesPage },
  // The old key links opened /key/#key=...; the email sign-in is all there is now.
  { path: "key", redirectTo: "", pathMatch: "full" },
  { path: ":game", component: GamePage },
  // Before ":game/:collection", which would take it for a table's ID.
  { path: `:game/${CHANGES}`, component: ChangesPage },
  {
    path: ":game/:collection",
    component: CollectionPage,
    children: [
      { path: "", component: CollectionHome },
      // Before ":row", which would take it for a row's key.
      { path: CHECK_CARDS, component: CheckCards },
      { path: ":row", component: RowPage },
    ],
  },
  { path: "**", redirectTo: "" },
];
