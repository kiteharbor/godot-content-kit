class_name ContentPool
extends Node
## Fetches files from one host over a few kept-open HTTP/1.1 connections, each fetching one file
## after another. A new connection per file costs a TLS handshake each time, and on a phone that
## took longer than the bytes: 160 small files needed 3.6 s on a desktop and more than 10 s on a
## tablet on fast Wi-Fi with one HTTPRequest per file. Here the handshake happens once per
## connection. Polled on the main thread in `_process`, several steps a frame, so nothing runs on
## other threads. Asks only for the paths it is given and sends nothing about the player.

## Connections to the host at once.
const CONNECTIONS := 6
## A request whose bytes have not grown for this long is given up (connecting counts too). There
## is no limit on a whole request: several share a slow line, so a big body may take long while
## it keeps coming.
const STALL_SECONDS := 15.0
## Steps of one connection in one frame at most: enough to send a request and read a small reply
## that has come, never so many that a frame waits on the network.
const STEPS_PER_FRAME := 8

## "https" or "http" (tests serve on localhost without TLS).
var scheme := "https"
var host := ""
var port := 443
var connections := CONNECTIONS
var stall_seconds := STALL_SECONDS
## Connections opened so far (each one a handshake): for tests and measurements.
var opened := 0

var _queue: Array[Job] = []
var _links: Array[Link] = []


## One file asked for. `finished` comes once, with `body` empty on any failure.
class Job:
	extends RefCounted
	signal finished
	var path := ""
	## The most bytes the reply may have on the wire, and the body once unpacked.
	var limit := 0
	var body := PackedByteArray()
	var done := false
	## Bytes of the reply read so far.
	var bytes := 0
	## A reply on a kept-open connection that the host had closed meanwhile is asked for again,
	## once, on a new connection.
	var retried := false


## One connection and the file it is fetching.
class Link:
	extends RefCounted
	var client := HTTPClient.new()
	var job: Job
	var asked := false
	## The reply's headers are read (its code, size and encoding).
	var headed := false
	var gzip := false
	var closes := false
	## The reply's chunks as they came. An Array, since a packed array reached through an object's
	## property is a copy: appending to it would be lost.
	var parts: Array[PackedByteArray] = []
	## Engine milliseconds when the job last moved (assigned, connected, or bytes came).
	var moved := 0


func _ready() -> void:
	# A paused game must not stop the stall timer, or a dead connection would never be given up.
	process_mode = Node.PROCESS_MODE_ALWAYS
	set_process(false)


## The pool for the origin of `url` ("https://host[:port]"). The scheme and the host are read in
## any case.
static func for_url(url: String) -> ContentPool:
	var pool := ContentPool.new()
	var after := url.find("://")
	if after >= 0 and url.left(after).to_lower() == "http":
		pool.scheme = "http"
		pool.port = 80
	var rest := url if after < 0 else url.substr(after + 3)
	var authority := rest.get_slice("/", 0)
	pool.host = authority.get_slice(":", 0).to_lower()
	if authority.contains(":"):
		pool.port = int(authority.get_slice(":", 1))
	return pool


## What `url` asks its host for: "/folder/file", whatever the way its host is written.
static func path_of(url: String) -> String:
	var after := url.find("://")
	var rest := url if after < 0 else url.substr(after + 3)
	var slash := rest.find("/")
	return "/" if slash < 0 else rest.substr(slash)


## "https://host[:port]": two URLs with one origin share a pool.
func origin() -> String:
	var default_port := 443 if scheme == "https" else 80
	return "%s://%s%s" % [scheme, host, "" if port == default_port else ":%d" % port]


## The body at `path` ("/folder/file"), empty on any failure: no connection, a reply other than
## 200, more than `limit` bytes, or no byte for `stall_seconds`. Bodies sent gzipped are unpacked.
func fetch(path: String, limit: int) -> PackedByteArray:
	var job := Job.new()
	job.path = path
	job.limit = limit
	_queue.append(job)
	set_process(true)
	_assign()
	if not job.done:
		await job.finished
	return job.body


## The bytes of the replies on the way, read so far.
func arriving() -> int:
	var bytes := 0
	for link in _links:
		if link.job != null:
			bytes += link.job.bytes
	return bytes


## Ends every request, waiting or on the way, with an empty body, and closes the connections.
func cancel() -> void:
	var jobs: Array[Job] = _queue.duplicate()
	_queue.clear()
	for link in _links:
		if link.job != null:
			jobs.append(link.job)
			link.job = null
		link.client.close()
	for job in jobs:
		_finish(job, PackedByteArray())


## Closes the connections; the next fetch opens new ones.
func close() -> void:
	cancel()
	_links.clear()
	set_process(false)


