/** Cuts streamed text into sentences, so speech can start before the end. */
export type SentenceChunker = {
  /** Adds a piece of text; returns the sentences it completed. */
  push(text: string): string[];
  /** Returns what is left, as the last sentence (if any). */
  flush(): string[];
};

/**
 * A candidate sentence end: closing punctuation (with any closing quotes or
 * brackets) and the space after it, once the next word has begun; or a line
 * break.
 */
const candidate = /[.!?…]+["'”’»)]*\s+(?=\S)|\n+/gu;

/**
 * Where the first sentence in `text` ends, or undefined if none has ended
 * yet. A period followed by a lowercase word ends no sentence: in Hungarian
 * that is an ordinal number ("a 3. fázis", "december 10. reggel") or an
 * abbreviation ("pl. holnap"). Neither does a period between numbers, as in a
 * date ("2026. 12. 10.").
 */
function sentenceEnd(text: string): number | undefined {
  for (const match of text.matchAll(candidate)) {
    const end = match.index + match[0].length;
    if (match[0].startsWith("\n")) return end;
    const next = text[end];
    if (/\p{Ll}/u.test(next)) continue;
    if (/\d/u.test(next) && /\d\.$/u.test(text.slice(0, match.index + 1)))
      continue;
    return end;
  }
  return undefined;
}

/**
 * Collects the model's streamed text and hands it on sentence by sentence: a
 * speech engine reads a whole sentence with the right intonation, and the
 * first one can be spoken while the model is still writing the rest. A
 * sentence ends only when the next one has begun, so the push that completes
 * a sentence is the one that starts the next.
 */
export function createSentenceChunker(): SentenceChunker {
  let buffer = "";

  const take = (end: number): string => {
    const sentence = buffer.slice(0, end).trim();
    buffer = buffer.slice(end);
    return sentence;
  };

  return {
    push(text) {
      buffer += text;
      const sentences: string[] = [];
      for (let end = sentenceEnd(buffer); end; end = sentenceEnd(buffer)) {
        const sentence = take(end);
        if (sentence) sentences.push(sentence);
      }
      return sentences;
    },
    flush() {
      const rest = take(buffer.length);
      return rest ? [rest] : [];
    },
  };
}
