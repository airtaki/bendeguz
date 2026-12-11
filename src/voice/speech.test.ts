import { describe, expect, it, vi } from "vitest";
import { createSpeech } from "./speech";
import type { TtsEngine } from "./tts";

vi.mock("../libs/log.lib", () => ({ trace: vi.fn() }));

/**
 * An engine whose "audio" is the text it was given, and that records each
 * stream of sentences it was asked to read, as it arrived.
 */
const fakeEngine = () => {
  const stretches: string[][] = [];
  const engine: TtsEngine = {
    name: "fake",
    format: { sampleRate: 24_000 },
    async *synthesize(sentences) {
      const stretch: string[] = [];
      stretches.push(stretch);
      for await (const sentence of sentences) {
        stretch.push(sentence);
        yield new TextEncoder().encode(`${sentence}|`);
      }
    },
  };
  return { engine, stretches };
};

const textOf = async (audio: AsyncIterable<Uint8Array>) => {
  let text = "";
  for await (const chunk of audio) text += new TextDecoder().decode(chunk);
  return text;
};

describe("createSpeech", () => {
  it("reads the text sentence by sentence, a stretch per tool call", async () => {
    const { engine, stretches } = fakeEngine();
    const speech = createSpeech(engine);
    const heard = textOf(speech.audio());

    speech.add({ type: "text", text: "Megnézem, " });
    speech.add({ type: "text", text: "egy pillanat." });
    speech.add({ type: "tool_call", name: "get_weather", arguments: "{}" });
    speech.add({ type: "tool_result", name: "get_weather", result: "{}" });
    speech.add({ type: "tool_call", name: "wait", arguments: "{}" });
    speech.add({ type: "tool_result", name: "wait", result: "{}" });
    speech.add({ type: "text", text: "Derült idő van. " });
    speech.add({ type: "text", text: "Mínusz egy fok." });
    speech.add({ type: "done", answer: "Derült idő van. Mínusz egy fok." });

    expect(await heard).toBe(
      "Megnézem, egy pillanat.|Derült idő van.|Mínusz egy fok.|",
    );
    // No empty stretch between the two tool calls.
    expect(stretches).toEqual([
      ["Megnézem, egy pillanat."],
      ["Derült idő van.", "Mínusz egy fok."],
    ]);
  });

  it("starts speaking before the answer is over", async () => {
    const { engine } = fakeEngine();
    const speech = createSpeech(engine);
    const audio = speech.audio();

    speech.add({ type: "text", text: "Első mondat. Második" });
    const first = await audio.next();
    expect(new TextDecoder().decode(first.value!)).toBe("Első mondat.|");

    speech.add({ type: "done", answer: "Első mondat. Második" });
    expect(await textOf(audio)).toBe("Második|");
  });

  it("says nothing for an answer without text", async () => {
    const { engine, stretches } = fakeEngine();
    const speech = createSpeech(engine);
    speech.add({ type: "done", answer: "" });

    expect(await textOf(speech.audio())).toBe("");
    expect(stretches).toEqual([]);
  });

  it("stops when cancelled", async () => {
    const { engine } = fakeEngine();
    const controller = new AbortController();
    const speech = createSpeech(engine, { signal: controller.signal });
    const heard = textOf(speech.audio());

    speech.add({ type: "text", text: "Ez félbe" });
    controller.abort(new Error("cancelled"));

    await expect(heard).rejects.toThrow("cancelled");
  });
});
