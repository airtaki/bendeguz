import { afterEach, describe, expect, it, vi } from "vitest";
import { createElevenLabsStt } from "./elevenlabs-stt";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const stt = () =>
  createElevenLabsStt({ apiKey: "sk_secret", model: "scribe_v2" });
const audio = new Uint8Array([1, 0, 2, 0, 3, 0]);

describe("createElevenLabsStt", () => {
  it("sends the raw 16 kHz PCM with the key, in Hungarian", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ text: "Szia!", language_code: "hun", words: [] }),
    );

    expect(await stt().transcribe(audio)).toBe("Szia!");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "xi-api-key": "sk_secret" });
    const form = init?.body as FormData;
    expect(form.get("model_id")).toBe("scribe_v2");
    expect(form.get("language_code")).toBe("hu");
    expect(form.get("file_format")).toBe("pcm_s16le_16");
    expect(form.get("tag_audio_events")).toBe("false");
    const file = new Uint8Array(await (form.get("file") as Blob).arrayBuffer());
    expect([...file]).toEqual([...audio]);
  });

  it("reports ElevenLabs' error, without the key", async () => {
    fetchMock.mockResolvedValue(
      Response.json(
        { detail: { status: "invalid_api_key", message: "Invalid API key" } },
        { status: 401 },
      ),
    );
    const error = await stt()
      .transcribe(audio)
      .catch((e: Error) => e);
    expect(String(error)).toMatch(/HTTP 401[^]*Invalid API key/);
    expect(String(error)).not.toContain("sk_secret");
  });

  it("reports an unexpected answer", async () => {
    fetchMock.mockResolvedValue(Response.json({ transcripts: [] }));
    await expect(stt().transcribe(audio)).rejects.toThrow(
      /Unexpected response/,
    );
  });

  it("stops when cancelled", async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal!.reason),
          ),
        ),
    );
    const cancel = new AbortController();
    const transcribing = stt().transcribe(audio, { signal: cancel.signal });
    cancel.abort(new Error("cancelled"));
    await expect(transcribing).rejects.toThrow("cancelled");
  });
});
