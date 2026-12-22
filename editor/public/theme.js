// The colour theme, set before the first paint (this script sits in the page's head, before any style:
// Workbench UI's boot script, as a file because the page allows no inline script). The page
// follows the system until the person flips the switch in the header; the choice is remembered on
// this device. Choosing what the system shows anyway forgets the choice, so the page follows the
// system again.
"use strict";
(() => {
  // The key Workbench UI uses in every tool (THEME_KEY in its theme.js).
  const KEY = "wb.theme";
  const root = document.documentElement;
  const system = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const systemTheme = () => (system && system.matches ? "dark" : "light");
  let chosen = null;
  try {
    const stored = localStorage.getItem(KEY);
    if (stored === "light" || stored === "dark") chosen = stored;
  } catch {
    // no storage: the choice lasts for this visit
  }

  function apply() {
    const theme = chosen || systemTheme();
    root.setAttribute("data-theme", theme);
    const button = document.getElementById("theme");
    if (button) button.setAttribute("aria-checked", String(theme === "dark"));
  }

  apply();
  if (system && system.addEventListener) system.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", apply);
  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest("#theme") : null;
    if (!button) return;
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    chosen = next === systemTheme() ? null : next;
    try {
      if (chosen) localStorage.setItem(KEY, chosen);
      else localStorage.removeItem(KEY);
    } catch {
      // kept in memory only
    }
    apply();
  });
})();
