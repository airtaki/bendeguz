import { readdirSync, readFileSync } from "node:fs";

const personasDir = new URL("../personas/", import.meta.url);

/** A persona name is also a file name: nothing that could leave the folder. */
export const personaName = /^[a-z0-9-]+$/;

/** The personas there are to choose from: `personas/*.md`, sorted. */
export function listPersonas(dir: URL = personasDir): string[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => f.slice(0, -3))
    .filter((name) => personaName.test(name))
    .sort();
}

/**
 * Reads a persona – the system prompt that gives the agent its character –
 * from `personas/<name>.md`. It is the same for every model and provider.
 */
export function loadPersona(name: string, dir: URL = personasDir): string {
  if (!personaName.test(name)) {
    throw new Error(`Invalid persona name "${name}"`);
  }
  const file = new URL(`${name}.md`, dir);

  let text: string;
  try {
    text = readFileSync(file, "utf8").trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(
        `Persona "${name}" not found: ${file.pathname}\n` +
          `Available: ${listPersonas(dir).join(", ")}`,
      );
    }
    throw e;
  }
  if (!text) throw new Error(`Persona "${name}" is empty: ${file.pathname}`);
  return text;
}
