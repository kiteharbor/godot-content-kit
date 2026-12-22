// The API's handlers (see docs/editor.md); app.ts routes to them after checking the email sign-in
// and that the person may reach the game. Everyone signed in may edit every game in GAMES that
// their EDITORS entry allows (all, unless it lists some). Reads come from the game's edit branch
// while it holds pending edits, else from the base branch. Writes go through commitEdit: one commit
// per save, one pull request per game. Only a person whose EDITORS entry says so may publish. File
// paths here and in the answers are the game's, as editor.json and
// the registries name them; with a root in GAMES the GitHub client reads and writes them under it.
//
// One file per part of the API, in handlers/: shared.ts opens a game for a request, the others
// hold the handlers.

export { type ApiContext, DEFAULT_AUTHOR_EMAIL, type Handler } from "./handlers/shared.ts";
export { gameInfo, getCollection, getFile, me } from "./handlers/games.ts";
export { addRow, deleteRow, updateRow } from "./handlers/rows.ts";
export { uploadAsset, uploadRecording } from "./handlers/uploads.ts";
export { recordingHistory, restoreRecording, restoreRow, rowHistory } from "./handlers/history.ts";
export { getChanges, publish, revertRow } from "./handlers/changes.ts";
export { deleteReference, updateReview, updateReviews, uploadReference } from "./handlers/reviews.ts";
