class_name ContentManifest
extends RefCounted
## A content pack's manifest (docs/format.md): which game files it replaces, with their hashes.
## `parse` accepts only a well-formed manifest, so the rest of the kit can trust its fields.

const FORMAT := 1

var game := ""
var schema := 0
var version := 0
var commit := ""
## Optional: the version of the newest pack the publisher marked critical, a fix that should not
## wait (docs/format.md). Carried forward by later packs, so a device that missed the critical
## pack still knows the next one brings the fix. 0 when absent; clients that do not know the key
## ignore it.
var critical_since := 0
## Game path ("data/facts.csv") to {"sha256": String, "size": int}.
var files := {}
## The exact bytes the manifest was parsed from; they are what the signature covers.
var bytes := PackedByteArray()


## True when a device whose content is at `version` lacks a critical fix this pack carries.
func critical_for(version: int) -> bool:
	return version < critical_since


## The manifest in `data`, or null when it is not a valid format 1 manifest.
static func parse(data: PackedByteArray) -> ContentManifest:
	var parsed: Variant = JSON.parse_string(data.get_string_from_utf8())
	if not parsed is Dictionary:
		return null
	var raw: Dictionary = parsed
	if not _is_whole(raw.get("format")) or int(raw["format"]) != FORMAT:
		return null
	if not raw.get("game") is String or not _is_whole(raw.get("schema")):
		return null
	if not _is_whole(raw.get("version")) or not raw.get("files") is Dictionary:
		return null
	var manifest := ContentManifest.new()
	manifest.game = raw["game"]
	manifest.schema = int(raw["schema"])
	manifest.version = int(raw["version"])
	manifest.commit = str(raw.get("commit", ""))
	var since: Variant = raw.get("critical_since", 0)
	# Never above the pack's own version: a pack cannot carry a fix from its future, and a device
	# would otherwise wait on every start.
	manifest.critical_since = mini(int(since), manifest.version) if _is_whole(since) else 0
	manifest.critical_since = maxi(manifest.critical_since, 0)
	manifest.bytes = data
	var raw_files: Dictionary = raw["files"]
	for path: Variant in raw_files:
		var entry: Variant = raw_files[path]
		if not path is String or not is_safe_path(path) or not entry is Dictionary:
			return null
		var sha: Variant = (entry as Dictionary).get("sha256")
		var size: Variant = (entry as Dictionary).get("size")
		if not sha is String or not _is_sha256(sha) or not _is_whole(size) or int(size) < 0:
			return null
		manifest.files[path] = {"sha256": sha, "size": int(size)}
	if manifest.schema < 1 or manifest.version < 1:
		return null
	return manifest


## True when `signature_base64` is the RSA-SHA256 signature of `data` by the key in `public_pem`.
static func signature_ok(
	data: PackedByteArray, signature_base64: String, public_pem: String
) -> bool:
	var key := CryptoKey.new()
	if public_pem.is_empty() or key.load_from_string(public_pem, true) != OK:
		return false
	var signature := Marshalls.base64_to_raw(signature_base64.strip_edges())
	if signature.is_empty():
		return false
	return Crypto.new().verify(HashingContext.HASH_SHA256, sha256(data), signature, key)


static func sha256(data: PackedByteArray) -> PackedByteArray:
	var hashing := HashingContext.new()
	hashing.start(HashingContext.HASH_SHA256)
	hashing.update(data)
	return hashing.finish()


## The game path of a resource path: "res://data/a.csv" becomes "data/a.csv".
static func game_path(path: String) -> String:
	return path.trim_prefix("res://")


## The file name of a body on the host and in the cache: its hash plus its extension.
static func blob_name(path: String, sha: String) -> String:
	var extension := path.get_extension().to_lower()
	return sha if extension.is_empty() else "%s.%s" % [sha, extension]


static func is_safe_path(path: String) -> bool:
	if path.is_empty() or path.begins_with("/") or path.contains("\\") or path.contains(":"):
		return false
	return not path.split("/").has("..")


func matches(expected_game: String, expected_schema: int) -> bool:
	return game == expected_game and schema == expected_schema


static func _is_whole(value: Variant) -> bool:
	return (value is int) or (value is float and value == floorf(value))


static func _is_sha256(text: String) -> bool:
	return text.length() == 64 and text.is_valid_hex_number() and text == text.to_lower()
