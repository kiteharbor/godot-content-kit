import { describe, expect, it } from "vitest";
import { signOutUrl } from "./sign-out";

describe("signOutUrl", () => {
  it("ends the Cloudflare Access sign-in on the deployed editor", () => {
    expect(signOutUrl("editor.example.com")).toBe("/cdn-cgi/access/logout");
    expect(signOutUrl("content-editor.someone.workers.dev")).toBe("/cdn-cgi/access/logout");
  });

  it("just goes to the start on a local run, which has no Access", () => {
    expect(signOutUrl("localhost")).toBeNull();
    expect(signOutUrl("127.0.0.1")).toBeNull();
    expect(signOutUrl("[::1]")).toBeNull();
  });
});
