import { tidyAddress } from "./app.config";

describe("the address at start", () => {
  afterEach(() => history.replaceState(null, "", "/"));

  it("turns an address of the old page into a path", () => {
    history.replaceState(null, "", "/#/demo/facts/flag");
    tidyAddress();
    expect(location.pathname + location.hash).toBe("/demo/facts/flag");
  });

  it("drops an old key link's key from the address and the device", () => {
    localStorage.setItem("content-editor-key", "old-key");
    history.replaceState(null, "", "/demo?view=1#key=old-key");
    tidyAddress();
    expect(location.pathname + location.search + location.hash).toBe("/demo?view=1");
    expect(localStorage.getItem("content-editor-key")).toBeNull();
  });

  it("leaves any other address as it is", () => {
    history.replaceState(null, "", "/demo/facts#top");
    tidyAddress();
    expect(location.pathname + location.hash).toBe("/demo/facts#top");
  });
});