func _process(_delta: float) -> void:
	var now := Time.get_ticks_msec()
	for link in _links:
		if link.job == null:
			continue
		for i in STEPS_PER_FRAME:
			if not _step(link, now):
				break
		if link.job != null and now - link.moved >= int(stall_seconds * 1000.0):
			var job := link.job
			link.job = null
			link.client.close()
			_finish(job, PackedByteArray())
	_assign()
	if _queue.is_empty() and _links.all(func(link: Link) -> bool: return link.job == null):
		set_process(false)


## Gives waiting requests to idle connections, opening new ones up to `connections`.
func _assign() -> void:
	for link in _links:
		if _queue.is_empty():
			return
		if link.job == null:
			_start(link, _queue.pop_front())
	while not _queue.is_empty() and _links.size() < connections:
		var link := Link.new()
		_links.append(link)
		_start(link, _queue.pop_front())


func _start(link: Link, job: Job) -> void:
	link.job = job
	link.asked = false
	link.moved = Time.get_ticks_msec()
	var status := link.client.get_status()
	if status != HTTPClient.STATUS_CONNECTED:
		_connect(link)


func _connect(link: Link) -> void:
	link.client.close()
	var tls := TLSOptions.client() if scheme == "https" else null
	opened += 1
	if link.client.connect_to_host(host, port, tls) != OK:
		_fail(link)


## One step of a connection: true when it moved on and may take another step this frame.
func _step(link: Link, now: int) -> bool:
	var before := link.client.get_status()
	link.client.poll()
	var status := link.client.get_status()
	match status:
		HTTPClient.STATUS_RESOLVING, HTTPClient.STATUS_CONNECTING, HTTPClient.STATUS_REQUESTING:
			if status != before:
				link.moved = now
			return status != before
		HTTPClient.STATUS_CONNECTED:
			return _on_connected(link, now)
		HTTPClient.STATUS_BODY:
			# Once the last bytes of a chunked body are read, `has_response` turns false while the
			# status stays BODY until the next read, which ends the reply.
			if not link.headed and (not link.client.has_response() or not _read_headers(link)):
				return false
			return _read_body(link, now)
	return _lost(link)


## Connected: a request to send, or the end of a reply, its last bytes read before this poll or
## no body at all.
func _on_connected(link: Link, now: int) -> bool:
	if not link.asked:
		return _ask(link, now)
	if link.headed:
		return _complete(link)
	if link.client.has_response():
		return _read_headers(link) and _complete(link)
	return _lost(link)


func _ask(link: Link, now: int) -> bool:
	var headers := PackedStringArray(["Accept-Encoding: gzip", "Connection: keep-alive"])
	if link.client.request(HTTPClient.METHOD_GET, link.job.path, headers) != OK:
		return _lost(link)
	link.asked = true
	link.headed = false
	link.parts.clear()
	link.gzip = false
	link.closes = false
	link.moved = now
	return true


## Checks the reply's code, size and encoding: false (and the job failed) when it is no body to
## take.
func _read_headers(link: Link) -> bool:
	link.headed = true
	if link.client.get_response_code() != 200:
		_fail(link)
		return false
	for line in link.client.get_response_headers():
		var name := line.get_slice(":", 0).strip_edges().to_lower()
		var value := line.get_slice(":", 1).strip_edges().to_lower()
		if name == "content-encoding":
			link.gzip = value.contains("gzip")
		elif name == "connection":
			link.closes = value.contains("close")
	if link.client.get_response_body_length() > link.job.limit:
		_fail(link)
		return false
	return true


func _read_body(link: Link, now: int) -> bool:
	var chunk := link.client.read_response_body_chunk()
	if not chunk.is_empty():
		link.parts.append(chunk)
		link.job.bytes += chunk.size()
		link.moved = now
		if link.job.bytes > link.job.limit:
			_fail(link)
			return false
	if link.client.get_status() == HTTPClient.STATUS_BODY:
		return not chunk.is_empty()
	return _complete(link)


## The reply has ended: the job gets its body, and the connection is ready for the next one.
func _complete(link: Link) -> bool:
	var job := link.job
	var body := PackedByteArray()
	for part in link.parts:
		body.append_array(part)
	if link.gzip and not body.is_empty():
		body = body.decompress_dynamic(job.limit + 1, FileAccess.COMPRESSION_GZIP)
		if body.is_empty() or body.size() > job.limit:
			_fail(link)
			return false
	link.job = null
	link.parts.clear()
	if link.closes:
		link.client.close()
	_finish(job, body)
	_assign()
	return link.job != null


## The connection broke. A request asked on a connection kept open from before, that has not had
## a byte back, is asked again once on a new connection: hosts close idle connections.
func _lost(link: Link) -> bool:
	var job := link.job
	if job != null and job.bytes == 0 and not job.retried:
		job.retried = true
		link.asked = false
		_connect(link)
		return true
	_fail(link)
	return false


func _fail(link: Link) -> void:
	var job := link.job
	link.job = null
	link.client.close()
	if job != null:
		_finish(job, PackedByteArray())


func _finish(job: Job, body: PackedByteArray) -> void:
	if job.done:
		return
	job.done = true
	job.body = body
	job.finished.emit()
