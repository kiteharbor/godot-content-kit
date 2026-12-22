// "Слухати одразу" (Autoplay): when it is on, moving to the previous or next line of a recording
// table plays that line's take at once, so checking takes (the stress of a TTS voice, say) is one
// press per line. Off until the person turns it on; the device keeps the choice (`ce.autoplay` in
// its storage), so a phone and a computer can differ.

import { signal } from "@angular/core";

const STORE = "ce.autoplay";

function saved(): boolean {
  try {
    return localStorage.getItem(STORE) === "on";
  } catch {
    return false;
  }
}

const on = signal(saved());

/** Whether the next line's take plays when the person moves to it. */
export const autoplay = on.asReadonly();

/** Turns autoplay on or off and keeps the choice on this device. */
export function setAutoplay(next: boolean): void {
  on.set(next);
  try {
    if (next) localStorage.setItem(STORE, "on");
    else localStorage.removeItem(STORE);
  } catch {
    // A private window keeps the choice for this visit only.
  }
}
