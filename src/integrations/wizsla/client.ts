import { z } from "zod";
import { fetchJson } from "../../libs/http.lib";

// Schemas follow the Wizsla OpenAPI spec (GET /docs-json). They cover only the
// fields used here; the types are inferred from them, so the two cannot drift.

const roomSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
});

/** Response of PATCH /rooms/{ref}/state (GroupCommandResultDto). */
const groupCommandResultSchema = z.object({
  summary: z.object({
    bulbs: z.number(),
    ok: z.number(),
    offline: z.number(),
    unsupported: z.number(),
    failed: z.number(),
  }),
  results: z.array(
    z.object({
      status: z.enum(["ok", "offline", "unsupported", "failed"]),
      error: z.string().optional(),
      bulb: z.object({ name: z.string() }),
    }),
  ),
});

export type Room = z.infer<typeof roomSchema>;
export type GroupCommandResult = z.infer<typeof groupCommandResultSchema>;

/** Request body of PATCH /rooms/{ref}/state (LightCommandDto). */
export type LightCommand = {
  on?: boolean;
  brightness?: number;
  colorTemp?: number;
  color?: string;
  scene?: string;
};

export type WizslaConfig = { baseUrl: string; apiKey: string };

export type WizslaClient = {
  listRooms(): Promise<Room[]>;
  /**
   * Controls every enabled bulb of a room. An invalid command (e.g. unknown
   * scene) throws; bulbs that fail come back in `results` with their `status`.
   */
  setRoomState(
    room: string,
    command: LightCommand,
  ): Promise<GroupCommandResult>;
};

/**
 * Client for the Wizsla lights API. The key is passed in, not read here, so
 * each caller can get a client with only the access level it needs.
 */
export function createWizslaClient({
  baseUrl,
  apiKey,
}: WizslaConfig): WizslaClient {
  const base = baseUrl.replace(/\/+$/, "");

  const request = <S extends z.ZodType>(
    path: string,
    schema: S,
    init: RequestInit = {},
  ) =>
    fetchJson(`${base}${path}`, schema, {
      ...init,
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });

  return {
    listRooms: () => request("/rooms", z.array(roomSchema)),
    setRoomState: (room, command) =>
      request(
        `/rooms/${encodeURIComponent(room)}/state`,
        groupCommandResultSchema,
        { method: "PATCH", body: JSON.stringify(command) },
      ),
  };
}
