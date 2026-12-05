import { fetchJson } from "../../libs/http.lib";

// Types follow the Wizsla OpenAPI spec (GET /docs-json); only the fields used here.

export type Room = { id: number; name: string; slug: string };

/** Request body of PATCH /rooms/{ref}/state (LightCommandDto). */
export type LightCommand = {
  on?: boolean;
  brightness?: number;
  colorTemp?: number;
  color?: string;
  scene?: string;
};

/** Response of PATCH /rooms/{ref}/state (GroupCommandResultDto). */
export type GroupCommandResult = {
  summary: {
    bulbs: number;
    ok: number;
    offline: number;
    unsupported: number;
    failed: number;
  };
  results: {
    status: "ok" | "offline" | "unsupported" | "failed";
    error?: string;
    bulb: { name: string };
  }[];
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

  const request = <T>(path: string, init: RequestInit = {}) =>
    fetchJson<T>(`${base}${path}`, {
      ...init,
      headers: {
        "X-API-Key": apiKey,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });

  return {
    listRooms: () => request<Room[]>("/rooms"),
    setRoomState: (room, command) =>
      request<GroupCommandResult>(`/rooms/${encodeURIComponent(room)}/state`, {
        method: "PATCH",
        body: JSON.stringify(command),
      }),
  };
}
