# Demo game: Planet Quiz

The content files of a small quiz game, laid out as a Godot project keeps them. There is no game
code here: the folder shows what a game adds for the kit, and gives the editor, the publisher and
the tests real files to work on.

| File | What it is |
| --- | --- |
| `content/content.json` | What the publisher packs and where the client looks for it (`docs/format.md`) |
| `content/editor.json` | What the editor may show and edit (`docs/editor.md`) |
| `data/planets.csv` | A table with texts, a number, a choice and a picture per row |
| `data/i18n/strings.csv` | Interface texts in Godot's translation layout |
| `data/voice/lines.csv` | Lines for a narrator, recorded on the editor's page |
| `data/assets.json` | The registry: asset ID to file |
| `assets/pictures/` | The pictures the registry names |

Open it in the editor (from the repository's root; the first line installs the editor's packages):

```sh
npm --prefix editor ci
npm --prefix editor run dev
```

Build a pack from it (in a second terminal, also from the repository's root):

```sh
node publisher/content-pack.mjs build --project examples/demo-game --out build/site --version 1 --commit demo
```
