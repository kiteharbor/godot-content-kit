class_name ContentLoader
extends RefCounted
## Loads game files through the active content pack. A bundled file loads as an imported
## resource; a downloaded one is read from its raw bytes, since nothing imports it on the device.

## Scale for SVG drawn at run time; 1.0 matches Godot's default SVG import.
const SVG_SCALE := 1.0


static func texture(path: String) -> Texture2D:
	var file := ContentStore.resolve(path)
	if file.begins_with("res://"):
		return load(file) as Texture2D
	var data := FileAccess.get_file_as_bytes(file)
	var image := Image.new()
	var error := ERR_FILE_UNRECOGNIZED
	match file.get_extension():
		"svg":
			error = image.load_svg_from_buffer(data, SVG_SCALE)
		"png":
			error = image.load_png_from_buffer(data)
		"jpg", "jpeg":
			error = image.load_jpg_from_buffer(data)
		"webp":
			error = image.load_webp_from_buffer(data)
	if error != OK:
		push_error("Cannot read picture %s for %s" % [file, path])
		return null
	return ImageTexture.create_from_image(image)


static func audio(path: String) -> AudioStream:
	var file := ContentStore.resolve(path)
	if file.begins_with("res://"):
		return load(file) as AudioStream
	match file.get_extension():
		"ogg":
			return AudioStreamOggVorbis.load_from_file(file)
		"mp3":
			return AudioStreamMP3.load_from_file(file)
		"wav":
			return AudioStreamWAV.load_from_file(file)
	push_error("Cannot read sound %s for %s" % [file, path])
	return null


static func text(path: String) -> String:
	return FileAccess.get_file_as_string(ContentStore.resolve(path))


## Parsed JSON; a bundled .json loads as Godot's JSON resource, which exported builds keep.
static func json(path: String) -> Variant:
	var file := ContentStore.resolve(path)
	if file.begins_with("res://") and file.get_extension() == "json":
		var resource := load(file) as JSON
		return resource.data if resource != null else null
	return JSON.parse_string(FileAccess.get_file_as_string(file))


## Translations from a CSV in Godot's translation layout, read as Godot 4.7's import reads it
## (editor/import/resource_importer_csv_translation.cpp), so a downloaded table gives the same
## messages as the build's: a key column, then one column a locale, in the header's order.
## - `?plural`: a row with text there starts a message with plural forms (`tr_n()`). Its locale
##   cells are the first form; the rows below with an empty key, `?plural` and `?context` are the
##   next forms, in order. Only the key is stored, as in Godot.
## - `?context`: tells apart two messages with the same key (`tr(key, context)`).
## - A row keyed `?pluralrule` overrides a locale's plural rule (`plural_rules_override`); without
##   it Godot uses the locale's own rule.
## - A column whose name starts with `_` is a note, not a locale. Any other column starting with
##   `?` is skipped too, so a special column of a later Godot never becomes a locale. An empty
##   cell adds nothing.
## With `unescape`, the translations' escapes are read ("\n" is a new line), as the import does
## by default (`unescape_translations`); keys are taken as they are. Needs Godot 4.6 or newer,
## whose Translation holds plural forms.
static func translations(path: String, unescape := false) -> Array[Translation]:
	var result: Array[Translation] = []
	var file := FileAccess.open(ContentStore.resolve(path), FileAccess.READ)
	if file == null:
		return result
	var header := file.get_csv_line()
	var locales: Dictionary[int, Translation] = {}
	var plural_at := -1
	var context_at := -1
	for column in range(1, header.size()):
		var name := header[column]
		if name.begins_with("_"):
			continue
		if name.to_lower() == "?context" and context_at < 0:
			context_at = column
			continue
		if name.to_lower() == "?plural" and plural_at < 0:
			plural_at = column
			continue
		var locale := TranslationServer.standardize_locale(name)
		if locale.is_empty() or name.begins_with("?"):
			continue
		var translation := Translation.new()
		translation.locale = locale
		locales[column] = translation
		result.append(translation)
	# The forms of the plural message being read: its key, context and each column's forms.
	var plural_key := ""
	var plural_context := ""
	var forms: Dictionary[int, PackedStringArray] = {}
	var in_plural := false
	while not file.eof_reached():
		var line := file.get_csv_line()
		if line.size() == 1 and line[0].is_empty():
			continue
		if line[0].to_lower() == "?pluralrule":
			for column: int in locales:
				var rule := line[column] if column < line.size() else ""
				if not rule.is_empty() and locales[column].plural_rules_override.is_empty():
					locales[column].plural_rules_override = rule
			continue
		var key := line[0]
		if not in_plural and key.is_empty():
			continue
		var context := line[context_at] if context_at >= 0 and context_at < line.size() else ""
		var plural := line[plural_at] if plural_at >= 0 and plural_at < line.size() else ""
		if in_plural and not (key.is_empty() and context.is_empty() and plural.is_empty()):
			_add_plural(locales, plural_key, plural_context, forms)
			in_plural = false
		if not in_plural and not plural.is_empty():
			in_plural = true
			plural_key = key
			plural_context = context
			forms = {}
		for column: int in locales:
			var text := line[column] if column < line.size() else ""
			if unescape:
				text = text.c_unescape()
			if text.is_empty():
				continue
			if in_plural:
				# A packed array is a copy once read out, so it is written back.
				var list: PackedStringArray = forms.get(column, PackedStringArray())
				list.append(text)
				forms[column] = list
			else:
				locales[column].add_message(key, text, context)
	if in_plural:
		_add_plural(locales, plural_key, plural_context, forms)
	return result


static func _add_plural(locales: Dictionary[int, Translation], key: String, context: String,
		forms: Dictionary[int, PackedStringArray]) -> void:
	for column: int in forms:
		locales[column].add_plural_message(key, forms[column], context)
