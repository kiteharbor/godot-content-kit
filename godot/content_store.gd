class_name ContentStore
extends RefCounted
## The content packs on this device (docs/format.md). At start `open` makes a fully downloaded
## staged pack the active one, and `apply_staged` does the same while the game runs; `resolve`
## then maps a game path to its cached replacement, and every other path to the bundled file. The
## game sets `current`; with no store, or no active pack, everything comes from the build.

const ACTIVE := "active.json"
const STAGED := "staged.json"
## The manifest of a pack whose download began and is not staged yet.
const DOWNLOADING := "downloading.json"
const BLOBS := "blobs"

## The store the game uses; null means bundled content only.
static var current: ContentStore
## The folder that holds the build's copy of the game's files: "res://" for a project with one
## game, "res://editions/<id>/" for a project that holds several editions of a game, each with its
## files under its own folder. A game path ("res://data/a.csv", the pack's key "data/a.csv") stays
## the same everywhere; only its bundled copy lives under this folder. Set it before `start`.
static var build_root := "res://"
## The top folders of the game's own files, the ones that live under `build_root`. Any other path
## (a test's fixture, a scene, "user://") is read where it is.
static var edition_folders := PackedStringArray(["content", "data", "assets"])
## Folders searched after `build_root`, in order, for a game file the edition's folder does not
## have: a new edition borrows its base edition's files ("res://editions/a/") until it has its
## own. Empty by default and in a release, which carries only its own edition's files.
static var base_roots := PackedStringArray()

var game: String
var schema: int
## The version of the content inside the build; a pack must be newer to be used.
var bundled_version: int
## Folder of this game's cache, "user://content/<game>" by default.
var root: String
## Game path to the SHA-256 of the same file inside the build. A pack's file with the same hash
## is neither downloaded nor read from the cache: the build's imported copy serves it.
var bundled_files := {}
var _active: ContentManifest


func _init(game_id: String, schema_number: int, bundled: int, folder := "") -> void:
	game = game_id
	schema = schema_number
	bundled_version = bundled
	root = folder if not folder.is_empty() else "user://content/%s" % game_id


## The file to read for `path` ("res://data/a.csv" or "data/a.csv"): the cached body when the
## active pack lists it, else the build's copy (`bundled`).
static func resolve(path: String) -> String:
	return bundled(path) if current == null else current.file_for(path)


## The build's copy of the game path `path`: `path` itself while `build_root` is "res://", else the
## same path under `build_root` ("res://data/a.csv" is "res://editions/a/data/a.csv"), or under
## the first of `base_roots` that has it when the edition's folder does not. A path already under
## `build_root`, or outside `edition_folders`, is returned as it is.
static func bundled(path: String) -> String:
	if build_root == "res://" or path.begins_with(build_root):
		return path
	var game := ContentManifest.game_path(path)
	if game.contains("://") or not game.get_slice("/", 0) in edition_folders:
		return path
	var own := build_root.path_join(game)
	if base_roots.is_empty() or _in_build(own):
		return own
	for base in base_roots:
		var borrowed := base.path_join(game)
		if _in_build(borrowed):
			return borrowed
	return own


## True when the build has the file `path`: an imported resource or a plain file.
static func _in_build(path: String) -> bool:
	return ResourceLoader.exists(path) or FileAccess.file_exists(path)


## Promotes a complete, newer staged pack, drops a pack the build has outgrown, and deletes
## file bodies no pack needs any more. Call once at start, before the game reads its data.
func open() -> void:
	DirAccess.make_dir_recursive_absolute(root.path_join(BLOBS))
	_active = _read(ACTIVE)
	if _active != null and (_active.version <= bundled_version or not is_complete(_active)):
		_active = null
		DirAccess.remove_absolute(root.path_join(ACTIVE))
	_promote()
	# A staged pack that was not promoted is older or incomplete: nothing will take it.
	DirAccess.remove_absolute(root.path_join(STAGED))
	if downloading_version() <= version():
		DirAccess.remove_absolute(root.path_join(DOWNLOADING))
	_collect_garbage()


## Makes a complete staged pack that is newer than the active one active now, as `open` does at
## start, and deletes the bodies only the old pack needed. Call it only while no screen is using
## the data (client rule 4): what the game has already read stays as it was, so the game reads
## again what it keeps. True when the active pack changed.
func apply_staged() -> bool:
	if not _promote():
		return false
	_collect_garbage()
	return true


