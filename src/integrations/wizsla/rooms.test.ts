import { describe, expect, it } from "vitest";
import { describeRooms, normalize, resolveRoom } from "./rooms";

const rooms = [
  { name: "Nappali", slug: "living-room" },
  { name: "Hálószoba", slug: "bedroom" },
  { name: "Étkező", slug: "dining-room" },
  { name: "Konyha", slug: "kitchen" },
];

const slugOf = (input: string) => resolveRoom(input, rooms)?.slug;

describe("normalize", () => {
  it("lowercases and strips Hungarian accents, double acute included", () => {
    expect(normalize("Árvíztűrő Tükörfúrógép")).toBe("arvizturo tukorfurogep");
  });

  it("turns punctuation and separators into single spaces", () => {
    expect(normalize("  living_room--Kitchen!  ")).toBe("living room kitchen");
  });
});

describe("resolveRoom", () => {
  it.each([
    ["kitchen", "kitchen"], // slug
    ["Living-Room", "living-room"], // slug, other spelling
    ["Hálószoba", "bedroom"], // name from the API
    ["háló", "bedroom"], // alias
    ["dining room", "dining-room"], // English alias
  ])("matches %j exactly", (input, slug) => {
    expect(slugOf(input)).toBe(slug);
  });

  it.each([
    ["hálóban", "bedroom"],
    ["konyhába", "kitchen"],
    ["nappaliból", "living-room"],
    ["étkezőben", "dining-room"],
  ])("handles the suffixed form %j", (input, slug) => {
    expect(slugOf(input)).toBe(slug);
  });

  it("finds the room inside a whole sentence", () => {
    expect(slugOf("kapcsold fel a lámpát a hálóban")).toBe("bedroom");
  });

  it("prefers the longest matching alias", () => {
    // Both "dolgo" (another room's slug) and "dolgozószoba" (an office alias)
    // are prefixes of the input; the longer, more specific one must win.
    const withOffice = [
      ...rooms,
      { name: "Iroda", slug: "office" },
      { name: "Dolgo", slug: "dolgo" },
    ];
    expect(resolveRoom("dolgozószobában", withOffice)?.slug).toBe("office");
  });

  it("returns undefined for an unknown room", () => {
    expect(slugOf("pince")).toBeUndefined();
  });

  it("does not match an alias whose room the API does not have", () => {
    // "fürdő" is a known alias of "bathroom", but there is no bathroom here.
    expect(slugOf("fürdőszobában")).toBeUndefined();
  });
});

describe("describeRooms", () => {
  it("lists rooms as 'Name (slug)'", () => {
    expect(describeRooms(rooms.slice(0, 2))).toBe(
      "Nappali (living-room), Hálószoba (bedroom)",
    );
  });
});
