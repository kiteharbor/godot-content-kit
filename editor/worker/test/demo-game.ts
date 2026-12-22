// The example game in examples/demo-game: real files of a game, so the tests that read whole
// tables and registries run everywhere. CONTENT_GAME points them at another game's folder.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** The folder of the game the file tests read. */
export const GAME_DIR = resolve(process.env.CONTENT_GAME ?? join(here, "..", "..", "..", "examples", "demo-game"));

/** A file of that game, by its path in the game. */
export const gameFile = (path: string): string => join(GAME_DIR, ...path.split("/"));
