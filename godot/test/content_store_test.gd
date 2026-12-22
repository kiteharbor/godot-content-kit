extends GdUnitTestSuite
## ContentStore: promotion at start, falling back to the build, and cleaning up.

var _root: String
## The game's build root, which a game with editions sets before its tests (docs/adopting.md, step
## 8): each test here starts from the root and gives the game its own back after.
var _game_root: String
var _game_bases: PackedStringArray


func before_test() -> void:
	_root = "user://test_content_store_%d" % randi()
	_game_root = ContentStore.build_root
	_game_bases = ContentStore.base_roots
	ContentStore.build_root = "res://"
	ContentStore.base_roots = PackedStringArray()


func after_test() -> void:
	ContentStore.current = null
	ContentStore.build_root = _game_root
	ContentStore.base_roots = _game_bases
	_remove(_root)


func _remove(folder: String) -> void:
	for sub in DirAccess.get_directories_at(folder):
		_remove(folder.path_join(sub))
	for file in DirAccess.get_files_at(folder):
		DirAccess.remove_absolute(folder.path_join(file))
	DirAccess.remove_absolute(folder)


func _store(bundled := 50) -> ContentStore:
	var store := ContentStore.new("demo", 1, bundled, _root)
	store.open()
	return store


## Saves the pack's bodies (all, or none) and stages it, as the updater would.
func _stage(pack: ContentTestPack, with_bodies := true) -> void:
	var store := _store()
	var manifest := ContentManifest.parse(pack.manifest_bytes())
	if with_bodies:
		for path: String in pack.files:
			store.save_blob(path, manifest.files[path]["sha256"], pack.files[path])
	store.stage(manifest)


func _pack(version: int, text: String) -> ContentTestPack:
	var pack := ContentTestPack.new()
	pack.version = version
	pack.files = {"data/facts.csv": text.to_utf8_buffer()}
	return pack


func test_without_a_pack_every_path_is_the_bundled_one() -> void:
	assert_str(ContentStore.resolve("res://data/facts.csv")).is_equal("res://data/facts.csv")
	# A bare game path is the build's file too, not one beside the game's folder.
	assert_str(ContentStore.resolve("data/facts.csv")).is_equal("res://data/facts.csv")
	ContentStore.current = _store()
	assert_str(ContentStore.resolve("res://data/facts.csv")).is_equal("res://data/facts.csv")
	assert_int(ContentStore.current.version()).is_equal(50)


func test_a_complete_staged_pack_becomes_active_at_the_next_start() -> void:
	_stage(_pack(100, "id\nnew\n"))
	var store := _store()
	ContentStore.current = store
	var file := ContentStore.resolve("res://data/facts.csv")
	assert_str(file).starts_with(_root)
	assert_str(FileAccess.get_file_as_string(file)).is_equal("id\nnew\n")
	assert_str(ContentStore.resolve("res://data/other.csv")).is_equal("res://data/other.csv")
	assert_int(store.version()).is_equal(100)
	assert_int(store.staged_version()).is_equal(0)


func test_an_incomplete_staged_pack_is_dropped() -> void:
	_stage(_pack(100, "id\nnew\n"), false)
	var store := _store()
	assert_int(store.version()).is_equal(50)
	assert_bool(store.is_overridden("data/facts.csv")).is_false()


func test_a_build_newer_than_the_pack_wins() -> void:
	_stage(_pack(100, "id\nnew\n"))
	_store()
	var updated_app := _store(200)
	assert_int(updated_app.version()).is_equal(200)
	assert_bool(updated_app.is_overridden("data/facts.csv")).is_false()


func test_an_older_staged_pack_never_replaces_a_newer_active_one() -> void:
	_stage(_pack(100, "id\nnew\n"))
	_store()
	_stage(_pack(90, "id\nold\n"))
	var store := _store()
	assert_int(store.version()).is_equal(100)
	assert_str(FileAccess.get_file_as_string(store.file_for("data/facts.csv"))).is_equal(
		"id\nnew\n")


func test_bodies_no_pack_needs_are_deleted() -> void:
	_stage(_pack(100, "id\nfirst\n"))
	_store()
	_stage(_pack(110, "id\nsecond\n"))
	_store()
	var blobs := DirAccess.get_files_at(_root.path_join(ContentStore.BLOBS))
	assert_int(blobs.size()).is_equal(1)


func test_a_staged_pack_can_be_applied_while_the_game_runs() -> void:
	var store := _store()
	assert_bool(store.has_staged()).is_false()
	assert_bool(store.apply_staged()).is_false()
	assert_object(store.active_manifest()).is_null()
	_stage(_pack(100, "id\nnew\n"))
	assert_bool(store.has_staged()).is_true()
	assert_bool(store.apply_staged()).is_true()
	assert_int(store.version()).is_equal(100)
	assert_int(store.active_manifest().version).is_equal(100)
	assert_str(FileAccess.get_file_as_string(store.file_for("data/facts.csv"))).is_equal(
		"id\nnew\n")
	assert_bool(store.has_staged()).is_false()
	assert_int(store.staged_version()).is_equal(0)
	assert_bool(store.apply_staged()).is_false()


