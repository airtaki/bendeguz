import { afterEach, describe, expect, it, vi } from "vitest";
import { createWizslaClient } from "./client";

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal("fetch", fetchMock);
afterEach(() => fetchMock.mockReset());

const wizsla = createWizslaClient({
  baseUrl: "https://wizsla.test/", // trailing slash on purpose
  apiKey: "secret",
});

const call = (n = 0) => {
  const [url, init] = fetchMock.mock.calls[n];
  return {
    url: String(url),
    init: init!,
    headers: init!.headers as Record<string, string>,
  };
};

describe("createWizslaClient", () => {
  it("lists the rooms with the API key", async () => {
    fetchMock.mockResolvedValue(
      Response.json([
        { id: 1, name: "Konyha", slug: "kitchen", sortOrder: 0, bulbs: [] },
      ]),
    );

    expect(await wizsla.listRooms()).toEqual([
      { id: 1, name: "Konyha", slug: "kitchen" },
    ]);
    expect(call().url).toBe("https://wizsla.test/rooms");
    expect(call().headers["X-API-Key"]).toBe("secret");
  });

  it("sends a room command as a PATCH with a JSON body", async () => {
    const result = {
      summary: { bulbs: 1, ok: 1, offline: 0, unsupported: 0, failed: 0 },
      results: [{ status: "ok", bulb: { name: "Nokedli" } }],
    };
    fetchMock.mockResolvedValue(Response.json(result));

    expect(
      await wizsla.setRoomState("dining room", { on: true, brightness: 60 }),
    ).toEqual(result);
    expect(call().url).toBe("https://wizsla.test/rooms/dining%20room/state");
    expect(call().init.method).toBe("PATCH");
    expect(JSON.parse(call().init.body as string)).toEqual({
      on: true,
      brightness: 60,
    });
    expect(call().headers["Content-Type"]).toBe("application/json");
  });

  it("rejects a command result of unexpected shape", async () => {
    fetchMock.mockResolvedValue(
      Response.json({
        summary: { bulbs: 1, ok: 1, offline: 0, unsupported: 0, failed: 0 },
        results: [{ status: "exploded", bulb: { name: "Nokedli" } }],
      }),
    );
    await expect(wizsla.setRoomState("kitchen", { on: true })).rejects.toThrow(
      /→ at results\[0\]\.status/,
    );
  });
});
