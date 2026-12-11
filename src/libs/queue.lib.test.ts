import { describe, expect, it } from "vitest";
import { createQueue } from "./queue.lib";

const collect = async <T>(items: AsyncIterable<T>) => {
  const all: T[] = [];
  for await (const item of items) all.push(item);
  return all;
};

describe("createQueue", () => {
  it("yields what was pushed before and while reading, until the end", async () => {
    const queue = createQueue<number>();
    queue.push(1);
    const read = collect(queue);
    queue.push(2);
    await Promise.resolve();
    queue.push(3);
    queue.end();
    queue.push(4);
    expect(await read).toEqual([1, 2, 3]);
  });

  it("throws at once when it fails, even with items left", async () => {
    const queue = createQueue<number>();
    const seen: number[] = [];
    queue.push(1);
    const read = (async () => {
      for await (const item of queue) {
        seen.push(item);
        queue.push(2);
        queue.fail(new Error("broken"));
      }
    })();
    await expect(read).rejects.toThrow("broken");
    expect(seen).toEqual([1]);
  });

  it("counts only the first end or failure", async () => {
    const ended = createQueue<number>();
    ended.end();
    ended.fail(new Error("too late"));
    expect(await collect(ended)).toEqual([]);

    const failed = createQueue<number>();
    failed.fail(new Error("first"));
    failed.end();
    await expect(collect(failed)).rejects.toThrow("first");
  });
});
