import { describe, expect, it } from "vitest";
import { createSentenceChunker } from "./sentences";

/** The sentences of a text streamed in the given pieces, the rest flushed. */
const sentencesOf = (...pieces: string[]) => {
  const chunker = createSentenceChunker();
  return [...pieces.flatMap((p) => chunker.push(p)), ...chunker.flush()];
};

describe("createSentenceChunker", () => {
  it("hands on a sentence once the next one has begun", () => {
    const chunker = createSentenceChunker();
    expect(chunker.push("Megnézem")).toEqual([]);
    expect(chunker.push(". ")).toEqual([]);
    expect(chunker.push("Budapesten")).toEqual(["Megnézem."]);
    expect(chunker.push(" most derült az idő.")).toEqual([]);
    expect(chunker.flush()).toEqual(["Budapesten most derült az idő."]);
    expect(chunker.flush()).toEqual([]);
  });

  it("ends sentences at question marks, exclamation marks and ellipses", () => {
    expect(sentencesOf("Hány óra van? Késő! Nos… Mindegy.")).toEqual([
      "Hány óra van?",
      "Késő!",
      "Nos…",
      "Mindegy.",
    ]);
  });

  it("keeps closing quotes and brackets with their sentence", () => {
    expect(sentencesOf("Azt mondta: „Jövök.” Aztán (nem jött.) Kár.")).toEqual([
      "Azt mondta: „Jövök.”",
      "Aztán (nem jött.)",
      "Kár.",
    ]);
  });

  it("does not end a sentence at a Hungarian ordinal number", () => {
    expect(
      sentencesOf("Ez a 3. fázis, december 10. reggel kezdődik. Jó lesz."),
    ).toEqual(["Ez a 3. fázis, december 10. reggel kezdődik.", "Jó lesz."]);
  });

  it("does not end a sentence at an abbreviation", () => {
    expect(sentencesOf("Hozz pl. kenyeret, kb. két kilót. Köszi.")).toEqual([
      "Hozz pl. kenyeret, kb. két kilót.",
      "Köszi.",
    ]);
  });

  it("does not cut a date written with periods", () => {
    expect(sentencesOf("Ma 2026. 12. 10. van. Csütörtök.")).toEqual([
      "Ma 2026. 12. 10. van.",
      "Csütörtök.",
    ]);
  });

  it("leaves decimal commas and numbers alone", () => {
    expect(sentencesOf("Kint −0,6 °C van, a szél 6,5 km/h. Hideg.")).toEqual([
      "Kint −0,6 °C van, a szél 6,5 km/h.",
      "Hideg.",
    ]);
  });

  it("ends a sentence at a line break", () => {
    expect(sentencesOf("Első sor\n\nmásodik sor")).toEqual([
      "Első sor",
      "második sor",
    ]);
  });

  it("works however the text is split into pieces", () => {
    const text = "Szia. Ez a 2. próba! Megy? Igen.";
    const expected = ["Szia.", "Ez a 2. próba!", "Megy?", "Igen."];
    expect(sentencesOf(...text.split(""))).toEqual(expected);
    expect(sentencesOf(...text.split(" ").map((w) => `${w} `))).toEqual(
      expected,
    );
  });

  it("hands on nothing for blank text", () => {
    expect(sentencesOf("  ", "\n", " ")).toEqual([]);
  });
});