## True when a downloaded pack waits that `apply_staged` would make active.
func has_staged() -> bool:
	var staged := _read(STAGED)
	return staged != null and staged.version > version() and is_complete(staged)


func file_for(path: String) -> String:
	if _active == null:
		return bundled(path)
	var key := ContentManifest.game_path(path)
	var entry: Variant = _active.files.get(key)
	if entry == null or bundled_files.get(key) == (entry as Dictionary)["sha256"]:
		return bundled(path)
	return blob_path(key, (entry as Dictionary)["sha256"])


func is_overridden(path: String) -> bool:
	return file_for(path) != bundled(path)


## The content version in use: the active pack's, else the build's.
func version() -> int:
	return _active.version if _active != null else bundled_version


## The version of a downloaded pack waiting to become active, or 0.
func staged_version() -> int:
	var staged := _read(STAGED)
	return staged.version if staged != null else 0


func blob_path(path: String, sha: String) -> String:
	return root.path_join(BLOBS).path_join(ContentManifest.blob_name(path, sha))


## True when the file is in the build with the same hash, or its body is in the cache.
func has_body(path: String, entry: Dictionary) -> bool:
	return bundled_files.get(path) == entry["sha256"] or has_blob(path, entry)


func has_blob(path: String, entry: Dictionary) -> bool:
	var file := blob_path(path, entry["sha256"])
	return FileAccess.file_exists(file) and FileAccess.get_size(file) == int(entry["size"])


func save_blob(path: String, sha: String, data: PackedByteArray) -> void:
	var target := blob_path(path, sha)
	var temporary := target + ".part"
	var file := FileAccess.open(temporary, FileAccess.WRITE)
	file.store_buffer(data)
	file.close()
	DirAccess.rename_absolute(temporary, target)


## Keeps a downloaded manifest until `open` or `apply_staged` makes it active. Its file bodies
## must already be saved.
func stage(manifest: ContentManifest) -> void:
	_write_atomic(STAGED, manifest.bytes)
	if downloading_version() <= manifest.version:
		DirAccess.remove_absolute(root.path_join(DOWNLOADING))


## Notes the manifest of a pack whose bodies start to download (ContentUpdater). Until the pack
## is staged, or a newer one is in use, cleaning up keeps its bodies: applying another pack
## meanwhile, or a failed download and a restart, deletes nothing the download saved, and the
## next try fetches only the rest.
func begin_download(manifest: ContentManifest) -> void:
	_write_atomic(DOWNLOADING, manifest.bytes)


## The version of a pack whose download began and is not staged, or 0.
func downloading_version() -> int:
	var pending := _read(DOWNLOADING)
	return pending.version if pending != null else 0


func is_complete(manifest: ContentManifest) -> bool:
	for path: String in manifest.files:
		if not has_body(path, manifest.files[path]):
			return false
	return true


## The active pack's manifest, or null while the build's content is in use.
func active_manifest() -> ContentManifest:
	return _active


func _promote() -> bool:
	var staged := _read(STAGED)
	if staged == null or staged.version <= version() or not is_complete(staged):
		return false
	_write_atomic(ACTIVE, staged.bytes)
	_active = staged
	DirAccess.remove_absolute(root.path_join(STAGED))
	return true


func _read(file_name: String) -> ContentManifest:
	var path := root.path_join(file_name)
	if not FileAccess.file_exists(path):
		return null
	var manifest := ContentManifest.parse(FileAccess.get_file_as_bytes(path))
	return manifest if manifest != null and manifest.matches(game, schema) else null


func _write_atomic(file_name: String, data: PackedByteArray) -> void:
	var target := root.path_join(file_name)
	var file := FileAccess.open(target + ".part", FileAccess.WRITE)
	file.store_buffer(data)
	file.close()
	DirAccess.rename_absolute(target + ".part", target)


func _collect_garbage() -> void:
	var keep := {}
	for manifest: ContentManifest in [_active, _read(STAGED), _read(DOWNLOADING)]:
		if manifest == null:
			continue
		for path: String in manifest.files:
			keep[blob_path(path, manifest.files[path]["sha256"]).get_file()] = true
	var blobs := root.path_join(BLOBS)
	for file in DirAccess.get_files_at(blobs):
		if not keep.has(file):
			DirAccess.remove_absolute(blobs.path_join(file))
