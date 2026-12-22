# content-kit

Change a Godot game's texts, tables, pictures and sounds **without a store release**.

A writer fixes a typo in a web page, an administrator approves it, the game's own tests check it,
and players get it at the next start: no new build, no review queue. It runs on free tiers
(GitHub and Cloudflare) and has no server of its own to look after.

![A row of a table open in the editor](docs/images/editor-row.png)

## How it works

```mermaid
flowchart LR
    E["Editor<br>web page"] -- "a commit per save,<br>one pull request" --> R[("Game<br>repository")]
    R -- "merge: tests pass" --> P["Publisher<br>in the game's CI"]
    P -- "signed pack" --> H[("Static host")]
    H -- "manifest, then<br>only changed files" --> G["Godot client<br>in the game"]
```

1. **The game's repository is the source of truth.** Tables are CSV or JSON files, pictures and
   sounds are files beside them. History and rollback come from git.
2. **The editor** shows those files as forms to people who never open GitHub. Every save is a
   commit on an edit branch, and the editor keeps one pull request open with all of them.
3. **Merging** that pull request (on GitHub, or with a button in the editor) runs the game's
   tests, then **the publisher** builds a pack: a manifest with the SHA-256 of every file, signed
   with a key only the CI has.
4. **The client** in the game fetches the manifest, checks the signature, downloads only the
   files it lacks and uses them from the next start. Anything goes wrong: the game runs on what
   it has.

## What is inside

| Part | What it does | Runs on |
| --- | --- | --- |
| [`publisher/`](publisher/) | Builds a signed content pack from a game repository | The game's CI (Node 22, no packages) |
| [`godot/`](godot/) | Downloads, checks, caches and serves the pack inside a Godot 4 game | The player's device (plain GDScript, static typing) |
| [`editor/`](editor/) | Web page to see and edit content after an email sign-in; saves as a pull request | A Cloudflare Worker with static assets (Angular page, Hono API, Node 24 to build) |
| [`examples/demo-game/`](examples/demo-game/) | The content files of a small game, to try all of the above | Your computer |

The parts share only the contract in [docs/format.md](docs/format.md), so each can be replaced
alone: another engine, another host, a database instead of git.

## Try it in two minutes

No accounts needed: the editor runs against an in-memory copy of the demo game. Every command
here runs from the repository's root.

```sh
npm --prefix editor ci
npm --prefix editor run dev        # the page on http://localhost:4200
```

Edit a planet, look at "What changed", publish. Nothing is written to disk; the edits vanish when
you stop it. Point it at your own game with `npm --prefix editor run dev -- --game <folder>` (an
absolute path, or one from `editor/`): without an
`editor.json` every CSV in the folder becomes an editable table.

Build a pack from the same files (in a second terminal, also from the repository's root):

```sh
node publisher/content-pack.mjs build --project examples/demo-game --out build/site --version 1 --commit demo
```

| | |
| --- | --- |
| ![The changes waiting for approval](docs/images/editor-changes.png) | <img src="docs/images/editor-phone-recording.png" alt="Recording a line on a phone" width="260"> |
| Every saved edit waits in one list until an administrator publishes it. | Voice lines are recorded on the page, also on a phone. |

## Use it in your game

1. [docs/adopting.md](docs/adopting.md): the checklist for a Godot game, from vendoring the kit
   to the store's data safety form.
2. [docs/format.md](docs/format.md): the pack format and the rules a client follows.
3. [docs/editor.md](docs/editor.md): the editor in detail: the sign-in, the settings, the schema
   a game writes to describe its tables, the API, and how to deploy it.

## Principles

- **Data only, never code.** Tables, JSON, pictures, sounds. Google Play forbids downloading
  executable code, and a new mechanic needs a store release anyway.
- **Git is the source of truth.** The editor commits; the game's tests check every edit before
  it is published.
- **Offline first.** The build carries its content. A download only replaces files, after its
  signature and hashes check out, at the next start or at a moment the game chooses when no
  screen is using the data.
- **Nothing about the player leaves the device.** The client asks for two public files and the
  file bodies it lacks, with no identifiers, no cookies, no query strings. Fit for children's
  apps (Google Play Families).

## Security

- A pack is accepted only when its manifest is signed (RSA, PKCS#1 v1.5 with SHA-256) by the key
  whose public half is built into the game, and every file matches its SHA-256 and size. A
  release build never takes an unsigned pack.
- The private key lives only in the publishing CI's secrets. `keygen` writes it outside the
  repository.
- The editor sits behind Cloudflare Access and checks the Access token itself on every API call
  (signature, issuer, audience, time), so a request that did not come through the sign-in is
  refused. It holds one GitHub token, limited to the game repositories.
- An uploaded SVG with scripts, event handlers, embedded HTML or outside links is refused; the
  page allows no inline scripts and nothing from other origins.

Found a problem? See [SECURITY.md](SECURITY.md).

## Tests

From the repository's root:

```sh
(cd publisher && node --test)        # the publisher
npm --prefix editor ci
npm --prefix editor test             # the page, then the Worker's type check and tests
```

The Godot client's gdUnit4 tests in `godot/test/` run inside a game that vendors the kit.

## Status

We build and use this kit for our own games at [Kite Harbor Games](https://kiteharborgames.com).
It is shared as it is: issues and ideas are welcome, answers may take a while.

## License

[MIT](LICENSE). The editor's look, Workbench UI (the copies in `editor/src/styles/workbench.css`
and `editor/src/app/shared/wb/`), is Kite Harbor's own work and comes under the same licence.
