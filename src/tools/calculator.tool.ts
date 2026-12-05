import { evaluate } from "mathjs";
import { z } from "zod";
import { defineTool } from "./define";

export const calculate = defineTool({
  name: "calculate",
  description:
    "Performs a precise mathematical calculation. " +
    "Use it to evaluate mathematical expressions accurately.",
  schema: z.object({
    expression: z.string().describe("MathJS expression to evaluate"),
  }),
  run: async ({ expression }) => String(evaluate(expression)),
});
