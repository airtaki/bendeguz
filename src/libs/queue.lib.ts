/**
 * A queue one side pushes into and the other reads with `for await`: it
 * connects a callback-driven source (a WebSocket, an event stream) to an
 * async iterator. Reading ends after `end()` once the queue is empty, or
 * throws as soon as `fail()` is called. Only the first `end()` or `fail()`
 * counts, and pushes after it are ignored. For a single reader.
 */
export type AsyncQueue<T> = AsyncIterable<T> & {
  push(item: T): void;
  end(): void;
  fail(error: unknown): void;
};

export function createQueue<T>(): AsyncQueue<T> {
  const items: T[] = [];
  let closed = false;
  let failure: { error: unknown } | undefined;
  /** Wakes the reader waiting for the next item, if there is one. */
  let wake: (() => void) | undefined;

  const close = () => {
    closed = true;
    wake?.();
  };

  return {
    push(item) {
      if (closed) return;
      items.push(item);
      wake?.();
    },
    end: () => {
      if (!closed) close();
    },
    fail(error) {
      if (closed) return;
      failure = { error };
      close();
    },
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (failure) throw failure.error;
        if (items.length) yield items.shift()!;
        else if (closed) return;
        else await new Promise<void>((resolve) => (wake = resolve));
        wake = undefined;
      }
    },
  };
}
