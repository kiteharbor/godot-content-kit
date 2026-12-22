import { Waveforms } from "./waveforms";

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the waveforms of saved recordings", () => {
  it("fetches a file that did not come again, and keeps one that came and did not decode", async () => {
    const waves = new Waveforms();
    const offline = vi.fn(() => Promise.reject(new Error("offline")));
    waves.load("assets/voice/a.ogg", offline);
    expect(waves.get("assets/voice/a.ogg")).toEqual({ loading: true });
    await settle();
    expect(waves.get("assets/voice/a.ogg")).toEqual({ failed: true });
    waves.load("assets/voice/a.ogg", offline);
    expect(offline, "the network may be back").toHaveBeenCalledTimes(2);

    const garbled = vi.fn(() => Promise.resolve(new Blob(["not a sound"])));
    waves.load("assets/voice/b.ogg", garbled);
    await settle();
    await settle();
    expect(waves.get("assets/voice/b.ogg")).toEqual({ failed: true });
    waves.load("assets/voice/b.ogg", garbled);
    expect(garbled, "the same bytes would not decode either").toHaveBeenCalledTimes(1);
  });
});
