import { afterEach, describe, expect, it, vi } from "vitest";
import { parseWav } from "../voice/wav";
import { createWhisperStt } from "./whisper";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const stt = () => createWhisperStt({ baseUrl: "http://127.0.0.1:8789/" });
const audio = new Uint8Array([1, 0, 2, 0, 3, 0]);

describe("createWhisperStt", () => {
  it("sends the audio as a 16 kHz WAV file, in Hungarian", async () => {
    fetchMock.mockResolvedValue(Response.json({ text: " Szia!\n" }));

    expect(await stt().transcribe(audio)).toBe(" Szia!\n");

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://127.0.0.1:8789/inference");
    expect(init?.method).toBe("POST");
    const form = init?.body as FormData;
    expect(form.get("language")).toBe("hu");
    expect(form.get("response_format")).toBe("json");
    const wav = parseWav(
      new Uint8Array(await (form.get("file") as Blob).arrayBuffer()),
    );
    expect(wav).toMatchObject({
      encoding: 1,
      channels: 1,
      bitsPerSample: 16,
      sampleRate: 16_000,
    });
    expect([...wav.data]).toEqual([...audio]);
  });

  it("reports an error the server answers with", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ error: "failed to read audio data" }),
    );
    await expect(stt().transcribe(audio)).rejects.toThrow(
      "whisper.cpp: failed to read audio data",
    );
  });

  it("reports an HTTP error and an unexpected answer", async () => {
    fetchMock.mockResolvedValueOnce(new Response("no model", { status: 500 }));
    await expect(stt().transcribe(audio)).rejects.toThrow(
      /HTTP 500[^]*no model/,
    );

    fetchMock.mockResolvedValueOnce(Response.json({ segments: [] }));
    await expect(stt().transcribe(audio)).rejects.toThrow(
      /Unexpected response/,
    );
  });

  it("says how to start the server when nothing listens", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(stt().transcribe(audio)).rejects.toThrow(
      "Cannot reach whisper.cpp at http://127.0.0.1:8789: is it running (npm run whisper)?",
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
