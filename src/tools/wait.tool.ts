import { z } from "zod";
import { defineTool } from "./define";

/**
 * The longest wait. The turn is busy while it waits; anything later would
 * need a real scheduler.
 */
export const maxWaitSeconds = 60;

export const wait = defineTool({
  name: "wait",
  description:
    "Waits the given number of seconds, then lets you go on: use it when the " +
    "user asks for a pause between two actions (e.g. switch a light, wait 5 " +
    "seconds, switch it again). Never check the time repeatedly to wait. " +
    `At most ${maxWaitSeconds} seconds; you cannot schedule anything later ` +
    "yet, so tell the user if they ask for that.",
  schema: z.object({
    seconds: z.number().positive().max(maxWaitSeconds),
  }),
  run: async ({ seconds }) => {
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    return `Waited ${seconds} s.`;
  },
});
