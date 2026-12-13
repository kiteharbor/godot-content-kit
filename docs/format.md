# Content pack format, version 1

The contract between the publisher (`publisher/`), any static host and the game client
(`godot/content_kit/`). Change it only together with all three, and bump `format`.

## Terms

| Term | Meaning |
| --- | --- |
| game | Short ID of a game, `[a-z0-9-]+` (`mygame`). |
| schema | Integer: the data format the game's code reads. Bumped by the game when a data change would break builds already in players' hands (a renamed column, a new required file). |
| version | Integer: Unix time (seconds) of the commit the content was built from. Newer wins. |
| pack | The game's content files at one version, described by a manifest. |
| bundled pack | The content inside the installed build. Its version is written into the build. |

## Site layout

Any static HTTPS host. `<base>` is set in the game's config.

```
<base>/<game>/schema-<n>/manifest.json       the newest pack for this schema
<base>/<game>/schema-<n>/manifest.json.sig   signature of manifest.json, base64
<base>/<game>/files/<sha256><ext>            file bodies, immutable, shared by all schemas
<base>/_headers                              cache rules (Cloudflare Pages syntax)
```

`<ext>` is the file's extension in lower case with the dot (`.csv`, `.svg`), or nothing.
Cache rules: files for a year (`immutable`); the manifest and its signature are revalidated on
every request, so a new pack is seen at once.

## manifest.json

```json
{
  "format": 1,
  "game": "mygame",
  "schema": 1,
  "version": 1793222400,
  "commit": "80bf56b",
  "files": {
    "data/facts/facts.csv": {"sha256": "9f2c...", "size": 5120},
    "assets/quiz/apple.svg": {"sha256": "1ab0...", "size": 2048}
  }
}
```

- `files` keys are paths relative to the game project root with forward slashes, the same as a
  `res://` path without the prefix. Sorted, UTF-8, no `..`, no leading `/`.
- `sha256` is lower-case hex of the file bytes; `size` is in bytes.
- The publisher writes the manifest as UTF-8 JSON; the client hashes the exact bytes it got.
- `critical_since` is optional: the version of the newest pack published as a fix that should
  not wait (a wrong fact, a broken picture). `build --critical true` sets it to the pack's own
  version; every later pack carries the live one forward, so a device that missed the critical
  pack still learns that the next one brings the fix. A device whose content version is below it
  lacks the fix, and a game may hold its start longer for the pack. Absent means 0, never
  critical. A change of it alone is a change to publish. It is never above the pack's own
  `version` (the publisher clamps it and the client reads a larger one as `version`), or a device
  would wait on every start. It adds no requirement, so `format` stays 1 and clients that do not
  know the key ignore it, as they ignore any key not listed here.
- The publisher never publishes a `version` that is not above the live one (devices would ignore
  it), and stops on any answer of the host other than a file or a 404, so a passing outage cannot
  drop the live `critical_since` or an older schema's pack.

## Signature

`manifest.json.sig` holds base64 of an RSA signature, PKCS#1 v1.5 with SHA-256, over the exact
bytes of `manifest.json`. The private key lives only in the publishing CI secret; the public key
(PEM, SubjectPublicKeyInfo) is built into the game. A game may run without a key in development;
a release build must have one.

## Client rules

1. Fetch the manifest and its signature for the game's schema. Send nothing else: no query
   string, no cookies, no identifiers.
2. Accept the manifest only if the signature verifies, `format` is 1, `game` and `schema` match
   the build, and `version` is greater than both the bundled and the active version.
3. Download only files whose `sha256` is not cached yet, several at once over a few connections
   kept open from file to file (HTTP/1.1 keep-alive): a connection per file costs a TLS
   handshake each time, and on a phone the handshakes cost more than the bytes. Reject a manifest
   listing a file above the client's size limit before downloading anything. A host may gzip a
   body, so limit the bytes on the wire with some slack over `size`; the size and hash check
   after it stays exact. Give up a request whose bytes stop coming, never one that is slow but
   moving. Reject a file whose size or hash does not match, and then the whole manifest; keep
   every body that arrived whole and checked.
4. When every file is in place, stage the manifest. A staged pack becomes active on the next
   start of the game, or earlier when the game applies it (`ContentStore.apply_staged()`) at a
   moment no screen is using the data, and then reads again what it had kept from the old pack.
   Applying keeps the bodies of a pack still downloading: the client notes its manifest
   (`downloading.json`) until it is staged or the content in use is as new.
5. A listed path replaces the bundled file with the same path. An unlisted path falls back to the
   bundled file. A pack may add new files; the game finds them through its own registry.
6. Any failure leaves the active pack as it was. Without a network the game runs on what it has.
7. Keep the blobs of the active, staged and downloading packs; delete the rest. A failed
   download keeps what it saved for the next try, also after a restart.

## Game config

Each game keeps one file, `content/content.json`, read by the publisher and the client:

```json
{
  "game": "mygame",
  "schema": 1,
  "base_url": "https://content.example.com",
  "public_key": "-----BEGIN PUBLIC KEY-----\nMIIB...\n-----END PUBLIC KEY-----\n",
  "include": ["data/**/*.csv", "data/**/*.json", "assets/quiz/**"],
  "exclude": ["data/debug/**"]
}
```

Globs: `*` matches within one path segment, `**` matches any number of segments. An empty
`base_url` means the game has no content host yet: the client reads the build's files only and
asks for nothing. The public key
sits inline (PEM in a JSON string), so no export filter can leave it out of a build. The build
copy also gets `content/content_build.json` from the publisher's `stamp` command: the version of
the content the build carries and the SHA-256 of each of its content files
(`{"game", "schema", "version", "commit", "files": {"<path>": "<sha256>"}}`). A pack's file with
the same hash as the build's is neither downloaded nor read from the cache.
