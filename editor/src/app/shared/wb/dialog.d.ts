/* Workbench UI 0.1.0 (f5ca76743072): Kite Harbor's own look, under this repository's MIT licence. Refreshed from the kit as a whole; do not edit this copy. */
/** Wires [data-wb-open="dialogId"] triggers and every .wb-dialog in root. */
export declare function wireDialogs(root?: ParentNode): void;
/** Closes one dialog on its [data-wb-close] controls and on a press on its backdrop. */
export declare function wireDialog(dialog: HTMLDialogElement): void;
/** Says, in the foot, why the last press did nothing. An empty message hides the line. */
export declare function setReason(dialog: HTMLDialogElement, message: string): void;
/** Resolves true for the confirm button. Pass the words, and the close's name, in the page's language. */
export declare function confirmDialog(options: { title: string; body: string; confirm?: string; cancel?: string; close?: string; danger?: boolean }): Promise<boolean>;
/** A dialog with the head and an empty body and foot, not yet in the page. */
export declare function buildDialog(title: string, options?: { close?: string }): HTMLDialogElement;
