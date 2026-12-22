import { Injectable } from "@angular/core";
import { showToast } from "../shared/wb/toast.js";

/** What happened, in a Workbench UI toast that goes by itself: done, or not done and why. */
@Injectable({ providedIn: "root" })
export class Toasts {
  ok(message: string): void {
    showToast(message, { kind: "ok" });
  }

  error(message: string): void {
    showToast(message, { kind: "error" });
  }
}
