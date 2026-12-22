class_name ContentUpdater
extends Node
## Looks for a newer content pack and downloads it (docs/format.md, client rules). Asks only for
## public files and sends nothing about the player. Any failure leaves the device as it was.
## A downloaded pack is staged: it becomes active at the next start, or when the game calls
## `ContentStore.apply_staged()` at a moment no screen is using the data.

## A newer pack passed its checks; `files` bodies of `bytes` in all are to download (0 when the
## device already has every one). `manifest.critical_for(store.version())` tells whether it
## carries a fix the game should wait longer for.
signal found(manifest: ContentManifest, files: int, bytes: int)
## How far the download of a found pack is: after each body, and every PROGRESS_SECONDS while
## bodies download (`bytes_done` then counts the bytes of bodies still arriving).
signal progress(files_done: int, files_total: int, bytes_done: int, bytes_total: int)
signal finished(outcome: String)
## Inside a download: one of its workers has stopped.
signal worker_stopped

const UPDATED := "updated"
const CURRENT := "current"
const OFFLINE := "offline"
const REJECTED := "rejected"
## A request whose bytes have not grown for this long is given up (ContentPool). There is no limit
## on a whole request: several share a slow line, so a big body may take long while it keeps
## coming.
const STALL_SECONDS := ContentPool.STALL_SECONDS
## The largest file a pack may list; a bigger one rejects the pack before anything downloads.
const MAX_BYTES := 20 * 1024 * 1024
## The largest manifest or signature.
const MAX_MANIFEST_BYTES := 1024 * 1024
## A body may arrive gzipped, and the limit is on the bytes on the wire: a tiny gzipped file can be
## a few bytes longer than the file. The size and hash check after the download stays exact.
## Measured on Cloudflare Pages (2026-11-01, a game's 178 files): SVG and JSON come gzipped (the
## largest SVG, 55,069 bytes, as 9,936), CSV and tiny files come as they are; the whole pack is
## 379,402 bytes on the wire for 1,053,164 bytes of files. So gzip stays on.
const GZIP_SLACK := 64 * 1024
## Bodies downloaded at once, each over its own kept-open connection (ContentPool), so a
## connection's handshake happens once, not once a file. Measured 2026-11-01 against Cloudflare
## Pages, 160 files of 7.2 MB at 60 frames a second on a desktop: one HTTPRequest per file, four
## at once, 3.4 to 3.7 s; kept-open connections, four 0.8 to 0.9 s, six 0.6 s.
const PARALLEL := ContentPool.CONNECTIONS
const PROGRESS_SECONDS := 0.1

var store: ContentStore
var base_url: String
## PEM of the publisher's public key; with it empty, `require_signature` must be false.
var public_key_pem := ""
var require_signature := true
## Optional (url: String) -> PackedByteArray, empty on failure; tests use it instead of HTTP.
var fetch := Callable()
var parallel := PARALLEL
var stall_seconds := STALL_SECONDS

var _running := false
## The bodies still to download, by game path, while a pack downloads.
var _queue: Array[String] = []
var _manifest: ContentManifest
var _failure := ""
var _workers := 0
var _files_done := 0
var _files_total := 0
var _bytes_saved := 0
var _bytes_total := 0
## Kept-open connections to the host, made by the first download of a run and closed at its end.
var _pool: ContentPool
var _since_report := 0.0


func _ready() -> void:
	# A paused game must not stop a download or its progress (the pool's stall timer runs too).
	process_mode = Node.PROCESS_MODE_ALWAYS
	set_process(false)


## True from `run()` until `finished`.
func is_running() -> bool:
	return _running


## One check: UPDATED (a pack is staged), CURRENT, OFFLINE or REJECTED. A call while a check runs
## waits for that check and returns its outcome.
func run() -> String:
	if _running:
		var outcome_of_running: String = await finished
		return outcome_of_running
	_running = true
	var outcome := await _check()
	_running = false
	set_process(false)
	if _pool != null:
		_pool.close()
	finished.emit(outcome)
	return outcome


func _check() -> String:
	_manifest = null
	var folder := "%s/%s/schema-%d/" % [base_url.trim_suffix("/"), store.game, store.schema]
	var data := await _download(folder + "manifest.json", MAX_MANIFEST_BYTES)
	if data.is_empty():
		return OFFLINE
	var manifest := ContentManifest.parse(data)
	var outcome := await _judge(manifest, folder)
	if outcome.is_empty():
		outcome = await _download_files(manifest)
	return outcome


