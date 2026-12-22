extends GdUnitTestSuite
## ContentPool against a real HTTP server on localhost (ContentTestServer): many files over a few
## kept-open connections, gzip and chunked replies, a host that hangs up between requests, and
## every way a request fails (a code other than 200, too many bytes, no answer, no host).

var _server: ContentTestServer


func before_test() -> void:
	_server = auto_free(ContentTestServer.new())
	add_child(_server)


func _pool(connections: int = 3) -> ContentPool:
	var pool: ContentPool = auto_free(ContentPool.for_url(_server.url()))
	pool.connections = connections
	add_child(pool)
	return pool


func _files(count: int) -> Dictionary:
	var files := {}
	for i in count:
		files["/files/f%02d.txt" % i] = ("file %d " % i).repeat(50 + i * 20).to_utf8_buffer()
	return files


## Fetches every file at once and returns the bodies by path.
func _fetch_all(pool: ContentPool, paths: Array, limit: int = 1 << 20) -> Dictionary:
	var bodies := {}
	for path: String in paths:
		var fetch_one := func() -> void: bodies[path] = await pool.fetch(path, limit)
		fetch_one.call()
	while bodies.size() < paths.size():
		await get_tree().process_frame
	return bodies


func test_the_pool_is_made_from_a_url() -> void:
	var pool: ContentPool = auto_free(ContentPool.for_url("https://content.example.org"))
	assert_str(pool.scheme).is_equal("https")
	assert_str(pool.host).is_equal("content.example.org")
	assert_int(pool.port).is_equal(443)
	assert_str(pool.origin()).is_equal("https://content.example.org")
	var local: ContentPool = auto_free(ContentPool.for_url("http://127.0.0.1:8123/game/"))
	assert_str(local.origin()).is_equal("http://127.0.0.1:8123")
	var written: ContentPool = auto_free(ContentPool.for_url("HTTPS://Content.Example.org:443/x"))
	assert_str(written.origin()).is_equal(pool.origin())
	assert_str(ContentPool.path_of("HTTPS://Content.Example.org:443/a/b.csv")).is_equal("/a/b.csv")


func test_many_files_come_over_a_few_kept_open_connections() -> void:
	_server.files = _files(20)
	var pool := _pool(3)
	var bodies := await _fetch_all(pool, _server.files.keys())
	for path: String in _server.files:
		assert_bool(bodies[path] == _server.files[path]).override_failure_message(path).is_true()
	# One handshake a connection, not one a file.
	assert_int(pool.opened).is_equal(3)
	assert_int(_server.accepted).is_equal(3)
	assert_int(_server.answered).is_equal(20)


func test_gzipped_and_chunked_bodies_come_unpacked_and_whole() -> void:
	_server.files = _files(4)
	_server.gzipped.assign(["/files/f00.txt", "/files/f01.txt"])
	_server.chunked = true
	var bodies := await _fetch_all(_pool(2), _server.files.keys())
	for path: String in _server.files:
		assert_bool(bodies[path] == _server.files[path]).override_failure_message(path).is_true()


func test_a_host_that_hangs_up_between_requests_is_reached_again() -> void:
	_server.files = _files(6)
	_server.hang_up = true
	var pool := _pool(1)
	var bodies := await _fetch_all(pool, _server.files.keys())
	for path: String in _server.files:
		assert_bool(bodies[path] == _server.files[path]).override_failure_message(path).is_true()
	assert_int(_server.accepted).is_equal(6)


func test_a_missing_file_or_one_too_big_comes_empty_and_the_rest_still_come() -> void:
	_server.files = _files(3)
	var big: PackedByteArray = _server.files["/files/f02.txt"]
	var pool := _pool(1)
	assert_bool((await pool.fetch("/files/none.txt", 1000)).is_empty()).is_true()
	assert_bool((await pool.fetch("/files/f02.txt", big.size() - 1)).is_empty()).is_true()
	# A gzipped body is held to the limit once unpacked too.
	_server.gzipped.assign(["/files/f02.txt"])
	assert_bool((await pool.fetch("/files/f02.txt", big.size() - 1)).is_empty()).is_true()
	assert_bool(await pool.fetch("/files/f00.txt", 1000) == _server.files["/files/f00.txt"]) \
		.is_true()


func test_a_request_with_no_answer_is_given_up() -> void:
	_server.files = _files(2)
	_server.silent.assign(["/files/f00.txt"])
	var pool := _pool(2)
	pool.stall_seconds = 0.5
	# The timer is the engine's clock, so a paused game cannot stop it.
	assert_int(pool.process_mode).is_equal(Node.PROCESS_MODE_ALWAYS)
	var start := Time.get_ticks_msec()
	var bodies := await _fetch_all(pool, ["/files/f00.txt", "/files/f01.txt"])
	assert_bool(bodies["/files/f00.txt"].is_empty()).is_true()
	assert_bool(bodies["/files/f01.txt"] == _server.files["/files/f01.txt"]).is_true()
	assert_int(Time.get_ticks_msec() - start).is_between(450, 3000)


func test_cancel_ends_every_request_waiting_or_on_the_way() -> void:
	_server.files = _files(5)
	_server.silent.assign(_server.files.keys())
	var pool := _pool(2)
	var bodies := {}
	for path: String in _server.files:
		var fetch_one := func() -> void: bodies[path] = await pool.fetch(path, 1 << 20)
		fetch_one.call()
	await get_tree().process_frame
	pool.cancel()
	assert_int(bodies.size()).is_equal(5)
	for path: String in bodies:
		assert_bool(bodies[path].is_empty()).is_true()
	assert_int(pool.arriving()).is_equal(0)


## No server on the port: a refused connection may never say so (Windows keeps it connecting), so
## the stall timer ends it like any other silence.
func test_a_host_that_is_not_there_is_given_up() -> void:
	var pool: ContentPool = auto_free(ContentPool.for_url("http://127.0.0.1:1"))
	pool.stall_seconds = 0.5
	add_child(pool)
	var start := Time.get_ticks_msec()
	assert_bool((await pool.fetch("/files/f00.txt", 1000)).is_empty()).is_true()
	assert_int(Time.get_ticks_msec() - start).is_less(3000)
