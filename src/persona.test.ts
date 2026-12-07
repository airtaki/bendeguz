import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { listPersonas, loadPersona } from "./persona";

const path = mkdtempSync(join(tmpdir(), "bendeguz-personas-"));
const dir = pathToFileURL(path + "/");
afterAll(() => rmSync(path, { recursive: true, force: true }));

writeFileSync(join(path, "tester.md"), "\n  You are Tester.\n\n");
writeFileSync(join(path, "blank.md"), "  \n");
writeFileSync(join(path, "notes.txt"), "not a persona");

describe("loadPersona", () => {
  it("returns the persona text, trimmed", () => {
    expect(loadPersona("tester", dir)).toBe("You are Tester.");
  });

  it("reports a missing persona, with the ones there are", () => {
    expect(() => loadPersona("nobody", dir)).toThrow(
      /^Persona "nobody" not found: .*nobody\.md\nAvailable: blank, tester$/,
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

  it.each([
    ["bendeguz", "Bendegúz"],
    ["proxima", "Proxima"],
  ])("loads the real %s persona", (name, shown) => {
    expect(loadPersona(name)).toMatch(new RegExp(`^A neved ${shown}\\.`));
  });
});

describe("listPersonas", () => {
  it("lists the Markdown files of the folder, sorted", () => {
    expect(listPersonas(dir)).toEqual(["blank", "tester"]);
  });

  it("lists the real personas", () => {
    expect(listPersonas()).toEqual(
      expect.arrayContaining(["bendeguz", "proxima"]),
    );
  });
});
