// Before every spec file: the tests speak Ukrainian, the language the page's texts are written in
// (core/i18n.ts), as if the person had picked УКР. The page itself starts in English; the specs
// that switch to English switch back to Ukrainian after.
localStorage.setItem("ce.lang", "uk");
