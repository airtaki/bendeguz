import { readFileSync } from "node:fs";

const personasDir = new URL("../personas/", import.meta.url);

/**
 * Reads a persona – the system prompt that gives the agent its character –
 * from `personas/<name>.md`. It is the same for every model and provider.
 */
export function loadPersona(name: string, dir: URL = personasDir): string {
  if (!/^[a-z0-9-]+$/.test(name)) {
    throw new Error(`Invalid persona name "${name}"`);
  }
  const file = new URL(`${name}.md`, dir);

  let text: string;
  try {
    text = readFileSync(file, "utf8").trim();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error(`Persona "${name}" not found: ${file.pathname}`);
    }
    throw e;
  }
  if (!text) throw new Error(`Persona "${name}" is empty: ${file.pathname}`);
  return text;
}
