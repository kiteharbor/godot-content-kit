/* Workbench UI 0.1.0 (f5ca76743072): Kite Harbor's own look, under this repository's MIT licence. Refreshed from the kit as a whole; do not edit this copy. */
/**
 * The ways around a tool: Back, links to the sections of a page, and the height of the sticky head.
 */

const LINK_KEY = "wb.link";

/**
 * Back (`a[data-wb-back]`, its href the tool's home page) goes to the page the reader came from when
 * a link of this tool led here, and to its href when the page was opened on its own: a bookmark, a
 * link in chat, a new tab. A link of the tool notes in sessionStorage which page it opens; the page
 * that loads and finds its own address there knows a page of ours is behind it. This works with
 * `Referrer-Policy: no-referrer`, where the referrer cannot tell.
 */
export function wireBack(root = document) {
	const here = location.pathname + location.search;
	let fromHere = false;
	try {
		fromHere = sessionStorage.getItem(LINK_KEY) === here;
		sessionStorage.removeItem(LINK_KEY);
	} catch {
		/* storage off: Back takes its href */
	}

	if (!document.documentElement.dataset.wbLinks) {
		document.documentElement.dataset.wbLinks = "1";
		document.addEventListener("click", (event) => {
			const link = event.target instanceof Element ? event.target.closest('a[href^="/"]') : null;
			if (!link || link.hasAttribute("data-wb-back") || link.target === "_blank" || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
			try {
				const url = new URL(link.href, location.href);
				sessionStorage.setItem(LINK_KEY, url.pathname + url.search);
			} catch {
				/* storage off */
			}
		});
	}

	root.querySelectorAll("a[data-wb-back]").forEach((back) => {
		if (back.dataset.wbWired) return;
		back.dataset.wbWired = "1";
		back.addEventListener("click", (event) => {
			if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
			if (fromHere && history.length > 1) {
				event.preventDefault();
				history.back();
			}
		});
	});
}

/**
 * A link to a section of the same page (a side panel line, a "see below") replaces the address
 * instead of adding to the history, scrolls to the section and moves keyboard focus there. Each such
 * link used to add an entry, so Back walked back through the sections read before it left the page.
 * A click a page script already handled is left alone.
 */
export function wireSectionLinks() {
	if (document.documentElement.dataset.wbSections) return;
	document.documentElement.dataset.wbSections = "1";
	const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	document.addEventListener("click", (event) => {
		const link = event.target instanceof Element ? event.target.closest('a[href^="#"]') : null;
		if (!link || event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
		const id = decodeURIComponent(link.getAttribute("href").slice(1));
		const target = id && document.getElementById(id);
		if (!target) return;
		event.preventDefault();
		history.replaceState(history.state, "", `#${id}`);
		target.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
		if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
		target.focus({ preventScroll: true });
	});
}

/**
 * Keeps `--wb-head-h` on <html> equal to the sticky head's height, so what sticks or is scrolled to
 * under it (a side panel, a table's header row, a section) starts below it. The head can wrap, so it
 * is measured, not assumed.
 */
export function wireStickyHead(selector = ".wb-head") {
	const head = document.querySelector(selector);
	if (!head || !("ResizeObserver" in window)) return;
	const set = () => document.documentElement.style.setProperty("--wb-head-h", `${head.offsetHeight}px`);
	new ResizeObserver(set).observe(head);
	set();
}
