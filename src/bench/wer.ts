// Word and character error rates: how far a transcript is from what was
// actually said, as the edits (substitutions, deletions, insertions) that
// turn one into the other, per word or character of the reference.

/**
 * A text as compared: lowercase, without punctuation, one space between
 * words. A hyphen or an apostrophe separates words, so "Celsius-fok" and
 * "Celsius fok" are the same. Numbers are left alone: "40" and "negyven"
 * differ, which is the comparison's known weakness.
 */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    .toLocaleLowerCase("hu")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** The fewest edits that turn `a` into `b` (Levenshtein distance). */
export function editDistance<T>(a: readonly T[], b: readonly T[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1, // a deletion
        current[j - 1]! + 1, // an insertion
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1), // a substitution
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

/** The errors in one transcript, counted, to be added up over a corpus. */
export type Score = {
  words: number;
  wordErrors: number;
  chars: number;
  charErrors: number;
};

/** Compares a transcript (`heard`) with what was said (`said`). */
export function score(said: string, heard: string): Score {
  const reference = normalize(said);
  const hypothesis = normalize(heard);
  const words = (text: string) => (text ? text.split(" ") : []);
  return {
    words: words(reference).length,
    wordErrors: editDistance(words(reference), words(hypothesis)),
    chars: [...reference].length,
    charErrors: editDistance([...reference], [...hypothesis]),
  };
}

/**
 * The error rates of a corpus: all errors over all words (or characters),
 * so a long sentence weighs more than a short one, as is usual.
 */
export function errorRates(scores: readonly Score[]) {
  const sum = (key: keyof Score) =>
    scores.reduce((total, s) => total + s[key], 0);
  return {
    wer: sum("wordErrors") / sum("words"),
    cer: sum("charErrors") / sum("chars"),
  };
}
