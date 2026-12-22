extends GdUnitTestSuite
## ContentUpdater against an in-memory site: every outcome, that only new bodies download, several
## at once, and what it tells about the download.

const BASE := "https://content.test"

var _root: String
var _site := {}
var _asked: Array[String] = []
var _in_flight := 0
var _most_in_flight := 0
## The game's build root, which a game with editions sets before its tests (docs/adopting.md, step
## 8): each test here starts from the root and gives the game its own back after.
var _game_root: String


func before_test() -> void:
	_root = "user://test_content_updater_%d" % randi()
	_site = {}
	_asked.clear()
	_in_flight = 0
	_most_in_flight = 0
	_game_root = ContentStore.build_root
	ContentStore.build_root = "res://"


func after_test() -> void:
	ContentStore.build_root = _game_root
	for folder: String in [_root.path_join(ContentStore.BLOBS), _root]:
		for file in DirAccess.get_files_at(folder):
			DirAccess.remove_absolute(folder.path_join(file))
		DirAccess.remove_absolute(folder)


func _fetch(url: String) -> PackedByteArray:
	_asked.append(url)
	return _site.get(url, PackedByteArray())


## A fetch that takes two frames, as a network does, counting the requests open at once.
func _slow_fetch(url: String) -> PackedByteArray:
	_asked.append(url)
	_in_flight += 1
	_most_in_flight = maxi(_most_in_flight, _in_flight)
	await get_tree().process_frame
	await get_tree().process_frame
	_in_flight -= 1
	return _site.get(url, PackedByteArray())


func _many(count: int) -> ContentTestPack:
	var pack := ContentTestPack.new()
	pack.version = 100
	for i in count:
		pack.files["data/f%02d.csv" % i] = ("id\n%d\n" % i).to_utf8_buffer()
	return pack


func _updater(pack: ContentTestPack = null) -> ContentUpdater:
	var store := ContentStore.new("demo", 1, 50, _root)
	store.open()
	var updater: ContentUpdater = auto_free(ContentUpdater.new())
	updater.store = store
	updater.base_url = BASE
	updater.fetch = _fetch
	updater.require_signature = pack != null and pack.key != null
	if updater.require_signature:
		updater.public_key_pem = pack.public_pem()
	return updater


func _pack(version := 100) -> ContentTestPack:
	var pack := ContentTestPack.new()
	pack.version = version
	pack.files = {
		"data/facts.csv": "id\nflag\n".to_utf8_buffer(),
		"assets/a.svg": "<svg/>".to_utf8_buffer(),
	}
	return pack


func test_offline_changes_nothing() -> void:
	assert_str(await _updater().run()).is_equal(ContentUpdater.OFFLINE)


func test_a_newer_pack_is_downloaded_and_staged() -> void:
	var pack := _pack()
	_site = pack.site(BASE)
	var updater := _updater()
	assert_str(await updater.run()).is_equal(ContentUpdater.UPDATED)
	assert_int(updater.store.staged_version()).is_equal(100)
	var next_start := ContentStore.new("demo", 1, 50, _root)
	next_start.open()
	assert_int(next_start.version()).is_equal(100)


func test_a_pack_not_newer_than_the_build_is_current() -> void:
	_site = _pack(50).site(BASE)
	assert_str(await _updater().run()).is_equal(ContentUpdater.CURRENT)


func test_only_missing_bodies_are_downloaded() -> void:
	_site = _pack(100).site(BASE)
	await _updater().run()
	var second := _pack(110)
	second.files["data/facts.csv"] = "id\nflag\nmap\n".to_utf8_buffer()
	_site = second.site(BASE)
	_asked.clear()
	assert_str(await _updater().run()).is_equal(ContentUpdater.UPDATED)
	var bodies := _asked.filter(func(url: String) -> bool: return url.contains("/files/"))
	assert_int(bodies.size()).is_equal(1)


func test_a_body_with_the_wrong_hash_rejects_the_pack() -> void:
	var pack := _pack()
	_site = pack.site(BASE)
	for url: String in _site:
		if url.ends_with(".svg"):
			_site[url] = "<svg>bad</svg>".to_utf8_buffer()
	var updater := _updater()
	assert_str(await updater.run()).is_equal(ContentUpdater.REJECTED)
	assert_int(updater.store.staged_version()).is_equal(0)


func test_a_signed_pack_needs_the_right_signature() -> void:
	var pack := _pack()
	pack.make_key()
	_site = pack.site(BASE)
	assert_str(await _updater(pack).run()).is_equal(ContentUpdater.UPDATED)

	var unsigned := _pack(110)
	unsigned.make_key()
	_site = unsigned.site(BASE)
	_site.erase("%s/demo/schema-1/manifest.json.sig" % BASE)
	assert_str(await _updater(pack).run()).is_equal(ContentUpdater.OFFLINE)

	var forged := _pack(120)
	forged.make_key()
	_site = forged.site(BASE)
	assert_str(await _updater(pack).run()).is_equal(ContentUpdater.REJECTED)


