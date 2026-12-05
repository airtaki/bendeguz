export type RoomRef = { name: string; slug: string };

/** Lowercase, strip diacritics, keep only letters/digits/spaces. */
export const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const compact = (s: string) => normalize(s).replace(/ /g, "");

/**
 * Maps free-form (mostly Hungarian) room names to the room slugs returned by
 * the lights API.
 *
 * Keys are canonical slugs (compared after normalization, so "living-room",
 * "living_room" and "livingroom" are all the same). Values are alternative
 * names in their base (dictionary) form – suffixed forms like "hálóban",
 * "konyhába", "nappaliból" are handled by prefix matching.
 */
const roomAliases: Record<string, string[]> = {
  bedroom: ["háló", "hálószoba", "bedroom"],
  "living-room": ["nappali", "nappaliszoba", "lounge", "living room"],
  kitchen: ["konyha", "kitchen"],
  "dining-room": ["étkező", "ebédlő", "dining room"],
  bathroom: ["fürdő", "fürdőszoba", "bathroom"],
  toilet: ["wc", "vécé", "mosdó", "toilet"],
  hallway: ["előszoba", "folyosó", "hall", "közlekedő", "hallway"],
  "kids-room": ["gyerekszoba", "gyerek szoba", "gyerekek szobája", "kids room"],
  office: ["iroda", "dolgozószoba", "dolgozó", "office", "study"],
  "guest-room": ["vendégszoba", "guest room"],
  garage: ["garázs", "garage"],
  garden: ["kert", "udvar", "terasz", "garden"],
};

/** The alias table keyed by compacted slug, built once. */
const aliasesBySlug = new Map(
  Object.entries(roomAliases).map(([slug, names]) => [compact(slug), names]),
);

/**
 * Finds the room the user meant. Matching order:
 *  1. exact match on slug / API name / alias
 *  2. prefix match at any word boundary (handles Hungarian suffixes and
 *     whole phrases like "a hálóban"), longest alias wins
 */
export function resolveRoom<R extends RoomRef>(
  input: string,
  rooms: R[],
): R | undefined {
  // Collect every known name for each available room.
  const candidates: { room: R; alias: string }[] = [];
  for (const room of rooms) {
    const extra = aliasesBySlug.get(compact(room.slug)) ?? [];
    for (const a of [room.slug, room.name, ...extra]) {
      const alias = compact(a);
      if (alias) candidates.push({ room, alias });
    }
  }

  const target = compact(input);
  const exact = candidates.find((c) => c.alias === target);
  if (exact) return exact.room;

  // Try every word start: "kapcsold fel a hálóban" -> "kapcsoldfelahaloban",
  // "felahaloban", "ahaloban", "haloban".
  const words = normalize(input).split(" ");
  let best: { room: R; alias: string } | undefined;
  for (let i = 0; i < words.length; i++) {
    const tail = words.slice(i).join("");
    for (const c of candidates) {
      if (c.alias.length < 2 || !tail.startsWith(c.alias)) continue;
      if (!best || c.alias.length > best.alias.length) best = c;
    }
  }
  return best?.room;
}

export const describeRooms = (rooms: RoomRef[]) =>
  rooms.map((r) => `${r.name} (${r.slug})`).join(", ");
