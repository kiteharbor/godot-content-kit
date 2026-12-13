class_name ContentTestServer
extends Node
## A small HTTP/1.1 server on localhost for the kit's tests: it serves `files` by path, keeps a
## connection open between requests unless told otherwise, and can gzip, chunk, stay silent or
## hang up, so ContentPool is tested against real sockets without leaving the machine.

## Path ("/folder/file") to bytes.
var files := {}
## Paths sent gzipped (Content-Encoding: gzip).
var gzipped: Array[String] = []
## Paths that never get an answer.
var silent: Array[String] = []
## Bodies sent in chunks (Transfer-Encoding: chunked).
var chunked := false
## After each reply the server closes the connection without saying so, as hosts do with idle
## connections.
var hang_up := false
## Connections accepted and requests answered so far.
var accepted := 0
var answered := 0

var _server := TCPServer.new()
var _peers: Array[Peer] = []


class Peer:
	extends RefCounted
	var stream: StreamPeerTCP
	var incoming := ""
	var outgoing: Array[PackedByteArray] = []
	var closing := false


func _init() -> void:
	_server.listen(0, "127.0.0.1")


func port() -> int:
	return _server.get_local_port()


func url() -> String:
	return "http://127.0.0.1:%d" % port()


func _exit_tree() -> void:
	for peer in _peers:
		peer.stream.disconnect_from_host()
	_server.stop()


func _process(_delta: float) -> void:
	while _server.is_connection_available():
		var peer := Peer.new()
		peer.stream = _server.take_connection()
		_peers.append(peer)
		accepted += 1
	for peer: Peer in _peers.duplicate():
		_serve(peer)


func _serve(peer: Peer) -> void:
	peer.stream.poll()
	if peer.stream.get_status() != StreamPeerTCP.STATUS_CONNECTED:
		_peers.erase(peer)
		return
	var available := peer.stream.get_available_bytes()
	if available > 0:
		peer.incoming += peer.stream.get_data(available)[1].get_string_from_ascii()
	while peer.incoming.contains("\r\n\r\n"):
		var head := peer.incoming.get_slice("\r\n\r\n", 0)
		peer.incoming = peer.incoming.substr(head.length() + 4)
		var path := head.get_slice("\r\n", 0).get_slice(" ", 1)
		if path in silent:
			continue
		peer.outgoing.append(_reply(path))
		answered += 1
		if hang_up:
			peer.closing = true
	while not peer.outgoing.is_empty():
		var data: PackedByteArray = peer.outgoing[0]
		var sent: Array = peer.stream.put_partial_data(data)
		if sent[1] < data.size():
			peer.outgoing[0] = data.slice(sent[1])
			return
		peer.outgoing.pop_front()
	if peer.closing:
		peer.stream.disconnect_from_host()
		_peers.erase(peer)


func _reply(path: String) -> PackedByteArray:
	if not files.has(path):
		return "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n".to_ascii_buffer()
	var body: PackedByteArray = files[path]
	var head := "HTTP/1.1 200 OK\r\n"
	if path in gzipped:
		body = body.compress(FileAccess.COMPRESSION_GZIP)
		head += "Content-Encoding: gzip\r\n"
	if not chunked:
		var reply := (head + "Content-Length: %d\r\n\r\n" % body.size()).to_ascii_buffer()
		reply.append_array(body)
		return reply
	var out := (head + "Transfer-Encoding: chunked\r\n\r\n").to_ascii_buffer()
	var at := 0
	while at < body.size():
		var part := body.slice(at, at + 1000)
		out.append_array(("%x\r\n" % part.size()).to_ascii_buffer())
		out.append_array(part)
		out.append_array("\r\n".to_ascii_buffer())
		at += part.size()
	out.append_array("0\r\n\r\n".to_ascii_buffer())
	return out
