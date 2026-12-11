import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueue } from "../libs/queue.lib";
import { wavHeader } from "../voice/wav";
import { createPiperTts } from "./piper";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const voices = {
  "hu_HU-imre-medium": { audio: { sample_rate: 22_050 } },
  "hu_HU-anna-medium": { audio: { sample_rate: 22_050 } },
};

/** A WAV file of the given samples, at Piper's sample rate by default. */
const wav = (samples: number[], sampleRate = 22_050) =>
  new Uint8Array([...wavHeader({ sampleRate }, samples.length), ...samples]);

/**
 * A Piper server: lists `voiceList`, and answers each sentence with a WAV
 * holding its length (and the voice's length) as samples.
 */
const piperServer = (voiceList: object = voices) =>
  fetchMock.mockImplementation(async (url, init) => {
    if (String(url).endsWith("/voices")) return Response.json(voiceList);
    const { text, voice } = JSON.parse(init!.body as string);
    return new Response(wav([text.length, voice.length]));
  });

const sentencesOf = (...sentences: string[]) => {
  const queue = createQueue<string>();
  sentences.forEach((s) => queue.push(s));
  queue.end();
  return queue;
};

const collect = async (audio: AsyncIterable<Uint8Array>) => {
  const chunks: number[][] = [];
  for await (const chunk of audio) chunks.push([...chunk]);
  return chunks;
};

const tts = () =>
  createPiperTts({
    baseUrl: "http://127.0.0.1:8788/",
    voice: "hu_HU-anna-medium",
  });

describe("createPiperTts", () => {
  it("speaks 22.05 kHz PCM", () => {
    expect(tts().format).toEqual({ sampleRate: 22_050 });
  });

  it("asks for each sentence with its voice, and yields the samples in order", async () => {
    piperServer();
    const piper = tts();

    expect(
      await collect(piper.synthesize(sentencesOf("Szia.", "Jó reggelt!"))),
    ).toEqual([
      [5, 17],
      [11, 17],
    ]);
    expect(await collect(piper.synthesize(sentencesOf("Kész.")))).toEqual([
      [5, 17],
    ]);

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    // The voice is checked once, before the first sentence.
    expect(urls).toEqual([
      "http://127.0.0.1:8788/voices",
      "http://127.0.0.1:8788/synthesize",
      "http://127.0.0.1:8788/synthesize",
      "http://127.0.0.1:8788/synthesize",
    ]);
    const init = fetchMock.mock.calls[1][1]!;
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      text: "Szia.",
      voice: "hu_HU-anna-medium",
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("asks nothing when there is nothing to say", async () => {
    piperServer();
    expect(await collect(tts().synthesize(sentencesOf()))).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a voice Piper does not have, instead of its default voice", async () => {
    piperServer({ "hu_HU-imre-medium": voices["hu_HU-imre-medium"] });
    await expect(
      collect(tts().synthesize(sentencesOf("Szia."))),
    ).rejects.toThrow(
      "Piper has no voice hu_HU-anna-medium (it has: hu_HU-imre-medium).",
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a voice of another sample rate", async () => {
    piperServer({ "hu_HU-anna-medium": { audio: { sample_rate: 16_000 } } });
    await expect(
      collect(tts().synthesize(sentencesOf("Szia."))),
    ).rejects.toThrow(/speaks at 16000 Hz; only 22050 Hz voices/);
  });

  it("checks the voice again if Piper was not running", async () => {
    const piper = tts();
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(
      collect(piper.synthesize(sentencesOf("Szia."))),
    ).rejects.toThrow(
      "Cannot reach Piper at http://127.0.0.1:8788: is it running (npm run piper)?",
    );

    piperServer();
    expect(await collect(piper.synthesize(sentencesOf("Szia.")))).toEqual([
      [5, 17],
    ]);
  });

  it("refuses audio in another format", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith("/voices")
        ? Response.json(voices)
        : new Response(wav([1, 0], 16_000)),
    );
    await expect(
      collect(tts().synthesize(sentencesOf("Szia."))),
    ).rejects.toThrow(
      "Piper sent 16-bit, 1-channel audio at 16000 Hz; expected 16-bit mono PCM at 22050 Hz.",
    );
  });

  it("reports Piper's error", async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith("/voices")
        ? Response.json(voices)
        : new Response("Internal Server Error", {
            status: 500,
            statusText: "INTERNAL SERVER ERROR",
          }),
    );
    await expect(
      collect(tts().synthesize(sentencesOf("Szia."))),
    ).rejects.toThrow(
      /^HTTP 500 INTERNAL SERVER ERROR from http:\/\/127.0.0.1:8788\/synthesize/,
    );
  });

  it("stops when cancelled", async () => {
    piperServer();
    const controller = new AbortController();
    const sentences = createQueue<string>();
    sentences.push("Szia.");
    const audio = tts().synthesize(sentences, { signal: controller.signal });

    expect([...(await audio.next()).value!]).toEqual([5, 17]);
    controller.abort(new Error("cancelled"));
    sentences.push("Ez már nem.");
    await expect(audio.next()).rejects.toThrow("cancelled");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
