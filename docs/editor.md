# Content editor

A web page where people without GitHub (a teacher, a voice actor, the owner on a phone) see a
game's content, edit it and add pictures or recordings. It runs as one Cloudflare Worker and
stores nothing itself: every save is a commit to the game's repository, so git stays the only
source of truth, the game's tests check every edit, and history and rollback come for free.

## Flow

1. The owner adds the person's email to the sign-in list (see [Sign-in](#sign-in-cloudflare-access)),
   with the games they may reach when it is not every one, and sends them the editor's address.
   They sign in with a one-time code sent to that email.
2. The person edits rows and uploads files. Each save is one commit on the game's own edit branch,
   `content/edits-<game ID>` (author: the person's name, see [Sign-in](#sign-in-cloudflare-access),
   and the `AUTHOR_EMAIL` variable; message `content(<collection>): edit
   <row>`, `add <row>`, `delete <row>`, `picture for <row>`, `sound for <row>`, `recording for
   <row>`, `restore <row> as of <commit>` or `restore recording for <row> as of <commit>`), and the
   editor keeps one pull request per game, "content: edits from the editor (<game ID>)", open from
   it into the base branch.
3. Until it is merged, everyone who works in the editor sees those edits (the editor reads the
   edit branch), and the page lists them: what the game has now beside what it will have, who
   changed it, and a button that puts one row back (see [Changes waiting for approval](#changes-waiting-for-approval)).
4. The owner merges the pull request: on GitHub, or with "Опублікувати в гру" on that list, which
   only a person whose `EDITORS` entry says `"publish": true` is shown and allowed.
5. The game's CI runs its tests and publishes a new pack (see `format.md`).

The editor reads from the game's edit branch while it has an open pull request (or commits that
never got one, so nothing is lost when opening the pull request failed), else from the base branch.
Once its pull request is merged or closed, the next save restarts the branch from the base head.
Each game has its own branch and pull request, also two editions kept in one repository: one
country's edits are reviewed and published without the other's. In the branch's name, letters,
digits and "_" of the game's ID stand as they are and any other character becomes its code in hex
between hyphens, so two IDs never get one branch. (Until 2026-11-11 every game saved to one
branch, `content/edits`. While that branch is still live by the rules above and a game has no
branch of its own yet, the game keeps reading and saving there, so edits waiting at the
change-over are not hidden, nor a save that lands there just as its pull request is merged; once
it is spent, each game's next save starts its own branch. That old draft holds every game's edits
in one pull request, so the page never offers to publish it: the owner merges it on GitHub.)
A save builds its commit with the git data API, so a picture, its registry line and the row go in
together. If someone else moved the branch meanwhile, the editor re-reads and re-applies the
change once; a second clash asks the person to refresh. A row edit also sends the values the
person started from: a field someone else changed to another value in the meantime is refused
(409) instead of overwritten, untouched fields are never written. Known gap: two saves within the
same second right after a merge can both restart the branch, and the later one drops the other.

To try it without Cloudflare or GitHub: `npm run dev -- --game <folder>` in `editor/` serves the
page on http://localhost:4200 and the API against an in-memory copy of the game folder, signed
in as a dev person; edits vanish when it stops (see [Running locally](#running-locally)).

## The page

An Angular application (standalone components, signals, the router, `HttpClient`) with the look
of Workbench UI, the house style of our tools (a copy in `src/styles/workbench.css`): its head with Back, its
buttons, fields, notices, toasts and dialogs, its tokens for both themes (the page follows the
system until the person flips the switch in the head, which remembers the choice on that device
under the kit's `wb.theme` key), 32 px controls, contrast and focus as the kit measures them. The
kit's audit (`skills/workbench-ui-audit` in the kit) passes on every page at 390, 900 and 1440 px in
both themes.

- Addresses: `/` (the games), `/<game>` (its tables), `/<game>/<table>` and
  `/<game>/<table>/<row>` (`+` for a new row). A link of the old page (`#/<game>/...`) still opens;
  an old key link (`/key/#key=...`, `/#key=...`) opens the start, with the key dropped from the
  address and from the device. `/<game>/~changes` is the list of
  [changes waiting for approval](#changes-waiting-for-approval).
- Working together. Everyone sees the game plus everyone's saved edits, as their page read them.
  - The banner under the head says in plain words that saved edits wait until an administrator
    approves them and that everyone in the editor already sees them, with "Що змінено (N)" to the
    list of changes. It names no GitHub: the people who edit do not know it. It hides when every
    change was put back, and on the list itself.
  - The page's texts and the API's errors name the one who approves by the role, "адміністратор"
    ("an administrator"), never "власник" ("the owner"): a role several people may hold, in the
    words of a tool at work. A person's own name, in the head and in the
    history on GitHub, is the one their `EDITORS` entry gives.
  - The list of changes (`pages/changes-page.ts`): table by table, a card per row with who saved it
    and when, "У грі зараз" beside "Після схвалення" (one under the other on a phone), the words
    that differ marked (`core/word-diff.ts`), pictures side by side, a take on each side to play,
    and one button that puts the row back (confirmed first). A new or deleted row reads as a short
    list of its fields. The link to GitHub is here, marked as the administrators'; "Опублікувати в гру"
    shows only to a person who may publish, and says why not when the game cannot take the edits yet.
  - In a table's list, a row whose saved edits wait for approval has the mark "на перевірці", at
    once after this person's own save and for everyone else once the changes are read.
  - How fresh the table is (`shared/fresh-note.ts`, `core/freshness.ts`): "Дані завантажено о
    14:20" over the list (over the row's form on a phone). After 5 minutes it turns into a notice
    that asks to refresh before editing, with "Оновити"; after 10 the button is the primary one.
    When the person comes back to the tab and the table is a minute old, the page asks the game
    once whether anyone has saved since, and says so at once; it learns the same from its own
    save, whose answer names the commit it stands on. Nothing is read again by itself: the person
    presses "Оновити", and edits not saved yet stay.
  - Edits that wait unsaved are kept with the saved values they started from. When the table is
    read again with someone else's change to the same row, a field the person left alone shows
    and keeps the other person's value (it is never sent back as their own), and a field both
    changed goes to the server with the value the person started from, which the server refuses
    instead of overwriting. The same holds for "Зберегти все", for a row left and opened again and
    after a file upload (whose answer is the whole row as saved). "Скасувати зміни" shows the row
    as it is saved now.
- The head names the open table with the game beside it, then Back (one level up, from a row to
  the list on a phone), the page's language, the theme, who is signed in (a chip with the initial,
  and the name from 1100 px, that opens the name, which signs the history, with the email under
  it) and "Вийти" (Sign out). On a phone (600 px and narrower) the head keeps one line: the
  language, the theme and "Вийти", what is set once and left for days, go into one menu with the
  person, a round button; the game's name and mark go, and the title takes two lines at most.
  Wider, they stay in the head: beside the title from 901 px (a long table name wraps instead),
  on their own line under it below that. "Вийти", after a confirm (which warns when rows or
  takes are unsaved, since they go too), forgets everything read on this device, then opens
  Access's `/cdn-cgi/access/logout`, which ends the email sign-in, so another person can sign in on
  the same device; on a local run it goes to the start.
- On a touch screen controls are 44 px high (the bar under a row 48 px) and fields use 16 px text,
  so a phone does not zoom into them; a mouse keeps the kit's 32 px.
- Wide screens (900 px and up): the list of rows on the left, the open row on the right; the list
  keeps its place while rows change. Phones: the list or the row.
- The list searches every column ("N з M" with Clear while a search or filter is on), shows a
  picture field's thumbnail (loaded as rows scroll into view, a few at a time) and tags rows with
  unsaved changes. A table with a recording field also shows "Записано N з M", a filter (all,
  without, with a recording) and a mark per row: a tick for a recording, an empty ring for none.
  Where the field names [stand-in takes](#stand-in-takes) (a TTS voice), a line that has only one
  is tagged with their name ("TTS-голос") instead of the tick and is not counted as recorded; the
  bar shows them in a second colour, a line under it counts them and the lines with no file, and
  the filter gets a fourth choice, their name, so the speaker sees what is left. Each choice takes
  the room its words need, so "Без запису" keeps one line on a phone. Where the stand-ins are
  [checked](#check-of-the-stand-ins), the list also says how many are, with a filter and a mark
  per row for the check. Beside the search sits the
  game's ["Показати"](#versions) filter, when it lists versions. Back from a row, the list opens
  where that row is, marked with an accent edge.
- The game's tables are tiles; a table with a recording field says "Записано N з M" on its tile
  with a bar, and how many lines are still stand-ins ("Записано 4 з 860, TTS-голос: 856"). With
  more than one such table the whole game's count is above the tiles, with the
  ["Показати"](#versions) filter beside it. The counts follow that filter, like the lists; the page
  reads those tables for them, and keeps them, so opening one costs nothing more.
- A press on a picture, in the list or in a row's picture field, opens it in the viewer: a
  [Workbench UI dialog](#the-picture-viewer) over the editor, with zoom and the table's other
  pictures a key away.
- A field of words (`text`, `longtext`, `url`, a read-only one with a value) and the line to record
  (beside its large text, on the row page and on a card; only the icon on a phone) have
  "Копіювати" (Copy): one press puts the whole text, as the form has it now, on the clipboard,
  so nobody selects a long text by hand on a phone. The button says "Скопійовано" for two seconds;
  a browser without the Clipboard API copies through a hidden field's selection instead.
- The open row has a bar stuck to the bottom of the window: previous, next and, between them,
  "Слухати" (Listen) on a table with recordings, else "N з M". Checking takes one after another is
  one press per line: with "Одразу" (Autoplay) on, the line's take starts as soon as the next or
  previous line opens. The switch is off until turned on and each device keeps its choice
  (`ce.autoplay`). The page has one audio element for every take (`src/app/recording/player.ts`):
  the press on next or previous plays a moment of silence on it first, which is what lets a phone
  play the next take without another press. While the row page of a table with recordings or the
  cards are open, the player keeps the sound output awake: a level of 2^-14 (-84 dBFS, a steady
  one no ear hears) plays through Web Audio. It sleeps while the page is hidden and after three
  minutes with no press, key or take (so a laptop left on the page still sleeps), wakes at the
  next press or key (where Safari lets it start), and stops two seconds after the last such
  screen closes. Without it a phone lets its output sleep after some seconds
  of silence (Chrome's stream after about ten), and waking it, through Bluetooth headphones above
  all, swallowed about the first second of the next take after a note typed or a sample recorded.
  On a keyboard the left and right arrows step, Space or
  K (Л) listens and pauses; never in a field, a select or a segmented control, nor while a dialog
  is open, and Space still presses a focused button. Each of the bar's buttons names its key in its
  tooltip ("Наступний рядок (→)", "Слухати (пробіл)") and to a screen reader (`aria-keyshortcuts`).
- Changed fields are tagged, and a save bar sticks above the row's bar while anything is unsaved. Unsaved edits and takes wait in memory per
  row, and the browser asks before closing the tab on them. A save refused because someone else
  changed the row says so where the form is and offers to read it again.
- "Зберегти все" (Save all) and "Попередні версії" (Earlier versions): see
  [below](#save-all-and-earlier-versions).
- The banner about pending review, the save confirmations (toasts), loading, empty and error
  states are in plain words.
- Two languages: English, which every first visit gets (a new device, a private window, cleared
  site data), whatever the browser's own language, and Ukrainian once the person picks it. A
  switch in the head ("УКР", "EN") turns the whole page at once, nothing reloaded and nothing
  unsaved lost, and the device keeps the choice (`ce.lang` in its storage). The names and hints that the game's `editor.json` gives
  show in English where it has English for them (`"i18n"`, see the
  [schema](#game-schema-contenteditorjson)), else as written. The API's messages follow the page:
  it sends `Accept-Language` (`en` or `uk`). The game's own content (the table cells) is never translated.
- Texts in code are written in Ukrainian through `t("...")` (`src/app/core/i18n.ts`), with
  `{name}` places for values; `src/app/core/en.ts` has the English, keyed by the Ukrainian. A text
  with no English shows in Ukrainian; `worker/test/page-text.test.ts` fails on Ukrainian outside
  `t()`, on a text with no English or with other `{places}`, and on English nothing uses.
- Code: `src/app/core/` (the API client, what the page keeps in memory, the head),
  `src/app/pages/` (the pages, the list, the row editor, file fields, the check's cards),
  `src/app/preview/` (the picture viewer: its zoom and keys as pure functions with their tests),
  `src/app/recording/` (the recording panel, the waveform, the check of a stand-in and the page's
  one player), `src/app/core/swipe.ts` (a card's swipe and a point on the waveform, pure functions), `src/app/audio/` (preparing a take: pure functions with their tests),
  `src/app/save-all/` ("Зберегти все" and its dialog), `src/app/history/` (earlier versions of a
  row and of a take),
  `src/app/shared/` (icons and the kit's modules in `wb/`), `src/styles.css` (the editor's own parts,
  every colour a kit token) after `src/styles/workbench.css`. `public/theme.js` sets the theme
  before the first paint.
- No component styles and no inline script: the strict CSP (`public/_headers`) allows the page's
  own files only. `inlineCritical` is off in `angular.json` for the same reason.
- `node scripts/update-workbench-ui.ts [--from <workbench-ui>]` copies the kit's stylesheet and
  modules in, stamped with its version and commit; change the kit, never the copy.

### Save all and earlier versions

Takes recorded on a phone waited in memory until "Зберегти" was pressed on each row, and a whole
evening of them never reached git that way. So:

- **"Зберегти все"** sits first in the head while any row or take waits unsaved, with how many in
  a pill ("Зберегти все 7"; a screen reader hears "Незбережені зміни і записи: 7"). A press saves
  them all in the order of the tables' rows, a row's edits before its take, a new row last: each
  is its own call and its own commit, exactly as its own Save button would make it (a row sends
  only its changed columns with what they were, so someone else's change in the meantime is still
  refused, not overwritten). The page's own checks run first, so a value the server would refuse
  is named without a call. A dialog shows a progress bar (saved in the accent colour, failed in
  red) and the list with a mark per item: waiting, saving, saved, or failed with the reason and
  "Відкрити" (Open), which goes to that row. A failure moves on to the next item; a lost
  connection or an ended sign-in stops the run, since the rest would fail the same way. What
  failed stays unsaved on the page, and "Спробувати ще раз" (Try again) runs what is left. With
  everything saved the dialog closes and a toast says how many. Esc and the close button wait
  while a run is on. The open row and the lists take the saved values at once.
- The browser asks before the tab is closed or reloaded while anything is unsaved (it did
  already; the page now also sets `returnValue`, which some browsers still need).
- **"Попередні версії"** under a row's form, a closed disclosure read when opened: "Зараз" with who
  made the row as it is and when, then up to 8 earlier versions, newest first, each with when, who
  and only the fields that differ from now, and "Повернути цю версію" (Bring back this version).
  Bringing one back asks first, then writes the row's editable columns as they were at that
  commit (IDs, read-only fields and the recording are left alone) as a new commit `restore <row>
  as of <commit>`, so it is undone the same way: the text it replaced is now in the list. The
  button waits while the form has unsaved edits. A picture field's value is an asset ID, which
  comes back; a picture file replaced under the same ID does not.
- **"Попередні версії запису"** in the recording panel: "Зараз у грі" (what the game plays now: a
  person's take, the stand-in's name such as "TTS-голос", or "Без запису"), then up to 10 earlier
  takes, newest first, each with "Слухати" (the file as it was at that commit) and a way back:
  "Повернути цю версію" for a person's take, "Повернути: TTS-голос" for the stand-in, "Повернути: без
  запису" for the time before any file. Bringing one back asks first and writes, in one commit
  `restore recording for <row> as of <commit>`: the old file again (the same git blob, so nothing
  is uploaded and a take of minutes costs no Worker time), the registry line pointing at it (or
  removed, for no recording), and the replaced file deleted when it is in the field's folder and
  no other line uses it, as a new save does. It waits while a new take is unsaved or the panel is
  recording. A stand-in made again over the same file is a version too, so an earlier generated
  take that was better can be heard and brought back.
- Both lists come from git: the commits on the branch read (`content/edits` or the base) that
  touched the table file, or the line's files and the registry, merged by date. Each step is read
  as the whole state (the row's cells, or the line's file and registry entry; a take brought back
  counts as the take of the commit its message names), each state is listed once, at the newest
  time it was made, never the one in use now, and the oldest state read shows as "Раніше" (Earlier)
  with no date. A version merged
  through the editor's pull request shows under that pull request's squashed commit, as the
  base keeps one commit per pull request. When older versions exist than the list shows, it says so ("Старіші версії тут
  не показано").
- Workers Free limits (10 ms of CPU, 50 subrequests): a row's list reads the table at up to 10
  commits (8 versions, the state before them and now; most rows have one or two) and finds the
  row by jumping from quote to quote and line to line, parsing only the header and the records
  that hold the key (0.2 ms on a 300 KB voice script, where a full parse takes 2 to 3 ms;
  turning the bytes into text costs about 0.3 ms more). A take's list reads one registry entry per
  commit the same way (0.16 ms on a 90 KB `assets.json`, a parse 0.9 ms) and never the takes'
  bytes. Both stay under 25 subrequests.

### The picture viewer

The picture over the editor, in the kit's dialog (as large as the window; the whole screen under
600 px), on a checkerboard so transparent parts read. The checkerboard follows the theme; the
"Темне тло" button flips it for a picture that does not read on it, for as long as the page is
open.

- Zoom: the wheel or a trackpad pinch around the pointer, two fingers on a phone (pinch and pan in
  one gesture), "+" and "-" (x1.25), "Вмістити" (the whole picture) and "100%" (one picture
  pixel to one screen pixel). A double click or a double tap goes from the fit to twice the fit at
  that point and back. From half the fit (or 100%) to eight times the fit (or 800%).
- A drag moves a picture larger than the window; its edges stay at most 16 px inside.
- SVGs stay sharp: the `<img>` is sized by the zoom, never scaled by a transform, so the browser
  draws the vector afresh at every size. An `<img>` also never runs anything inside an SVG.
- Keys: Esc closes; "+", "-" and "0" zoom and fit, with Ctrl (Cmd) too, so the habit of Ctrl +
  zooms the picture and not the page; the left and right arrows go to the previous and next
  picture. The pictures are the table's, row by row and picture field by picture field: the rows
  the list shows (its search and filter) when opened from the list, every row when opened from a
  row, with that row's IDs as the form has them, unsaved ones too. The pictures beside the one on
  screen load ahead.
- It says the row, the field, "N з M", the asset ID, the file's name, its size in pixels (an
  SVG's from its width and height, else its viewBox) and in bytes.
- A native modal `<dialog>`: the page behind is inert, Tab goes round the viewer's controls, the
  controls are named in the page's language ("Збільшити", "Зменшити", "Вмістити", "Закрити", ...). On close
  the focus goes to the thumbnail of the picture on screen in the same part of the page (the list
  or the row), else to the one that opened it.
- One viewer in the page's frame (`app-image-viewer` in `app.html`); a thumbnail opens it through
  `ImagePreview`. A thumbnail carries `data-picture-row` and `data-picture-column` so the viewer
  finds it again. In the list the button lies over the picture inside the row's link, since a
  link cannot hold a button.

## Changes waiting for approval

Saved edits reach the game only when the game's pull request is merged, and the people who edit do
not know GitHub. So the page itself says what waits (`GET /api/games/:game/changes`,
`src/changes.ts`):

- The commit the edits started from (`base`: the merge base of the base branch and the edit
  branch) stands for "what the game has", the edit branch's head for "what it will have". Rows are
  compared by key: added, changed (any cell, also of a column no field shows, or a file of the
  row: another file under its asset ID or line, or the same path with new bytes) and deleted. A
  commit a developer made on the base branch since is not an edit of the editor and is not listed.
  A picture many rows show (a quiz's wrong answers, one word in two tables) changes in all of them
  when one row gets a new file for it: only the row whose save brought the file is listed for it.
- Who and when come from the editor's own commit subjects (`content(<collection>): edit <row>`
  and the others of [Flow](#flow)): each person once, oldest first, and the newest date. A change
  pushed to the branch from outside names nobody.
- One GitHub comparison gives the changed files and the commits; then each table and registry
  touched is read once per side (a file the edits did not change, once for both). At most 34 files
  are read and 400 rows listed; beyond that the answer says `more`. Changed files that no listed
  row accounts for (the check of the stand-ins, a file a script pushed) are named in `other`.
- "Повернути як у грі" (`POST .../rows/:key/revert` with the list's `base`) puts one row back in
  one commit: the cells that differ, the line's take, and a picture or a sound that this row's own
  save brought (the registry entries with their files: the same blobs, nothing sent again); a row
  added since is removed with the file it was given, unless the game had it or a row still names
  it (the rows of every table whose pictures are in the same registry are read for that, up to 12
  tables; with more, the file stays), a deleted row comes back before the row that followed it. A picture the row only shows, and
  another row's save replaced, is left alone: putting one row back never undoes another row's
  picture. It is a save like any other, so the row's "Попередні версії" can undo it. Putting a
  row back to the merge base takes it out of the pull request, so the game keeps whatever it has
  for that row. The call takes only the commit the edits started from: a list read before the
  edits were published, or any other commit, is refused (409), since a commit without the row
  would read as "added since" and remove it.
- "Опублікувати в гру" (`POST /api/games/:game/publish`) squash-merges the pull request for a
  person who may ([Sign-in](#sign-in-cloudflare-access)), and only the head they looked at. The
  one commit takes the pull request's title and a message that lists each save with its author's
  name (the commit's own author is one, and every save shares `AUTHOR_EMAIL`). Whether it may
  merge is still GitHub's decision: the base branch's rules (the game's required checks) answer
  405 until they are met, which the page shows as "the game's checks are still running or did not
  pass", or as a clash with what the game has when GitHub reports a conflict; GitHub's own words
  follow in brackets, for the owner. The token needs nothing more than it has (Contents and Pull
  requests, read and write).

Known gaps: `base` is the merge base, so when the base branch changed the same row after the
edits started, "what the game has" shows the older text (and GitHub will report a conflict on the
pull request). The list does not show the marks of the check of the stand-ins row by row, only
their file under `other`.

## Sign-in (Cloudflare Access)

Every address of the deployed editor, the page and the API alike, sits behind Cloudflare Access:
a person on its list signs in with their email; anyone else never reaches the page. Access lets a
person into the whole editor, with every game the deployment serves (`GAMES`); the Worker then
decides which of them the person reaches: every one, unless their entry in `EDITORS` lists some
(a reviewer of one edition, see below). A game the person may not reach answers every call as a
game that does not exist, and the list of games shows only theirs. A game whose people must not
share one Access list at all can still get a deployment of its own (see [Deploy](#deploy)).

- Zero Trust Free on your Cloudflare account (up to 50 people at no charge; one more is
  refused, never billed), with a team domain such as `myteam.cloudflareaccess.com`.
- Application "Content editor": the custom domain and the Worker `content-editor` (its
  `workers.dev` address and preview URLs too). Policy "Editor people": allow these emails.
  Session 24 hours.
- Sign-in: a one-time code sent to the person's email, or a Cloudflare account. A code goes only
  to an email on the list.
- Access passes every request on with the checked email in a signed token, the
  `Cf-Access-Jwt-Assertion` header. The Worker checks it before every API call (`src/auth.ts`):
  the RS256 signature against the team's public keys (`https://<team domain>/cdn-cgi/access/certs`,
  kept for an hour and read again at once, at most every 10 s, for a key ID not seen yet), the
  issuer (the team domain, `ACCESS_TEAM_DOMAIN`), the audience (the application's AUD tag,
  `ACCESS_AUD`) and the time, with a minute of clock difference allowed. A request that reaches
  the Worker any other way (were the application ever switched off by mistake) is refused with 401.
  When Access cannot give its keys, the keys already known stay in use. Every refusal is logged
  with its reason (a wrong `ACCESS_AUD` or team domain shows there), never with the token.
- The optional secret `EDITORS` maps each email (in any case) to the person's name, or to their
  name and games:
  `{"alice@example.org": "Alice", "bob@example.org": {"name": "Bob", "games": ["second"]}}`.
  A name alone, or no entry, keeps every game. In the object `name` is optional and `games` is a
  non-empty list of game IDs of `GAMES`; an ID that `GAMES` lacks only reaches nothing, and a
  person who reaches no game sees the page's empty state ("У цьому редакторі ще немає жодної
  гри."). Any other shape (another key, such as `game`; an empty list; a value that is neither a
  name nor such an object; one email twice, in any case) makes every call 500 naming `EDITORS`,
  so a typo never opens every game. `src/auth.ts` checks the whole setting on every call.
- The same entry is the only thing that lets a person publish: `{"name": "Carol", "publish": true}`
  (with or without `games`). Access only decides who gets in; it knows no roles. `GET /api/me` tells
  the page `publish: true` for such a person and nothing for anyone else, so nobody else is shown
  the button, and `POST /api/games/:game/publish` checks the entry again on the server (403 for
  anyone else, whatever their page sent). `publish` must be `true` or `false`; an object with
  neither `games` nor `publish` is a setting error like the others.
- The name in the history is the person's name in `EDITORS`, else their email before "@". The
  head shows the name and the email. The commits' author email stays `AUTHOR_EMAIL`, so no
  person's email goes into the game's history.
- New person: add the email to the policy (Zero Trust > Access controls > Policies > Editor
  people), and their name to `EDITORS` if the part before "@" is not a good one, then send them
  the editor's address. A reviewer of one game (such as one edition of a game sold as several
  apps) goes into `EDITORS` with that game before they get the address, since without an entry
  they reach every game: `"bob@example.org": {"name": "Bob", "games": ["second"]}`.
  `EDITORS` is set as a whole (`npx wrangler secret put EDITORS`, then the full JSON, see
  [Deploy](#deploy)) and takes effect without a deploy; a secret cannot be read back, so keep its
  current JSON somewhere private to add to it. Removing someone: take the email off the policy;
  their sign-in ends with its session, or at once when its sessions are revoked in Zero Trust.
- The page sends `X-Requested-With: XMLHttpRequest` on every call, so after the session ends Access
  answers a call with 401 and `WWW-Authenticate: Cloudflare-Access ...` instead of a redirect to
  its sign-in page (which a call cannot follow and would show as no connection). The Worker's own
  401 (a token it could not confirm) reads the same to the page: it asks the person to sign in
  again in a new tab and try again, so unsaved rows and takes stay.
- Signing out: "Вийти" in the head ends the sign-in through `/cdn-cgi/access/logout`, which
  revokes the person's Access session for every application on that device.
- `npm run dev` is not behind Access; it plays Access in memory (`worker/test/fake-access.ts`), so
  every request arrives with a token for `--email`.

## Worker settings

| Name | Kind | Value |
| --- | --- | --- |
| `GITHUB_TOKEN` | secret | Fine-grained token: Contents and Pull requests, read and write, on the game repositories only. |
| `ACCESS_TEAM_DOMAIN` | variable | The Zero Trust team domain, for example `myteam.cloudflareaccess.com` (`https://` in front is fine), set at deploy. |
| `ACCESS_AUD` | variable | The Access application's AUD tag (Zero Trust > Access controls > Applications > the editor > Overview), set at deploy. Neither of these two is a secret: the token's signature is what counts. Without either, every call is 500 naming it. |
| `EDITORS` | secret, optional | Email to the name in the history, or to `{"name": ..., "games": [<game IDs>], "publish": true}`: `games` for a person who reaches only those games, `publish` for the one who may publish the pending edits (`name` optional, at least one of the other two); a name alone, or no entry, reaches every game and cannot publish. See [Sign-in](#sign-in-cloudflare-access). A secret, so the list of people and their games stays out of the repositories and out of the deploy log, which prints `GAMES`. |
| `GAMES` | variable | Game ID to repository, base branch (default `main`), schema path in the repository (default `content/editor.json`) and the folder that holds the game's files (`root`, default none: the repository's root, see [below](#a-game-in-a-folder-of-its-repository)), set at deploy. Example: `{"demo": {"repo": "owner/game", "base": "main"}}` |
| `AUTHOR_EMAIL` | variable | Email of every commit's author, for example `editor@example.com`; `editor@example.com` when unset. |

### A game in a folder of its repository

A game sold as several apps from one codebase keeps each edition's files in a folder of its own
(`editions/a/content/`, `editions/a/data/`, `editions/a/assets/`, see `adopting.md`, step 8). Its
`GAMES` entry names that folder as `root`, and `config` stays the schema's full path in the
repository:

```json
{"demo": {"repo": "owner/game", "base": "main", "config": "editions/a/content/editor.json", "root": "editions/a"}}
```

- The paths in `editor.json` stay the game's own (`data/facts/facts.csv`, `assets/quiz`), and the
  editor reads and writes each of them under the root: tables, `options_from` files, registries,
  upload, recording and stand-in folders, the files of previews and of the histories. Nothing
  outside the root is read or written, but the schema at `config`.
- What it writes into the game's files stays a game path too: a registry line is
  `"res://assets/quiz/pic_sun.svg"`, which the game reads from its edition's folder
  (`ContentStore.build_root`).
- The API speaks game paths as well (the `file` call's `path`, `registries`, an upload's
  `asset.path`), so the page knows nothing of the root.
- `root` is a folder inside the repository: no leading `/`, no `.` or `..` parts, trailing slashes
  dropped; anything else makes every call of that game 500, naming `GAMES.<id>.root`. With no
  `root` (or `""`) the paths are the repository's, as before.
- The GitHub client (`src/github.ts`) puts the root in front of every file path it is given, so
  the handlers never handle repository paths; only the schema is read with a client without one.
  It refuses a path with an empty, `.` or `..` part (the URL of a read would resolve `..` and climb
  out of the root): the editor's own paths never have one, a registry line written by hand might.
- Two editions of one repository served by the editor each have their own edit branch
  (`content/edits-<game ID>`) and pull request, so one edition's edits never wait on, show in or
  get published with the other's. A reviewer limited to one edition (`EDITORS`) writes only under
  its root: every file path of a save, a restore or a history goes through the client, and nothing
  in a request names a repository path. The list of changes reads the comparison's file paths back
  through the client too (`gamePath`), so it never names a file outside the game's root.

## Game schema: `content/editor.json`

The game describes what is editable; the editor knows nothing else about the game. Its paths
(`file`, `registry`, `folder`, ...) are the game's: from the repository's root, or from the
game's `root` in `GAMES` ([above](#a-game-in-a-folder-of-its-repository)). Example, a quiz
game:

```json
{
  "title": "My Quiz",
  "collections": [
    {
      "id": "facts",
      "title": "Facts and quiz questions",
      "file": "data/facts/facts.csv",
      "key": "id",
      "label": "question",
      "fields": [
        {"column": "id", "title": "ID", "type": "id"},
        {"column": "region", "title": "Region", "type": "select",
         "options_from": {"file": "data/map/regions_info.csv", "column": "region"}},
        {"column": "question", "title": "Question", "type": "text"},
        {"column": "fact", "title": "Fact", "type": "longtext"},
        {"column": "answer", "title": "Right picture", "type": "asset",
         "registry": "data/assets.json", "folder": "assets/quiz", "accept": ["svg", "png", "webp"]},
        {"column": "status", "title": "Status", "type": "select", "options": ["draft", "reviewed"]}
      ]
    }
  ]
}
```

| Field type | Editing |
| --- | --- |
| `id` | Set when a row is created (`[a-z0-9_]+`, unique in the file), read-only afterwards. |
| `text`, `longtext` | One line, several lines. |
| `number` | Integer or decimal (with a dot). |
| `url` | An `http(s)://` link, shown as a link. |
| `select` | One of `options`, or of the values of a column in another file (`options_from`). A row's current value stays selectable even when it is not in the list, so nothing is lost on save. |
| `asset` | An asset ID. Shows the picture or a player. An upload for an ID whose registry file is in `folder` with the same extension overwrites that file. Otherwise it writes `<folder>/<id>.<ext>`, sets `"<id>": "res://<folder>/<id>.<ext>"` under `assets` in the `registry` JSON (key order and indentation kept, a new key in sorted position) and deletes the replaced file in the same commit when it was in `folder` and no other ID uses it. Files outside `folder` are never touched. With a row, the row's column becomes `<id>`. `accept` lists extensions from `svg`, `png`, `jpg`, `jpeg`, `webp`, `ogg`, `mp3`, `wav`. Up to 5 MB; the bytes must match the extension; an SVG with scripts, event handlers, `foreignObject` or links outside the file is refused. |
| `recording` | Lines to be spoken, recorded or uploaded on the page. See below. |
| `readonly` | Shown, never written. |

### Recording

For tables whose rows are lines the game says. At most one per collection, and it has no
`column`: the asset ID is the row's key, since the game looks a line up by its ID (so the key must
be `[a-z0-9_]+`). Example, a voice script:

```json
{"type": "recording", "title": "Запис", "registry": "data/assets.json", "folder": "assets/voice",
 "text_column": "text", "note_columns": ["how", "where"], "sample_rate": 24000}
```

`registry`, `folder` and `text_column` are required; `note_columns` (default none) are shown beside
the text with their field titles; `sample_rate` is 8000 to 48000 (default 24000); `title` defaults
to "Запис"; `stand_in` (optional) is below. The text and note columns must be in the table; edit
them with their own fields.

#### Stand-in takes

A game may ship a generated voice (text-to-speech) for every line until a person records
it. Its files sit in a folder of their own, and the recording field names it:

```json
"stand_in": {"folder": "assets/voice/tts", "title": "TTS-голос", "i18n": {"en": {"title": "TTS voice"}}}
```

- `folder` is required and must be inside the recording's `folder`; `title` defaults to
  "Тимчасовий запис" ("Stand-in" in English); `i18n` as for any name.
- A line has one of three states, from the registry alone (`src/app/core/recording-state.ts`):
  no entry (no recording), an entry inside `stand_in.folder` (a stand-in only), or any other
  file (recorded by a person). Only the last counts in "Записано N з M".
- The list tags a stand-in line with the stand-in's name, and its filter, bar and counts show
  them apart (see [The page](#the-page)). The recording panel tags the line's take with that name,
  says the game plays it now and a recording replaces it, and offers "Записати" rather than
  "Записати ще раз". "Почати з першої незаписаної" (the table's home) and "Наступна незаписана
  фраза" (after a save) go to the next line with no file or a stand-in only, in the chosen
  version.
- A recording never writes into the stand-in folder: it goes to `<folder>/<key>.wav`, and the
  stand-in's file is removed in the same commit when no other ID uses it.

#### Check of the stand-ins

A generated voice gets words wrong: a stress on the wrong syllable, a word from another language,
a pace too fast for a child. So a person listens to every stand-in once and marks it, and the
game's scripts make the wrong ones again. The stand-in names a file for the marks and a folder for
the person's own samples:

```json
"stand_in": {"folder": "assets/voice/tts", "title": "TTS-голос",
  "review": {"file": "voice-review/review.csv", "folder": "voice-review"}}
```

- `file` is a CSV (a missing file reads as no marks, and the first mark writes it with its
  header); `folder` must lie outside the recording's folder, so a sample is never taken for a
  take. Keep both out of what the game ships (for example a folder outside `data/` and `assets/`,
  with a `.gdignore`).
- The file has a row per line that has a mark: `id,verdict,note,reference,reply`. `verdict` is
  empty (not checked), `ok`, `wrong`, or `remade`; `note` is what is wrong, in the person's words;
  `reference` the path of their sample; `reply` what the scripts did. The page sets only the
  verdict (`""`, `ok`, `wrong`), the note and the sample; `remade` and `reply` are the scripts',
  which set them when they make a take again, so the line waits for the ear once more. A row
  with nothing left in it is removed; other rows keep their bytes.
- Only a line that plays a stand-in now is checked: a line a person recorded has no check, and a
  mark left from its stand-in days stays in the file, unused.
- In the row, under the take, a block "Чи правильно каже TTS-голос?": "Правильно" marks it right
  and opens the next line to check, "Неправильно" marks it wrong and opens "Що не так?" for the
  note (the stress as a capital letter: "картИнки"), "Зняти позначку" clears the mark. The note is
  saved by "Зберегти й далі" or Ctrl+Enter, and when the person leaves the line with a note typed.
  The keys 1 and 2 mark right and wrong (by the key's place too, so another layout works; not on
  the keypad, whose keys are arrows with Num Lock off), never while typing.
- "Як треба: ваш зразок" (How it should sound: your sample): the person records the line as it
  should sound, or uploads a file, prepared like a take (mono, trimmed, normalised, at
  `sample_rate`), and can listen to it, record it again or remove it. It goes to
  `<review folder>/<key>.wav`, never into the registry, and marks the line wrong. It is a working
  file for the scripts (for example to make a new take in the same voice), never part of the
  game.
- "Може, раніше було правильно?" opens the line's "Попередні версії запису": a stand-in made
  again goes over its old file, and each earlier one can be heard and brought back there.
- After the last line: "Усі фрази з таким голосом перевірено." The next line to check is the next
  in the table (in the chosen version, whatever the list's search or filter), round the end, that
  is not checked or was made again. A held 1 marks one line, not a run of them.
- The list says "Перевірено N з M, залишилось K" (right or wrong, of the lines playing a stand-in,
  and how many still wait for the ear), how many are wrong, and has a filter: all, not checked,
  wrong, made again, right, with counts; a row's mark shows its state. The row's check block says
  the same count under its question and, while lines wait, "Перевіряти картками", so the cards are
  a press away from any line. The table's home says how far the check is and has
  "Перевіряти картками" and "Перевіряти далі" (Go on checking).
- **Cards** ("Перевіряти картками", the address `<game>/<table>/~cards`), made for a phone: the
  lines that wait for a check, one card at a time in table order, each with its text, its notes
  and its take, which plays as the card opens (the press that opened the cards primes the
  player, so a phone plays it too; a page opened by its address says to press "Слухати" when the
  browser holds the take back). A swipe right marks the line right and the next card comes; a
  swipe left opens a sheet from the bottom with "Що не так?" and "Як треба: ваш зразок", as in the
  row: "Зберегти й далі" (or Esc, the cross, the backdrop) marks the line wrong and moves on,
  "Скасувати" keeps the card as it was and drops a note typed in the sheet. While a sample is
  recorded the sheet stays open; once a sample is saved (which marks the line wrong) "Скасувати"
  is off. A card goes back to its
  place after a short or slow swipe; it leans the way it is moved, with "Правильно" or
  "Неправильно" showing on it, and counts after a third of its width or a flick. The buttons
  under the card ("Неправильно", "Правильно") and the keys (→ or 1, ← or 2, Space or K to
  listen, Backspace) do the same; "Повернути" brings back the card marked last, with its mark, to
  be swiped again. Above the card: checked of all, how many are left, right and wrong, and
  "Цього разу: N", the cards marked on this visit. When none is left: "Усе перевірено!". On a wide
  screen the list stays beside the cards and follows the card on top. The files and waveforms of
  the cards on either side (the next one and the one "Повернути" brings back) are fetched while
  the card on top plays, so a swipe never waits for the network. The next card comes in where the
  last one was: a card flying off is clipped at the stage just past the screen's edge, because a
  phone's browser that sees the page grow sideways resets the scroll to the top. On a phone the marks waiting above the cards take
  one line (the list says why they wait), and the end's buttons stand one under the other, centred,
  at one width.
- Marks and notes are kept on the device and sent together (`src/app/core/reviews.ts`), so the
  check of a whole table is a handful of commits on the edit branch, not one per line (a check of 851 lines would otherwise make 851 commits, each starting a CI run
  and about six GitHub API calls). A mark shows at once and waits in the browser's storage under the person's
  email, so a reload or a closed tab loses nothing; a line marked back to what the server has
  waits for nothing. "Не надіслано позначок: N" with "Надіслати" shows above the cards, in the
  list's check line and in the row's check, and "Зберегти все" in the head counts and sends the
  marks too (first, one item per table). They also go by themselves when 50 lines wait (then at
  every 50 more), before a sample is saved, and before signing out. Each table's marks are one
  commit (`content(<collection>): check of the stand-in for <n> lines: <n> ok, <n> wrong`, the
  lines' keys in its body; a sample is still its own commit, `reference take for <key>`), so the
  check arrives as part of the editor's pull request, where the scripts read it. A send that fails
  keeps the marks, with a toast; a line marked again while its mark was being sent (even back to
  what it was) keeps the newer one for the next send, and a line whose row is gone from the table
  is dropped. A line the API will not take (a note too long) is dropped alone and said in a toast,
  so it never holds back the others. Every change of the kept marks is made on top of what the
  device has at that moment, and a `storage` event brings another tab's marks in, so two tabs of
  the editor keep each other's marks. A check file the page cannot read (a script wrote a bad quote) leaves the
  table open: its lines are recorded and edited as ever, the check block says what is wrong with
  the file, and marks are refused until it is fixed. A sample still being recorded when the line
  closes is saved for that line. The browser asks before closing the tab while marks wait to be
  sent or are being sent, or a note is typed but not saved.

On the page the row reads in the order a check of takes needs: the text to read in large type,
right under it the line's recording (a big "Слухати" beside the waveform; a press on the waveform
plays from there, and a finger held on it and moved picks the point first, with the time over it,
playing from where it is let go) when the registry has one, then the notes, Record, Stop, Record again, Upload a
file (wav, ogg, mp3, m4a/mp4, webm and whatever else the browser decodes). Recording uses
MediaRecorder (webm/opus, or audio/mp4 on iOS Safari) with a live level meter and a timer, up to
60 s. A note says the recording becomes part of the game and the speaker's written consent is
needed before the first one. Before anything is sent, `src/ui/audio.js` (tested in Node):

1. decodes the take (`decodeAudioData`) and mixes it to mono, removing any DC offset;
2. trims silence at both ends: 10 ms frames above a threshold that adapts to the noise floor,
   sound only when it lasts 40 ms (so the clicks of the buttons do not count), 150 ms of pad kept;
3. resamples to `sample_rate` (windowed sinc, nothing above the new Nyquist folds back);
4. normalises loudness to -16 dB on the spoken part (an RMS approximation of LUFS with BS.1770
   gating, no K-weighting), capped so the peak stays at or under -1 dBFS and the gain under +30 dB;
5. writes 16-bit PCM mono WAV, which Godot plays natively (a game may convert to Ogg later).

The person sees the length, the waveform and a hint when the take was very quiet or clipped, can
listen, record again or save. Save sends the WAV to `PUT .../recordings/:key`; the Worker checks it
is 16-bit PCM mono at `sample_rate`, writes it with the `asset` rules (`<folder>/<key>.wav`, the
line's file in `folder` replaced and the registry entry set in the same commit) and commits
`content(<collection>): recording for <key>`. 30 s at 24 kHz is about 1.4 MB, well within 5 MB.

Optional keys: per collection `"title"` (default: the ID), `"label"` (column shown in the list of
rows, default: `key`), `"format"` (`csv` or `json`, default from the file extension), `"add":
false` and `"delete": false` (both default true) to hide those buttons and make the API refuse
them with 403, for tables whose rows the code numbers itself, like voice lines. Adding rows also
needs an `id` field on the `key` column. Per field `"hint"`: a short text shown under the input.

The game, each collection and each field may have `"i18n"`: their names in other languages, for
the page when it speaks one, `{"en": {"title": "...", "hint": "..."}}`; both keys are optional, and
what is missing shows as written. A recording field with no `"title"` is "Запис", "Recording" in
English. For example, English for every name and hint:

```json
{"column": "id", "title": "Код", "type": "id", "hint": "Латиницею, без пробілів: flag, wheat",
 "i18n": {"en": {"title": "ID", "hint": "In Latin letters, no spaces: flag, wheat"}}}
```

### Versions

A game whose content grows release by release (say, a first store version for ages 3-5, then
6-8, then 9-12) can list `"versions"`, in order, and mark what comes in which. The page then has a
filter, "Показати", over the game's tables and beside each table's search, with "Усе" and one entry
per version, by the name the game gives it; choosing one hides the tables, rows and fields of the
versions after it, so a voice actor or a reviewer sees only what the chosen version needs. It is
not in the menu: it changes what the lists show, so it sits by them and stands out in the accent
while it hides anything, with a line saying nothing is deleted. Nothing is removed or written: the
filter is a view, kept per game on the device (`ce.version.<game>`), and a list counts only its rows
("Записано 0 з 300", "Рядків: 300, ще 368 сховано фільтром «Показати»"). Each version carries the
ones before it.

```json
"versions": [
  {"id": "1", "title": "Версія 1: 3–5 років", "hint": "...", "i18n": {"en": {"title": "Version 1: ages 3-5"}}},
  {"id": "2", "title": "Версія 2: 6–8 років"}
],
"collections": [
  {"id": "riddles", "version": "2", ...},
  {"id": "voice", "row_versions": [
    {"column": "id", "match": "^voice_riddle_", "version": "2"},
    {"column": "where", "match": "6\\s*[-–]\\s*8", "version": "2"}
  ], "fields": [{"column": "extra", "type": "text", "version": "2"}, ...]}
]
```

- A collection's `"version"`: the version the table first comes in; without one, the first.
- A field's `"version"`: the field first comes in that version and is hidden before it.
- A collection's `"row_versions"`: rules, the first whose `match` (a JavaScript regular expression,
  `u` flag) finds something in the row's `column` gives the row its version; a row no rule matches
  has the table's version. Rules read the table's own columns, so the game's files need no new one.
- Every version named must be listed in `"versions"`, and every pattern must compile: the Worker
  refuses the schema otherwise. A game without `"versions"` has no filter.

Columns not listed in `fields` are kept as they are. Tables are CSV with a header row, LF line
endings, quotes only where needed; the editor keeps row order, columns and the final newline, and
an unchanged row keeps its exact text even when it is quoted in another style. A JSON collection
(`"format": "json"`) is an object of rows keyed by ID; it is edited in place, so other rows keep
their bytes.

A strings table in Godot's layout may hold plural forms (Godot 4.6, `tr_n()`): a `?plural`
column, whose text on a row starts a message with plural forms, and below it rows with no key
for the next forms. The editor lists each form as a row of its own, keyed by its message and its
number (`SPARKS`, `SPARKS#2`, `SPARKS#3`), so each one opens and saves alone. A form is not added
or deleted alone, and deleting a message deletes its forms with it. A `?pluralrule` row and the
`?plural` and `?context` columns are plain cells to the editor, never languages: it reads only the
columns `fields` names. Rows are found by their key alone, so two rows with one key and different
`?context` are not edited here.

## API

All calls need the token Access adds (`Cf-Access-Jwt-Assertion`, see
[Sign-in](#sign-in-cloudflare-access)); without one the Worker can confirm, they are 401. Writes
(`POST`, `PUT`, `DELETE`) also need `X-Requested-With: XMLHttpRequest`, else 403: the page sends
it on every call, and another site's page or form cannot without a CORS preflight the API never
allows, so the Access cookie alone never makes a change. Errors are `{"error": "<message>"}` with 400, 401, 403, 404, 409, 413, 415, 422 or 502: in
Ukrainian when the request's `Accept-Language` starts with `uk`, else in English. A field named in
a message is named in that language too.

| Call | Does |
| --- | --- |
| `GET /api/me` | `{name, email, games, publish?}`: the IDs of the games the person may reach (`EDITORS`), and `publish: true` only for a person who may publish |
| `GET /api/games/:game` | `{game, title, i18n?, collections: [{id, title, i18n?, recording?}], ref, edits}`; `i18n` is the schema's names in other languages; `recording: true` marks a collection with a recording field; `ref` is the commit reads come from now (the page compares it with a table read earlier to see that someone saved since); `edits` is `{branch, exists, pending, pr: {number, url} \| null}`, `branch` the game's own edit branch |
| `GET /api/games/:game/changes` | The [changes waiting for approval](#changes-waiting-for-approval): `{base, head, edits, collections: [{id, title, i18n?, rows: [{key, kind, label, authors, date, fields}]}], other, more, publish?}`. `kind` is `added`, `changed` or `deleted`; each of `fields` is `{column, title, i18n?, type, before, after, files?, takes?}` (cell text on each side, null where the row does not exist; `files` the file on each side for an asset or a recording, read at `base` and `head`; `takes` a recording's state on each side). `other`: changed files no listed row accounts for; `more`: not everything is listed; `publish` (`ready`, `waiting`, `conflict`) only for a person who may publish |
| `POST .../collections/:id/rows/:key/revert` | Body `{ref, head?}`: the `base` of the list (409 for any other commit, or when nothing waits) and its `head` (409 when this very row was saved again after the list was read: the person has not seen that save). Puts the row back as it was then, in one commit: its cells, its take, and a picture or sound its own save brought; a row added since is removed, a row deleted since comes back where it stood. Answers `{row \| null, ref, changed, edits}` |
| `POST /api/games/:game/publish` | Body `{head}`, the `head` of the list the person looked at. Squash-merges the game's pull request, the one merge every repository allows: one commit with the pull request's title, whose message lists each save with its author. 403 unless the person's `EDITORS` entry has `"publish": true`; 409 when someone saved since, when nothing waits, or when GitHub's rules for the base branch are not met yet (checks running or failed, a conflict). Answers `{published: true, ref, edits}` |
| `GET /api/games/:game/collections/:id` | `{collection, ref, source, columns, rows: [{key, values}], registries, reviews?, reviews_error?, edits}`: the schema with resolved select options, the commit read, asset ID to path for each registry, and, where the stand-ins are checked, each line's check by key (with `reviews_error`, in the page's language, and no marks when the check file cannot be read) |
| `PUT .../collections/:id/rows/:key` | Body `{values, original?}`; writes the changed `fields` only. Answers `{row, ref, changed, edits, parent?}`; `parent`, in every write's answer when something was written, is the commit the save stands on: not the one the page read its table at (nor one of its own saves) means someone else saved in between |
| `POST .../collections/:id/rows` | Body `{values}` with the `id` field; 201 |
| `DELETE .../collections/:id/rows/:key` | Deletes the row |
| `PUT .../collections/:id/assets/:column/:assetId?ext=png&row=<key>` | Body: the file. Answers `{asset: {id, path}, row, ref, changed, edits}` |
| `PUT .../collections/:id/recordings/:key` | Body: 16-bit PCM mono WAV at the field's `sample_rate` (else 422). Answers `{asset: {id, path}, ref, changed, edits}` |
| `GET .../collections/:id/rows/:key/history` | `{made, versions: [{ref, date, author, values}], more}`: who made the row as it is (`{ref, date, author}` or null), then up to 8 earlier versions with the editable columns as they were, none equal to now; `date` and `author` are null for the oldest state read |
| `POST .../collections/:id/rows/:key/restore` | Body `{ref}`, a commit from the history. Writes the row's editable columns as they were at `ref`. Answers `{row, ref, changed, edits}`; `changed` is false when the row is already so |
| `GET .../collections/:id/recordings/:key/history` | `{now: {path, state, made}, versions: [{ref, date, author, path, state}], more}`; `state` is `recorded`, `stand_in` or `missing`, `path` the file at `ref` (null for none) |
| `POST .../collections/:id/recordings/:key/restore` | Body `{ref}`. Points the line at its file as it was at `ref` (the same blob), or at none. Answers `{asset: {id, path \| null}, ref, changed, edits}` |
| `PUT .../collections/:id/reviews/:key` | The [check of a stand-in](#check-of-the-stand-ins): body `{verdict?, note?}`, `verdict` one of `""`, `ok`, `wrong`, `note` up to 2000 characters. 404 when the table has no check or no such row. Answers `{key, review: {verdict, note, reference, reply} \| null, ref, changed, edits}` |
| `PUT .../collections/:id/reviews` | Marks of many lines in one commit: body `{lines: {<key>: {verdict?, note?}}}`, each as above, up to 200 lines (413 beyond; 400 when empty or not an object; 404 for a table with no check). Answers `{reviews: {<key>: review \| null}, missing: [<key>], refused: {<key>: reason}, ref, changed, edits}`: `missing` names the lines whose rows are gone and `refused` the lines it will not take (a bad ID, an unknown mark, a note too long), with the reason in the page's language; both are left out and the others written |
| `PUT .../collections/:id/reviews/:key/reference` | Body: the person's sample, a WAV as for a recording. Writes `<review folder>/<key>.wav`, names it in the check and marks the line wrong. Answers as above |
| `DELETE .../collections/:id/reviews/:key/reference` | Removes the sample and its name in the check. Answers as above |
| `GET /api/games/:game/file?path=<path>&ref=<commit>` | Raw bytes for previews, only inside an asset or recording field's folder or listed in their registries; `path` is a game path, as the registries give it |

An unknown path is 404 and a known path with another method (HEAD included) is 405, both before
the sign-in is checked. On every `/api/games/:game` call, an unknown game and a game the person
may not reach (`EDITORS`) answer the same 404 ("There is no such game."), checked after the
sign-in and the page's header and before anything else of the request is read or GitHub is asked,
so the answer never tells that the game exists. API answers are JSON or media with `no-store`, `nosniff` and a CSP that
forbids everything (`default-src 'none'; frame-ancestors 'none'; sandbox`), so a browser never
runs them as a page.

The page and its files are static assets with the headers from `editor/public/_headers` (the
Angular build copies it next to the page; `worker/test/page-headers.test.ts` checks it):
`no-cache` with the ETag Cloudflare adds, so a deploy shows at once; a CSP that allows scripts,
styles and requests from the page's own origin only (no inline code, nothing from outside),
pictures and sounds also as `blob:` and `data:`, and `base-uri 'self'` for the page's
`<base href="/">`; `Permissions-Policy` allows the microphone for the page itself and nothing
else; no framing, no referrer, `noindex`.

### Code

The API is TypeScript (strict) on [Hono](https://hono.dev), in `editor/worker/`:

| File | Holds |
| --- | --- |
| `src/index.ts` | The Worker entry: `/api/*` goes to the app, anything else to the static page (`ASSETS`). |
| `src/app.ts` | The Hono app: the routes, the sign-in check before each handler, the check that the person may reach the route's game, 404 and 405, and `onError`, which turns errors into messages in the language the page asked for. `createApp(fetch?)` takes the fetch that reaches GitHub and Access's public keys (tests pass in-memory ones); `handleApi(request, env, fetch?)` answers one request. |
| `src/handlers.ts`, `src/handlers/` | One function per call in the table above, a file per part of the API: `games.ts` (reading), `rows.ts`, `uploads.ts`, `history.ts`, `changes.ts` (the list, putting one back, publishing) and `reviews.ts`; `shared.ts` opens a game for a request. `handlers.ts` names them all for `app.ts`. |
| `src/auth.ts` | The Access token check, the people (`EDITORS`: names and the games each one reaches) and the settings (`GAMES`, with each game's `root` checked). |
| `src/collections.ts` | The game's editor schema and the rows of CSV and JSON tables. |
| `src/csv.ts`, `src/jsontext.ts` | CSV and JSON text edited in place, so untouched bytes stay. |
| `src/assets.ts` | Upload checks (types, SVG safety, WAV format) and the asset registry. |
| `src/changes.ts` | The changes waiting for approval: the rows that differ between the game and the edit branch, their files on both sides, and who saved them (from the commits' subjects). |
| `src/edits.ts`, `src/github.ts` | The edit branch, its pull request and the small GitHub client (raw files, the git data API, a file's blob SHA and the commits that touched a path; with a game's `root` in front of every file path, and a path with a `..` part refused). |
| `src/history.ts` | Earlier versions: which commits touched a row or a take, equal states folded, a take's identity across commits. |
| `src/review.ts` | The check of the stand-ins: its CSV read and edited in place, and the marks the page may send. |
| `test/*.test.ts` | Vitest in Node; `test/fake-github.ts` is the in-memory GitHub, `test/fake-access.ts` the in-memory Access (a team key that signs tokens), `test/wav.ts` makes WAV files like the page. |
| `dev.ts` | The local server, run by Node as it is. |

Imports name the `.ts` file, so Node 24 runs `dev.ts` without a build (it strips
the types; `erasableSyntaxOnly` in `worker/tsconfig.json` keeps the code within what it can
strip), and wrangler bundles `src/index.ts` for Cloudflare.

### Running locally

`npm run dev` in `editor/` starts the API on http://localhost:8787 (`worker/dev.ts`) and the
Angular dev server on http://localhost:4200, which sends `/api` to the API (`proxy.conf.json`). The
API works on an in-memory copy of a game folder (default `examples/demo-game` in this repository, or
`npm run dev -- --game <folder>`) and prints the page's link; every request is
signed in as `--email` (default `dev@localhost.test`, named "Dev"); edits vanish when it stops. `--root <folder>` serves a game kept in a folder of its repository, as
`root` in `GAMES` does (`--root editions/a`: the schema is `editions/a/content/editor.json`); a
folder with editions and no `--root` says which ones it has. `--schema <file>` uses another
`editor.json` in memory, to try a field without touching the game (no schema at all: every CSV
under the root becomes edit-only); `--port` moves the API. `--editors '<json>'` replaces
`EDITORS`, to try a person limited to some games together with `--email` (limited to a game the
local server does not serve, they see the empty state), or one who may publish
(`--editors '{"dev@localhost.test": {"name": "Dev", "publish": true}}'`: "Опублікувати в гру" then
merges into the in-memory game). A request with the header `X-Dev-Email: <email>` is signed in as
that person instead (only this local server reads it), to try two people saving into one game
with `curl`. `node worker/dev.ts` alone starts only the API.

### Tests

`npm test` in `editor/` runs the page's tests (`ng test`), then `npm run test:worker`: the
Worker's type check (`tsc -p worker`, with the Workers types) and its Vitest tests
(`worker/vitest.config.ts`). The CSV round trip and the registry tests also read the real files of
`examples/demo-game` (or of the game folder `CONTENT_GAME` points at). CI runs `npm run format:check`, `npm test`
and `npm run build` on Node 24 when a change touches `editor/` or `.github/`; any other change
skips the editor's jobs as a whole, since GitHub bills every job as at least a minute.

## Deploy

`npm run deploy` in `editor/` builds the page (`ng build`) and deploys with the wrangler pinned in
`package-lock.json`; CI does the same from `main` (`.github/workflows/ci.yml`) after a push that
touches `editor/` or `.github/`, or one that follows a commit whose deploy failed. Wrangler bundles
the Worker and uploads the page from `dist/content-editor/browser` as static assets.

- `wrangler.toml` sets the name `content-editor`, the `[assets]` block (the page, binding
  `ASSETS`, index.html for the page's own routes, the Worker first only for `/api/*`),
  `send_metrics = false`, and `GAMES = "{}"`, so the real values must come with the deploy:
  `npm run deploy -- --var 'GAMES:<json>' --var 'AUTHOR_EMAIL:<email>' --var
  'ACCESS_TEAM_DOMAIN:<team domain>' --var 'ACCESS_AUD:<AUD tag>'`. CI takes them from the
  repository variables `EDITOR_GAMES`, `EDITOR_AUTHOR_EMAIL`, `EDITOR_ACCESS_TEAM_DOMAIN` and
  `EDITOR_ACCESS_AUD`, and stops with an error when either Access one is missing, so the live
  editor stays as it was.
- A variable reaches the Worker only with a deploy. To change `GAMES` (a game moving into an
  edition folder gets its `root`): `gh variable set EDITOR_GAMES -R <owner>/<repo> --body
  '<json>'`, then deploy again, since CI deploys only after a push to `main` that touches `editor/`
  or `.github/`: re-run the "Deploy the editor" job of the newest run on `main` (`gh run rerun
  <run id> --job <job id>`) and check that wrangler's list of bindings in its log shows the new
  `GAMES`, or `npm run deploy` with the `--var` values above.
- Secrets, once: `npx wrangler secret put GITHUB_TOKEN` and, for names and the games of people
  limited to some, `npx wrangler secret put EDITORS` (or `PUT
  .../workers/scripts/content-editor/secrets` with `{"name", "text", "type": "secret_text"}`). A
  secret takes effect at once and stays across deploys. New person: [Sign-in](#sign-in-cloudflare-access).
- Another game: one more entry of `GAMES` (then deploy again, as above), its reviewers limited to
  it in `EDITORS` before they are invited. A game whose people must not share the Access
  list, or whose repository the token must not reach, gets a deployment of its own instead: the
  same code with its own Worker name, its subdomain,
  an Access application on that subdomain and the Worker's `workers.dev` address with its own
  email policy, and its own `GAMES`, `ACCESS_AUD`, `EDITORS` and a `GITHUB_TOKEN` that reaches its
  repository. The team domain is the same for all of them. CI deploys the first one; another needs
  its own deploy step with its own variables.
- Custom domain: in the dashboard, Workers > content-editor > Settings > Domains & Routes > Add
  custom domain, or `routes = [{ pattern = "content.example.com", custom_domain = true }]` in
  `wrangler.toml` (CI adds it from the `EDITOR_DOMAIN` variable). The domain must be on Cloudflare.
