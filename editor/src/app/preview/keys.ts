// The viewer's keyboard, as plain functions so it is tested without a browser.

export type ViewerAction = "close" | "zoomIn" | "zoomOut" | "fit" | "previous" | "next";

type Keys = Pick<KeyboardEvent, "key" | "code" | "altKey" | "ctrlKey" | "metaKey">;

/**
 * What a key does while the viewer is open: Esc closes, + and - zoom, 0 fits, the arrows go to the
 * previous or next picture. Ctrl (Cmd) with +, - or 0 zooms the picture too, in place of the page,
 * since that is the habit the viewer replaces. Alt and the other shortcuts stay the browser's.
 */
export function viewerAction(e: Keys): ViewerAction | null {
  if (e.altKey) return null;
  const mod = e.ctrlKey || e.metaKey;
  switch (e.key) {
    case "Escape":
      return mod ? null : "close";
    case "+":
    case "=":
      return "zoomIn";
    case "-":
    case "_":
    case "−":
      return "zoomOut";
    case "0":
      return "fit";
    case "ArrowLeft":
      return mod ? null : "previous";
    case "ArrowRight":
      return mod ? null : "next";
  }
  // The number pad, whatever the layout writes for it.
  switch (e.code) {
    case "NumpadAdd":
      return "zoomIn";
    case "NumpadSubtract":
      return "zoomOut";
    case "Numpad0":
      return "fit";
  }
  return null;
}

/**
 * Tab inside the viewer goes round its controls: from the last to the first, and with Shift from
 * the first to the last. Returns the control to focus, or null when the browser's own step stays
 * inside.
 */
export function wrapTab<T>(controls: readonly T[], active: T | null, back: boolean): T | null {
  if (!controls.length) return null;
  const i = active === null ? -1 : controls.indexOf(active);
  if (i === -1) return back ? controls[controls.length - 1] : controls[0];
  if (back && i === 0) return controls[controls.length - 1];
  if (!back && i === controls.length - 1) return controls[0];
  return null;
}