func test_applying_keeps_only_the_bodies_the_new_pack_needs() -> void:
	_stage(_pack(100, "id\nfirst\n"))
	var store := _store()
	_stage(_pack(110, "id\nsecond\n"))
	assert_bool(store.apply_staged()).is_true()
	var blobs := DirAccess.get_files_at(_root.path_join(ContentStore.BLOBS))
	assert_int(blobs.size()).is_equal(1)
	assert_str(FileAccess.get_file_as_string(store.file_for("data/facts.csv"))).is_equal(
		"id\nsecond\n")


func test_an_incomplete_or_older_staged_pack_is_not_applied() -> void:
	_stage(_pack(100, "id\nnew\n"))
	var store := _store()
	_stage(_pack(120, "id\nlater\n"), false)
	assert_bool(store.has_staged()).is_false()
	assert_bool(store.apply_staged()).is_false()
	_stage(_pack(90, "id\nold\n"))
	assert_bool(store.apply_staged()).is_false()
	assert_int(store.version()).is_equal(100)


func test_an_edition_folder_holds_the_bundled_copies() -> void:
	ContentStore.build_root = "res://editions/a/"
	assert_str(ContentStore.bundled("res://data/facts.csv")).is_equal(
		"res://editions/a/data/facts.csv")
	assert_str(ContentStore.bundled("data/facts.csv")).is_equal("res://editions/a/data/facts.csv")
	assert_str(ContentStore.bundled("res://editions/a/data/facts.csv")).is_equal(
		"res://editions/a/data/facts.csv")
	var elsewhere_paths: Array[String] = [
		"res://test/fixtures/facts.csv", "user://facts.csv", "res://screens/a.tscn"]
	for elsewhere in elsewhere_paths:
		assert_str(ContentStore.bundled(elsewhere)).is_equal(elsewhere)
		assert_str(ContentStore.resolve(elsewhere)).is_equal(elsewhere)
	assert_str(ContentStore.resolve("res://data/facts.csv")).is_equal(
		"res://editions/a/data/facts.csv")
	ContentStore.current = _store()
	assert_str(ContentStore.resolve("res://data/facts.csv")).is_equal(
		"res://editions/a/data/facts.csv")
	assert_bool(ContentStore.current.is_overridden("res://data/facts.csv")).is_false()


func test_an_edition_borrows_a_file_it_lacks_from_its_base() -> void:
	var own := _root.path_join("editions/b/")
	var base := _root.path_join("editions/a/")
	_write(base.path_join("data/facts.csv"), "id\nbase\n")
	_write(base.path_join("data/other.csv"), "id\nbase\n")
	_write(own.path_join("data/other.csv"), "id\nown\n")
	ContentStore.build_root = own
	ContentStore.base_roots = PackedStringArray([base])
	assert_str(ContentStore.bundled("res://data/facts.csv")).is_equal(
		base.path_join("data/facts.csv"))
	assert_str(ContentStore.bundled("data/other.csv")).is_equal(own.path_join("data/other.csv"))
	assert_str(ContentStore.bundled("res://data/neither.csv")).is_equal(
		own.path_join("data/neither.csv"))
	assert_str(ContentStore.bundled("res://screens/a.tscn")).is_equal("res://screens/a.tscn")
	ContentStore.base_roots = PackedStringArray()
	assert_str(ContentStore.bundled("res://data/facts.csv")).is_equal(
		own.path_join("data/facts.csv"))


func test_a_game_without_a_host_gets_its_store_and_no_updater() -> void:
	var config := _root.path_join("content.json")
	_write(config, JSON.stringify({"game": "demo", "schema": 1, "base_url": ""}))
	var updater := ContentKit.start(config, _root.path_join("no_stamp.json"), _root)
	assert_object(updater).is_null()
	assert_object(ContentStore.current).is_not_null()
	assert_str(ContentStore.current.game).is_equal("demo")


func _write(path: String, text: String) -> void:
	DirAccess.make_dir_recursive_absolute(path.get_base_dir())
	var file := FileAccess.open(path, FileAccess.WRITE)
	file.store_string(text)
	file.close()


func test_a_pack_replaces_a_file_of_an_edition_by_its_game_path() -> void:
	ContentStore.build_root = "res://editions/a/"
	_stage(_pack(100, "id\nnew\n"))
	var store := _store()
	ContentStore.current = store
	var file := ContentStore.resolve("res://data/facts.csv")
	assert_str(file).starts_with(_root)
	assert_str(FileAccess.get_file_as_string(file)).is_equal("id\nnew\n")
	assert_bool(store.is_overridden("res://data/facts.csv")).is_true()
	assert_str(ContentStore.resolve("res://data/other.csv")).is_equal(
		"res://editions/a/data/other.csv")


func test_a_file_the_build_has_with_the_same_hash_is_read_from_the_edition_folder() -> void:
	ContentStore.build_root = "res://editions/a/"
	var pack := _pack(100, "id\nsame\n")
	_stage(pack)
	var store := _store()
	var manifest := ContentManifest.parse(pack.manifest_bytes())
	store.bundled_files = {"data/facts.csv": manifest.files["data/facts.csv"]["sha256"]}
	assert_str(store.file_for("res://data/facts.csv")).is_equal("res://editions/a/data/facts.csv")
	assert_bool(store.is_overridden("res://data/facts.csv")).is_false()
