import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { loadPersona } from "./persona";

const path = mkdtempSync(join(tmpdir(), "bendeguz-personas-"));
const dir = pathToFileURL(path + "/");
afterAll(() => rmSync(path, { recursive: true, force: true }));

writeFileSync(join(path, "tester.md"), "\n  You are Tester.\n\n");
writeFileSync(join(path, "blank.md"), "  \n");

describe("loadPersona", () => {
  it("returns the persona text, trimmed", () => {
    expect(loadPersona("tester", dir)).toBe("You are Tester.");
  });

  it("reports a missing persona", () => {
    expect(() => loadPersona("nobody", dir)).toThrow(
      /^Persona "nobody" not found: .*nobody\.md$/,
    );
  });

  it("reports an empty persona", () => {
    expect(() => loadPersona("blank", dir)).toThrow(
      /^Persona "blank" is empty/,
    );
  });

  it("rejects a name that could leave the personas folder", () => {
    expect(() => loadPersona("../secrets", dir)).toThrow(
      'Invalid persona name "../secrets"',
    );
  });

  it("loads the real Proxima persona", () => {
    expect(loadPersona("proxima")).toMatch(/^A neved Proxima\./);
  });
});
