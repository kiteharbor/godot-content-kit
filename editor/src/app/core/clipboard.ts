/**
 * Puts a text on the clipboard; false when the browser refuses. The Clipboard API first; where it
 * is missing or refused, the older way through a hidden field's selection, after which the focus
 * goes back where it was.
 */
export async function copyText(text: string, doc: Document = document): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // no Clipboard API, or no permission: try the selection
  }
  const before = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const area = doc.createElement("textarea");
  area.className = "ce-copy-buffer";
  area.value = text;
  area.readOnly = true;
  doc.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let copied = false;
  try {
    copied = doc.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  if (before && before !== doc.body && before.isConnected) before.focus({ preventScroll: true });
  return copied;
}
