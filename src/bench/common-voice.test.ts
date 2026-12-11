import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  findCommonVoice,
  readCommonVoice,
  sample,
  type Clip,
} from "./common-voice";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "common-voice-"));
});
afterEach(() => rm(dir, { recursive: true }));

describe("findCommonVoice", () => {
  const release = async (name: string, language = "hu") => {
    await mkdir(join(dir, name, language), { recursive: true });
    await writeFile(join(dir, name, language, "test.tsv"), "path\tsentence\n");
  };

  it("finds the language folder of the unpacked release", async () => {
    await release("cv-corpus-27.0-2026-09-11");
    expect(await findCommonVoice(dir)).toBe(
      join(dir, "cv-corpus-27.0-2026-09-11", "hu"),
    );
  });

  it("takes the newest release by its date, not its name", async () => {
    await release("cv-corpus-9.0-2022-04-27");
    await release("cv-corpus-27.0-2026-09-11");
    expect(await findCommonVoice(dir)).toBe(
      join(dir, "cv-corpus-27.0-2026-09-11", "hu"),
    );
  });

  it("passes over a release without the language", async () => {
    await release("cv-corpus-26.0-2026-06-12");
    await release("cv-corpus-27.0-2026-09-11", "de");
    expect(await findCommonVoice(dir)).toBe(
      join(dir, "cv-corpus-26.0-2026-06-12", "hu"),
    );
  });

  it("says where to unpack the corpus", async () => {
    await expect(findCommonVoice(dir)).rejects.toThrow(
      /No Common Voice corpus in .*: unpack its archive there/,
    );
    await expect(findCommonVoice(join(dir, "missing"))).rejects.toThrow(
      /No Common Voice corpus/,
    );
  });
});

describe("readCommonVoice", () => {
  it("reads each clip's file and sentence", async () => {
    await writeFile(
      join(dir, "test.tsv"),
      "client_id\tpath\tsentence_id\tsentence\tup_votes\n" +
        "c1\tcommon_voice_hu_1.mp3\ts1\tJó reggelt, Budapest!\t2\r\n" +
        'c2\tcommon_voice_hu_2.mp3\ts2\tEgy "idézett" mondat.\t3\n\n',
    );
    expect(await readCommonVoice(dir)).toEqual([
      {
        audio: join(dir, "clips", "common_voice_hu_1.mp3"),
        sentence: "Jó reggelt, Budapest!",
      },
      {
        audio: join(dir, "clips", "common_voice_hu_2.mp3"),
        sentence: 'Egy "idézett" mondat.',
      },
    ]);
  });

  it("says when a folder is not a language folder", async () => {
    await expect(readCommonVoice(dir)).rejects.toThrow(
      /No .*test\.tsv: is it a Common Voice language folder\?/,
    );
  });

  it("refuses a file without the columns it needs", async () => {
    await writeFile(join(dir, "test.tsv"), "a\tb\n1\t2\n");
    await expect(readCommonVoice(dir)).rejects.toThrow(
      /no path and sentence columns/,
    );
  });
});

describe("sample", () => {
  const clips: Clip[] = Array.from({ length: 50 }, (_, i) => ({
    audio: `/corpus/clips/common_voice_hu_${i}.mp3`,
    sentence: `Mondat ${i}.`,
  }));

  it("takes as many clips as asked for, or all there are", () => {
    expect(sample(clips, 10)).toHaveLength(10);
    expect(sample(clips, 500)).toHaveLength(50);
  });

  it("takes the same clips whatever their order or folder", () => {
    const moved = clips
      .map((clip) => ({
        ...clip,
        audio: clip.audio.replace("/corpus", "D:\\cv"),
      }))
      .reverse();
    const names = (list: Clip[]) => list.map((c) => c.sentence);
    expect(names(sample(moved, 10))).toEqual(names(sample(clips, 10)));
  });

  it("spreads over the corpus, not just its start", () => {
    const taken = sample(clips, 10).map((c) => Number(c.sentence.match(/\d+/)));
    expect(Math.max(...taken)).toBeGreaterThan(25);
  });
});
