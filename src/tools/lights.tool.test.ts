import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  GroupCommandResult,
  WizslaClient,
} from "../integrations/wizsla/client";
import { executeTool } from "./define";
import { createLightControlTool } from "./lights.tool";

const rooms = [
  { id: 1, name: "Hálószoba", slug: "bedroom" },
  { id: 2, name: "Konyha", slug: "kitchen" },
];

const allOk: GroupCommandResult = {
  summary: { bulbs: 2, ok: 2, offline: 0, unsupported: 0, failed: 0 },
  results: [
    { status: "ok", bulb: { name: "Kroki" } },
    { status: "ok", bulb: { name: "Suni" } },
  ],
};

let wizsla: {
  listRooms: ReturnType<typeof vi.fn<WizslaClient["listRooms"]>>;
  setRoomState: ReturnType<typeof vi.fn<WizslaClient["setRoomState"]>>;
};
let run: (args: unknown) => Promise<string>;

beforeEach(() => {
  wizsla = {
    listRooms: vi.fn<WizslaClient["listRooms"]>().mockResolvedValue(rooms),
    setRoomState: vi
      .fn<WizslaClient["setRoomState"]>()
      .mockResolvedValue(allOk),
  };
  const tool = createLightControlTool(wizsla);
  run = async (args) => tool.run(tool.schema.parse(args));
});

describe("light_control", () => {
  it("resolves the room and sends the command to it", async () => {
    await run({ room: "hálóban", state: "on" });
    expect(wizsla.setRoomState).toHaveBeenCalledWith("bedroom", { on: true });
  });

  it("turns the lights off on state=off", async () => {
    await run({ room: "konyha", state: "off" });
    expect(wizsla.setRoomState).toHaveBeenCalledWith("kitchen", { on: false });
  });

  it("does not switch the lights when only the brightness is given", async () => {
    // Regression: a missing state used to be sent as on=false.
    await run({ room: "konyha", brightness: 60 });
    expect(wizsla.setRoomState).toHaveBeenCalledWith("kitchen", {
      brightness: 60,
    });
  });

  it.each([
    ["warm", 2700],
    ["neutral", 4000],
    ["cool", 6500],
  ])("sends temperature=%s as %i K", async (temperature, kelvin) => {
    await run({ room: "konyha", temperature });
    expect(wizsla.setRoomState).toHaveBeenCalledWith("kitchen", {
      colorTemp: kelvin,
    });
  });

  it("passes a colour through", async () => {
    await run({ room: "konyha", color: "#ff8800" });
    expect(wizsla.setRoomState).toHaveBeenCalledWith("kitchen", {
      color: "#ff8800",
    });
  });

  it("passes a scene through, switching the lights on with it", async () => {
    await run({ room: "konyha", state: "on", scene: "sunset" });
    expect(wizsla.setRoomState).toHaveBeenCalledWith("kitchen", {
      on: true,
      scene: "sunset",
    });
  });

  it("calls the API not at all when there is nothing to change", async () => {
    const result = await run({ room: "konyha" });
    expect(result).toMatch(/^Nothing to change/);
    expect(wizsla.listRooms).not.toHaveBeenCalled();
    expect(wizsla.setRoomState).not.toHaveBeenCalled();
  });

  it("lists the available rooms when the room is unknown", async () => {
    await expect(run({ room: "pince", state: "on" })).rejects.toThrow(
      'Room "pince" not found. Available rooms: Hálószoba (bedroom), Konyha (kitchen)',
    );
    expect(wizsla.setRoomState).not.toHaveBeenCalled();
  });

  it("returns the summary and only the bulbs that failed", async () => {
    wizsla.setRoomState.mockResolvedValue({
      summary: { bulbs: 2, ok: 1, offline: 1, unsupported: 0, failed: 0 },
      results: [
        { status: "ok", bulb: { name: "Kroki" } },
        { status: "offline", error: "no answer", bulb: { name: "Suni" } },
      ],
    });
    const result = JSON.parse(await run({ room: "háló", state: "on" }));
    expect(result).toEqual({
      room: "Hálószoba",
      summary: { bulbs: 2, ok: 1, offline: 1, unsupported: 0, failed: 0 },
      problems: [{ bulb: "Suni", status: "offline", error: "no answer" }],
    });
  });
});

describe("light_control schema", () => {
  const { schema } = createLightControlTool({} as WizslaClient);

  it.each<[object, string]>([
    [{ room: "konyha", brightness: 5 }, "brightness below 10 %"],
    [{ room: "konyha", brightness: 101 }, "brightness above 100 %"],
    [{ room: "konyha", color: "piros" }, "colour that is not #RRGGBB"],
    [{ room: "konyha", state: "dim" }, "unknown state"],
  ])("rejects %j (%s)", (args, _reason) => {
    expect(schema.safeParse(args).success).toBe(false);
  });

  it.each<object>([
    { color: "#ffb46b", temperature: "warm" },
    { color: "#ff0000", scene: "romance" },
    { temperature: "warm", scene: "romance" },
  ])(
    "refuses a mix of light settings, telling the model why: %j",
    async (light) => {
      const result = await executeTool(
        [createLightControlTool(wizsla)],
        "light_control",
        JSON.stringify({ room: "háló", state: "on", ...light }),
      );
      expect(result).toMatch(/Give only one of color, temperature and scene/);
      expect(wizsla.setRoomState).not.toHaveBeenCalled();
    },
  );
});
