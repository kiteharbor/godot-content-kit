extends GdUnitTestSuite
## ContentManifest: what a valid manifest is, and the signature check.


func _pack() -> ContentTestPack:
	var pack := ContentTestPack.new()
	pack.files = {"data/facts.csv": "id\nflag\n".to_utf8_buffer()}
	return pack


func _with(field: String, value: Variant) -> PackedByteArray:
	var raw: Dictionary = JSON.parse_string(_pack().manifest_bytes().get_string_from_utf8())
	raw[field] = value
	return JSON.stringify(raw).to_utf8_buffer()


func test_parses_a_valid_manifest() -> void:
	var manifest := ContentManifest.parse(_pack().manifest_bytes())
	assert_object(manifest).is_not_null()
	assert_str(manifest.game).is_equal("demo")
	assert_int(manifest.version).is_equal(100)
	assert_int(manifest.files["data/facts.csv"]["size"]).is_equal(8)
	assert_bool(manifest.matches("demo", 1)).is_true()
	assert_bool(manifest.matches("demo", 2)).is_false()
	assert_int(manifest.critical_since).is_equal(0)
	assert_bool(manifest.critical_for(1)).is_false()


func test_critical_since_is_optional_and_a_whole_version() -> void:
	assert_int(ContentManifest.parse(_with("critical_since", 90)).critical_since).is_equal(90)
	assert_int(ContentManifest.parse(_with("critical_since", "90")).critical_since).is_equal(0)
	assert_int(ContentManifest.parse(_with("critical_since", -5)).critical_since).is_equal(0)
	assert_int(ContentManifest.parse(_with("critical_since", 90.5)).critical_since).is_equal(0)
	# Never above the pack's own version (100): a device would otherwise wait on every start.
	var future := ContentManifest.parse(_with("critical_since", 500))
	assert_int(future.critical_since).is_equal(100)
	assert_bool(future.critical_for(100)).is_false()


func test_a_device_below_the_critical_version_lacks_the_fix() -> void:
	# The fix came with version 90; this pack is 100 and carries it forward.
	var manifest := ContentManifest.parse(_with("critical_since", 90))
	assert_bool(manifest.critical_for(42)).is_true()
	assert_bool(manifest.critical_for(89)).is_true()
	assert_bool(manifest.critical_for(90)).is_false()
	assert_bool(manifest.critical_for(95)).is_false()


func test_rejects_other_formats_and_broken_fields() -> void:
	assert_object(ContentManifest.parse("not json".to_utf8_buffer())).is_null()
	assert_object(ContentManifest.parse(_with("format", 2))).is_null()
	assert_object(ContentManifest.parse(_with("version", "100"))).is_null()
	assert_object(ContentManifest.parse(_with("files", {"../x.csv": {}}))).is_null()
	var bad_hash := {"data/a.csv": {"sha256": "ABC", "size": 1}}
	assert_object(ContentManifest.parse(_with("files", bad_hash))).is_null()


func test_unsafe_paths() -> void:
	assert_bool(ContentManifest.is_safe_path("data/a.csv")).is_true()
	for path: String in ["", "/data/a.csv", "data/../a.csv", "res://a.csv", "data\\a.csv"]:
		assert_bool(ContentManifest.is_safe_path(path)).is_false()


func test_signature_verifies_only_the_signed_bytes_and_key() -> void:
	var pack := _pack()
	pack.make_key()
	var data := pack.manifest_bytes()
	var signature := pack.signature(data)
	assert_bool(ContentManifest.signature_ok(data, signature, pack.public_pem())).is_true()
	var changed := data.duplicate()
	changed.append(32)
	assert_bool(ContentManifest.signature_ok(changed, signature, pack.public_pem())).is_false()
	var other := ContentTestPack.new()
	other.make_key()
	assert_bool(ContentManifest.signature_ok(data, signature, other.public_pem())).is_false()
	assert_bool(ContentManifest.signature_ok(data, "", pack.public_pem())).is_false()
	assert_bool(ContentManifest.signature_ok(data, signature, "")).is_false()


func test_names_and_paths() -> void:
	assert_str(ContentManifest.game_path("res://data/a.csv")).is_equal("data/a.csv")
	assert_str(ContentManifest.blob_name("assets/A.PNG", "ff")).is_equal("ff.png")
	assert_str(ContentManifest.blob_name("LICENSE", "ff")).is_equal("ff")


## A manifest the publisher (Node) signed with a throwaway key: the two sides must agree.
func test_a_signature_from_the_publisher_verifies() -> void:
	var folder := (get_script() as Script).resource_path.get_base_dir() + "/fixtures/"
	var data := FileAccess.get_file_as_bytes(folder + "node_manifest.json")
	var signature := FileAccess.get_file_as_string(folder + "node_manifest.json.sig")
	var key := FileAccess.get_file_as_string(folder + "node_public.pem")
	assert_object(ContentManifest.parse(data)).is_not_null()
	assert_bool(ContentManifest.signature_ok(data, signature, key)).is_true()
