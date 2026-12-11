import { describe, expect, it } from "vitest";
import { editDistance, errorRates, normalize, score } from "./wer";

describe("normalize", () => {
  it("compares words, not case or punctuation", () => {
    expect(normalize("  Kapcsold fel a LÁMPÁT, kérlek!  ")).toBe(
      "kapcsold fel a lámpát kérlek",
    );
  });

  it("splits words at hyphens and apostrophes", () => {
    expect(normalize("Celsius-fok – „ő’t”")).toBe("celsius fok ő t");
  });

  it("treats a decomposed accent as the letter it makes", () => {
    expect(normalize("o\u0308ro\u030bm")).toBe("\u00f6r\u0151m"); // örőm
  });

  it("keeps numbers as they are", () => {
    expect(normalize("40%-ra")).toBe("40 ra");
  });
});

describe("editDistance", () => {
  it("counts substitutions, deletions and insertions", () => {
    expect(editDistance([..."kitten"], [..."sitting"])).toBe(3);
    expect(editDistance(["a", "b", "c"], ["a", "c"])).toBe(1);
    expect(editDistance(["a"], ["a", "b", "c"])).toBe(2);
    expect(editDistance([], ["a"])).toBe(1);
    expect(editDistance(["a", "b"], [])).toBe(2);
  });
});

describe("score", () => {
  it("is free of errors for the same words", () => {
    expect(score("Kapcsold fel a lámpát!", "kapcsold fel a lámpát")).toEqual({
      words: 4,
      wordErrors: 0,
      chars: 21,
      charErrors: 0,
    });
  });

  it("counts a misheard word once, and its letters", () => {
    expect(score("Állítsd a fényerőt", "Álítsz a fényerőt")).toMatchObject({
      words: 3,
      wordErrors: 1,
      charErrors: 2,
    });
  });

  it("counts every word of an empty transcript as missed", () => {
    expect(score("Jó reggelt", "")).toMatchObject({ words: 2, wordErrors: 2 });
  });
});

describe("errorRates", () => {
  it("weighs a long sentence more than a short one", () => {
    const rates = errorRates([
      { words: 1, wordErrors: 1, chars: 2, charErrors: 2 },
      { words: 9, wordErrors: 0, chars: 18, charErrors: 0 },
    ]);
    expect(rates).toEqual({ wer: 0.1, cer: 0.1 });
  });
});