func test_another_game_or_schema_is_rejected() -> void:
	var pack := _pack()
	pack.schema = 2
	_site = pack.site(BASE)
	_site["%s/demo/schema-1/manifest.json" % BASE] = pack.manifest_bytes()
	assert_str(await _updater().run()).is_equal(ContentUpdater.REJECTED)


func test_files_the_build_already_has_are_not_downloaded() -> void:
	var pack := _pack()
	_site = pack.site(BASE)
	var updater := _updater()
	var facts: PackedByteArray = pack.files["data/facts.csv"]
	updater.store.bundled_files = {"data/facts.csv": ContentManifest.sha256(facts).hex_encode()}
	assert_str(await updater.run()).is_equal(ContentUpdater.UPDATED)
	var bodies := _asked.filter(func(url: String) -> bool: return url.contains("/files/"))
	assert_int(bodies.size()).is_equal(1)
	var next_start := ContentStore.new("demo", 1, 50, _root)
	next_start.bundled_files = updater.store.bundled_files
	next_start.open()
	assert_str(next_start.file_for("data/facts.csv")).is_equal("res://data/facts.csv")
	assert_bool(next_start.is_overridden("assets/a.svg")).is_true()


func test_bodies_download_several_at_once_and_progress_is_told() -> void:
	var pack := _many(10)
	_site = pack.site(BASE)
	var total := 0
	for path: String in pack.files:
		total += (pack.files[path] as PackedByteArray).size()
	var updater := _updater()
	updater.fetch = _slow_fetch
	updater.parallel = 3
	var found: Array[Array] = []
	var steps: Array[Array] = []
	updater.found.connect(func(manifest: ContentManifest, files: int, bytes: int) -> void:
		found.append([manifest.version, manifest.critical_since, files, bytes]))
	updater.progress.connect(func(done: int, count: int, bytes_done: int, bytes_total: int) -> void:
		steps.append([done, count, bytes_done, bytes_total]))
	assert_str(await updater.run()).is_equal(ContentUpdater.UPDATED)
	assert_array(found).is_equal([[100, 0, 10, total]])
	assert_int(_most_in_flight).is_equal(3)
	assert_int(steps.size()).is_equal(11)
	assert_array(steps.front()).is_equal([0, 10, 0, total])
	assert_array(steps.back()).is_equal([10, 10, total, total])
	for i in steps.size():
		assert_int(steps[i][0]).is_equal(i)
	assert_int(updater.store.staged_version()).is_equal(100)
	assert_bool(updater.store.has_staged()).is_true()


func test_a_failed_body_stops_the_others_but_keeps_what_arrived() -> void:
	var pack := _many(10)
	_site = pack.site(BASE)
	var lost: PackedByteArray = pack.files["data/f04.csv"]
	for url: String in _site.keys():
		if url.contains("/files/") and _site[url] == lost:
			_site.erase(url)
	var updater := _updater()
	updater.fetch = _slow_fetch
	updater.parallel = 2
	assert_str(await updater.run()).is_equal(ContentUpdater.OFFLINE)
	var bodies := _asked.filter(func(url: String) -> bool: return url.contains("/files/"))
	assert_int(bodies.size()).is_less(10)
	assert_int(updater.store.staged_version()).is_equal(0)
	assert_bool(updater.is_running()).is_false()
	# Every body that arrived whole was saved, also the one on the way when f04 failed, so the
	# next try fetches only the rest.
	var manifest := ContentManifest.parse(pack.manifest_bytes())
	var saved := 0
	for path: String in manifest.files:
		var entry: Dictionary = manifest.files[path]
		var url := "%s/demo/files/%s" % [BASE, ContentManifest.blob_name(path, entry["sha256"])]
		if url in bodies and _site.has(url):
			assert_bool(updater.store.has_blob(path, entry)).override_failure_message(
				"%s arrived but was not saved" % path).is_true()
			saved += 1
	assert_int(saved).is_equal(bodies.size() - 1)
	_asked.clear()
	_site = pack.site(BASE)
	assert_str(await updater.run()).is_equal(ContentUpdater.UPDATED)
	var again := _asked.filter(func(url: String) -> bool: return url.contains("/files/"))
	assert_int(again.size()).is_equal(10 - saved)


func test_a_run_during_a_run_waits_for_it() -> void:
	_site = _pack().site(BASE)
	var updater := _updater()
	updater.fetch = _slow_fetch
	updater.run()
	assert_bool(updater.is_running()).is_true()
	var outcome: String = await updater.run()
	assert_str(outcome).is_equal(ContentUpdater.UPDATED)
	assert_bool(updater.is_running()).is_false()
	var manifests := _asked.filter(func(url: String) -> bool: return url.ends_with("manifest.json"))
	assert_int(manifests.size()).is_equal(1)


## Rewrites the site's manifest with `key` set to `value` (unsigned sites only).
func _manifest_with(key: String, value: Variant) -> void:
	var url := "%s/demo/schema-1/manifest.json" % BASE
	var raw: Dictionary = JSON.parse_string((_site[url] as PackedByteArray).get_string_from_utf8())
	raw[key] = value
	_site[url] = JSON.stringify(raw).to_utf8_buffer()


