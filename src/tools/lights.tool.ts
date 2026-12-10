import { z } from "zod";
import type { LightCommand, WizslaClient } from "../integrations/wizsla/client";
import { describeRooms, resolveRoom } from "../integrations/wizsla/rooms";
import { defineTool } from "./define";

/** Kelvin values for the named white temperatures. */
const colorTemps = { warm: 2700, neutral: 4000, cool: 6500 } as const;

export const createLightControlTool = (wizsla: WizslaClient) =>
  defineTool({
    name: "light_control",
    description:
      "Switches the lights of a room on or off, and sets their brightness " +
      "and light. For the light, give at most one of: temperature for white " +
      "light (e.g. 'warm' for a warm light), color for a real colour such " +
      "as red or blue, or scene for a Wiz scene.",
    schema: z
      .object({
        room: z
          .string()
          .describe(
            "The room name as the user said it, e.g. 'háló', 'nappali', 'konyha'.",
          ),
        state: z.enum(["on", "off"]).optional(),
        brightness: z.number().min(10).max(100).optional().describe("10–100 %"),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional()
          .describe("RGB colour as #RRGGBB, e.g. #ff0000 for red"),
        scene: z.string().optional().describe("Wiz scene name, e.g. 'sunset'"),
        temperature: z
          .enum(["warm", "neutral", "cool"])
          .optional()
          .describe("White light: warm, neutral or cool"),
      })
      // Wizsla refuses a mix too, but only after a round trip.
      .refine(
        ({ color, scene, temperature }) =>
          [color, scene, temperature].filter((v) => v !== undefined).length <=
          1,
        {
          error:
            "Give only one of color, temperature and scene: temperature for white light, color for a colour, scene for a Wiz scene.",
        },
      ),
    run: async ({ room, state, brightness, color, scene, temperature }) => {
      const command: LightCommand = {};
      if (state) command.on = state === "on";
      if (brightness !== undefined) command.brightness = brightness;
      if (temperature) command.colorTemp = colorTemps[temperature];
      if (color) command.color = color;
      if (scene) command.scene = scene;
      if (Object.keys(command).length === 0) {
        return "Nothing to change: give at least one of state, brightness, color, scene or temperature.";
      }

      const rooms = await wizsla.listRooms();
      const resolved = resolveRoom(room, rooms);
      if (!resolved) {
        throw new Error(
          `Room "${room}" not found. Available rooms: ${describeRooms(rooms)}`,
        );
      }

      const { summary, results } = await wizsla.setRoomState(
        resolved.slug,
        command,
      );
      return JSON.stringify({
        room: resolved.name,
        summary,
        problems: results
          .filter((r) => r.status !== "ok")
          .map((r) => ({
            bulb: r.bulb.name,
            status: r.status,
            error: r.error,
          })),
      });
    },
  });
