# Adding the kit to a Godot game

`examples/demo-game/` has the files a game adds (`content/content.json`, `content/editor.json`,
tables and a registry); the steps below say where each one fits.

1. **Vendor the kit.** Copy `godot/` and `publisher/` into the game (for example into
   `vendor/content-kit/`), pinned to a commit, and never edit the copy: change the kit here and
   copy it again. Keep `godot/test/` and `publisher/` out of exports (`export_presets.cfg`
   exclude filter), and run `godot/test/` with the game's gdUnit4 suite.
2. **Describe the content.** `content/content.json` (see `format.md`): the game ID, `schema: 1`,
   the host, the globs of remote files, and the public key from
   `node publisher/content-pack.mjs keygen --out <folder outside the repo>`.
3. **Start the kit first.** An autoload placed before every other one calls `ContentKit.start()`,
   adds the returned updater as a child and runs it once the first screen is up; skip the run
   when `OS.has_feature("editor")`, so tests never use the network:

   ```gdscript
   extends Node

   var updater: ContentUpdater


   func _ready() -> void:
   	updater = ContentKit.start()
   	if updater == null:
   		return
   	add_child(updater)
   	if not OS.has_feature("editor"):
   		updater.run.call_deferred()
   ```

   - If the strings table is remote, load the translations through
     `ContentLoader.translations(path, true)` instead of the imported ones. `true` reads the
     escapes ("\n") as Godot's import does by default. Pass it rather than unescaping the messages
     afterwards: `add_message()` over a plural message replaces its forms.
   - Plural forms (Godot 4.6's `?plural` column, `?pluralrule` row and `?context` column, read
     with `tr_n()`) are read too. A build with a kit older than this support reads such a table
     without an error and keeps the text of every row it knew, but takes `?plural` and `?context`
     for two more languages, shows a key that became a plural message in its first form for every
     count, and gives the bare key from `tr_n()` for other counts. So a pack may add the columns
     and new plural keys for such builds, but turning a key they read into a plural message takes
     a schema bump (`format.md`).
   - The updater's `found` and `progress` signals tell how much a newer pack needs, so a start
     screen can show it and wait a little for it.
   - To use a downloaded pack before the next start, call `ContentStore.current.apply_staged()`
     at a moment no screen is using the data (on the way back to the main menu, say), then read
     again whatever the game keeps (cached tables, translations).
4. **Read content through the kit.** `FileAccess.open(ContentStore.resolve(path))` for tables,
   `ContentLoader.texture`, `audio`, `json`, `text` instead of `load(path)`. A bare `load()` of a
   content path ignores the pack. Code that asks for assets by ID needs one change in its
   registry lookup.
5. **Stamp every build.** Before the export's import, run
   `node publisher/content-pack.mjs stamp --project <build copy> --version <commit time> --commit <sha>`
   on the build copy, so the game knows which content it carries.
6. **Host.** Any static host works; Cloudflare Pages is free and keeps every file on its CDN. One
   project per game with a custom domain, and a CI job on the main branch, after the tests:
   `build --live <host>` (it writes nothing when the content did not change), then deploy the
   site it wrote, for example with `wrangler pages deploy`. Secrets: `CONTENT_SIGNING_KEY` and the
   host's deploy token.
7. **Editor.** `content/editor.json` (see `editor.md`), a test in the game that its columns exist
   in the tables, the game in the editor's `GAMES`, and the repository in the scope of the
   editor's GitHub token.
8. **Several editions in one project** (a game sold as two apps from one codebase): each
   edition keeps its files under its own folder with the same layout (`editions/<id>/content/`,
   `editions/<id>/data/`, ...), and the game sets `ContentStore.build_root` to that folder
   before `ContentKit.start()`. Game paths stay as they were (`res://data/a.csv`, the pack key
   `data/a.csv`), so packs and installed builds need no change; only the build's copy moves. The
   publisher runs with `--project editions/<id>`. The editor's `GAMES` entry names the folder as
   `root` and the schema by its full path (`"config": "editions/<id>/content/editor.json",
   "root": "editions/<id>"`): `editor.json` keeps game paths, the editor reads and writes them
   under the root, and the registry lines it writes stay `res://` game paths (`editor.md`, "A game
   in a folder of its repository"). A new edition can start from another one's files: the game
   lists that edition's folder in `ContentStore.base_roots` (in a debug build only, say), and a
   file the new edition's folder lacks comes from there, until the new edition has its own. Its
   `content.json` may leave `base_url` empty until it has a content host: `ContentKit.start()` then
   opens the store and returns no updater.
9. **Store forms.** Android `INTERNET` permission; in the data safety form the downloads carry no
   personal data; the content is data only, never code.