func test_a_pack_carrying_a_critical_fix_says_so_when_found() -> void:
	_site = _pack().site(BASE)
	# The fix came with version 80, a pack this device (at the build's 50) never got.
	_manifest_with("critical_since", 80)
	var updater := _updater()
	var critical: Array[bool] = []
	updater.found.connect(func(manifest: ContentManifest, _files: int, _bytes: int) -> void:
		critical.append(manifest.critical_for(updater.store.version())))
	assert_str(await updater.run()).is_equal(ContentUpdater.UPDATED)
	assert_array(critical).is_equal([true])


func test_a_file_too_big_rejects_the_pack_before_any_download() -> void:
	_site = _pack().site(BASE)
	var url := "%s/demo/schema-1/manifest.json" % BASE
	var raw: Dictionary = JSON.parse_string((_site[url] as PackedByteArray).get_string_from_utf8())
	raw["files"]["assets/a.svg"]["size"] = ContentUpdater.MAX_BYTES + 1
	_site[url] = JSON.stringify(raw).to_utf8_buffer()
	assert_str(await _updater().run()).is_equal(ContentUpdater.REJECTED)
	var bodies := _asked.filter(func(asked: String) -> bool: return asked.contains("/files/"))
	assert_array(bodies).is_empty()


func test_a_pack_comes_over_http_on_a_few_kept_open_connections() -> void:
	var pack := _many(12)
	var server: ContentTestServer = auto_free(ContentTestServer.new())
	add_child(server)
	var site := pack.site(BASE)
	for url: String in site:
		server.files[url.trim_prefix(BASE)] = site[url]
	server.gzipped.assign(server.files.keys().filter(
		func(path: String) -> bool: return path.ends_with(".csv")))
	var updater := _updater()
	updater.base_url = server.url()
	updater.fetch = Callable()
	updater.parallel = 3
	add_child(updater)
	var told: Array[int] = []
	updater.progress.connect(
		func(_files_done: int, _files_total: int, bytes_done: int, _bytes_total: int) -> void:
			told.append(bytes_done))
	assert_str(await updater.run()).is_equal(ContentUpdater.UPDATED)
	assert_bool(updater.store.apply_staged()).is_true()
	assert_int(updater.store.version()).is_equal(100)
	# The manifest and twelve bodies over three connections, each opened once.
	assert_int(server.answered).is_equal(13)
	assert_int(server.accepted).is_equal(3)
	var total := 0
	for path: String in pack.files:
		total += (pack.files[path] as PackedByteArray).size()
	assert_int(told.back()).is_equal(total)


func test_a_download_on_the_way_keeps_its_bodies_when_another_pack_is_applied() -> void:
	_site = _many(3).site(BASE)
	var updater := _updater()
	updater.fetch = _slow_fetch
	updater.parallel = 1
	updater.run()
	# Once the first body is saved, a smaller pack is applied in the middle of the download.
	while _asked.size() < 3:
		await get_tree().process_frame
	var older := ContentTestPack.new()
	older.version = 60
	older.files = {"data/other.csv": "id\nx\n".to_utf8_buffer()}
	var manifest := ContentManifest.parse(older.manifest_bytes())
	updater.store.save_blob(
		"data/other.csv", manifest.files["data/other.csv"]["sha256"], older.files["data/other.csv"])
	updater.store.stage(manifest)
	assert_bool(updater.store.apply_staged()).is_true()
	var outcome: String = await updater.finished
	assert_str(outcome).is_equal(ContentUpdater.UPDATED)
	assert_bool(updater.store.apply_staged()).is_true()
	assert_int(updater.store.version()).is_equal(100)
	assert_int(updater.store.downloading_version()).is_equal(0)


func test_a_failed_download_keeps_its_bodies_for_the_next_start() -> void:
	var pack := _many(4)
	_site = pack.site(BASE)
	var lost: PackedByteArray = pack.files["data/f03.csv"]
	for url: String in _site.keys():
		if url.contains("/files/") and _site[url] == lost:
			_site.erase(url)
	var updater := _updater()
	updater.parallel = 1
	assert_str(await updater.run()).is_equal(ContentUpdater.OFFLINE)
	assert_int(updater.store.downloading_version()).is_equal(100)
	# The app closes and starts again: the bodies that came are still there.
	var next_start := ContentStore.new("demo", 1, 50, _root)
	next_start.open()
	var manifest := ContentManifest.parse(pack.manifest_bytes())
	for path: String in ["data/f00.csv", "data/f01.csv", "data/f02.csv"]:
		assert_bool(next_start.has_blob(path, manifest.files[path])).is_true()
	# A newer build that carries newer content drops the old download.
	var newer_build := ContentStore.new("demo", 1, 200, _root)
	newer_build.open()
	assert_int(newer_build.downloading_version()).is_equal(0)
	assert_array(DirAccess.get_files_at(_root.path_join(ContentStore.BLOBS))).is_empty()
