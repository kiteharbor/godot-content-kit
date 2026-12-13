class_name ContentTestPack
extends RefCounted
## Builds content packs in memory for the kit's tests, the way the publisher lays them out.

var game := "demo"
var schema := 1
var version := 100
## Game path to bytes.
var files := {}
var key: CryptoKey


func manifest_bytes() -> PackedByteArray:
	var entries := {}
	for path: String in files:
		var data: PackedByteArray = files[path]
		entries[path] = {"sha256": ContentManifest.sha256(data).hex_encode(), "size": data.size()}
	var manifest := {
		"format": 1, "game": game, "schema": schema, "version": version, "commit": "abc",
		"files": entries,
	}
	return JSON.stringify(manifest, " ").to_utf8_buffer()


## A fresh RSA key; `public_pem` and `signature` use it.
func make_key() -> void:
	key = Crypto.new().generate_rsa(2048)


func public_pem() -> String:
	return key.save_to_string(true)


func signature(data: PackedByteArray) -> String:
	var signed := Crypto.new().sign(HashingContext.HASH_SHA256, ContentManifest.sha256(data), key)
	return Marshalls.raw_to_base64(signed)


## The site as URL to bytes, under `base`.
func site(base: String) -> Dictionary:
	var urls := {}
	var data := manifest_bytes()
	var folder := "%s/%s/schema-%d/" % [base, game, schema]
	urls[folder + "manifest.json"] = data
	if key != null:
		urls[folder + "manifest.json.sig"] = signature(data).to_utf8_buffer()
	for path: String in files:
		var body: PackedByteArray = files[path]
		var name := ContentManifest.blob_name(path, ContentManifest.sha256(body).hex_encode())
		urls["%s/%s/files/%s" % [base, game, name]] = body
	return urls
