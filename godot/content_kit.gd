class_name ContentKit
extends RefCounted
## The one call a game makes at start. Reads the game's `content/content.json` and the build
## stamp, opens the store, makes it `ContentStore.current`, and returns an updater the game adds
## to the tree and runs when it suits it (after the first screen is up, for example). A project
## with several editions sets `ContentStore.build_root` first; both files are then read from the
## edition's folder. A game with no `base_url` yet (a new edition before its content host) gets
## its store, so it reads the build's files, and no updater: null, as with no config.

const CONFIG := "res://content/content.json"
## Written by the publisher's `stamp` command into the build copy; absent in the editor.
const STAMP := "res://content/content_build.json"


static func start(config_path := CONFIG, stamp_path := STAMP, folder := "") -> ContentUpdater:
	var config := _json(ContentStore.bundled(config_path))
	if config.is_empty():
		push_error("No content config at %s" % config_path)
		return null
	var stamp := _json(ContentStore.bundled(stamp_path))
	var store := ContentStore.new(
		config["game"], int(config["schema"]), int(stamp.get("version", 0)), folder)
	store.bundled_files = stamp.get("files", {})
	store.open()
	ContentStore.current = store
	if str(config.get("base_url", "")).is_empty():
		return null
	var updater := ContentUpdater.new()
	updater.name = "ContentUpdater"
	updater.store = store
	updater.base_url = config.get("base_url", "")
	updater.public_key_pem = config.get("public_key", "")
	# A release build never takes an unsigned pack.
	updater.require_signature = not updater.public_key_pem.is_empty() or not OS.is_debug_build()
	return updater


static func _json(path: String) -> Dictionary:
	if not ResourceLoader.exists(path):
		return {}
	var resource := load(path) as JSON
	return resource.data if resource != null and resource.data is Dictionary else {}
