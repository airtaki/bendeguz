import { createHash } from "node:crypto";
import { access, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** A recorded sentence: its audio file and what the speaker read. */
export type Clip = { audio: string; sentence: string };

/**
 * The folder of `language` in the newest Common Voice release unpacked in
 * `dataDir`: the archive unpacks as cv-corpus-<version>-<date>/<language>.
 * Releases are compared by their date, since "9.0" sorts after "27.0".
 */
export async function findCommonVoice(
  dataDir: string,
  language = "hu",
): Promise<string> {
  const date = (name: string) => name.match(/\d{4}-\d{2}-\d{2}$/)?.[0] ?? "";
  const releases = (await readdir(dataDir).catch(() => []))
    .filter((name) => name.startsWith("cv-corpus-"))
    .sort((a, b) => date(b).localeCompare(date(a)));
  let newest: string | undefined;
  for (const release of releases) {
    const dir = join(dataDir, release, language);
    const complete = await access(join(dir, "test.tsv")).then(
      () => true,
      () => false,
    );
    if (complete) {
      newest = dir;
      break;
    }
  }
  if (!newest) {
    throw new Error(
      `No Common Voice corpus in ${dataDir}: unpack its archive there, so that cv-corpus-…/${language}/test.tsv exists (see docs/voice.md).`,
    );
  }
  return newest;
}

/**
 * The clips of a Common Voice split (test.tsv by default) in `dir`, the
 * folder of one language, which holds the split files and `clips/`. The
 * files are tab-separated with a header line; only `path` and `sentence`
 * are used.
 */
export async function readCommonVoice(
  dir: string,
  split = "test",
): Promise<Clip[]> {
  const file = join(dir, `${split}.tsv`);
  const text = await readFile(file, "utf8").catch((e: unknown) => {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    throw new Error(`No ${file}: is it a Common Voice language folder?`);
  });
  const [header = "", ...rows] = text.split(/\r?\n/).filter(Boolean);
  const columns = header.split("\t");
  const path = columns.indexOf("path");
  const sentence = columns.indexOf("sentence");
  if (path < 0 || sentence < 0) {
    throw new Error(`${file} has no path and sentence columns.`);
  }
  return rows.map((row) => {
    const cells = row.split("\t");
    return {
      audio: join(dir, "clips", cells[path] ?? ""),
      sentence: cells[sentence] ?? "",
    };
  });
}

/**
 * `count` clips, the same ones on every machine and every run: they are
 * ordered by a hash of their file name, which does not depend on the order
 * of the file, and the first ones are taken. A fixed, spread-out sample, so
 * the measurements of different models compare.
 */
export function sample(clips: readonly Clip[], count: number): Clip[] {
  const key = (clip: Clip) =>
    createHash("sha256")
      .update(clip.audio.split(/[\\/]/).at(-1)!)
      .digest("hex");
  return clips
    .map((clip) => ({ clip, key: key(clip) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .slice(0, count)
    .map(({ clip }) => clip);
}
