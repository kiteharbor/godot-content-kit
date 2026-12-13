extends GdUnitTestSuite
## ContentLoader reads downloaded files from raw bytes: pictures, text, JSON, translations.

var _root: String
var _store: ContentStore


func before_test() -> void:
	_root = "user://test_content_loader_%d" % randi()
	_store = ContentStore.new("demo", 1, 0, _root)
	_store.open()


func after_test() -> void:
	ContentStore.current = null
	for folder: String in [_root.path_join(ContentStore.BLOBS), _root]:
		for file in DirAccess.get_files_at(folder):
			DirAccess.remove_absolute(folder.path_join(file))
		DirAccess.remove_absolute(folder)


## Makes the store serve `files` (game path to bytes) as an active pack.
func _serve(files: Dictionary) -> void:
	var pack := ContentTestPack.new()
	pack.files = files
	var manifest := ContentManifest.parse(pack.manifest_bytes())
	for path: String in files:
		_store.save_blob(path, manifest.files[path]["sha256"], files[path])
	_store.stage(manifest)
	_store.open()
	ContentStore.current = _store


func test_png_and_svg_load_from_the_pack() -> void:
	var image := Image.create(4, 2, false, Image.FORMAT_RGBA8)
	var svg := "<svg xmlns='http://www.w3.org/2000/svg' width='8' height='6'></svg>"
	_serve({"assets/a.png": image.save_png_to_buffer(), "assets/b.svg": svg.to_utf8_buffer()})
	var png := ContentLoader.texture("res://assets/a.png")
	assert_int(png.get_width()).is_equal(4)
	var drawn := ContentLoader.texture("res://assets/b.svg")
	assert_int(drawn.get_height()).is_equal(6)


func test_text_and_json() -> void:
	_serve({"data/a.txt": "Grüße".to_utf8_buffer(), "data/b.json": "{\"x\": 1}".to_utf8_buffer()})
	assert_str(ContentLoader.text("res://data/a.txt")).is_equal("Grüße")
	assert_int(int((ContentLoader.json("res://data/b.json") as Dictionary)["x"])).is_equal(1)


func test_translations_from_a_csv() -> void:
	_serve({"data/strings.csv": "keys,de,en\nHELLO,Hallo,Hello\n,skip,skip\n".to_utf8_buffer()})
	var translations := ContentLoader.translations("res://data/strings.csv")
	assert_int(translations.size()).is_equal(2)
	assert_str(translations[0].locale).is_equal("de")
	assert_str(String(translations[0].get_message("HELLO"))).is_equal("Hallo")
	assert_str(String(translations[1].get_message("HELLO"))).is_equal("Hello")


## Godot 4.6's CSV plurals: a `?plural` column starts the forms, the rows below with no key hold
## the next ones, and a `?pluralrule` row overrides one locale's rule.
func test_translations_with_plural_forms() -> void:
	var csv := "\n".join([
		"keys,en,?plural,uk",
		"?pluralrule,nplurals=2; plural=(n > 1);,,",
		"SPARKS,%d spark,%d sparks,%d іскра",
		",%d sparks,,%d іскри",
		",,,%d іскор",
		"HELLO,Hello,,Привіт",
		"",
	])
	_serve({"data/strings.csv": csv.to_utf8_buffer()})
	var translations := ContentLoader.translations("res://data/strings.csv")
	assert_array(translations.map(func(t: Translation) -> String: return t.locale)).is_equal(["en", "uk"])
	var en := translations[0]
	var uk := translations[1]
	var uk_forms: Array[String] = []
	for n: int in [1, 2, 5, 21]:
		uk_forms.append(String(uk.get_plural_message("SPARKS", "", n)))
	assert_array(uk_forms).is_equal(["%d іскра", "%d іскри", "%d іскор", "%d іскра"])
	# English with the rule of the table: 0 takes the first form.
	assert_str(en.plural_rules_override).is_equal("nplurals=2; plural=(n > 1);")
	assert_str(String(en.get_plural_message("SPARKS", "", 0))).is_equal("%d spark")
	assert_str(String(en.get_plural_message("SPARKS", "", 2))).is_equal("%d sparks")
	assert_str(String(uk.get_message("HELLO"))).is_equal("Привіт")


func test_translations_with_context_notes_and_escapes() -> void:
	var csv := "keys,_note,en,?context\nLETTER,of the alphabet,Letter,abc\nLETTER,,Mail,post\nLINES,,One\\nTwo,\n"
	_serve({"data/strings.csv": csv.to_utf8_buffer()})
	var translations := ContentLoader.translations("res://data/strings.csv", true)
	assert_int(translations.size()).is_equal(1)
	assert_str(String(translations[0].get_message("LETTER", "abc"))).is_equal("Letter")
	assert_str(String(translations[0].get_message("LETTER", "post"))).is_equal("Mail")
	assert_str(String(translations[0].get_message("LINES"))).is_equal("One\nTwo")