## REJECTED or CURRENT when the manifest is not one to take, else "".
func _judge(manifest: ContentManifest, folder: String) -> String:
	if manifest == null or not manifest.matches(store.game, store.schema):
		return REJECTED
	if manifest.version <= maxi(store.version(), store.staged_version()):
		return CURRENT
	for path: String in manifest.files:
		if int(manifest.files[path]["size"]) > MAX_BYTES:
			return REJECTED
	if require_signature:
		var signature := await _download(folder + "manifest.json.sig", MAX_MANIFEST_BYTES)
		# Nothing came: a lost connection, not a forged pack.
		if signature.is_empty():
			return OFFLINE
		var text := signature.get_string_from_utf8()
		if not ContentManifest.signature_ok(manifest.bytes, text, public_key_pem):
			return REJECTED
	return ""


## Downloads the bodies the device lacks, `parallel` at a time, checks each, and stages the
## pack. The first failure stops the requests still on the way; every body that arrived whole
## is checked and saved, so the next try fetches only the rest.
func _download_files(manifest: ContentManifest) -> String:
	_manifest = manifest
	_queue.clear()
	_failure = ""
	_files_done = 0
	_bytes_saved = 0
	_bytes_total = 0
	for path: String in manifest.files:
		if not store.has_body(path, manifest.files[path]):
			_queue.append(path)
			_bytes_total += int(manifest.files[path]["size"])
	_files_total = _queue.size()
	# The store keeps the bodies of a pack on the way, should the game apply another meanwhile
	# or the download fail, until the pack is staged.
	store.begin_download(manifest)
	found.emit(manifest, _files_total, _bytes_total)
	_report()
	set_process(true)
	_workers = mini(maxi(parallel, 1), _queue.size())
	for i in _workers:
		_work()
	while _workers > 0:
		await worker_stopped
	if not _failure.is_empty():
		return _failure
	store.stage(manifest)
	return UPDATED


func _work() -> void:
	var files_url := "%s/%s/files/" % [base_url.trim_suffix("/"), store.game]
	while not _queue.is_empty() and _failure.is_empty():
		var path: String = _queue.pop_front()
		var entry: Dictionary = _manifest.files[path]
		var size := int(entry["size"])
		var body := await _download(
			files_url + ContentManifest.blob_name(path, entry["sha256"]), size + GZIP_SLACK)
		if body.is_empty() and size > 0:
			_fail(OFFLINE)
			break
		var sha := ContentManifest.sha256(body).hex_encode()
		if body.size() != size or sha != entry["sha256"]:
			_fail(REJECTED)
			break
		store.save_blob(path, sha, body)
		_files_done += 1
		_bytes_saved += size
		_report()
	_workers -= 1
	worker_stopped.emit()


## The first failure decides the outcome and stops the requests still on the way, so the
## outcome comes at once rather than after bodies that would be thrown away.
func _fail(outcome: String) -> void:
	if not _failure.is_empty():
		return
	_failure = outcome
	if _pool != null:
		_pool.cancel()


func _process(delta: float) -> void:
	_since_report += delta
	var arriving := _pool.arriving() if _pool != null else 0
	if _since_report >= PROGRESS_SECONDS and _manifest != null and arriving > 0:
		_report()


func _report() -> void:
	_since_report = 0.0
	var arriving := _pool.arriving() if _pool != null else 0
	var done := mini(_bytes_saved + arriving, _bytes_total)
	progress.emit(_files_done, _files_total, done, _bytes_total)


## The body at `url`, empty on any failure. `limit` is the most bytes it may have on the wire: a
## body's own size and GZIP_SLACK, so a wrong host cannot fill the memory.
func _download(url: String, limit: int) -> PackedByteArray:
	if fetch.is_valid():
		return await fetch.call(url)
	var pool := _pool_for(url)
	return await pool.fetch(ContentPool.path_of(url), limit)


## The pool for `url`'s host: the one of this run, or a new one.
func _pool_for(url: String) -> ContentPool:
	var wanted := ContentPool.for_url(url)
	# By what the URL names, not by its text: "https://host:443/" and "HTTPS://Host/" are one host.
	if _pool != null and wanted.origin() == _pool.origin():
		wanted.free()
		return _pool
	if _pool != null:
		_pool.close()
		_pool.queue_free()
	_pool = wanted
	_pool.name = "Pool"
	_pool.connections = parallel
	_pool.stall_seconds = stall_seconds
	add_child(_pool)
	return _pool
